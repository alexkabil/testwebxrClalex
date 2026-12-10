#!/usr/bin/env node
// Import XMI (UML 2.x, profil XR-VEM) → domaine XR-VEM (.xrm.json) + scène (.xrs.json) + rapport de conversion ; et l'export inverse.
// Spécification du profil et de ce qui est converti : docs/08-profil-uml-et-import-xmi.md.
//
//   node tools/xmi-to-xrm.mjs modele.xmi --out dossier --name identifiant      (ou : npm run xmi -- modele.xmi --out dossier --name id)
//   node tools/xmi-to-xrm.mjs --export domaines/monde-initial.xrm.json --out dossier   → dossier/monde-initial.xmi (exporteur minimal)
//
// Options d'import : --out <dossier> (défaut data/derived), --name <id> (identifiant du domaine, défaut : nom du modèle UML),
//   --demo-scene (une instance par classe concrète, pour voir le domaine sans rien écrire), --writable-by Participant,Admin (droits des
//   propriétés sans étiquette writableBy), --no-standard-roles (n'ajoute pas Participant / Editeur / Admin / Moniteur),
//   --max-size <Mo> (taille maximale du fichier, défaut 8), --dry (n'écrit rien), --json (rapport JSON sur la sortie standard).
// Sorties : <id>.xrm.json, <id>.xrs.json, <id>.conversion.json (rapport) et <id>.conversion.txt.
// Vérification : npm run derive -- --verify dossier/<id>.xrm.json dossier/<id>.xrs.json ; chargement : DOMAIN=dossier/<id>.xrm.json npm start.
// Codes de sortie : 0 conversion faite (avertissements possibles) · 1 XMI refusé ou conversion impossible · 2 argument ou fichier invalide.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertXmi, domainToXmi, formatReport } from './xmi-lib.mjs';
import { LIMITS } from './xml-safe.mjs';
import { validateDomain } from '../public/js/metamodel.js';
import { pretty } from './derive-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const VALUE_FLAGS = ['--out', '--name', '--writable-by', '--max-size', '--export'];
const BOOL_FLAGS = ['--demo-scene', '--no-standard-roles', '--dry', '--json', '--help'];
const usage = () => { console.error('usage : npm run xmi -- modele.xmi [--out dossier] [--name id] [--demo-scene] [--writable-by R1,R2] [--no-standard-roles] [--max-size Mo] [--dry] [--json]\n        npm run xmi -- --export domaine.xrm.json [--out dossier]'); process.exit(2); };

const opts = new Map(), files = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE_FLAGS.includes(a)) { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) { console.error(`✗ ${a} demande une valeur`); usage(); } opts.set(a, argv[++i]); }
  else if (BOOL_FLAGS.includes(a)) opts.set(a, true);
  else if (a.startsWith('--')) { console.error(`✗ option inconnue : ${a.slice(0, 40)}`); usage(); }
  else files.push(a);
}
if (opts.has('--help')) usage();
const maxMo = opts.has('--max-size') ? Number(opts.get('--max-size')) : LIMITS.maxBytes / 1048576;
if (!(maxMo > 0 && maxMo <= 64)) { console.error('✗ --max-size : un nombre de Mo entre 0 et 64'); process.exit(2); }
const maxBytes = Math.floor(maxMo * 1048576);

/** Lit un fichier ordinaire en refusant, AVANT lecture, ce qui dépasse la taille permise (le fichier n'est jamais chargé en entier sinon). */
function readBounded(file, kind) {
  let st;
  try { st = fs.statSync(file); } catch (e) { console.error(`✗ ${kind} « ${file} » : ${e.code === 'ENOENT' ? 'introuvable' : e.message}`); process.exit(2); }
  if (!st.isFile()) { console.error(`✗ ${kind} « ${file} » : ce n’est pas un fichier ordinaire`); process.exit(2); }
  if (st.size > maxBytes) { console.error(`✗ ${kind} « ${path.basename(file)} » refusé : ${(st.size / 1048576).toFixed(1)} Mo > ${maxMo} Mo (option --max-size)`); process.exit(1); }
  try { return fs.readFileSync(file); } catch (e) { console.error(`✗ ${kind} « ${file} » : ${e.message}`); process.exit(2); }
}

/* ------------------------------------------------------------------ export */
if (opts.has('--export')) {
  const src = opts.get('--export');
  let json;
  try { json = JSON.parse(readBounded(src, 'domaine').toString('utf8').replace(/^﻿/, '')); } catch (e) { if (e instanceof SyntaxError) { console.error(`✗ ${src} : JSON invalide : ${e.message}`); process.exit(2); } throw e; }
  const v = validateDomain(json);
  if (!v.ok) { console.error('✗ domaine invalide :'); for (const e of v.errors.slice(0, 20)) console.error(`   • ${e.path || '(racine)'} : ${e.msg}`); process.exit(1); }
  const xmi = domainToXmi(v.domain);
  const out = opts.get('--out') ?? path.join(ROOT, 'data', 'derived');
  const file = /\.(xmi|uml)$/i.test(out) ? path.resolve(out) : path.join(path.resolve(out), `${v.domain.id}.xmi`);
  if (opts.has('--dry')) { console.log(`✓ export possible (${xmi.length} caractères), rien n’est écrit (--dry)`); process.exit(0); }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, xmi);
  console.log(`Écrit : ${path.relative(process.cwd(), file)}  (profil XR-VEM ; procédures et générateurs non exportés, voir docs/08)`);
  process.exit(0);
}

/* ------------------------------------------------------------------ import */
if (files.length !== 1) usage();
const input = files[0];
const buf = readBounded(input, 'XMI');
const result = convertXmi(buf, {
  name: opts.get('--name'), demoScene: opts.has('--demo-scene'), standardRoles: !opts.has('--no-standard-roles'),
  defaultWritableBy: opts.has('--writable-by') ? String(opts.get('--writable-by')).split(',').map((x) => x.trim()).filter(Boolean) : undefined,
  limits: { maxBytes }, source: path.basename(input),
});
if (opts.has('--json')) console.log(JSON.stringify(result.report.toJSON(), null, 2)); else console.log(formatReport(result.report));
if (!result.ok) process.exit(1);

if (!opts.has('--dry')) {
  const out = path.resolve(opts.get('--out') ?? path.join(ROOT, 'data', 'derived'));
  const id = result.domain.id;                       // identifiant validé (lettres, chiffres, _ et - seulement) : sûr comme nom de fichier
  fs.mkdirSync(out, { recursive: true });
  const w = (ext, text) => { const f = path.join(out, `${id}${ext}`); fs.writeFileSync(f, text); return path.relative(process.cwd(), f); };
  const written = [
    w('.xrm.json', `${pretty(result.domain)}\n`), w('.xrs.json', `${pretty(result.scene)}\n`),
    w('.conversion.json', `${JSON.stringify(result.report.toJSON(), null, 2)}\n`), w('.conversion.txt', `${formatReport(result.report)}\n`),
  ];
  if (!opts.has('--json')) console.log(`\nÉcrit :\n   ${written.join('\n   ')}\nVérifier : npm run derive -- --verify ${written[0]} ${written[1]}\nCharger  : DOMAIN=${written[0]} npm start`);
}
