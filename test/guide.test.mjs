// Test du GUIDE D’UTILISATION (lot Z) : sans réseau ni serveur, on vérifie que le guide ne ment pas sur ce qui existe dans le dépôt.
//   1. la structure : docs/00-guide-utilisateur.md, docs/guide/*.md, docs/README.md ;
//   2. chaque « npm run <script> » cité existe dans package.json (et `npm test` enchaîne ce test) ;
//   3. chaque chemin de fichier cité (entre apostrophes inverses, ou dans une commande PowerShell) existe ;
//   4. chaque lien relatif entre documents (et son ancre) et chaque image référencée existent ; les images sont des PNG légers ;
//   5. docs/README.md liste tous les fichiers de docs/ ; le README racine pointe vers le guide en tête de fichier ;
//   6. les extraits JSON repérés par un marqueur « <!-- verifie: domaine --> » ou « <!-- verifie: scene --> » sont valides
//      (validateDomain / validateScene) ET identiques aux fichiers d’exemple livrés ; les exemples de docs/guide/exemples/ sont valides ;
//   7. le simulateur de participants du guide est un programme syntaxiquement correct.
//   8. (lot D) les scripts d’appareil et les empreintes citées ;
//   10. (lot Z3) le guide de l’auteur (docs/auteur/) : six pages, extraits JSON identiques à l’exemple « atelier-securite » qu’ils citent, exemple valide, scripts, renvois ;
//   9. (lot Z2) le chapitre 7f et son exemple : « serre-complete » = la réponse 3 de la génération assistée + trois ajouts, domaine et scène valides, script du scénario ;
//      la référence rapide cite TOUS les scripts de package.json, le nombre de suites cité est le vrai, le chapitre 10 consolide les défauts connus.
// Usage : node test/guide.test.mjs
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDomain, validateScene } from '../public/js/metamodel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
// Fins de ligne ramenées à LF : sous Windows (core.autocrlf), un extrait de dépôt peut être en CRLF.
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

const GUIDE_DIR = path.join(ROOT, 'docs', 'guide');
const chapters = existsSync(GUIDE_DIR) ? readdirSync(GUIDE_DIR).filter((f) => f.endsWith('.md')).sort() : [];
const AUTEUR_DIR = path.join(ROOT, 'docs', 'auteur');
const auteur = existsSync(AUTEUR_DIR) ? readdirSync(AUTEUR_DIR).filter((f) => f.endsWith('.md')).sort() : [];   // lot Z3 : le guide de l’auteur (non informaticien)
const files = [path.join(ROOT, 'docs', '00-guide-utilisateur.md'), path.join(ROOT, 'docs', 'README.md'), ...chapters.map((f) => path.join(GUIDE_DIR, f)), ...auteur.map((f) => path.join(AUTEUR_DIR, f))];

