#!/usr/bin/env node
// Génère la documentation au format HTML à partir des fichiers Markdown existants.
//
//   npm run docs                      → docs-html/ (ouvrir docs-html/index.html dans un navigateur)
//   node tools/build-docs.mjs --out <dossier>   → écrit ailleurs (utilisé par test/docs-html.test.mjs)
//
// Sources : docs/**/*.md (+ les images et exemples de docs/), todo/*.md ; pages GÉNÉRÉES par tools/diagrams.mjs (lot diagrammes) sous diagrammes/ :
// métamodèle M2 (depuis M2_KEYS), composants (depuis les import), un domaine par exemple versionné (domains/*.xrm.json, docs/guide/exemples/**/*.xrm.json).
// Ces pages n’existent que dans la sortie : rien de généré n’est écrit dans docs/.
// Sortie  : même arborescence que docs/ (docs/README.md devient index.html), todo/ sous todo/.
// Les liens relatifs sont réécrits (.md → .html) et vérifiés : un lien ou une ancre cassés font échouer la génération.
// Aucun appel réseau : la bibliothèque des diagrammes (mermaid) est copiée depuis node_modules.
// Dépendances de développement : marked (Markdown → HTML) et mermaid (diagrammes).

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { m2Page, componentsPage, domainPage, readDomainFile, exampleDomainFiles } from './diagrams.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const outArg = argv.indexOf('--out');
const OUT = path.resolve(outArg >= 0 ? argv[outArg + 1] : path.join(ROOT, 'docs-html'));
const quiet = argv.includes('--quiet');
const log = (...a) => { if (!quiet) console.log(...a); };

let marked;
try { ({ marked } = await import('marked')); }
catch { console.error('Le paquet « marked » est absent : lancez « npm install » (dépendance de développement).'); process.exit(2); }

// ---------------------------------------------------------------------------------------------
// 1. Inventaire des sources
// ---------------------------------------------------------------------------------------------
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = path.join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

const DOCS = path.join(ROOT, 'docs');
const TODO = path.join(ROOT, 'todo');
const mdSources = [
  ...walk(DOCS).filter((f) => f.endsWith('.md')),
  ...(existsSync(TODO) ? walk(TODO).filter((f) => f.endsWith('.md')) : []),
];
const assetSources = walk(DOCS).filter((f) => !f.endsWith('.md'));

// Sortie d’une source Markdown : docs/X.md → X.html (docs/README.md → index.html) ; todo/X.md → todo/X.html
function outputOf(src) {
  if (src.startsWith(DOCS + path.sep)) {
    const rel = path.relative(DOCS, src).replace(/\\/g, '/');
    return rel === 'README.md' ? 'index.html' : rel.replace(/\.md$/, '.html');
  }
  return 'todo/' + path.relative(TODO, src).replace(/\\/g, '/').replace(/\.md$/, '.html');
}
const pages = new Map(); // chemin source absolu → { src, out, title, md, headings:Set, html, toc:[] }
for (const src of mdSources) pages.set(src, { src, out: outputOf(src) });

// Lot diagrammes : pages VIRTUELLES (source = un chemin fictif sous docs/diagrammes/, qui sert à résoudre leurs liens relatifs ; Markdown produit en mémoire)
const generatedWarnings = [];
const generated = [];
const addGenerated = (name, label, md, from) => {
  const src = path.join(DOCS, 'diagrammes', name + '.md');
  if (existsSync(src) || pages.has(src)) { generatedWarnings.push(`page générée en double ou masquant un fichier : diagrammes/${name}`); return; }
  const page = { src, out: `diagrammes/${name}.html`, virtual: { md, from }, label };
  pages.set(src, page);
  generated.push(page);
};
addGenerated('metamodele-m2', 'Métamodèle M2 (classes)', m2Page().md, 'public/js/metamodel.js (M2_KEYS)');
addGenerated('composants', 'Composants (modules)', componentsPage(ROOT).md, 'les import de server/, public/js/ et tools/');
for (const relSrc of exampleDomainFiles(ROOT)) {
  const base = path.basename(relSrc, '.xrm.json');
  const f = readDomainFile(path.join(ROOT, relSrc));
  const p = f.ok ? domainPage(f.raw, { source: relSrc, sourceLink: path.posix.relative('docs/diagrammes', relSrc), guideLink: '../guide/08-reference-rapide.md' }) : f;
  if (!p.ok) { generatedWarnings.push(`${relSrc} : domaine refusé par validateDomain, aucun diagramme (${p.errors.slice(0, 2).map((e) => `${e.path} : ${e.msg}`).join(' ; ')})`); continue; }
  addGenerated(`domaine-${base}`, `Domaine ${base}`, p.md, relSrc);
}
const assetOut = (src) => path.relative(DOCS, src).replace(/\\/g, '/');
const assets = new Map(assetSources.map((s) => [s, assetOut(s)]));

