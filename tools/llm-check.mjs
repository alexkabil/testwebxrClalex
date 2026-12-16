#!/usr/bin/env node
// Lot G — génération assistée, variante A : vérifie la RÉPONSE d’un modèle de langage collée dans un fichier (texte libre et blocs ```json tolérés).
// AUCUN appel réseau, aucun chargement : voir docs/18-generation-assistee.md.
//
//   npm run llm-check -- reponse.txt                         → rapport + RETOUR D’ERREURS à recoller à l’assistant (si la réponse n’est pas valide)
//   npm run llm-check -- reponse.txt --out mon-dossier       → si valide : <id>.xrm.json et <id>.xrs.json écrits dans mon-dossier
//   options : --retour retour.txt (écrit le retour d’erreurs dans un fichier), --essai 2 (numéro affiché dans le retour), --json (résultat complet en JSON),
//             --sans-banc (sans la part statique du banc d’essai), --force (écraser des fichiers existants), --pas-d-ecriture
//
// Dossier de sortie par défaut : generation-sortie/ (dans le dossier courant ; ignoré par Git). Jamais domains/ par défaut, et rien n’est chargé :
// l’outil affiche les commandes à lancer ensuite (banc d’essai complet, puis DOMAIN=…).
// Code de sortie : 0 = réponse valide, 1 = non valide ou refusée, 2 = usage ou fichier illisible.
import fs from 'node:fs';
import path from 'node:path';
import { checkResponse, renderReport, renderFeedback, writeOutputs, nextSteps, readBounded, isInsideDomains } from './llm-lib.mjs';

export const DEFAULT_OUT = 'generation-sortie';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const valued = new Set(['--out', '--retour', '--essai']);
const file = args.find((a, i) => !a.startsWith('--') && !valued.has(args[i - 1]));
if (!file || args.includes('--help')) {
  console.error('usage : npm run llm-check -- reponse.txt [--out dossier] [--retour retour.txt] [--essai n] [--json] [--sans-banc] [--force] [--pas-d-ecriture]');
  process.exit(2);
}
let text;
try { text = readBounded(file); }
catch (e) {
  if (e.code === 'TOO_BIG') {
    // trop grande : REFUSÉE sans être lue ; le retour d’erreurs le dit quand même
    const res = { ok: false, refused: true, stage: 'extraction', errors: [], warnings: [], notes: [], domain: null, scene: null, bench: null };
    res.errors.push({ doc: 'réponse', path: '', msg: e.message.slice(file.length + 3), code: 'taille', source: 'lecture', fix: 'Renvoie une réponse plus courte : un domaine et une scène, sans répétition.' });
    console.log(renderReport(res, { file }));
    console.log(`\n——— RETOUR À RECOLLER À L’ASSISTANT ———\n${renderFeedback(res, { attempt: Number(opt('--essai')) || null })}`);
    process.exit(1);
  }
  console.error(`✗ ${file} : ${e.code === 'ENOENT' ? 'introuvable' : e.message}`);
  process.exit(2);
}

const res = checkResponse(text, { bench: !args.includes('--sans-banc') });
const attempt = Number.isInteger(Number(opt('--essai'))) && Number(opt('--essai')) > 0 ? Number(opt('--essai')) : null;
const feedback = renderFeedback(res, { attempt });
let written = null, writeError = null;
if (res.ok && !args.includes('--pas-d-ecriture')) {
  const out = opt('--out') ?? DEFAULT_OUT;
  try { written = writeOutputs(res, out, { force: args.includes('--force') }); } catch (e) { writeError = e.message; }
  if (written && isInsideDomains(out)) console.error('⚠ vous avez choisi d’écrire dans domains/ : le domaine apparaît dans la bibliothèque, mais il n’est PAS chargé pour autant.');
}
if (opt('--retour') && feedback) fs.writeFileSync(opt('--retour'), `${feedback}\n`);

if (args.includes('--json')) {
  console.log(JSON.stringify({ ok: res.ok, refused: res.refused, stage: res.stage, errors: res.errors, warnings: res.warnings, notes: res.notes, bench: res.bench && { status: res.bench.status, layers: res.bench.layers.map((l) => ({ id: l.id, status: l.status, summary: l.summary })) }, feedback, written, writeError }, null, 2));
} else {
  console.log(renderReport(res, { file }));
  if (!res.ok) {
    console.log(`\n——— RETOUR À RECOLLER À L’ASSISTANT${opt('--retour') ? ` (aussi écrit dans ${opt('--retour')})` : ''} ———\n${feedback}`);
  } else if (written) {
    console.log(`\n✔ écrit : ${path.relative(process.cwd(), written.model) || written.model}\n✔ écrit : ${path.relative(process.cwd(), written.scene) || written.scene}\n`);
    console.log(nextSteps(written));
  } else if (writeError) console.log(`\n✗ fichiers non écrits : ${writeError}`);
}
process.exit(res.ok && !writeError ? 0 : res.ok ? 2 : 1);