/** Texte sans les blocs de code (``` … ```) : sert à repérer les liens et les extraits en ligne. */
const stripFences = (s) => s.replace(/```[\s\S]*?```/g, '');
/** Blocs de code { lang, body } d’un document. */
const fences = (s) => [...s.matchAll(/```([\w-]*)\n([\s\S]*?)```/g)].map((m) => ({ lang: m[1], body: m[2] }));
/** Ancre GitHub d’un titre. */
const slug = (h) => h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const anchorsOf = (file) => new Set([...read(file).matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((m) => slug(m[1].replace(/[`*]/g, ''))));

section('1. Structure du guide');
const EXPECTED = ['01-vue-d-ensemble.md', '02-demarrer.md', '03-jouer.md', '04-administrer-la-scene.md', '05-environnements-domaines.md', '06-roles-droits-appareils.md',
  '07a-experience-recherche-de-cibles.md', '07b-humains-et-agents.md', '07c-environnement-reproductible.md', '07d-tester-un-domaine.md', '07e-importer-une-scene-fbx.md', '07f-de-la-description-a-l-analyse.md',
  '08-reference-rapide.md', '09-depannage.md', '10-limites-et-suite.md'];
check(EXPECTED.every((f) => chapters.includes(f)) && chapters.length === EXPECTED.length, `les ${EXPECTED.length} chapitres sont là, numérotés, ni plus ni moins`, JSON.stringify(chapters));
check(existsSync(files[0]) && existsSync(files[1]), 'docs/00-guide-utilisateur.md et docs/README.md existent');
const guide00 = read(files[0]);
check(EXPECTED.every((f) => guide00.includes(`guide/${f}`)) && /table des matières/i.test(guide00), 'le point d’entrée a une table des matières qui renvoie à chaque chapitre');
check(chapters.every((f) => /^# /m.test(read(path.join(GUIDE_DIR, f)))) , 'chaque chapitre a un titre de premier niveau');
check(/non vérifié/i.test(read(path.join(GUIDE_DIR, '10-limites-et-suite.md'))) && /Problèmes rencontrés en écrivant ce guide/.test(read(path.join(GUIDE_DIR, '10-limites-et-suite.md'))), 'le chapitre 10 dit ce qui n’est pas vérifié et liste les « Problèmes rencontrés en écrivant ce guide »');

section('2. Les commandes « npm run … » citées existent');
const pkg = JSON.parse(read(path.join(ROOT, 'package.json')));
const cited = new Map();
for (const f of files) for (const m of read(f).matchAll(/npm run ([a-z][\w:-]*)/g)) { if (!cited.has(m[1])) cited.set(m[1], []); cited.get(m[1]).push(path.basename(f)); }
const missing = [...cited.keys()].filter((s) => !(s in pkg.scripts));
check(cited.size >= 10 && missing.length === 0, `${cited.size} scripts cités, tous présents dans package.json`, `absents : ${missing.join(', ')}`);
check(pkg.scripts['test:guide'] === 'node test/guide.test.mjs' && /node test\/guide\.test\.mjs/.test(pkg.scripts.test), 'npm test enchaîne test/guide.test.mjs (script test:guide)');
const bareScripts = new Set(['start', 'test', 'install']);
check(files.every((f) => [...read(f).matchAll(/npm (start|test|install)\b/g)].every((m) => bareScripts.has(m[1]))), '« npm start / test / install » sont bien des commandes npm standard');

section('3. Les chemins de fichiers cités existent');
const ROOT_DIRS = '(?:docs|domains|test|tools|server|public|todo)';
const pathRe = new RegExp(`^${ROOT_DIRS}/[^\\s<>*…{}$|]*$`);
const checkedPaths = new Set(), badPaths = [];
for (const f of files) {
  const text = read(f);
  for (const m of stripFences(text).matchAll(/`([^`\n]+)`/g)) {
    const t = m[1].trim();
    if (!(pathRe.test(t) || t === 'README.md' || t === 'package.json')) continue;
    checkedPaths.add(t);
    // un identifiant de domaine de la bibliothèque (« domains/monde-agents ») désigne le couple <id>.xrm.json / <id>.xrs.json
    const exists = existsSync(path.join(ROOT, t)) || (existsSync(path.join(ROOT, `${t}.xrm.json`)) && existsSync(path.join(ROOT, `${t}.xrs.json`)));
    if (!exists) badPaths.push(`${path.basename(f)} : ${t}`);
  }
  for (const b of fences(text).filter((x) => /^(powershell|sh|bash)$/.test(x.lang))) {
    for (const m of b.body.matchAll(new RegExp(`(?:^|[\\s"'=])(${ROOT_DIRS}/[\\w./-]+\\.[A-Za-z0-9]+)`, 'g'))) { checkedPaths.add(m[1]); if (!existsSync(path.join(ROOT, m[1]))) badPaths.push(`${path.basename(f)} (commande) : ${m[1]}`); }
  }
}
check(checkedPaths.size >= 20 && badPaths.length === 0, `${checkedPaths.size} chemins distincts cités, tous existent`, badPaths.join(' ; '));
const requiredFiles = ['test/fixtures/scene-exemple.fbx', 'domains/monde-initial.xrm.json', 'domains/monde-agents.xrm.json', 'domains/anneaux-genere.xrm.json', 'docs/guide/exemples/simuler-participants.mjs',
  'docs/guide/exemples/labo.xrm.json', 'docs/guide/exemples/labo.xrs.json', 'docs/guide/exemples/labo-casque.xrm.json', 'docs/guide/exemples/labo-casque.xrs.json', 'docs/guide/exemples/empreinte-agents.mjs', 'docs/guide/exemples/comparer-appareils.mjs', 'docs/guide/exemples/labo-visite.xrm.json', 'docs/guide/exemples/labo-visite.xrs.json', 'docs/guide/exemples/paillasse.fbx', 'docs/guide/exemples/scenario-serre.mjs', 'docs/guide/exemples/serre-complete.xrm.json', 'docs/guide/exemples/serre-complete.xrs.json', 'todo/TODO.md'];
check(requiredFiles.every((p) => existsSync(path.join(ROOT, p))), 'les fichiers d’exemple du guide sont livrés', requiredFiles.filter((p) => !existsSync(path.join(ROOT, p))).join(', '));

section('4. Liens relatifs, ancres et images');
let nLinks = 0, nImages = 0;
const badLinks = [], referencedImages = new Set();
for (const f of files) {
  for (const m of stripFences(read(f)).matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g)) {
    const [, bang, , target] = m;
    if (/^(https?:|mailto:)/.test(target)) continue;
    const [file, frag] = target.split('#');
    const dest = file === '' ? f : path.resolve(path.dirname(f), file);
    if (bang) nImages++; else nLinks++;
    if (!existsSync(dest)) { badLinks.push(`${path.basename(f)} → ${target} (fichier absent)`); continue; }
    if (bang) referencedImages.add(dest);
    if (frag && statSync(dest).isFile() && dest.endsWith('.md') && !anchorsOf(dest).has(frag)) badLinks.push(`${path.basename(f)} → ${target} (ancre absente)`);
  }
}
check(nLinks >= 40 && badLinks.length === 0, `${nLinks} liens relatifs, tous résolus (fichier et ancre)`, badLinks.slice(0, 6).join(' ; '));
const IMG_DIR = path.join(ROOT, 'docs', 'img');
const pngs = existsSync(IMG_DIR) ? readdirSync(IMG_DIR).filter((f) => f.endsWith('.png')) : [];
check(nImages >= 6 && pngs.length >= 6 && pngs.length <= 16, `${nImages} images référencées, ${pngs.length} fichiers PNG (6 à 16 attendus)`, `${pngs.length} fichiers`);
check(pngs.every((p) => referencedImages.has(path.join(IMG_DIR, p))), 'chaque capture de docs/img/ est utilisée par le guide', pngs.filter((p) => !referencedImages.has(path.join(IMG_DIR, p))).join(', '));
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const heavy = pngs.filter((p) => statSync(path.join(IMG_DIR, p)).size > 150 * 1024), notPng = pngs.filter((p) => !readFileSync(path.join(IMG_DIR, p)).subarray(0, 8).equals(PNG_SIG));
check(heavy.length === 0 && notPng.length === 0, 'les captures sont de vrais PNG de moins de 150 Ko', `lourdes : ${heavy.join(', ')} ; pas PNG : ${notPng.join(', ')}`);

section('5. Index de la documentation et README racine');
const index = read(path.join(ROOT, 'docs', 'README.md'));
const allDocs = readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md') && f !== 'README.md');
const notIndexed = [...allDocs.map((f) => f), ...chapters.map((f) => `guide/${f}`), ...auteur.map((f) => `auteur/${f}`)].filter((f) => !index.includes(`(${f})`));
check(allDocs.length >= 18 && notIndexed.length === 0, `docs/README.md liste les ${allDocs.length} documents de docs/ et les ${chapters.length} chapitres`, notIndexed.join(', '));
check(allDocs.filter((f) => /^\d\d-/.test(f)).map((f) => f.slice(0, 2)).join() === Array.from({ length: 19 }, (_, i) => String(i).padStart(2, '0')).join(), 'les documents 00 à 18 sont tous présents');
const rootReadme = read(path.join(ROOT, 'README.md'));
check(rootReadme.split('\n').slice(0, 14).join('\n').includes('docs/00-guide-utilisateur.md'), 'le README racine renvoie vers le guide dans ses premières lignes');

section('6. Extraits JSON de domaine et de scène : valides, et identiques aux exemples livrés');
let nSnippets = 0;
for (const f of files) {
  const text = read(f);
  const markers = [...text.matchAll(/<!-- verifie: (\w+) -->\s*\n```(\w*)\n([\s\S]*?)```/g)];
  const all = [...text.matchAll(/<!-- verifie: (\w+) -->/g)];
  if (all.length) check(markers.length === all.length, `${path.basename(f)} : chaque marqueur « verifie » est suivi d’un bloc de code`, `${all.length} marqueurs, ${markers.length} blocs`);
  let lastDomain = null;
  for (const [, kind, , body] of markers) {
    nSnippets++;
    let json = null;
    try { json = JSON.parse(body); } catch (e) { check(false, `${path.basename(f)} : extrait « ${kind} » est du JSON`, e.message); continue; }
    if (kind === 'domaine') {
      const r = validateDomain(json);
      lastDomain = r.domain;
      check(r.ok && r.errors.length === 0, `${path.basename(f)} : l’extrait de domaine « ${json.id} » passe validateDomain (${r.warnings.length} avertissement(s))`, JSON.stringify(r.errors.slice(0, 3)));
      const file = path.join(ROOT, 'docs/guide/exemples', `${json.id}.xrm.json`);
      check(existsSync(file) && JSON.stringify(JSON.parse(read(file))) === JSON.stringify(json), `   … et il est identique à ${rel(file)} (l’exemple exécuté est celui qui est montré)`);
    } else if (kind === 'scene') {
      const r = validateScene(json, lastDomain);
      check(r.ok && r.errors.length === 0 && lastDomain, `${path.basename(f)} : l’extrait de scène « ${json.name} » passe validateScene contre le domaine qui précède (${r.warnings.length} avertissement(s))`, JSON.stringify(r.errors.slice(0, 3)));
      const file = path.join(ROOT, 'docs/guide/exemples', `${json.domain}.xrs.json`);
      check(existsSync(file) && JSON.stringify(JSON.parse(read(file))) === JSON.stringify(json), `   … et elle est identique à ${rel(file)}`);
    } else check(false, `${path.basename(f)} : type de marqueur inconnu « ${kind} »`);
  }
}
check(nSnippets >= 2, `${nSnippets} extraits vérifiés au total`);
for (const name of ['labo', 'labo-visite', 'labo-casque']) {
  const d = validateDomain(JSON.parse(read(path.join(ROOT, 'docs/guide/exemples', `${name}.xrm.json`))));
  const s = validateScene(JSON.parse(read(path.join(ROOT, 'docs/guide/exemples', `${name}.xrs.json`))), d.domain);
  check(d.ok && s.ok && s.errors.length === 0, `exemple livré « ${name} » : domaine et scène valides`, JSON.stringify([...d.errors, ...s.errors].slice(0, 3)));
}
const visite = JSON.parse(read(path.join(ROOT, 'docs/guide/exemples/labo-visite.xrm.json')));
check(JSON.stringify(visite.organisation.roles[0].allowedActions) === JSON.stringify(['hover', 'point', 'setColor', 'rename']) && !visite.organisation.roles[0].allowedActions.includes('select'), 'labo-visite : le rôle Participant n’a pas « select » (c’est l’exemple de restriction du chapitre 6)');
const fbx = readFileSync(path.join(ROOT, 'docs/guide/exemples/paillasse.fbx'), 'latin1');
check(/Model::LentilleC__class=Lentille__temperature=31__regle=oui/.test(fbx) && /Model::MiroirD__class=Miroir__temperature=18/.test(fbx), 'paillasse.fbx porte bien les noms « class= » du chapitre 7e');

section('7. Le simulateur de participants du guide');
const syn = spawnSync(process.execPath, ['--check', path.join(ROOT, 'docs/guide/exemples/simuler-participants.mjs')], { encoding: 'utf8' });
check(syn.status === 0, 'docs/guide/exemples/simuler-participants.mjs est syntaxiquement correct (node --check)', syn.stderr);
const simSrc = read(path.join(ROOT, 'docs/guide/exemples/simuler-participants.mjs'));
check(/ce ne sont pas des personnes/i.test(simSrc) && /PAS des personnes/.test(simSrc), 'le simulateur dit clairement que ses participants ne sont pas des personnes');

section('8. Lot D : les scripts du guide et les empreintes citées');
for (const f of ['empreinte-agents.mjs', 'comparer-appareils.mjs']) {
  const s = spawnSync(process.execPath, ['--check', path.join(ROOT, 'docs/guide/exemples', f)], { encoding: 'utf8' });
  check(s.status === 0 && /pas des personnes|PAS des personnes/i.test(read(path.join(ROOT, 'docs/guide/exemples', f))), `docs/guide/exemples/${f} : syntaxe correcte, et il dit que ses participants ne sont pas des personnes`, s.stderr);
}
const ch6 = read(path.join(GUIDE_DIR, '06-roles-droits-appareils.md'));
const unit = read(path.join(ROOT, 'test', 'procedure-device.test.mjs'));
check(['26fcf322', '615ff158'].every((h) => ch6.includes(h) && unit.includes(h)), 'les deux empreintes citées au chapitre 6 (§ 8) sont celles que vérifie test/procedure-device.test.mjs');
check(/exemples\/labo-casque/.test(ch6) && /comparer-appareils\.mjs/.test(ch6) && /empreinte-agents\.mjs/.test(ch6) && /pas des personnes/i.test(ch6), 'le chapitre 6 présente labo-casque, les deux scripts, et rappelle que les participants ne sont pas des personnes');

section('9. Lot Z2 : le scénario de bout en bout (chapitre 7f) et la cohérence d’ensemble');
const ch7f = read(path.join(GUIDE_DIR, '07f-de-la-description-a-l-analyse.md'));
{
  // « serre-complete » = la réponse 3 de la génération assistée, plus trois ajouts annoncés au chapitre
  const { checkResponse } = await import('../tools/llm-lib.mjs');
  const rep = checkResponse(read(path.join(ROOT, 'docs/guide/exemples/generation/04-serre-agents/reponse-3.txt')), { bench: false });
  check(rep.ok && rep.domain && rep.scene, 'la réponse 3 de docs/guide/exemples/generation/04-serre-agents est valide (celle dont le chapitre 7f part)', JSON.stringify(rep.errors?.slice(0, 2)));
  const m = JSON.parse(read(path.join(ROOT, 'docs/guide/exemples/serre-complete.xrm.json'))), s = JSON.parse(read(path.join(ROOT, 'docs/guide/exemples/serre-complete.xrs.json')));
  const v = validateDomain(m), vs = validateScene(s, v.domain);
  check(v.ok && v.errors.length === 0 && vs.ok && vs.errors.length === 0, 'exemple livré « serre-complete » : domaine et scène valides', JSON.stringify([...v.errors, ...vs.errors].slice(0, 3)));
  const proc = m.organisation.procedures[0], agent = m.agents[0];
  check(proc.enforceSteps === true && proc.timeLimitSec > 0 && m.devices.length === 2 && agent.simulates === 'computer', 'serre-complete : procédure imposée avec délai, deux classes d’appareil, agent qui simule un ordinateur');
  const sort = (x) => (Array.isArray(x) ? x.map(sort) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])])) : x);
  const back = JSON.parse(JSON.stringify(m));
  delete back.organisation.procedures[0].enforceSteps; delete back.organisation.procedures[0].timeLimitSec; delete back.devices; delete back.agents[0].simulates;
  back.id = rep.domain.id; back.name = rep.domain.name; back.description = rep.domain.description;
  const sc = JSON.parse(JSON.stringify(s)); sc.domain = rep.scene.domain; sc.name = rep.scene.name;
  check(JSON.stringify(sort(back)) === JSON.stringify(sort(rep.domain)) && JSON.stringify(sort(sc)) === JSON.stringify(sort(rep.scene)), 'serre-complete = la réponse 3 + exactement ces trois ajouts (nom, identifiant et description mis à part), comme le dit le chapitre 7f');
  const sy = spawnSync(process.execPath, ['--check', path.join(ROOT, 'docs/guide/exemples/scenario-serre.mjs')], { encoding: 'utf8' });
  check(sy.status === 0 && /PAS des personnes/.test(read(path.join(ROOT, 'docs/guide/exemples/scenario-serre.mjs'))), 'scenario-serre.mjs : syntaxe correcte, et il dit que ses participants ne sont pas des personnes', sy.stderr);
  check(/8ecbc0c6/.test(ch7f) && /aucun modèle de langage n’a été interrogé/i.test(ch7f) && /ne sont pas des personnes/i.test(ch7f) && /aucun casque réel/i.test(ch7f), 'le chapitre 7f cite l’empreinte rejouée et dit : pas de vrai modèle de langage, pas de personnes, pas de casque réel');
}
{
  // la référence rapide cite chaque script de package.json, et le vrai nombre de suites
  const ch8 = read(path.join(GUIDE_DIR, '08-reference-rapide.md'));
  const unlisted = Object.keys(pkg.scripts).filter((k) => !['start', 'test'].includes(k) && !new RegExp(`npm run ${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w:-])|test:${k.replace(/^test:/, '')}`).test(ch8) && !ch8.includes(`\`${k}\``));
  check(unlisted.length === 0, 'la référence rapide (chapitre 8) cite chaque script de package.json', unlisted.join(', '));
  const nSuites = pkg.scripts.test.split('&&').length;
  check(new RegExp(`\\*\\*${nSuites} suites\\*\\*`).test(ch8) && rootReadme.includes(`**${nSuites} suites**`), `le nombre de suites cité (chapitre 8, README racine) est le vrai : ${nSuites}`);
  check(['m2-schema', 'llm-prompt', 'llm-check', 'llm-eval', 'docs'].every((c) => ch8.includes(`npm run ${c}`)), 'la référence rapide cite m2-schema, llm-prompt, llm-check, llm-eval et docs');
  const ch9 = read(path.join(GUIDE_DIR, '09-depannage.md'));
  check(['device', 'capability', 'constraint', 'procedure'].every((c) => ch9.includes(`cause: "${c}"`)) && /DOMAIN_RESET/.test(ch9) && /état initial viole une contrainte imposée/.test(ch9), 'le dépannage explique les quatre causes de refus, le démarrage refusé par une contrainte et DOMAIN_RESET');
  const ch10 = read(path.join(GUIDE_DIR, '10-limites-et-suite.md'));
  check(/Défauts et limites connus, non corrigés/.test(ch10) && /Texte périmé dans l’analyse du monitoring/.test(ch10) && /\|\s*13\s*\|/.test(ch10), 'le chapitre 10 consolide les défauts connus non corrigés (tous lots)');
  const todo = read(path.join(ROOT, 'todo/TODO.md'));
  check(/\| Z2 \|/.test(todo) && /liste consolidée au lot Z2/.test(todo), 'todo/TODO.md : le lot Z2 est au tableau et la liste « non vérifié » est consolidée');
  const labels = ['00-guide-utilisateur.md'].concat(chapters.map((f) => `guide/${f}`));
  check(read(path.join(ROOT, 'docs/README.md')).includes('(guide/07f-de-la-description-a-l-analyse.md)') && labels.every((f) => f === '00-guide-utilisateur.md' || guide00.includes(f)), 'docs/README.md et la table des matières du guide listent le chapitre 7f');
}