// ---------------------------------------------------------------------------------------------
// 2. Utilitaires : identifiants d’ancres (même règle que GitHub), échappement, texte brut
// ---------------------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const plain = (html) => decode(html.replace(/<[^>]+>/g, ''));
const slugify = (text) => text.toLowerCase().trim()
  .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
  .replace(/\s/g, '-');

// ---------------------------------------------------------------------------------------------
// 3. Conversion d’une page
// ---------------------------------------------------------------------------------------------
const warnings = [];
const warn = (page, msg) => warnings.push(`${path.relative(ROOT, page.src).replace(/\\/g, '/')} : ${msg}`);
let current = null; // page en cours de conversion (contexte des liens relatifs)
const internalLinks = []; // { page, target: sourcePageAbs, anchor }

function relOut(fromOut, toOut) {
  const r = path.posix.relative(path.posix.dirname(fromOut), toOut);
  return r === '' ? path.posix.basename(toOut) : r;
}

function rewriteHref(href) {
  if (!href) return href;
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return href; // lien externe (https:, mailto:…)
  if (href.startsWith('#')) {
    internalLinks.push({ page: current, target: current.src, anchor: href.slice(1) });
    return href;
  }
  const [rawPath, anchor] = href.split('#');
  const pth = decodeURIComponent(rawPath);
  let abs = path.resolve(path.dirname(current.src), pth);
  if (existsSync(abs) && statSync(abs).isDirectory()) {
    // Lien vers un dossier : son README s’il existe, sinon sa première page (ex. docs/guide/ → chapitre 1).
    const readme = path.join(abs, 'README.md');
    const first = [...pages.keys()].filter((p) => path.dirname(p) === abs).sort()[0];
    if (existsSync(readme)) abs = readme; else if (first) abs = first;
  }
  if (pages.has(abs)) {
    internalLinks.push({ page: current, target: abs, anchor: anchor || '' });
    return relOut(current.out, pages.get(abs).out) + (anchor ? '#' + anchor : '');
  }
  if (assets.has(abs)) return relOut(current.out, assets.get(abs)) + (anchor ? '#' + anchor : '');
  if (!existsSync(abs)) { warn(current, `lien vers un fichier introuvable : ${href}`); return href; }
  // Fichier du dépôt non converti (code source, jeu d’essai…) : lien relatif depuis la page générée.
  const fromAbs = path.join(OUT, current.out);
  return path.relative(path.dirname(fromAbs), abs).replace(/\\/g, '/') + (anchor ? '#' + anchor : '');
}

function makeRenderer(page) {
  const renderer = new marked.Renderer();
  const seen = new Map();
  renderer.heading = function ({ tokens, depth }) {
    const inner = this.parser.parseInline(tokens);
    let id = slugify(plain(inner));
    if (!id) id = 'section';
    const n = seen.get(id) || 0;
    seen.set(id, n + 1);
    if (n) id = `${id}-${n}`;
    page.headings.add(id);
    if (depth === 1 && !page.title) page.title = plain(inner);
    if (depth >= 2 && depth <= 3) page.toc.push({ depth, id, text: plain(inner) });
    if (depth >= 2) page.sections.push({ id, text: plain(inner) });
    return `<h${depth} id="${esc(id)}">${inner}<a class="anchor" href="#${esc(id)}" aria-label="Lien vers cette section">#</a></h${depth}>\n`;
  };
  renderer.code = ({ text, lang }) => {
    const l = (lang || '').trim().split(/\s+/)[0];
    if (l === 'mermaid') { page.hasMermaid = true; return `<pre class="mermaid">${esc(text)}</pre>\n`; }
    return `<div class="code"><button class="copy" type="button" title="Copier le code" aria-label="Copier le code">Copier</button><pre><code${l ? ` class="language-${esc(l)}"` : ''}>${esc(text)}</code></pre></div>\n`;
  };
  renderer.link = function ({ href, title, tokens }) {
    const inner = this.parser.parseInline(tokens);
    const h = rewriteHref(href);
    const external = /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(h) && !/^mailto:/i.test(h);
    return `<a href="${esc(h)}"${title ? ` title="${esc(title)}"` : ''}${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${inner}</a>`;
  };
  renderer.image = ({ href, title, text }) => {
    const h = rewriteHref(href);
    const img = `<img src="${esc(h)}" alt="${esc(text)}" loading="lazy"${title ? ` title="${esc(title)}"` : ''}>`;
    return `<a class="figure" href="${esc(h)}" target="_blank" rel="noopener">${img}</a>`;
  };
  return renderer;
}

