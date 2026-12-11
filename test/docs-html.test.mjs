// Test de la documentation HTML (tools/build-docs.mjs) : on la génère dans un dossier temporaire et on vérifie
// qu’elle est complète et que ses liens tiennent. Sans réseau ni serveur.
//   - une page HTML par document Markdown (docs/ et todo/), index.html = docs/README.md ;
//   - aucun lien vers un .md de docs/ n’est resté tel quel ; chaque lien relatif et chaque image pointent vers un fichier existant ;
//   - les diagrammes (blocs mermaid) sont tous présents, avec la bibliothèque jointe ; la recherche et la feuille de style existent ;
//   - le contenu des documents est échappé (pas de balise <script> venue d’un texte de documentation).
// Usage : node test/docs-html.test.mjs
import { readFileSync, readdirSync, existsSync, statSync, rmSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

const OUT = mkdtempSync(path.join(tmpdir(), 'xr-docs-html-'));
try {
  console.log('1. Génération');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/build-docs.mjs'), '--out', OUT, '--quiet'], { encoding: 'utf8' });
  check(r.status === 0, 'tools/build-docs.mjs réussit (aucune ancre cassée)', (r.stderr || r.stdout).slice(0, 400));
  check(!/avertissement/.test(r.stderr || ''), 'aucun avertissement (lien vers un fichier introuvable, bibliothèque absente)', r.stderr);

  console.log('\n2. Pages');
  const mdDocs = walk(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md'));
  const mdTodo = existsSync(path.join(ROOT, 'todo')) ? walk(path.join(ROOT, 'todo')).filter((f) => f.endsWith('.md')) : [];
  const htmlPages = walk(OUT).filter((f) => f.endsWith('.html'));
  check(htmlPages.length === mdDocs.length + mdTodo.length, `une page HTML par document Markdown (${mdDocs.length + mdTodo.length})`, `${htmlPages.length} pages`);
  check(existsSync(path.join(OUT, 'index.html')), 'index.html existe (issu de docs/README.md)');
  check(existsSync(path.join(OUT, '00-guide-utilisateur.html')) && existsSync(path.join(OUT, 'guide/02-demarrer.html')), 'le guide d’utilisation et ses chapitres sont générés');
  check(existsSync(path.join(OUT, 'todo/TODO.html')), 'le TODO est généré (todo/TODO.html)');
  for (const a of ['assets/docs.css', 'assets/docs.js', 'assets/search-index.js', 'assets/mermaid-init.js', 'assets/mermaid.min.js']) {
    check(existsSync(path.join(OUT, a)), `${a} est joint (la documentation fonctionne hors ligne)`);
  }

  console.log('\n3. Liens, images et diagrammes');
  const bad = [];
  let nLinks = 0, mdLeft = 0;
  for (const f of htmlPages) {
    const html = readFileSync(f, 'utf8');
    for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const u = m[1];
      if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u)) continue;
      nLinks++;
      const file = decodeURIComponent(u.split('#')[0]);
      const target = path.resolve(path.dirname(f), file);
      if (/\.md$/.test(file) && target.startsWith(OUT)) mdLeft++;
      if (!existsSync(target)) bad.push(`${path.relative(OUT, f)} → ${u}`);
    }
  }
  check(nLinks > 500, `${nLinks} liens et images relatifs examinés`);
  check(bad.length === 0, 'chaque lien et chaque image pointent vers un fichier existant', bad.slice(0, 5).join(' ; '));
  check(mdLeft === 0, 'aucun lien vers un .md de la documentation n’est resté tel quel', String(mdLeft));
  const nMermaidMd = [...mdDocs, ...mdTodo].reduce((n, f) => n + (readFileSync(f, 'utf8').match(/^```mermaid/gm) || []).length, 0);
  const nMermaidHtml = htmlPages.reduce((n, f) => n + (readFileSync(f, 'utf8').match(/<pre class="mermaid">/g) || []).length, 0);
  check(nMermaidMd > 0 && nMermaidMd === nMermaidHtml, `les ${nMermaidMd} diagrammes mermaid sont tous présents dans le HTML`, `${nMermaidHtml}`);

  console.log('\n4. Sûreté du contenu');
  const withScript = htmlPages.filter((f) => (readFileSync(f, 'utf8').match(/<script/g) || []).length > 4);
  check(withScript.length === 0, 'aucune balise <script> supplémentaire (le contenu des documents est échappé)', withScript.map((f) => path.relative(OUT, f)).join(', '));
  const nav = readFileSync(path.join(OUT, 'index.html'), 'utf8');
  check(/Rechercher un titre/.test(nav) && /aria-label="Plan de la documentation"/.test(nav), 'la page d’accueil a la recherche et le plan de navigation');
} finally {
  rmSync(OUT, { recursive: true, force: true });
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