section('10. Lot Z3 : le guide de l’auteur (docs/auteur/)');
{
  const EXP = ['00-lisez-moi.md', '01-poser-les-objets.md', '02-comportements-simples.md', '03-roles-et-droits.md', '04-evaluer.md', '05-verifier-essayer-lancer.md'];
  check(JSON.stringify(auteur) === JSON.stringify(EXP), 'le guide de l’auteur a ses six pages, numérotées', JSON.stringify(auteur));
  const ex = (n) => path.join(ROOT, 'docs/auteur/exemples', n);
  const m = JSON.parse(read(ex('atelier-securite.xrm.json'))), s = JSON.parse(read(ex('atelier-securite.xrs.json')));
  const v = validateDomain(m), vs = validateScene(s, v.domain);
  check(v.ok && v.errors.length === 0 && vs.ok && vs.errors.length === 0, 'exemple « atelier-securite » : domaine et scène valides', JSON.stringify([...v.errors, ...vs.errors].slice(0, 3)));
  // chaque extrait JSON du guide est un morceau EXACT de l’exemple (formatage mis à part)
  const sort = (x) => (Array.isArray(x) ? x.map(sort) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])])) : x);
  const pieces = (doc) => { const set = new Set(); (function walk(x) { if (x && typeof x === 'object') { set.add(JSON.stringify(sort(x))); for (const k of Object.keys(x)) walk(x[k]); } })(doc); return set; };
  const sets = { xrm: pieces(m), xrs: pieces(s) };
  let nExtraits = 0; const bad = [];
  for (const f of auteur) {
    const text = read(path.join(AUTEUR_DIR, f));
    const all = [...text.matchAll(/<!-- extrait: atelier-securite\.(xrm|xrs) -->/g)];
    const blocks = [...text.matchAll(/<!-- extrait: atelier-securite\.(xrm|xrs) -->\s*\n```json\n([\s\S]*?)```/g)];
    if (all.length !== blocks.length) bad.push(`${f} : marqueur sans bloc JSON`);
    for (const [, kind, body] of blocks) { nExtraits++; try { if (!sets[kind].has(JSON.stringify(sort(JSON.parse(body))))) bad.push(`${f} : un extrait ${kind} n’est pas dans l’exemple`); } catch (e) { bad.push(`${f} : JSON illisible (${e.message})`); } }
  }
  check(nExtraits >= 10 && bad.length === 0, `${nExtraits} extraits JSON du guide de l’auteur, tous identiques à des morceaux de l’exemple `, bad.join(' ; '));
  const sy = ['essai-atelier.mjs'].map((n) => spawnSync(process.execPath, ['--check', ex(n)], { encoding: 'utf8' }));
  check(sy.every((x) => x.status === 0) && /PAS des personnes/.test(read(ex('essai-atelier.mjs'))), 'essai-atelier.mjs : syntaxe correcte, et il dit que ses participants ne sont pas des personnes', sy.map((x) => x.stderr).join(''));
  check(existsSync(ex('atelier-securite-description.txt')) && read(ex('atelier-securite-description.txt')).length < 4000, 'la description à adapter (pour un assistant) est livrée');
  const all = auteur.map((f) => read(path.join(AUTEUR_DIR, f))).join('\n');
  check(/pas des personnes/i.test(all) && /jamais avec un vrai assistant/i.test(all) && /Jamais essayé|n’a été essayé dans un casque|Rien de ce qui suit n’a été essayé/i.test(all), 'le guide de l’auteur dit : participants simulés, pas de vrai assistant, pas de casque');
  const usedCmds = ['derive -- --verify', 'roles --', 'bench --', 'llm-prompt', 'llm-check'];
  check(usedCmds.every((c) => all.includes(`npm run ${c}`)), 'le guide de l’auteur cite les commandes de vérification (derive --verify, roles, bench, llm-prompt, llm-check)');
  check(guide00.includes('auteur/00-lisez-moi.md') && read(path.join(ROOT, 'README.md')).split('\n').slice(0, 14).join('\n').includes('docs/auteur/00-lisez-moi.md'), 'le guide d’utilisation et le README racine renvoient vers le guide de l’auteur');
  const imgs = new Set(); for (const f of auteur) for (const mm of read(path.join(AUTEUR_DIR, f)).matchAll(/!\[[^\]]*\]\(\.\.\/img\/([^)]+)\)/g)) imgs.add(mm[1]);
  check(['17-auteur-plan-et-position.png', '18-auteur-vue-stagiaire.png'].every((i) => imgs.has(i)), 'le guide de l’auteur utilise ses deux captures (plan et position, vue du stagiaire)');
  const ch10 = read(path.join(GUIDE_DIR, '10-limites-et-suite.md'));
  check(/enregistrer le monde actuel comme état de départ/.test(ch10) && /refus de réglage|Certains refus ne sont pas enregistrés|réglage refusé/i.test(ch10), 'le chapitre 10 consigne les deux défauts relevés au lot Z3 (pas de « monde actuel → état de départ », refus de réglage par rôle non enregistrés)');
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
