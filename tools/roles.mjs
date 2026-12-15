#!/usr/bin/env node
// Matrice des droits d'un domaine (lot 2) : qui peut quoi, rôle × action, d'après `Role.allowedActions`.
//
//   npm run roles -- domains/monde-initial.xrm.json
//   node tools/roles.mjs mon-domaine.xrm.json [--json]
//
// Lecture seule : aucun serveur n'est lancé. Les règles sont celles du serveur (public/js/metamodel.js : roleMatrix, allowedActionsOf) :
//   - liste absente ou vide = le rôle peut TOUT (« tout ») ; liste non vide = seulement ces actions ;
//   - un acteur a plusieurs rôles : l'union de leurs actions (un rôle sans restriction suffit) ;
//   - lot B : `deviceKinds` d'un rôle = classes d'appareil depuis lesquelles il est tenu (indiqué sous la matrice) ;
//   - a:domain n'est jamais refusé au rôle Admin (anti-verrouillage) ; les messages d'infrastructure ne sont jamais contrôlés.
// Code de sortie : 0 = domaine valide (même avec des avertissements), 1 = domaine invalide, 2 = usage / fichier illisible.
import fs from 'node:fs';
import { validateDomain, roleMatrix, UNCONTROLLED_MESSAGES } from '../public/js/metamodel.js';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const file = args.find((a) => !a.startsWith('--'));
if (!file) { console.error('usage : npm run roles -- domaine.xrm.json [--json]'); process.exit(2); }
let doc;
try { doc = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (e) { console.error(`✗ ${file} : ${e.message}`); process.exit(2); }
const v = validateDomain(doc);
if (!v.ok) {
  console.error(`✗ ${file} : domaine invalide`);
  for (const e of v.errors.slice(0, 30)) console.error(`   • ${e.path || '(racine)'} : ${e.msg}`);
  process.exit(1);
}
const m = roleMatrix(v.domain);

/** Le tableau : une ligne par action (groupées), une colonne par rôle. `✓` = permis par la liste, `tout` = permis parce que le rôle n'est pas restreint, `·` = refusé. */
function formatMatrix(matrix) {
  const lines = [];
  const colW = Math.max(6, ...matrix.roles.map((r) => r.id.length));
  const nameW = Math.max(...matrix.actions.map((a) => a.length), 6);
  lines.push(`${'action'.padEnd(nameW)}  ${matrix.roles.map((r) => r.id.padEnd(colW)).join('  ')}`);
  lines.push(`${''.padEnd(nameW)}  ${matrix.roles.map((r) => (r.restricted ? `${r.allowed.length} act.` : 'tout').padEnd(colW)).join('  ')}`);
  for (const [family, label] of [['player', 'joueurs et agents'], ['admin', 'administration'], ['monitor', 'monitoring'], ['meta', 'niveau modèle (MetaAdmin)']]) {
    lines.push(`── ${label} ${'─'.repeat(Math.max(2, nameW + 2 + matrix.roles.length * (colW + 2) - label.length - 4))}`);
    for (const a of matrix.groups[family]) {
      const cells = matrix.roles.map((r) => (!r.restricted ? 'tout' : r.can[a] ? '✓' : '·').padEnd(colW));
      lines.push(`${a.padEnd(nameW)}  ${cells.join('  ')}`);
    }
  }
  return lines.join('\n');
}

if (asJson) {
  console.log(JSON.stringify({ domain: v.domain.id, ...m, warnings: v.warnings }, null, 2));
  process.exit(0);
}
console.log(`Domaine « ${v.domain.id} » — ${m.roles.length} rôle(s)\n`);
if (!m.roles.length) console.log('Aucun rôle déclaré : tout est permis à tous (comportement d’avant).');
else {
  console.log(formatMatrix(m));
  console.log('\nLecture : « tout » = rôle sans restriction (liste vide) ; « ✓ » = permis ; « · » = refusé. Un acteur cumule les droits de tous ses rôles (union).');
  console.log(`Jamais refusé : ${Object.entries(m.neverRefused).map(([a, w]) => `${a} (rôle ${w.join(', ')})`).join(' ; ')}. Jamais contrôlés : ${UNCONTROLLED_MESSAGES.join(', ')}.`);
  for (const r of m.roles) {
    if (r.unknown.length) console.log(`! ${r.id} : action(s) inconnue(s), ignorée(s) par le serveur : ${r.unknown.join(', ')}${r.restricted && r.allowed.length === 0 ? ' — ce rôle ne peut RIEN faire' : ''}`);
    const kinds = { human: 'humains', agent: 'agents' };
    if (r.actorKind !== 'any') console.log(`  ${r.id} : tenu seulement par des ${kinds[r.actorKind]}`);
    if (r.deviceKinds) console.log(`  ${r.id} : tenu seulement depuis : ${r.deviceKinds.join(', ')} (appareil DÉCLARÉ par le client : il retire un rôle assigné, il n’en donne jamais ; un appareil non déclaré ne le tient pas)`);
  }
}