function convert(page) {
  current = page;
  page.md = page.virtual ? page.virtual.md : readFileSync(page.src, 'utf8').replace(/\r\n/g, '\n');
  page.title = '';
  page.headings = new Set();
  page.toc = [];
  page.sections = [];
  page.hasMermaid = false;
  let html = marked.parse(page.md, { renderer: makeRenderer(page), gfm: true, breaks: false });
  html = html.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, '</table></div>');
  page.html = html;
  if (!page.title) page.title = path.basename(page.src, '.md');
  current = null;
}

for (const page of pages.values()) convert(page);

// ---------------------------------------------------------------------------------------------
// 4. Vérification des liens internes (page cible et ancre)
// ---------------------------------------------------------------------------------------------
const broken = [];
for (const l of internalLinks) {
  const target = pages.get(l.target);
  if (l.anchor && !target.headings.has(decodeURIComponent(l.anchor))) {
    broken.push(`${path.relative(ROOT, l.page.src).replace(/\\/g, '/')} : ancre « #${l.anchor} » introuvable dans ${path.relative(ROOT, target.src).replace(/\\/g, '/')}`);
  }
}

// ---------------------------------------------------------------------------------------------
// 5. Navigation : groupes, titres, précédent / suivant
// ---------------------------------------------------------------------------------------------
const byOut = (o) => [...pages.values()].find((p) => p.out === o);
const rel = (p) => path.relative(DOCS, p.src).replace(/\\/g, '/');
const all = [...pages.values()];
const guide = [byOut('00-guide-utilisateur.html'), ...all.filter((p) => p.out.startsWith('guide/')).sort((a, b) => a.out.localeCompare(b.out))].filter(Boolean);
const conception = all.filter((p) => !p.virtual && /^\d\d-/.test(p.out) && p.out !== '00-guide-utilisateur.html').sort((a, b) => a.out.localeCompare(b.out));
// lot Z4 : le guide de l’auteur (docs/auteur/, lot Z3) n’entrait dans aucun groupe, donc ni dans le menu ni dans précédent / suivant
const auteur = all.filter((p) => p.out.startsWith('auteur/')).sort((a, b) => a.out.localeCompare(b.out));
// libellé court de l’accueil du guide de l’auteur (son titre entier, une phrase, encombrait le menu et les liens précédent / suivant)
for (const p of auteur) if (p.out === 'auteur/00-lisez-moi.html' && !p.label) p.label = '00 — Lisez-moi';
const todo = all.filter((p) => p.out.startsWith('todo/')).sort((a, b) => a.out.localeCompare(b.out));
const index = byOut('index.html');
const groups = [
  { name: 'Utiliser l’application', pages: guide },
  { name: 'Guide de l’auteur', pages: auteur },
  { name: 'Comprendre et concevoir', pages: conception },
  { name: 'Diagrammes générés', pages: generated },
  { name: 'Chantiers repoussés', pages: todo },
];
const sequence = [...guide, ...auteur, ...conception, ...generated, ...todo];
// Libellés courts du menu : ceux de l’index (docs/README.md : « 01 — Guide d’architecture »), sinon le titre de la page.
const shortLabels = new Map();
if (index) {
  for (const m of index.md.matchAll(/\[(\d\d — [^\]]+)\]\(([^)#]+\.md)\)/g)) {
    const target = pages.get(path.resolve(DOCS, m[2]));
    if (target) shortLabels.set(target, m[1]);
  }
}
const labelOf = (p) => (p.label || shortLabels.get(p) || p.title).replace(/^\s*(\d+[a-z]?)\s*[—–-]\s*/, '$1 · ');

// ---------------------------------------------------------------------------------------------
// 6. Gabarit de page
// ---------------------------------------------------------------------------------------------
const CSS = `
:root{--bg:#fff;--fg:#1d2433;--muted:#5a6478;--line:#dfe3ec;--soft:#f4f6fa;--accent:#2b5fd9;--accent-fg:#fff;--code-bg:#f1f3f8;--ok:#1f7a4d;--warn:#8a5a00;--side:#f7f8fb;--shadow:0 1px 3px rgba(20,30,60,.08)}
@media (prefers-color-scheme:dark){:root{--bg:#14171f;--fg:#e4e8f1;--muted:#9aa4b8;--line:#2a3042;--soft:#1b2030;--accent:#7aa2ff;--accent-fg:#0d1220;--code-bg:#1c2130;--ok:#6fd0a0;--warn:#e0b45a;--side:#181c27;--shadow:none}}
:root[data-theme=light]{--bg:#fff;--fg:#1d2433;--muted:#5a6478;--line:#dfe3ec;--soft:#f4f6fa;--accent:#2b5fd9;--accent-fg:#fff;--code-bg:#f1f3f8;--side:#f7f8fb}
:root[data-theme=dark]{--bg:#14171f;--fg:#e4e8f1;--muted:#9aa4b8;--line:#2a3042;--soft:#1b2030;--accent:#7aa2ff;--accent-fg:#0d1220;--code-bg:#1c2130;--side:#181c27}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:70px}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
header.top{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:12px;padding:10px 18px;background:var(--bg);border-bottom:1px solid var(--line)}
header.top .brand{font-weight:700;color:var(--fg)}header.top .spacer{flex:1}
header.top input{width:min(320px,40vw);padding:7px 11px;border:1px solid var(--line);border-radius:8px;background:var(--soft);color:var(--fg);font:inherit;font-size:14px}
button.icon{border:1px solid var(--line);background:var(--soft);color:var(--fg);border-radius:8px;padding:6px 10px;font:inherit;font-size:14px;cursor:pointer}
button#menu{display:none}
.layout{display:grid;grid-template-columns:280px minmax(0,1fr);max-width:1400px;margin:0 auto}
nav.side{position:sticky;top:57px;align-self:start;height:calc(100vh - 57px);overflow:auto;padding:16px 14px 40px;background:var(--side);border-right:1px solid var(--line);font-size:14px}
nav.side h4{margin:18px 8px 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
nav.side h4:first-child{margin-top:4px}
nav.side a{display:block;padding:5px 10px;border-radius:7px;color:var(--fg);line-height:1.35}
nav.side a:hover{background:var(--soft);text-decoration:none}
nav.side a[aria-current=page]{background:var(--accent);color:var(--accent-fg);font-weight:600}
main{padding:28px clamp(18px,4vw,56px) 80px;min-width:0}
article{max-width:880px}
article h1{font-size:2em;line-height:1.2;margin:.2em 0 .6em;letter-spacing:-.01em}
article h2{font-size:1.5em;margin:2em 0 .6em;padding-bottom:.25em;border-bottom:1px solid var(--line)}
article h3{font-size:1.2em;margin:1.6em 0 .5em}article h4{font-size:1.05em;margin:1.4em 0 .4em}
.anchor{margin-left:.4em;opacity:0;font-weight:400;color:var(--muted)}h2:hover .anchor,h3:hover .anchor,h4:hover .anchor{opacity:1;text-decoration:none}
article p,article ul,article ol{margin:.8em 0}article li{margin:.25em 0}
article blockquote{margin:1em 0;padding:.4em 1em;border-left:4px solid var(--accent);background:var(--soft);border-radius:0 8px 8px 0;color:var(--fg)}
article blockquote>:first-child{margin-top:.3em}article blockquote>:last-child{margin-bottom:.3em}
code{font:.88em ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;background:var(--code-bg);padding:.12em .38em;border-radius:5px}
.code{position:relative;margin:1em 0}
pre{margin:0;padding:14px 16px;background:var(--code-bg);border:1px solid var(--line);border-radius:10px;overflow:auto;line-height:1.5}
pre code{background:none;padding:0;font-size:.86em}
.copy{position:absolute;top:8px;right:8px;opacity:0;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:6px;font-size:12px;padding:3px 9px;cursor:pointer}
.code:hover .copy,.copy:focus{opacity:1}
pre.mermaid{background:var(--bg);text-align:center;border:1px solid var(--line)}
.table-wrap{overflow:auto;margin:1em 0;border:1px solid var(--line);border-radius:10px}
table{border-collapse:collapse;width:100%;font-size:.94em}
th,td{padding:8px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{background:var(--soft);font-weight:600}tr:last-child td{border-bottom:0}
td code,th code{white-space:nowrap}
a.figure{display:block;margin:1em 0}a.figure img{max-width:100%;height:auto;border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow)}
hr{border:0;border-top:1px solid var(--line);margin:2em 0}
.toc{margin:0 0 1.6em;padding:12px 16px;background:var(--soft);border:1px solid var(--line);border-radius:10px;font-size:14.5px}
.toc summary{cursor:pointer;font-weight:600}.toc ul{list-style:none;margin:.5em 0 0;padding-left:0}.toc ul ul{padding-left:1.1em}.toc li{margin:.2em 0}
.pager{display:flex;justify-content:space-between;gap:12px;margin-top:3em;padding-top:1.2em;border-top:1px solid var(--line);font-size:15px}
.pager a{display:block;padding:10px 14px;border:1px solid var(--line);border-radius:10px;max-width:48%}.pager a:hover{background:var(--soft);text-decoration:none}
.pager small{display:block;color:var(--muted)}.pager .next{margin-left:auto;text-align:right}
#results{position:absolute;top:50px;right:70px;width:min(460px,92vw);max-height:70vh;overflow:auto;background:var(--bg);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.2);display:none}
#results a{display:block;padding:8px 14px;border-bottom:1px solid var(--line);color:var(--fg);font-size:14px}#results a:hover,#results a.sel{background:var(--soft);text-decoration:none}
#results small{display:block;color:var(--muted)}#results p{margin:0;padding:10px 14px;color:var(--muted)}
footer.site{margin-top:3em;color:var(--muted);font-size:13px}
@media (max-width:900px){.layout{grid-template-columns:1fr}button#menu{display:inline-block}
nav.side{position:fixed;inset:57px 0 0 0;width:min(320px,86vw);z-index:15;transform:translateX(-100%);transition:transform .2s;box-shadow:4px 0 20px rgba(0,0,0,.25)}
body.open nav.side{transform:none}}
@media (max-width:600px){header.top{gap:8px;padding:8px 10px}header.top .brand{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 auto}header.top .spacer{display:none}header.top input{width:auto;flex:1 1 90px;min-width:90px}}
@media print{header.top,nav.side,.pager,.copy,.anchor,#results{display:none!important}.layout{display:block}main{padding:0}article{max-width:none}pre{white-space:pre-wrap}a{color:inherit}}
`;

const JS = `
(function(){
  var root=document.documentElement,saved=null;try{saved=localStorage.getItem('xrdocs-theme')}catch(e){}
  if(saved)root.setAttribute('data-theme',saved);
  function dark(){var t=root.getAttribute('data-theme');return t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches}
  document.getElementById('theme').onclick=function(){var n=dark()?'light':'dark';root.setAttribute('data-theme',n);try{localStorage.setItem('xrdocs-theme',n)}catch(e){};if(window.__mermaidRender)window.__mermaidRender()};
  document.getElementById('menu').onclick=function(){document.body.classList.toggle('open')};
  document.querySelectorAll('.copy').forEach(function(b){b.onclick=function(){var t=b.parentNode.querySelector('code').innerText;
    (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(function(){b.textContent='Copié ✓'},function(){var r=document.createRange();r.selectNodeContents(b.parentNode.querySelector('code'));var s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent='Sélectionné'});
    setTimeout(function(){b.textContent='Copier'},1600)}});
  var cur=document.querySelector('nav.side a[aria-current=page]');if(cur&&cur.scrollIntoView)cur.scrollIntoView({block:'center'});
  // Recherche dans les titres de toutes les pages (index chargé par search-index.js, sans réseau)
  var q=document.getElementById('q'),res=document.getElementById('results'),base=document.body.getAttribute('data-base'),sel=-1;
  function norm(s){return s.toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'')}
  function show(items){res.innerHTML='';if(!items){res.style.display='none';return}res.style.display='block';
    if(!items.length){res.innerHTML='<p>Aucun résultat.</p>';return}
    items.forEach(function(it){var a=document.createElement('a');a.href=base+it.u;var t=document.createElement('span');t.textContent=it.s||it.p;a.appendChild(t);if(it.s){var m=document.createElement('small');m.textContent=it.p;a.appendChild(m)}res.appendChild(a)});sel=-1}
  q.addEventListener('input',function(){var v=norm(q.value).trim();if(v.length<2||!window.XRDOCS_INDEX){show(null);return}
    var words=v.split(/\\s+/),out=[];
    window.XRDOCS_INDEX.forEach(function(e){var n=norm(e.s||e.p);if(words.every(function(w){return n.indexOf(w)>=0}))out.push(e)});
    show(out.slice(0,40))});
  q.addEventListener('keydown',function(ev){var l=res.querySelectorAll('a');if(ev.key==='Escape'){show(null);q.blur();return}
    if(ev.key==='ArrowDown'||ev.key==='ArrowUp'){ev.preventDefault();if(!l.length)return;sel=(sel+(ev.key==='ArrowDown'?1:-1)+l.length)%l.length;l.forEach(function(a,i){a.classList.toggle('sel',i===sel)});l[sel].scrollIntoView({block:'nearest'})}
    if(ev.key==='Enter'&&l.length){location.href=l[Math.max(sel,0)].href}});
  document.addEventListener('keydown',function(ev){if(ev.key==='/'&&document.activeElement!==q&&!/input|textarea/i.test(document.activeElement.tagName)){ev.preventDefault();q.focus()}});
  document.addEventListener('click',function(ev){if(!res.contains(ev.target)&&ev.target!==q)show(null)});
})();
`;

const MERMAID_JS = `
(function(){
  function cfg(){var d=document.documentElement.getAttribute('data-theme');var dark=d?d==='dark':matchMedia('(prefers-color-scheme: dark)').matches;return{startOnLoad:false,theme:dark?'dark':'default',securityLevel:'strict'}}
  var sources=[];document.querySelectorAll('pre.mermaid').forEach(function(e){sources.push(e.textContent)});
  window.__mermaidRender=function(){if(!window.mermaid)return;mermaid.initialize(cfg());
    document.querySelectorAll('pre.mermaid').forEach(function(e,i){e.removeAttribute('data-processed');e.textContent=sources[i]});
    mermaid.run({querySelector:'pre.mermaid'}).catch(function(err){console.warn('mermaid',err)})};
  window.addEventListener('load',window.__mermaidRender);
})();
`;

function navHtml(page) {
  const base = (to) => relOut(page.out, to);
  let h = `<a href="${base('index.html')}"${page.out === 'index.html' ? ' aria-current="page"' : ''}>Accueil · index</a>`;
  for (const g of groups) {
    if (!g.pages.length) continue;
    h += `<h4>${esc(g.name)}</h4>`;
    for (const p of g.pages) h += `<a href="${base(p.out)}"${p === page ? ' aria-current="page"' : ''}>${esc(labelOf(p))}</a>`;
  }
  return h;
}

function tocHtml(page) {
  if (page.toc.length < 4) return '';
  if (/<(p|strong|h[2-4])[^>]*>s*(<strong>)?s*(Sommaire|Table des mati)/i.test(page.html)) return ''; // le document a déjà son propre sommaire
  let h = '<details class="toc"><summary>Sur cette page</summary><ul>';
  let open = false;
  for (const t of page.toc) {
    if (t.depth === 3 && !open) { h += '<ul>'; open = true; }
    if (t.depth === 2 && open) { h += '</ul>'; open = false; }
    h += `<li><a href="#${esc(t.id)}">${esc(t.text)}</a></li>`;
  }
  if (open) h += '</ul>';
  return h + '</ul></details>';
}

function pagerHtml(page) {
  const i = sequence.indexOf(page);
  if (i < 0) return '';
  const prev = sequence[i - 1], next = sequence[i + 1];
  const link = (p, cls, lab) => p ? `<a class="${cls}" href="${relOut(page.out, p.out)}"><small>${lab}</small>${esc(labelOf(p))}</a>` : '';
  return `<div class="pager">${link(prev, 'prev', '← Précédent')}${link(next, 'next', 'Suivant →')}</div>`;
}

function render(page) {
  const baseUp = path.posix.relative(path.posix.dirname(page.out), '.') || '.';
  const dataBase = baseUp === '.' ? '' : baseUp + '/';
  const assetBase = dataBase + 'assets/';
  const title = page === index ? 'XR Multi — documentation' : `${labelOf(page)} — XR Multi`;
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="${assetBase}docs.css">
</head>
<body data-base="${dataBase}">
<header class="top">
  <button class="icon" id="menu" type="button" aria-label="Ouvrir le menu">☰</button>
  <a class="brand" href="${dataBase}index.html">XR Multi · documentation</a>
  <span class="spacer"></span>
  <input id="q" type="search" placeholder="Rechercher un titre  ( / )" aria-label="Rechercher dans la documentation" autocomplete="off">
  <button class="icon" id="theme" type="button" title="Basculer clair / sombre" aria-label="Basculer clair / sombre">◐</button>
  <div id="results"></div>
</header>
<div class="layout">
<nav class="side" aria-label="Plan de la documentation">${navHtml(page)}</nav>
<main><article>
${page.html.replace(/(<\/h1>\n)/, `$1${tocHtml(page)}`)}
${pagerHtml(page)}
<footer class="site">${page.virtual ? `Généré par <code>tools/diagrams.mjs</code> depuis <code>${esc(page.virtual.from)}</code> — rien n’est versionné : la source reste le modèle.` : `Source : <code>${esc(page.src.startsWith(DOCS) ? 'docs/' + rel(page) : 'todo/' + path.relative(TODO, page.src).replace(/\\/g, '/'))}</code> — page générée par <code>npm run docs</code>.`}</footer>
</article></main>
</div>
<script src="${assetBase}search-index.js"></script>
<script src="${assetBase}docs.js"></script>${page.hasMermaid ? `
<script src="${assetBase}mermaid.min.js"></script>
<script src="${assetBase}mermaid-init.js"></script>` : ''}
</body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------
// 7. Écriture de la sortie
// ---------------------------------------------------------------------------------------------
if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
const write = (rel, content) => { const f = path.join(OUT, rel); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, content); };

for (const page of pages.values()) write(page.out, render(page));
for (const [src, out] of assets) { const f = path.join(OUT, out); mkdirSync(path.dirname(f), { recursive: true }); copyFileSync(src, f); }

write('assets/docs.css', CSS.trim() + '\n');
write('assets/docs.js', JS.trim() + '\n');
write('assets/mermaid-init.js', MERMAID_JS.trim() + '\n');

const entries = [];
for (const page of pages.values()) {
  entries.push({ p: labelOf(page), u: page.out, s: '' });
  for (const s of page.sections) entries.push({ p: labelOf(page), u: `${page.out}#${s.id}`, s: s.text });
}
write('assets/search-index.js', 'window.XRDOCS_INDEX=' + JSON.stringify(entries.map((e) => ({ p: e.p, u: e.u, s: e.s }))) + ';\n');

let mermaidCopied = false;
const mermaidSrc = path.join(ROOT, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
const usesMermaid = [...pages.values()].some((p) => p.hasMermaid);
if (usesMermaid) {
  if (existsSync(mermaidSrc)) { mkdirSync(path.join(OUT, 'assets'), { recursive: true }); copyFileSync(mermaidSrc, path.join(OUT, 'assets', 'mermaid.min.js')); mermaidCopied = true; }
  else warnings.push('le paquet « mermaid » est absent (npm install) : les diagrammes s’afficheront sous forme de texte');
}

// ---------------------------------------------------------------------------------------------
// 8. Bilan
// ---------------------------------------------------------------------------------------------
const nMermaid = [...pages.values()].reduce((n, p) => n + (p.md.match(/^```mermaid/gm) || []).length, 0);
warnings.push(...generatedWarnings);
log(`Documentation HTML : ${pages.size} pages (dont ${generated.length} de diagrammes générés), ${assets.size} fichiers joints, ${nMermaid} diagrammes${usesMermaid && !mermaidCopied ? ' (SANS bibliothèque)' : ''}, ${internalLinks.length} liens internes vérifiés.`);
log(`Sortie : ${OUT}`);
for (const w of warnings) console.warn('  avertissement : ' + w);
for (const b of broken) console.error('  ERREUR : ' + b);
if (broken.length) { console.error(`${broken.length} ancre(s) cassée(s).`); process.exit(1); }
log(`Ouvrir : ${pathToFileURL(path.join(OUT, 'index.html')).href}`);
