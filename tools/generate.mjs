#!/usr/bin/env node
// Exécute les générateurs d'environnement d'une scène (phase 5) HORS serveur : valide le modèle et la scène, lance les entrées `generate[]`,
// affiche un résumé (objets par classe, plage des positions, essais, rejets) et une EMPREINTE du monde produit. Même graine ⇒ même empreinte.
// Spécification : docs/12-generateurs.md.
//
//   node tools/generate.mjs domaine.xrm.json [scene.xrs.json] [--seed N] [--generator id] [--dry] [--out monde.json] [--scene-out scene.xrs.json] [--json]
//   npm run generate -- domains/anneaux-genere.xrm.json domains/anneaux-genere.xrs.json --seed 42 --dry
//
// Options : --seed N (remplace la graine de TOUTES les entrées) · --generator id (n'exécute que ce générateur) · --dry (n'écrit rien) ·
//   --out fichier (écrit le monde au format de data/world.json) · --scene-out fichier (écrit la scène avec les objets générés listés
//   explicitement et `generate` vide : un essai figé) · --floor-radius R (rayon de la zone navigable, défaut : celui de la scène) · --json (résumé JSON).
// Sans scène, on prend le .xrs.json du même nom que le modèle. Codes de sortie : 0 généré · 1 modèle, scène ou génération invalides · 2 argument invalide.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateDomain, validateScene, buildWorld } from '../public/js/metamodel.js';
import { validateGeneratorDecl, expandScene, expandedScene } from '../server/generators.js';
import { sceneFileFor } from '../server/domain.js';
import { pretty } from './derive-lib.mjs';

const argv = process.argv.slice(2);
const VALUE_FLAGS = ['--seed', '--generator', '--out', '--scene-out', '--floor-radius'];
const BOOL_FLAGS = ['--dry', '--json', '--help'];
const usage = () => { console.error('usage : npm run generate -- domaine.xrm.json [scene.xrs.json] [--seed N] [--generator id] [--dry] [--out monde.json] [--scene-out scene.xrs.json] [--floor-radius R] [--json]'); process.exit(2); };

const opts = new Map(), files = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE_FLAGS.includes(a)) { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) { console.error(`✗ ${a} demande une valeur`); usage(); } opts.set(a, argv[++i]); }
  else if (BOOL_FLAGS.includes(a)) opts.set(a, true);
  else if (a.startsWith('--')) { console.error(`✗ option inconnue : ${a.slice(0, 40)}`); usage(); }
  else files.push(a);
}
if (opts.has('--help') || files.length < 1 || files.length > 2) usage();
const intOpt = (name, lo, hi) => {
  if (!opts.has(name)) return undefined;
  const n = Number(opts.get(name));
  if (!Number.isInteger(n) || n < lo || n > hi) { console.error(`✗ ${name} : un entier entre ${lo} et ${hi} est attendu`); process.exit(2); }
  return n;
};
const seed = intOpt('--seed', 0, 2 ** 31 - 1);
let floorRadius;
if (opts.has('--floor-radius')) { floorRadius = Number(opts.get('--floor-radius')); if (!(floorRadius >= 6 && floorRadius <= 300)) { console.error('✗ --floor-radius : un nombre entre 6 et 300 est attendu'); process.exit(2); } }

const MAX_FILE = 4 * 1048576;
function readJson(file, kind) {
  let st;
  try { st = fs.statSync(file); } catch (e) { console.error(`✗ ${kind} « ${file} » : ${e.code === 'ENOENT' ? 'introuvable' : e.message}`); process.exit(2); }
  if (!st.isFile() || st.size > MAX_FILE) { console.error(`✗ ${kind} « ${path.basename(file)} » : fichier ordinaire de ${MAX_FILE / 1048576} Mo au plus attendu`); process.exit(2); }
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (e) { console.error(`✗ ${kind} « ${file} » : JSON invalide : ${e.message}`); process.exit(2); }
}
const fail = (title, errors) => { console.error(`✗ ${title} :`); for (const e of errors.slice(0, 20)) console.error(`   • ${e.path || '(racine)'} : ${e.msg}`); process.exit(1); };

