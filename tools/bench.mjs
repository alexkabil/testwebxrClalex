#!/usr/bin/env node
// Banc d'essai de domaine (lot 3) en ligne de commande : vérifie un domaine COUCHE PAR COUCHE avant de le charger pour de bon.
//
//   npm run bench -- domains/monde-agents.xrm.json
//   npm run bench -- domains/monde-agents.xrm.json --json
//   npm run bench -- domains/monde-agents.xrm.json --layers structure,roles,comportements
//   npm run bench -- domains/monde-agents.xrm.json --static        (sans serveur éphémère : analyse statique et simulation du moteur de comportements seulement)
//
// La scène (M0) est le .xrs.json du même nom. Les couches : structure, instanciation, roles, comportements, procedures, agents, interfaces, appareils.
// Les couches dynamiques (procédures, agents, appareils, comportements côté serveur) sont jouées dans un serveur ÉPHÉMÈRE (processus fils, port aléatoire en
// boucle locale, données temporaires, tué et supprimé à la fin) : le monde vivant n'est jamais touché. Voir docs/17-banc-d-essai-metaadmin.md.
// Code de sortie : 0 = aucune couche en échec (les avertissements ne comptent pas), 1 = au moins une couche en échec, 2 = usage ou fichier illisible.
import fs from 'node:fs';
import { runBench } from '../server/bench.js';
import { LAYER_IDS, renderText } from '../server/domaincheck.js';
import { sceneFileFor } from '../server/domain.js';
import { boundedReader } from '../server/domainlib.js';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const optIdx = args.indexOf('--layers');
const layersArg = optIdx >= 0 ? args[optIdx + 1] : null;
const file = args.find((a, i) => !a.startsWith('--') && !(optIdx >= 0 && i === optIdx + 1));
const usage = () => { console.error(`usage : npm run bench -- domaine.xrm.json [--json] [--layers a,b,c] [--static] [--quiet]\ncouches : ${LAYER_IDS.join(', ')}`); process.exit(2); };
if (!file || flag('--help')) usage();
let layers = LAYER_IDS;
if (layersArg !== null) {
  layers = (layersArg ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const bad = layers.filter((l) => !LAYER_IDS.includes(l));
  if (!layers.length || bad.length) { console.error(`couche(s) inconnue(s) : ${bad.join(', ') || '(vide)'} — couches : ${LAYER_IDS.join(', ')}`); process.exit(2); }
}
const read = boundedReader({});
const docs = { model: null, scene: null, source: { model: file, scene: sceneFileFor(file) }, readErrors: [] };
for (const [key, f, kind] of [['model', file, 'modèle (M1)'], ['scene', sceneFileFor(file), 'scène (M0)']]) {
  try { docs[key] = JSON.parse(read(f).replace(/^﻿/, '')); }
  catch (e) {
    if (key === 'model') { console.error(`✗ ${f} : ${kind} ${e.code === 'ENOENT' ? 'introuvable' : `illisible (${e.message})`}`); process.exit(2); }
    docs.readErrors.push({ where: f, msg: `${kind} ${e.code === 'ENOENT' ? 'introuvable' : `illisible (${e.message})`}` });
  }
}
const report = await runBench(docs, { layers, dynamic: !flag('--static'), onProgress: flag('--json') || flag('--quiet') ? () => {} : (p) => console.error(`… ${p.message}`) });
if (flag('--json')) console.log(JSON.stringify(report, null, 2));
else console.log(renderText(report, { verbose: !flag('--quiet') }));
process.exit(report.layers.some((l) => l.status === 'échec') ? 1 : 0);
