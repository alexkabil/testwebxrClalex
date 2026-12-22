// Test du lot « diagrammes générés » (tools/diagrams.mjs). Sans réseau ni serveur.
//   1. échappement : mmText / mdText neutralisent toute syntaxe Mermaid, HTML et Markdown, et bornent la longueur ;
//   2. domaine PIÉGÉ (nom de classe, libellé, unité, descriptions, expressions) mais valide : chaque ligne produite est d’une forme attendue
//      (contrôle structurel), aucune directive, aucun lien, aucune balise ; la page Markdown passée par marked ne contient aucun HTML actif ;
//   3. un domaine invalide est refusé (fonction et ligne de commande), aucun diagramme n’est produit ;
//   4. déterminisme : deux productions identiques (domaine, M2, composants) ;
//   5. métamodèle : chaque concept et chaque clé de M2_KEYS figurent au diagramme ; la table d’associations ne cite que des concepts et clés
//      existants (une dérive fait échouer) ; un concept ajouté à M2_KEYS apparaît sans rien changer d’autre ;
//   6. chaque domaine d’exemple versionné produit ses diagrammes (classes + une machine par machine + une procédure par procédure), tous de forme valide ;
//   7. bornes : un domaine aux limites du M2 donne des diagrammes sous les limites de Mermaid (taille, liens), signalés tronqués ;
//   8. composants : modules et dépendances lus des import (cas connus), paquets npm à part ; ligne de commande.
// La validité Mermaid elle-même (mermaid.parse) ne se vérifie pas en Node (mermaid exige un DOM) : elle a été vérifiée dans un navigateur
// (docs/06 § 30) ; ce test en est le contrôle STRUCTUREL, ligne par ligne, des seules formes que l’outil sait écrire.
// Usage : node test/diagrams.test.mjs  (ou npm run test:diagrams)
import { readFileSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { validateDomain, M2_KEYS, M_LIMITS } from '../public/js/metamodel.js';
import {
  mmText, mdText, domainDiagrams, domainPage, m2Diagram, m2Page, M2_ASSOCIATIONS, componentGraph, componentDiagram, componentsPage, importsOf,
  exampleDomainFiles, readDomainFile, DIAGRAM_LIMITS,
} from '../tools/diagrams.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${String(extra).slice(0, 400)}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const read = (f) => JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));
const TOOL = path.join(ROOT, 'tools', 'diagrams.mjs');

// ---------------------------------------------------------------------------------------------
// Contrôle structurel : les seules lignes que l’outil sait écrire, par genre de diagramme. Un libellé entre guillemets n’en contient aucun autre ;
// après « : », aucun deux-points (Mermaid y verrait un nouveau membre) ; « <br> » est le seul chevron permis (saut de ligne de l’outil).
// ---------------------------------------------------------------------------------------------
const Q = '"[^"<>:\\n]*(?:<br>[^"<>:\\n]*)*"'; // libellé entre guillemets
const T = '[^"<>:\\n]*'; // texte après « : »
const FORMS = {
  classDiagram: [
    /^classDiagram$/, new RegExp(`^  class (?:[CDAG]\\d+|M2_\\d+|C_vide)\\[${Q}\\]$`), /^  <<(?:abstraite|appareil|agent|generateur|M1|M0)>> (?:[CDAG]\d+|M2_\d+)$/,
    new RegExp(`^  (?:[CDAG]\\d+|M2_\\d+) : ${T}$`), new RegExp(`^  note for C\\d+ ${Q}$`), /^  (?:[CDA]\d+) <\|-- (?:[CDA]\d+)$/,
    new RegExp(`^  (?:C\\d+|M2_\\d+) (?:\\*--|o--|-->) ${Q} (?:C\\d+|M2_\\d+) : ${T}$`), new RegExp(`^  G\\d+ \\.\\.> C\\d+ : ${T}$`), /^%% diagramme tronqué \(limites de taille\)$/,
  ],
  'stateDiagram-v2': [
    /^stateDiagram-v2$/, new RegExp(`^  state ${Q} as S\\d+$`), new RegExp(`^  S\\d+ : ${T}$`), /^  \[\*\] --> S\d+$/, new RegExp(`^  S\\d+ --> S\\d+ : ${T}$`),
    /^%% diagramme tronqué \(limites de taille\)$/,
  ],
  flowchart: [
    /^flowchart (?:TB|LR)$/, new RegExp(`^  P0\\[${Q}\\]$`), new RegExp(`^  subgraph (?:L\\d+|G\\d+|GX)\\[${Q}\\]$`), new RegExp(`^    (?:E|N)\\d+\\[${Q}\\]$`),
    new RegExp(`^    N\\d+\\[\\(${Q}\\)\\]$`), /^  end$/, /^  (?:P0|E\d+|N\d+) --> (?:E\d+|F0|N\d+)$/, /^  F0\(\["fin"\]\)$/, /^%% diagramme tronqué \(limites de taille\)$/,
  ],
};
/** @returns {string[]} les problèmes (vide si la forme est valide) */
function structure(mermaid) {
  const lines = mermaid.split('\n');
  const kind = lines[0].startsWith('flowchart') ? 'flowchart' : lines[0];
  const forms = FORMS[kind];
  if (!forms) return [`en-tête inconnu : ${lines[0]}`];
  const bad = lines.filter((l) => !forms.some((re) => re.test(l))).map((l) => `ligne hors forme : ${l}`);
  if (mermaid.length > DIAGRAM_LIMITS.chars) bad.push(`trop long : ${mermaid.length}`);
  const edges = lines.filter((l) => / (?:-->|<\|--|\*--|o--|\.\.>) /.test(l)).length;
  if (edges > DIAGRAM_LIMITS.edges + 1) bad.push(`trop de liens : ${edges}`);
  if (kind === 'flowchart' && lines.filter((l) => /^  subgraph /.test(l)).length !== lines.filter((l) => l === '  end').length) bad.push('subgraph / end déséquilibrés');
  // chaque identifiant utilisé dans un lien est déclaré (sauf la fin « F0 », déclarée après les liens)
  const declared = new Set([...mermaid.matchAll(/^ {2,4}(?:class |state "[^"]*" as )?([A-Z][A-Z0-9_]*\d*)(?:\[|$| : )/gm)].map((m) => m[1]));
  for (const m of mermaid.matchAll(/^ {2}state "[^"]*" as (S\d+)$/gm)) declared.add(m[1]);
  for (const m of mermaid.matchAll(/^ {2}(?:class )?([A-Z][A-Za-z0-9_]*)\[/gm)) declared.add(m[1]);
  for (const m of mermaid.matchAll(/^ {4}([A-Z]\d+)\[/gm)) declared.add(m[1]);
  declared.add('F0');
  for (const m of mermaid.matchAll(/^ {2}([A-Z][A-Za-z0-9_]*) (?:-->|<\|--|\*--|o--|\.\.>) (?:"[^"]*" )?([A-Z][A-Za-z0-9_]*)/gm)) {
    for (const id of [m[1], m[2]]) if (!declared.has(id)) bad.push(`identifiant non déclaré : ${id}`);
  }
  return bad;
}
const DANGER = [/%%\{/, /^\s*click\b/m, /^\s*(?:style|classDef|linkStyle|callback|href)\b/m, /<(?!br>)/, /javascript:/i, /`/];

// ---------------------------------------------------------------------------------------------
section('1. Échappement (mmText, mdText)');
const hostile = 'A"] ; click C0 call alert(1) %%{init: {"securityLevel":"loose"}}%% <script>alert(1)</script> <img src=x onerror=alert(1)> `x` #quot; &lt; :::c | ~T~ $ * ^ \\ [lien](javascript:alert(1))\nclass X\r\n\u0000\u2028fin';
const m = mmText(hostile, 400);
check(!/["'`#;<>&\\%()[\]{}|~*$^:\n\r\u0000\u2028]/.test(m), 'mmText : aucun caractère de syntaxe Mermaid / HTML / Markdown ne survit', m);
check(!/%%|<script|<img|javascript:|\n/.test(m) && m.includes('click') && m.includes('alert'), 'mmText : le texte reste lisible (mots gardés) mais inerte (ni directive, ni balise, ni lien, ni saut de ligne)', m);
check(mmText('x'.repeat(500)).length === DIAGRAM_LIMITS.text && mmText('x'.repeat(500)).endsWith('…'), `mmText borne la longueur (${DIAGRAM_LIMITS.text} caractères, « … »)`);
check(mmText('self.t <= 25 and self.u >= 1 and a != b and c < d') === 'self.t ≤ 25 and self.u ≥ 1 and a ≠ b and c ＜ d', 'mmText garde le sens des comparaisons (≤, ≥, ≠, ＜)', mmText('self.t <= 25 and self.u >= 1 and a != b and c < d'));
check(mmText('Réglée « à 25 °C » — l’été…') === 'Réglée « à 25 °C » — l’été…', 'mmText garde le français (accents, guillemets, apostrophe courbe, tirets)');
check(mmText('😀🚀') === '??', 'mmText remplace un caractère hors liste par « ? »', mmText('😀🚀'));
check(mmText(null) === '' && mmText(undefined) === '' && mmText(42) === '42', 'mmText accepte null, undefined, nombre');
const md = mdText(hostile);
const mdHtml = marked.parse(md);
check(!/<(?!\/?p>)/.test(mdHtml), 'mdText : passé par marked, aucune balise autre que le paragraphe (ni script, ni img, ni lien)', mdHtml);
check(mdText('x'.repeat(2000)).replace(/\\/g, '').length <= 600, 'mdText borne la longueur (600)');

// ---------------------------------------------------------------------------------------------
section('2. Domaine piégé (mais valide)');
const trap = {
  format: 'xr-vem-domain', version: 1, id: 'piege', name: 'Piège"] ; click C0 call alert(1) %%{init}%% `x` #quot; :::c',
  description: 'Description [lien](javascript:alert(1)) **gras** # titre | col | ![img](x.png) "guillemets" & {accolades} ~barré~ %%{init: {}}%%',
  organisation: {
    roles: [{ id: 'Op', actorKind: 'any', description: 'rôle"] end subgraph X["' }],
    procedures: [{
      id: 'Proc', description: 'proc"]; click E0 href "javascript:alert(1)"', enforceSteps: true, deviceKinds: ['xr-headset'], requiresCaps: ['pointer:ray6dof'],
      steps: [
        { id: 'end', role: 'Op', action: 'user.select', on: 'Piege', description: 'étape"] -- F0 ; style E0 fill:#f00 ``` fin', pre: ['self.t < 3'], preText: ['tenir"]; %%'], post: ['self.t <= 25'], next: ['Deux'] },
        { id: 'Deux', role: 'Op', action: 'setProperty:t', on: 'Piege', next: [] },
      ],
    }],
  },
  machines: [{
    id: 'M', initial: 'A', description: 'machine"] ; classDef x', states: [{ name: 'A' }, { name: 'B' }],
    transitions: [{ from: 'A', to: 'B', on: 'user.select', guard: 'self.t < 3 and self.u != "x;y"', effect: [{ kind: 'notify', text: 'a"]; click S0 "javascript:x" %%{init}%%', level: 'info' }] }],
  }],
  classes: [{
    id: 'Piege', name: 'Classe"] ; click C0 href "javascript:alert(1)" %%{x}%%', stereotypes: ['click', 'end'], machine: 'M',
    description: 'desc"]',
    properties: [
      { name: 't', type: 'float', label: 'T"] ; click', unit: '°C";{', default: 1, writableBy: ['Op'], editableOn: ['text-input'] },
      { name: 'u', type: 'string', default: 'x"]; click C0 call alert(1) :::y %%{init}%%', label: 'u' },
      { name: 'e', type: 'enum', values: ['a', 'b'], valueLabels: { a: 'A"];', b: 'B' } },
    ],
    constraints: ['self.t <= 25 or self.u = "a\\";click"'], enforceConstraints: true,
  }],
};
const tv = validateDomain(trap);
check(tv.ok, 'le domaine piégé est VALIDE (les pièges atteignent bien l’outil)', JSON.stringify(tv.errors.slice(0, 3)));
const td = domainDiagrams(trap);
check(td.ok && td.diagrams.length === 3, 'il produit 3 diagrammes (classes, machine, procédure)', td.ok ? td.diagrams.length : JSON.stringify(td.errors));
for (const d of td.ok ? td.diagrams : []) {
  check(structure(d.mermaid).length === 0, `${d.kind} « ${d.title} » : chaque ligne est d’une forme attendue`, structure(d.mermaid).join(' | '));
  const danger = DANGER.filter((re) => re.test(d.mermaid));
  check(danger.length === 0, `${d.kind} « ${d.title} » : ni directive, ni « click » / « style », ni balise, ni lien javascript`, danger.join(' '));
}
const tcls = td.ok ? td.diagrams[0].mermaid : '';
check(/class C0\["Classe”］ , click C0 href ”javascript∶alert（1）” ％％｛x｝％％"\]/.test(tcls), 'le nom piégé est affiché, neutralisé, dans le libellé de la classe', tcls.split('\n')[1]);
check(/note for C0 "contraintes IMPOSÉES/.test(tcls) && /✎ Op/.test(tcls) && /⌨ text-input/.test(tcls), 'contrainte imposée, writableBy et editableOn sont signalés');
const tproc = td.ok ? td.diagrams[2].mermaid : '';
check(/subgraph L0\["Rôle Op"\]/.test(tproc) && /E0\["end<br>/.test(tproc) && /IMPOSÉE enforceSteps/.test(tproc) && /appareils ∶ xr-headset/.test(tproc) && /capacités ∶ pointer∶ray6dof/.test(tproc),
  'procédure : couloir du rôle, étape nommée « end » sans casser le sous-graphe, enforceSteps, deviceKinds et requiresCaps indiqués', tproc);
const tpage = domainPage(trap);
const thtml = tpage.ok ? marked.parse(tpage.md.replace(/```mermaid[\s\S]*?```/g, '')) : '';
check(tpage.ok && !/<(script|img|iframe|object)\b/i.test(thtml) && !/href="(?!#)/.test(thtml.replace(/href="#[^"]*"/g, '')), 'page Markdown : aucun HTML actif ni lien venu du modèle (après marked)', thtml.slice(0, 300));
check(tpage.ok && (tpage.md.match(/```/g) || []).length === 2 * tpage.count, 'page Markdown : chaque bloc mermaid est bien fermé (aucun ``` venu du modèle)');

// ---------------------------------------------------------------------------------------------
section('3. Domaine invalide refusé');
const bad = domainDiagrams({ format: 'xr-vem-domain', version: 1, id: 'x', classes: [{ id: 'A', extends: 'Inconnue' }] });
check(!bad.ok && bad.errors.some((e) => /parente inconnue/.test(e.msg)), 'domainDiagrams : un domaine invalide est refusé avec les erreurs du validateur', JSON.stringify(bad));
check(!domainPage(null).ok && !domainPage('texte').ok, 'domainPage : null ou texte refusés');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'xr-diagrams-'));
try {
  const f = path.join(tmp, 'mauvais.xrm.json');
  writeFileSync(f, JSON.stringify({ format: 'xr-vem-domain', version: 1, id: 'x', classes: [{ id: 'A', extends: 'Inconnue' }] }));
  const r = spawnSync(process.execPath, [TOOL, f], { encoding: 'utf8' });
  check(r.status === 1 && /Domaine refusé/.test(r.stderr) && /parente inconnue/.test(r.stderr) && r.stdout === '', 'ligne de commande : domaine invalide → code 1, erreurs, rien sur la sortie', `${r.status} ${r.stderr}`);
  writeFileSync(path.join(tmp, 'casse.xrm.json'), '{ pas du json');
  const r2 = spawnSync(process.execPath, [TOOL, path.join(tmp, 'casse.xrm.json')], { encoding: 'utf8' });
  check(r2.status === 1 && /JSON invalide/.test(r2.stderr), 'ligne de commande : JSON invalide → code 1, message clair', r2.stderr);
  check(!readDomainFile(path.join(tmp, 'absent.xrm.json')).ok, 'fichier absent refusé');
  writeFileSync(path.join(tmp, 'gros.xrm.json'), ' '.repeat(DIAGRAM_LIMITS.fileBytes + 1));
  check(/trop gros/.test(readDomainFile(path.join(tmp, 'gros.xrm.json')).errors?.[0]?.msg ?? ''), `fichier de plus de ${DIAGRAM_LIMITS.fileBytes} octets refusé avant lecture`);
  const out = path.join(tmp, 'page.md');
  const r3 = spawnSync(process.execPath, [TOOL, path.join(ROOT, 'docs/guide/exemples/labo-procedure.xrm.json'), '--out', out], { encoding: 'utf8' });
  check(r3.status === 0 && existsSync(out) && /```mermaid\nflowchart TB/.test(readFileSync(out, 'utf8')), 'ligne de commande : --out écrit la page d’un domaine valide', r3.stderr);
  const r4 = spawnSync(process.execPath, [TOOL, '--m2'], { encoding: 'utf8' });
  check(r4.status === 0 && /```mermaid\nclassDiagram/.test(r4.stdout), 'ligne de commande : --m2 écrit le diagramme du métamodèle', r4.stderr);
  const r5 = spawnSync(process.execPath, [TOOL, '--components'], { encoding: 'utf8' });
  check(r5.status === 0 && /```mermaid\nflowchart LR/.test(r5.stdout), 'ligne de commande : --components écrit le diagramme de composants', r5.stderr);
  const r6 = spawnSync(process.execPath, [TOOL], { encoding: 'utf8' });
  check(r6.status === 2 && /Usage/.test(r6.stderr), 'ligne de commande : sans argument → usage, code 2');
} finally { rmSync(tmp, { recursive: true, force: true }); }

// ---------------------------------------------------------------------------------------------
section('4. Déterminisme');
const labo = read('docs/guide/exemples/labo-procedure.xrm.json');
check(domainPage(labo).md === domainPage(JSON.parse(JSON.stringify(labo))).md, 'même domaine → même page, octet pour octet');
check(m2Page().md === m2Page().md && componentsPage().md === componentsPage().md, 'métamodèle et composants : deux productions identiques');
check(!/\d{4}-\d\d-\d\dT|\d\d:\d\d:\d\d/.test(domainPage(labo).md + m2Page().md + componentsPage().md), 'aucune date ni heure dans les pages produites');

// ---------------------------------------------------------------------------------------------
section('5. Métamodèle M2 (dérivé de M2_KEYS)');
const m2 = m2Diagram();
const concepts = Object.keys(M2_KEYS);
const label = (c) => c[0].toUpperCase() + c.slice(1);
const missingConcepts = concepts.filter((c) => !new RegExp(`^  class M2_\\d+\\["${label(c)}"\\]$`, 'm').test(m2));
check(missingConcepts.length === 0, `chaque concept de M2_KEYS (${concepts.length}) est une classe du diagramme`, missingConcepts.join(', '));
const idOf = (c) => `M2_${concepts.indexOf(c)}`;
const missingKeys = [];
for (const c of concepts) for (const k of M2_KEYS[c]) {
  const asAttr = m2.includes(`  ${idOf(c)} : +${k}\n`) || m2.endsWith(`  ${idOf(c)} : +${k}`);
  const asAssoc = new RegExp(`^  ${idOf(c)} (?:\\*--|-->) "[^"]+" M2_\\d+ : ${k}(?: réf\\.)?$`, 'm').test(m2);
  if (asAttr === asAssoc) missingKeys.push(`${c}.${k}`); // exactement l’un des deux
}
check(missingKeys.length === 0, `chaque clé de chaque concept figure une fois, en attribut OU en association (${concepts.reduce((n, c) => n + M2_KEYS[c].length, 0)} clés)`, missingKeys.join(', '));
const badAssoc = M2_ASSOCIATIONS.filter((a) => !M2_KEYS[a.from] || !M2_KEYS[a.to] || !M2_KEYS[a.from].includes(a.key) || !/^(\d+|\*)(\.\.(\d+|\*))?$/.test(a.card) || !['contains', 'ref'].includes(a.kind));
check(badAssoc.length === 0, `la table d’associations (${M2_ASSOCIATIONS.length}) ne cite que des concepts, clés et cardinalités valides`, JSON.stringify(badAssoc));
check(new Set(M2_ASSOCIATIONS.map((a) => `${a.from}.${a.key}`)).size === M2_ASSOCIATIONS.length, 'la table ne cite pas deux fois la même clé');
check(structure(m2).length === 0, 'le diagramme du M2 est de forme valide', structure(m2).join(' | '));
for (const [what, assocs] of [
  ['un concept inexistant', [...M2_ASSOCIATIONS, { from: 'domain', key: 'classes', to: 'fantome', card: '1', kind: 'ref' }]],
  ['une clé inexistante', [...M2_ASSOCIATIONS, { from: 'class', key: 'fantome', to: 'class', card: '1', kind: 'ref' }]],
]) {
  let err = '';
  try { m2Diagram(M2_KEYS, assocs); } catch (e) { err = e.message; }
  check(/inconnu|absente/.test(err), `une table qui cite ${what} fait échouer la production (dérive détectée)`, err || 'aucune erreur');
}
let errGone = '';
const { device: _gone, ...withoutDevice } = M2_KEYS;
try { m2Diagram(withoutDevice); } catch (e) { errGone = e.message; }
check(/device/.test(errGone), 'un concept retiré de M2_KEYS mais cité par la table fait échouer la production', errGone || 'aucune erreur');
const grown = m2Diagram({ ...M2_KEYS, nouveauConcept: ['id', 'truc'] });
check(/class M2_\d+\["NouveauConcept"\]/.test(grown) && /: \+truc$/m.test(grown), 'un concept ajouté à M2_KEYS apparaît au diagramme sans toucher à l’outil');
check(['device', 'byDevice', 'scene', 'instance', 'sceneAgent'].every((c) => m2.includes(`["${label(c)}"]`)) && /: \+editableOn$/m.test(m2) && /: \+enforceConstraints$/m.test(m2) && /: \+enforceSteps$/m.test(m2),
  'les concepts absents des diagrammes d’origine (Device, ByDevice, la scène M0) et editableOn / enforceConstraints / enforceSteps y sont');

// ---------------------------------------------------------------------------------------------
section('6. Domaines d’exemple versionnés');
const examples = exampleDomainFiles();
check(examples.length >= 12 && examples.includes('domains/monde-initial.xrm.json') && examples.includes('docs/guide/exemples/labo-procedure.xrm.json'), `les domaines d’exemple sont trouvés (${examples.length})`, examples.join(', '));
// lot Z4 : l’exemple fil rouge du guide de l’auteur a aussi sa page de diagrammes
check(examples.includes('docs/auteur/exemples/atelier-securite.xrm.json'), 'l’exemple du guide de l’auteur (atelier-securite) est un domaine d’exemple', examples.join(', '));
let nState = 0, nProc = 0;
for (const f of examples) {
  const raw = read(f);
  const v = validateDomain(raw);
  const r = domainDiagrams(raw);
  const expected = v.ok ? 1 + v.domain.machines.length + v.domain.organisation.procedures.length : -1;
  const problems = r.ok ? r.diagrams.flatMap((d) => structure(d.mermaid).map((p) => `${d.kind} ${d.title} : ${p}`)) : r.errors.map((e) => e.msg);
  check(r.ok && r.diagrams.length === expected && problems.length === 0 && r.diagrams.every((d) => !d.truncated), `${f} : ${expected} diagramme(s), tous de forme valide`, problems.slice(0, 3).join(' | '));
  if (r.ok) { nState += r.diagrams.filter((d) => d.kind === 'state').length; nProc += r.diagrams.filter((d) => d.kind === 'procedure').length; }
}
check(nState > 0 && nProc > 0, `les exemples couvrent des machines (${nState}) et des procédures (${nProc})`);
const inter = domainDiagrams(read('docs/guide/exemples/labo-interaction.xrm.json'));
check(inter.ok && /⌨ /.test(inter.diagrams[0].mermaid), 'labo-interaction : editableOn signalé (⌨)');
const contr = domainDiagrams(read('docs/guide/exemples/labo-contraintes.xrm.json'));
check(contr.ok && /note for C\d+ "contraintes IMPOSÉES/.test(contr.diagrams[0].mermaid), 'labo-contraintes : contrainte imposée signalée en note');
const app = domainDiagrams(read('docs/guide/exemples/labo-appareils.xrm.json'));
check(app.ok && /<<appareil>> D0/.test(app.diagrams[0].mermaid), 'labo-appareils : classes d’appareil dessinées');

// ---------------------------------------------------------------------------------------------
section('7. Bornes (domaine aux limites du M2)');
const big = {
  format: 'xr-vem-domain', version: 1, id: 'grand', organisation: { roles: [{ id: 'R' }], procedures: [] }, machines: [],
  classes: Array.from({ length: M_LIMITS.classes }, (_, i) => ({
    id: `Classe${i}`, name: `Classe numéro ${i} au nom assez long pour remplir`, ...(i ? { extends: `Classe${i - 1}` } : {}),
    relations: Array.from({ length: 3 }, (_, j) => ({ kind: 'relatedTo', target: `Classe${(i + j + 1) % M_LIMITS.classes}`, cardinality: '0..*' })),
    properties: Array.from({ length: M_LIMITS.properties }, (_, j) => ({ name: `propriete${j}`, type: 'float', unit: 'm', range: [0, 100], default: 1, label: `Propriété ${j}` })),
  })),
};
big.machines.push({ id: 'Gros', initial: 'S0', states: Array.from({ length: M_LIMITS.states }, (_, i) => ({ name: `S${i}` })),
  transitions: Array.from({ length: M_LIMITS.transitions }, (_, i) => ({ from: `S${i % M_LIMITS.states}`, to: `S${(i * 7) % M_LIMITS.states}`, on: 'signal', guard: 'self.x = 1 and self.y = 2 and self.z = 3' })) });
const bv = validateDomain(big);
check(bv.ok, 'le grand domaine est valide', JSON.stringify(bv.errors.slice(0, 2)));
const bd = domainDiagrams(big);
const bc = bd.ok ? bd.diagrams[0] : null;
check(bc && bc.truncated && bc.mermaid.length <= DIAGRAM_LIMITS.chars && /%% diagramme tronqué/.test(bc.mermaid), `classes : tronqué sous ${DIAGRAM_LIMITS.chars} caractères (${bc?.mermaid.length})`);
check(bc && structure(bc.mermaid).length === 0, 'classes tronquées : forme toujours valide (aucun lien vers une classe non dessinée)', bc && structure(bc.mermaid).slice(0, 3).join(' | '));
const bs = bd.ok ? bd.diagrams[1] : null;
check(bs && bs.mermaid.length <= DIAGRAM_LIMITS.chars && structure(bs.mermaid).length === 0, `machine de ${M_LIMITS.transitions} transitions : forme valide, sous la limite (${bs?.mermaid.length})`);
check(bd.ok && /tronqué/.test(domainPage(big).md), 'la page signale le diagramme tronqué');
check(DIAGRAM_LIMITS.chars < 50000 && DIAGRAM_LIMITS.edges < 500, 'les limites restent sous celles de Mermaid (maxTextSize 50 000, maxEdges 500)');

// ---------------------------------------------------------------------------------------------
section('8. Composants');
check(JSON.stringify(importsOf("import a from './a.js';\nimport { b,\n  c } from \"../b.js\";\nexport * from './c.mjs';\nimport './d.js';\nconst m = await import('marked');\nconst s = \"import x from 'piege'\";\n// import z from 'commentaire en fin de ligne'")) ===
  JSON.stringify(['./a.js', '../b.js', './c.mjs', './d.js', 'marked']), 'importsOf : import, export … from, import nu, import() littéral ; pas une chaîne au milieu d’une ligne');
const cg = componentGraph();
const has = (a, b) => cg.edges.some(([x, y]) => x === a && y === b);
check(cg.modules.includes('server/index.js') && cg.modules.includes('public/js/main.js') && cg.modules.includes('tools/diagrams.mjs'), `modules des trois dossiers (${cg.modules.length})`);
check(has('server/index.js', 'server/world.js') && has('tools/diagrams.mjs', 'public/js/metamodel.js') && has('server/index.js', 'pkg:ws') && has('public/js/main.js', 'pkg:three'), 'dépendances connues présentes (index → world, diagrams → metamodel, index → ws, main → three)');
check(cg.packages.includes('ws') && cg.packages.includes('three') && !cg.packages.some((p) => p.startsWith('node:') || p.startsWith('.')), 'paquets npm à part, sans les modules intégrés de Node');
const pkgJson = read('package.json');
check(cg.packages.every((p) => Object.hasOwn({ ...pkgJson.dependencies, ...pkgJson.devDependencies }, p)), 'chaque paquet est une dépendance de package.json (pas un « import(…) » cité dans un texte)', cg.packages.join(', '));
const cd = componentDiagram();
check(structure(cd.mermaid).length === 0 && !cd.truncated, 'diagramme de composants de forme valide, non tronqué', structure(cd.mermaid).slice(0, 3).join(' | '));
check(/subgraph G0\["server\/"\]/.test(cd.mermaid) && /subgraph G1\["public\/js\/"\]/.test(cd.mermaid) && /subgraph G2\["tools\/"\]/.test(cd.mermaid) && /subgraph GX\["paquets npm"\]/.test(cd.mermaid), 'un cadre par dossier, plus les paquets npm');

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