const modelFile = files[0], sceneFile = files[1] ?? sceneFileFor(modelFile);
const md = validateDomain(readJson(modelFile, 'modèle'));
if (!md.ok) fail('modèle invalide', md.errors);
const model = md.domain;
const sc = validateScene(readJson(sceneFile, 'scène'), model);
if (!sc.ok) fail('scène invalide', sc.errors);
const scene = sc.scene;
const bad = model.generators.flatMap((g, i) => validateGeneratorDecl(model, g, { path: `generators[${i}]` }).errors);
if (bad.length) fail('générateur(s) invalide(s)', bad);
if (opts.has('--generator') && !model.generators.some((g) => g.id === opts.get('--generator'))) { console.error(`✗ --generator : « ${String(opts.get('--generator')).slice(0, 40)} » n’existe pas (connus : ${model.generators.map((g) => g.id).join(', ') || 'aucun'})`); process.exit(2); }

const x = expandScene(model, scene, { seed, floorRadius, only: opts.get('--generator') });
if (!x.ok) fail('génération impossible', x.errors);
const world = buildWorld(model, expandedScene(scene, x.instances));
const fingerprint = createHash('sha256').update(JSON.stringify(world)).digest('hex');

/* ------------------------------------------------------------------ résumé */
const perClass = {};
let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (const o of world.objects) {
  perClass[o.classId ?? 'Legacy'] = (perClass[o.classId ?? 'Legacy'] ?? 0) + 1;
  for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], o.p[i]); max[i] = Math.max(max[i], o.p[i]); }
}
const summary = {
  model: model.id, scene: scene.name, generated: x.instances.length, explicit: scene.instances.length, objects: world.objects.length, nextObj: world.nextObj,
  reports: x.reports, perClass, bounds: world.objects.length ? { min, max } : null, fingerprint,
};
if (opts.has('--json')) console.log(JSON.stringify(summary, null, 2));
else {
  const f = (n) => String(+n.toFixed(2));
  console.log(`Modèle « ${model.id} » · scène « ${scene.name || path.basename(sceneFile)} »${seed !== undefined ? ` · graine imposée : ${seed}` : ''}`);
  if (!x.reports.length) console.log('Aucune entrée generate[] à exécuter : le monde est celui des instances explicites.');
  for (const r of x.reports) {
    const rej = Object.entries(r.rejected);
    console.log(`\nGénérateur « ${r.generator} » (${r.kind}, entrée generate[${r.entry}]) · graine ${r.seed} : ${r.count} objet(s)${r.requested !== r.count ? ` sur ${r.requested} demandé(s)` : ''} · ${r.attempts} essai(s), ${r.evals} évaluation(s) de contraintes`);
    console.log(`   classes : ${Object.entries(r.perClass).map(([c, n]) => `${c} ${n}`).join(', ') || '—'}`);
    if (r.bounds) console.log(`   positions : x [${f(r.bounds.min[0])} ; ${f(r.bounds.max[0])}]  y [${f(r.bounds.min[1])} ; ${f(r.bounds.max[1])}]  z [${f(r.bounds.min[2])} ; ${f(r.bounds.max[2])}]  ·  ${r.firstId} … ${r.lastId}`);
    if (rej.length) console.log(`   essais rejetés : ${rej.map(([why, n]) => `${why} ×${n}`).join(' ; ')}`);
    if (r.skipped) console.log(`   ⚠ ${r.skipped} emplacement(s) abandonné(s) (onReject: "skip")`);
  }
  console.log(`\nMonde : ${world.objects.length} objet(s) (${x.instances.length} généré(s) + ${scene.instances.length} explicite(s)), prochain id obj-${world.nextObj}`);
  console.log(`   par classe : ${Object.entries(perClass).map(([c, n]) => `${c} ${n}`).join(', ') || '—'}`);
  console.log(`Empreinte du monde (sha256) : ${fingerprint.slice(0, 16)}…  (deux exécutions de mêmes graine et paramètres donnent la même)`);
  for (const w of [...md.warnings, ...sc.warnings].slice(0, 5)) console.log(`   ⚠ ${w.path} : ${w.msg}`);
}

/* ------------------------------------------------------------------ écriture */
if (!opts.has('--dry')) {
  if (!opts.has('--out') && !opts.has('--scene-out')) { console.error('✗ rien à écrire : indiquez --out fichier (monde) et/ou --scene-out fichier (scène figée), ou --dry pour seulement voir'); process.exit(2); }
  const written = [];
  if (opts.has('--out')) { const f = path.resolve(opts.get('--out')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(world)}\n`); written.push(path.relative(process.cwd(), f)); }
  if (opts.has('--scene-out')) {
    const f = path.resolve(opts.get('--scene-out'));
    const frozen = expandedScene(scene, x.instances);
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${pretty(frozen)}\n`); written.push(path.relative(process.cwd(), f));
  }
  if (!opts.has('--json')) console.log(`\nÉcrit : ${written.join(', ')}`);
}
