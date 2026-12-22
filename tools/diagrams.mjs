#!/usr/bin/env node
// Lot « diagrammes générés » : diagrammes Mermaid DÉRIVÉS des sources de vérité, jamais dessinés à la main (ils ne peuvent plus diverger).
//
//   node tools/diagrams.mjs <domaine.xrm.json> [--out page.md]   → page Markdown du domaine M1 : diagramme de classes, une machine à états
//                                                                 par machine, une procédure par diagramme d’activité (un couloir par rôle)
//   node tools/diagrams.mjs --m2 [--out page.md]                  → diagramme de classes du MÉTAMODÈLE M2, dérivé de M2_KEYS (metamodel.js)
//   node tools/diagrams.mjs --components [--out page.md]          → diagramme de composants : modules de server/, public/js/, tools/ et leurs import
//   npm run diagrams -- <arguments>                               → la même chose
//
// Sans --out, la page est écrite sur la sortie standard. `npm run docs` (tools/build-docs.mjs) produit ces pages dans docs-html/diagrammes/ :
// rien de généré n’est versionné, la source reste le modèle.
//
// Sécurité : le domaine est lu borné (taille du fichier) puis VALIDÉ par validateDomain avant tout dessin (refus clair sinon). Tout texte venu du
// modèle passe par mmText (diagrammes) ou mdText (Markdown) : longueur bornée, caractères de syntaxe Mermaid, HTML et Markdown remplacés par des
// équivalents typographiques inertes (aucune injection de syntaxe, de balise, de directive ni de lien). Les identifiants Mermaid ne viennent JAMAIS
// du modèle : ils sont dérivés de l’ordre des éléments (C0, C1, S0…). Chaque diagramme est borné (taille et nombre de liens, sous les limites de Mermaid).

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDomain, M2_KEYS } from '../public/js/metamodel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Bornes : Mermaid refuse un texte de plus de 50 000 caractères (maxTextSize) et plus de 500 liens (maxEdges) ; on reste en dessous. */
export const DIAGRAM_LIMITS = Object.freeze({ chars: 45000, edges: 400, text: 80, longText: 120, fileBytes: 2 * 1024 * 1024, modules: 400 });

// ---------------------------------------------------------------------------------------------
// 1. Échappement
// ---------------------------------------------------------------------------------------------
/** Caractères de syntaxe (Mermaid, HTML, Markdown) → équivalents typographiques inertes. */
const MM_MAP = Object.freeze({
  '"': '”', "'": '’', '`': 'ʼ', '#': '＃', ';': ',', '<': '＜', '>': '＞', '&': '＆', '\\': '∖', '%': '％', '(': '（', ')': '）',
  '[': '［', ']': '］', '{': '｛', '}': '｝', '|': '¦', '~': '∼', '*': '∗', '$': '＄', '^': 'ˆ', ':': '∶',
});
const MM_KEEP = /^[\p{L}\p{M}\p{N} .,!?+\-/=_@°’«»…–—·×≤≥≠→⇒✎⌨∈]$/u;
/** Annotation de classe (« <<…>> ») : Mermaid n’y accepte qu’UN mot ASCII ; on n’y met que des mots de l’outil, jamais du texte du modèle. */
const ANNOTATIONS = Object.freeze(['abstraite', 'appareil', 'agent', 'generateur', 'M1', 'M0']);
const annotation = (word, id) => { if (!ANNOTATIONS.includes(word)) throw new Error(`annotation inconnue : ${word}`); return `  <<${word}>> ${id}`; };

/**
 * Texte du modèle → texte sûr DANS un libellé Mermaid (entre guillemets, après « : », dans une note). Borné à `max` caractères (…).
 * Les comparaisons gardent leur sens (<= → ≤) ; « : » devient « ∶ » (Mermaid le lit comme séparateur d’un membre de classe ou d’une étiquette) ;
 * tout caractère hors liste est remplacé par « ? ».
 */
export function mmText(value, max = DIAGRAM_LIMITS.text) {
  let s = String(value ?? '').slice(0, 4 * max).normalize('NFC');
  s = s.replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/!=/g, '≠').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ');
  let out = '';
  for (const ch of s) out += Object.hasOwn(MM_MAP, ch) ? MM_MAP[ch] : MM_KEEP.test(ch) ? ch : '?';
  out = out.trim();
  const chars = [...out];
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : out;
}

/** Texte du modèle → texte sûr dans la page Markdown (pas de HTML, pas de lien, pas de mise en forme). Borné. */
export function mdText(value, max = 600) {
  let s = String(value ?? '').slice(0, max + 1).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  if (s.length > max) s = s.slice(0, max - 1) + '…';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/([\\`*_{}[\]()#+\-.!|~:])/g, '\\$1');
}

// ---------------------------------------------------------------------------------------------
// 2. Construction bornée d’un diagramme
// ---------------------------------------------------------------------------------------------
/**
 * Un diagramme en construction : `add` refuse toute ligne qui ferait dépasser la taille (ou le nombre de liens) ; la fermeture (`end`) et la note
 * de troncature passent toujours (budget réservé). `truncated` dit si quelque chose a été omis.
 */
class Diagram {
  constructor(header) { this.lines = [header]; this.size = header.length + 1; this.edges = 0; this.truncated = false; }
  add(line, { edge = false } = {}) {
    if (this.truncated) return false;
    if (this.size + line.length + 1 > DIAGRAM_LIMITS.chars - 400 || (edge && this.edges >= DIAGRAM_LIMITS.edges)) { this.truncated = true; return false; }
    this.lines.push(line); this.size += line.length + 1; if (edge) this.edges++;
    return true;
  }
  close(line) { this.lines.push(line); this.size += line.length + 1; }
  text() { return (this.truncated ? [...this.lines, '%% diagramme tronqué (limites de taille)'] : this.lines).join('\n'); }
}

const list = (a, max = 6) => (a.length > max ? [...a.slice(0, max), `… +${a.length - max}`] : a).join(', ');
/** Valeur d’une action ou d’un défaut, résumée (texte simple). */
const brief = (v) => (typeof v === 'string' ? v : JSON.stringify(v) ?? '');
/** Une action de machine résumée : son genre et au plus trois arguments. */
const actionText = (a) => [a.kind, ...Object.keys(a).filter((k) => k !== 'kind').slice(0, 3).map((k) => `${k}=${brief(a[k])}`)].join(' ');

// ---------------------------------------------------------------------------------------------
// 3. Domaine M1 → diagrammes
// ---------------------------------------------------------------------------------------------
/** Diagramme de classes du domaine (déjà normalisé par validateDomain). */
export function classDiagram(d) {
  const g = new Diagram('classDiagram');
  const ids = new Map(); // id de classe du modèle → identifiant Mermaid
  d.classes.forEach((k, i) => ids.set(k.id, `C${i}`));
  const devIds = new Map((d.devices ?? []).map((dv, i) => [dv.id, `D${i}`]));
  const declared = new Set();
  for (const k of d.classes) {
    const id = ids.get(k.id);
    if (!g.add(`  class ${id}["${mmText(k.name || k.id)}"]`)) break;
    declared.add(id);
    if (k.abstract) g.add(annotation('abstraite', id));
    if (k.stereotypes.length) g.add(`  ${id} : «stéréotypes» ${mmText(list(k.stereotypes, 8))}`);
    if (k.name && k.name !== k.id) g.add(`  ${id} : id ${mmText(k.id)}`);
    for (const p of k.properties) {
      let t = `+${p.name} ${p.type}`;
      if (p.type === 'enum' && p.values) t += ` ∈ ${list(p.values, 8)}`;
      if (p.default !== undefined && p.default !== null && p.default !== '') t += ` = ${brief(p.default)}`;
      if (p.unit) t += ` ${p.unit}`;
      if (p.range) t += ` · ${p.range[0]}…${p.range[1]}`;
      if (p.observable) t += ' · observable';
      if (p.writableBy.length) t += ` · ✎ ${list(p.writableBy)}`;
      if (p.editableOn?.length) t += ` · ⌨ ${list(p.editableOn)}`;
      if (!g.add(`  ${id} : ${mmText(t, DIAGRAM_LIMITS.longText)}`)) break;
    }
    if (k.machine) g.add(`  ${id} : «machine» ${mmText(k.machine)}`);
    if (k.constraints.length) {
      const head = k.enforceConstraints ? 'contraintes IMPOSÉES' : 'contraintes observées';
      g.add(`  note for ${id} "${mmText(`${head} : ${k.constraints.join(' · ')}`, 2 * DIAGRAM_LIMITS.longText)}"`);
    }
  }
  for (const k of d.classes) {
    const id = ids.get(k.id);
    if (k.extends && declared.has(ids.get(k.extends)) && declared.has(id)) g.add(`  ${ids.get(k.extends)} <|-- ${id}`, { edge: true });
    for (const rel of k.relations) {
      const to = ids.get(rel.target);
      if (!declared.has(id) || !declared.has(to)) continue;
      const arrow = rel.kind === 'composition' ? '*--' : rel.kind === 'physicallyLinked' ? 'o--' : '-->';
      g.add(`  ${id} ${arrow} "${mmText(rel.cardinality, 12)}" ${to} : ${mmText([rel.kind, rel.role].filter(Boolean).join(' · '))}`, { edge: true });
    }
  }
  for (const [i, dv] of (d.devices ?? []).entries()) {
    const id = `D${i}`;
    if (!g.add(`  class ${id}["${mmText(dv.id)}"]`)) break;
    declared.add(id);
    g.add(annotation('appareil', id));
    if (dv.kind) g.add(`  ${id} : classe ${mmText(dv.kind)}`);
    if (dv.capabilities.length) g.add(`  ${id} : capacités ${mmText(list(dv.capabilities, 8), DIAGRAM_LIMITS.longText)}`);
    if (dv.tags.length) g.add(`  ${id} : étiquettes ${mmText(list(dv.tags), DIAGRAM_LIMITS.longText)}`);
  }
  for (const dv of d.devices ?? []) {
    const id = devIds.get(dv.id), parent = devIds.get(dv.extends);
    if (dv.extends && declared.has(parent) && declared.has(id)) g.add(`  ${parent} <|-- ${id}`, { edge: true });
  }
  for (const [i, ag] of d.agents.entries()) {
    const id = `A${i}`;
    if (!g.add(`  class ${id}["${mmText(ag.id)}"]`)) break;
    declared.add(id);
    g.add(annotation('agent', id));
    if (ag.behavior) g.add(`  ${id} : «machine» ${mmText(ag.behavior)}`);
    if (ag.simulates) g.add(`  ${id} : simule ${mmText(ag.simulates)}`);
    if (ag.goals.length) g.add(`  ${id} : buts ${mmText(ag.goals.join(' · '), DIAGRAM_LIMITS.longText)}`);
    if (ag.extends && declared.has(ids.get(ag.extends))) g.add(`  ${ids.get(ag.extends)} <|-- ${id}`, { edge: true });
  }
  for (const [i, gen] of d.generators.entries()) {
    const id = `G${i}`;
    if (!g.add(`  class ${id}["${mmText(gen.id)}"]`)) break;
    declared.add(id);
    g.add(annotation('generateur', id));
    if (gen.kind) g.add(`  ${id} : genre ${mmText(gen.kind)}`);
    if (gen.produces && declared.has(ids.get(gen.produces))) g.add(`  ${id} ..> ${ids.get(gen.produces)} : produit`, { edge: true });
  }
  if (declared.size === 0) g.add('  class C_vide["aucune classe"]');
  return { mermaid: g.text(), truncated: g.truncated };
}

/** Une machine à états → stateDiagram-v2 (états, transitions : événement, garde, effets résumés ; entrée / sortie des états). */
export function stateDiagram(m) {
  const g = new Diagram('stateDiagram-v2');
  const ids = new Map(m.states.map((s, i) => [s.name, `S${i}`]));
  for (const s of m.states) {
    const id = ids.get(s.name);
    if (!g.add(`  state "${mmText(s.name)}" as ${id}`)) break;
    if (s.onEnter.length) g.add(`  ${id} : entrée ⇒ ${mmText(s.onEnter.map(actionText).join(' · '), DIAGRAM_LIMITS.longText)}`);
    if (s.onExit.length) g.add(`  ${id} : sortie ⇒ ${mmText(s.onExit.map(actionText).join(' · '), DIAGRAM_LIMITS.longText)}`);
  }
  if (m.initial && ids.has(m.initial)) g.add(`  [*] --> ${ids.get(m.initial)}`, { edge: true });
  for (const t of m.transitions) {
    if (!ids.has(t.from) || !ids.has(t.to)) continue;
    const label = [t.on ?? '?', ...(t.guard ? [`si ${t.guard}`] : []), ...(t.effect.length ? [`⇒ ${t.effect.map(actionText).join(', ')}`] : [])].join(' · ');
    if (!g.add(`  ${ids.get(t.from)} --> ${ids.get(t.to)} : ${mmText(label, DIAGRAM_LIMITS.longText)}`, { edge: true })) break;
  }
  return { mermaid: g.text(), truncated: g.truncated };
}

/** Une procédure → flowchart avec un sous-graphe (couloir) par rôle : étapes, enchaînements `next`, pré / postconditions, appareils exigés. */
export function procedureDiagram(proc) {
  const g = new Diagram('flowchart TB');
  const head = [`Procédure ${proc.id}`];
  const tags = [proc.mode, proc.enforceSteps ? 'IMPOSÉE enforceSteps' : 'observée', ...(proc.timeLimitSec ? [`≤ ${proc.timeLimitSec} s`] : []), ...(proc.autoStart ? ['démarrage auto'] : [])];
  const lines = [mmText(head.join(' ')), mmText(tags.filter(Boolean).join(' · '))];
  if (proc.deviceKinds?.length) lines.push(mmText(`appareils : ${list(proc.deviceKinds)}`));
  if (proc.requiresCaps?.length) lines.push(mmText(`capacités : ${list(proc.requiresCaps)}`, DIAGRAM_LIMITS.longText));
  if (proc.preconditions?.length) lines.push(mmText(`pré : ${proc.preconditions.join(' · ')}`, DIAGRAM_LIMITS.longText));
  if (proc.postconditions?.length) lines.push(mmText(`post : ${proc.postconditions.join(' · ')}`, DIAGRAM_LIMITS.longText));
  g.add(`  P0["${lines.join('<br>')}"]`);
  const ids = new Map(proc.steps.map((s, i) => [s.id, `E${i}`]));
  const roles = [...new Set(proc.steps.map((s) => s.role ?? ''))];
  const declared = new Set();
  roles.forEach((role, ri) => {
    if (!g.add(`  subgraph L${ri}["${mmText(role ? `Rôle ${role}` : 'Sans rôle')}"]`)) return;
    for (const s of proc.steps.filter((x) => (x.role ?? '') === role)) {
      const l = [mmText(s.id), mmText(`${s.action}${s.on ? ` sur ${s.on}` : ''}`)];
      if (s.description) l.push(mmText(s.description, DIAGRAM_LIMITS.longText));
      if (s.pre.length) l.push(mmText(`pré : ${(s.preText?.length ? s.preText : s.pre).join(' · ')}`, DIAGRAM_LIMITS.longText));
      if (s.post.length) l.push(mmText(`post : ${s.post.join(' · ')}`, DIAGRAM_LIMITS.longText));
      if (s.deviceKinds?.length) l.push(mmText(`appareils : ${list(s.deviceKinds)}`));
      if (s.requiresCaps?.length) l.push(mmText(`capacités : ${list(s.requiresCaps)}`, DIAGRAM_LIMITS.longText));
      if (!g.add(`    ${ids.get(s.id)}["${l.join('<br>')}"]`)) break;
      declared.add(ids.get(s.id));
    }
    g.close('  end');
  });
  const targets = new Set(proc.steps.flatMap((s) => s.next));
  const entries = proc.entry ? [proc.entry] : proc.steps.filter((s) => !targets.has(s.id)).map((s) => s.id);
  if (!entries.length && proc.steps.length) entries.push(proc.steps[0].id);
  for (const e of entries) if (declared.has(ids.get(e))) g.add(`  P0 --> ${ids.get(e)}`, { edge: true });
  let ends = false;
  for (const s of proc.steps) {
    const from = ids.get(s.id);
    if (!declared.has(from)) continue;
    if (!s.next.length) { ends = true; g.add(`  ${from} --> F0`, { edge: true }); }
    for (const n of s.next) if (declared.has(ids.get(n))) g.add(`  ${from} --> ${ids.get(n)}`, { edge: true });
  }
  if (ends) g.close('  F0(["fin"])');
  return { mermaid: g.text(), truncated: g.truncated };
}

/**
 * Lit, VALIDE puis dessine un domaine. `raw` : objet JSON déjà lu. @returns {{ok:true, domain, diagrams:{title,kind,mermaid,truncated}[]}|{ok:false, errors}}
 */
export function domainDiagrams(raw) {
  const v = validateDomain(raw);
  if (!v.ok) return { ok: false, errors: v.errors };
  const d = v.domain;
  const diagrams = [{ kind: 'class', title: 'Classes', ...classDiagram(d) }];
  for (const m of d.machines) diagrams.push({ kind: 'state', title: m.id, machine: m, ...stateDiagram(m) });
  for (const p of d.organisation.procedures) diagrams.push({ kind: 'procedure', title: p.id, procedure: p, ...procedureDiagram(p) });
  return { ok: true, domain: d, diagrams };
}

const fence = (mermaid) => '```mermaid\n' + mermaid + '\n```\n';
const truncNote = (x) => (x.truncated ? '\n> Diagramme **tronqué** : le modèle dépasse les limites de taille d’un diagramme.\n' : '');

/** Lit un fichier de domaine borné. @returns {{ok:true, raw}|{ok:false, errors:{path,msg}[]}} */
export function readDomainFile(file) {
  let size;
  try { size = statSync(file).size; } catch { return { ok: false, errors: [{ path: '', msg: `fichier introuvable : ${file}` }] }; }
  if (size > DIAGRAM_LIMITS.fileBytes) return { ok: false, errors: [{ path: '', msg: `fichier trop gros (${size} octets > ${DIAGRAM_LIMITS.fileBytes})` }] };
  try { return { ok: true, raw: JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) }; }
  catch (e) { return { ok: false, errors: [{ path: '', msg: `JSON invalide : ${String(e.message).slice(0, 200)}` }] }; }
}

/**
 * Page Markdown des diagrammes d’un domaine. `source` : chemin affiché ; `sourceLink` : lien relatif vers le fichier (facultatif, pour la doc HTML).
 * @returns {{ok:true, md, title, count}|{ok:false, errors}}
 */
export function domainPage(raw, { source = '', sourceLink = '', guideLink = '' } = {}) {
  const r = domainDiagrams(raw);
  if (!r.ok) return r;
  const d = r.domain;
  const title = `Diagrammes du domaine « ${mdText(d.name || d.id, 80)} »`;
  let md = `# ${title}\n\n`;
  // chemin affiché et lien : ceux de l’outil ou de la ligne de commande, nettoyés quand même (ni accent grave, ni parenthèse, ni saut de ligne)
  source = String(source).replace(/[`()[\]<>\s]+/g, '_').slice(0, 200);
  sourceLink = /^[A-Za-z0-9._/-]{1,300}$/.test(sourceLink) ? sourceLink : '';
  const src = source ? (sourceLink ?`[\`${source}\`](${sourceLink})` : `\`${source}\``) : 'le modèle';
  md += `> Page **générée** par \`tools/diagrams.mjs\` à partir de ${src} (domaine \`${d.id}\`, validé par \`validateDomain\`) : ne la modifiez pas, modifiez le modèle.${guideLink ? ` Lire ces diagrammes : [guide, chapitre 08](${guideLink}#7-diagrammes-générés).` : ''}\n\n`;
  if (d.description) md += `${mdText(d.description)}\n\n`;
  const cls = r.diagrams[0];
  md += `## Classes\n\nClasses, héritage (flèche creuse), relations avec cardinalité et rôle, classes d’appareil, agents et générateurs (annotés « appareil », « agent », « generateur » ; « abstraite » pour une classe abstraite). Légende des propriétés : \`+nom type = défaut unité · min…max\` (« ∶ » remplace les deux-points) ; ✎ rôles qui peuvent l’écrire (\`writableBy\`) ; ⌨ capacités d’appareil exigées pour la modifier (\`editableOn\`). Les contraintes sont en note : IMPOSÉES (\`enforceConstraints\`) ou seulement observées.\n\n${fence(cls.mermaid)}${truncNote(cls)}\n`;
  const machines = r.diagrams.filter((x) => x.kind === 'state');
  md += `## Machines à états\n\n`;
  if (!machines.length) md += 'Le domaine ne déclare aucune machine.\n\n';
  for (const x of machines) {
    const users = d.classes.filter((k) => k.machine === x.title).map((k) => k.id);
    const agents = d.agents.filter((a) => a.behavior === x.title).map((a) => a.id);
    md += `### Machine ${mdText(x.title)}\n\nStatut : **${x.machine.status === 'active' ? 'active (exécutée)' : 'déclarée (décrite seulement)'}**${users.length ? ` ; classes : ${users.map((u) => `\`${u}\``).join(', ')}` : ''}${agents.length ? ` ; agents : ${agents.map((u) => `\`${u}\``).join(', ')}` : ''}.${x.machine.description ? ` ${mdText(x.machine.description)}` : ''} Transitions : \`événement · si garde · ⇒ effets\`.\n\n${fence(x.mermaid)}${truncNote(x)}\n`;
  }
  const procs = r.diagrams.filter((x) => x.kind === 'procedure');
  md += `## Procédures\n\n`;
  if (!procs.length) md += 'Le domaine ne déclare aucune procédure.\n\n';
  else md += 'Une procédure par diagramme d’activité : un couloir (cadre) par rôle, les étapes et leurs enchaînements (`next`), les préconditions (texte `preText` s’il existe) et postconditions, les appareils (`deviceKinds`) et capacités (`requiresCaps`) exigés. « IMPOSÉE » : le moteur n’autorise que l’étape attendue (`enforceSteps`).\n\n';
  for (const x of procs) md += `### Procédure ${mdText(x.title)}\n\n${x.procedure.description ? mdText(x.procedure.description) + '\n\n' : ''}${fence(x.mermaid)}${truncNote(x)}\n`;
  return { ok: true, md, title, count: r.diagrams.length, diagrams: r.diagrams };
}

// ---------------------------------------------------------------------------------------------
// 4. Métamodèle M2 → diagramme de classes (dérivé de M2_KEYS)
// ---------------------------------------------------------------------------------------------
/**
 * Associations du M2 : la SEULE connaissance écrite à la main (les concepts et leurs attributs viennent de M2_KEYS). Une clé citée ici est dessinée
 * comme une association (et non comme un attribut). `contains` : composition (le concept contient l’autre) ; `ref` : référence par identifiant.
 * test/diagrams.test.mjs vérifie que chaque concept et chaque clé cités existent dans M2_KEYS (toute dérive est détectée).
 */
export const M2_ASSOCIATIONS = Object.freeze([
  ['domain', 'classes', 'class', '0..*', 'contains'],
  ['domain', 'machines', 'machine', '0..*', 'contains'],
  ['domain', 'organisation', 'organisation', '0..1', 'contains'],
  ['domain', 'agents', 'agent', '0..*', 'contains'],
  ['domain', 'generators', 'generator', '0..*', 'contains'],
  ['domain', 'devices', 'device', '0..*', 'contains'],
  ['domain', 'interaction', 'byDevice', '0..1', 'contains'],
  ['domain', 'representation', 'byDevice', '0..1', 'contains'],
  ['class', 'extends', 'class', '0..1', 'ref'],
  ['class', 'properties', 'property', '0..*', 'contains'],
  ['class', 'relations', 'relation', '0..*', 'contains'],
  ['class', 'representation', 'representation', '0..1', 'contains'],
  ['class', 'interaction', 'interaction', '0..1', 'contains'],
  ['class', 'machine', 'machine', '0..1', 'ref'],
  ['property', 'topological', 'topological', '0..1', 'contains'],
  ['relation', 'target', 'class', '1', 'ref'],
  ['machine', 'states', 'state', '1..*', 'contains'],
  ['machine', 'transitions', 'transition', '0..*', 'contains'],
  ['machine', 'initial', 'state', '1', 'ref'],
  ['transition', 'from', 'state', '1', 'ref'],
  ['transition', 'to', 'state', '1', 'ref'],
  ['organisation', 'roles', 'role', '0..*', 'contains'],
  ['organisation', 'procedures', 'procedure', '0..*', 'contains'],
  ['procedure', 'steps', 'step', '1..*', 'contains'],
  ['procedure', 'entry', 'step', '0..1', 'ref'],
  ['step', 'role', 'role', '1', 'ref'],
  ['step', 'on', 'class', '0..1', 'ref'],
  ['step', 'next', 'step', '0..*', 'ref'],
  ['device', 'extends', 'device', '0..1', 'ref'],
  ['agent', 'extends', 'class', '0..1', 'ref'],
  ['agent', 'perception', 'perception', '0..1', 'contains'],
  ['agent', 'behavior', 'machine', '0..1', 'ref'],
  ['generator', 'produces', 'class', '0..1', 'ref'],
  ['scene', 'domain', 'domain', '1', 'ref'],
  ['scene', 'meta', 'sceneMeta', '0..1', 'contains'],
  ['scene', 'generate', 'generate', '0..1', 'contains'],
  ['scene', 'instances', 'instance', '0..*', 'contains'],
  ['scene', 'assignments', 'assignment', '0..*', 'contains'],
  ['scene', 'agents', 'sceneAgent', '0..*', 'contains'],
  ['generate', 'generator', 'generator', '1', 'ref'],
  ['instance', 'class', 'class', '1', 'ref'],
  ['instance', 'overrides', 'overrides', '0..1', 'contains'],
  ['overrides', 'representation', 'representation', '0..1', 'contains'],
  ['overrides', 'interaction', 'interaction', '0..1', 'contains'],
  ['assignment', 'role', 'role', '1', 'ref'],
  ['sceneAgent', 'class', 'agent', '1', 'ref'],
  ['sceneAgent', 'role', 'role', '0..1', 'ref'],
].map(([from, key, to, card, kind]) => Object.freeze({ from, key, to, card, kind })));

/** Concepts du M2 qui décrivent une scène M0 (les autres décrivent un domaine M1). */
export const M2_SCENE_CONCEPTS = Object.freeze(['scene', 'sceneMeta', 'generate', 'instance', 'overrides', 'assignment', 'sceneAgent']);

const conceptLabel = (c) => c[0].toUpperCase() + c.slice(1);

/** Diagramme de classes du M2. `keys` / `assocs` : pour les tests (par défaut M2_KEYS et M2_ASSOCIATIONS). Lève une erreur sur toute incohérence. */
export function m2Diagram(keys = M2_KEYS, assocs = M2_ASSOCIATIONS) {
  const concepts = Object.keys(keys);
  for (const a of assocs) {
    if (!concepts.includes(a.from)) throw new Error(`association : concept inconnu de M2_KEYS : ${a.from}`);
    if (!concepts.includes(a.to)) throw new Error(`association : concept inconnu de M2_KEYS : ${a.to}`);
    if (!keys[a.from].includes(a.key)) throw new Error(`association : clé « ${a.key} » absente de M2_KEYS.${a.from}`);
  }
  const g = new Diagram('classDiagram');
  const id = (c) => `M2_${concepts.indexOf(c)}`;
  for (const c of concepts) {
    g.add(`  class ${id(c)}["${mmText(conceptLabel(c))}"]`);
    g.add(annotation(M2_SCENE_CONCEPTS.includes(c) ? 'M0' : 'M1', id(c)));
    for (const k of keys[c]) if (!assocs.some((a) => a.from === c && a.key === k)) g.add(`  ${id(c)} : +${mmText(k)}`);
  }
  for (const a of assocs) {
    g.add(`  ${id(a.from)} ${a.kind === 'contains' ? '*--' : '-->'} "${mmText(a.card, 12)}" ${id(a.to)} : ${mmText(a.kind === 'ref' ? `${a.key} réf.` : a.key)}`, { edge: true });
  }
  if (g.truncated) throw new Error('diagramme du M2 tronqué : limites à revoir');
  return g.text();
}

export function m2Page() {
  const md = `# Métamodèle M2 : diagramme de classes généré

> Page **générée** par \`tools/diagrams.mjs\` à partir de \`M2_KEYS\` (\`public/js/metamodel.js\`) : chaque concept du M2 est une classe, chaque clé permise un attribut, sauf les clés de la table d’associations de l’outil (\`M2_ASSOCIATIONS\`), dessinées comme des associations avec leur cardinalité. Composition (losange plein) : le concept contient l’autre ; flèche « réf. » : référence par identifiant. Elle remplace les diagrammes de conception d’origine du chapitre 06, § 3, restés tels quels mais périmés.

Concepts : ${Object.keys(M2_KEYS).length} (annotés « M1 » : ce qu’un fichier de domaine \`.xrm.json\` décrit ; « M0 » : ce qu’un fichier de scène \`.xrs.json\` décrit). Les vocabulaires fermés et les bornes ne figurent pas ici : voir le schéma JSON (\`npm run m2-schema\`, chapitre 18).

${fence(m2Diagram())}`;
  return { md, title: 'Métamodèle M2 : diagramme de classes généré' };
}

// ---------------------------------------------------------------------------------------------
// 5. Composants : modules et dépendances (import) de server/, public/js/, tools/
// ---------------------------------------------------------------------------------------------
export const COMPONENT_DIRS = Object.freeze(['server', 'public/js', 'tools']);
/** Nom de paquet npm (avec portée éventuelle) suivi d’un sous-chemin : tout autre spécificateur non relatif (texte d’un commentaire…) est ignoré. */
const NPM_SPEC = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:\/[A-Za-z0-9._~/-]*)?$/;

/** Les spécificateurs importés par un texte source : import … from, export … from, import '…', import('…') littéral. */
export function importsOf(src) {
  const out = new Set();
  const re = [
    /(?:^|\n)[ \t]*(?:import|export)\s[^;'"`]*?\sfrom\s*(['"])([^'"\n]{1,200})\1/g,
    /(?:^|\n)[ \t]*import\s*(['"])([^'"\n]{1,200})\1/g,
    /\bimport\(\s*(['"])([^'"\n]{1,200})\1\s*\)/g,
  ];
  for (const r of re) for (const m of src.matchAll(r)) out.add(m[2]);
  return [...out];
}

/** Graphe des modules. @returns {{modules:string[], packages:string[], edges:[string,string][]}} (chemins relatifs à la racine, triés) */
export function componentGraph(root = ROOT) {
  const files = [];
  for (const dir of COMPONENT_DIRS) {
    const abs = path.join(root, dir);
    if (!existsSync(abs)) continue;
    for (const n of readdirSync(abs).sort()) if (/\.m?js$/.test(n) && statSync(path.join(abs, n)).isFile()) files.push(`${dir}/${n}`);
  }
  if (files.length > DIAGRAM_LIMITS.modules) files.length = DIAGRAM_LIMITS.modules;
  const known = new Set(files);
  const edges = new Set(), packages = new Set();
  for (const f of files) {
    const abs = path.join(root, f);
    if (statSync(abs).size > DIAGRAM_LIMITS.fileBytes) continue;
    for (const spec of importsOf(readFileSync(abs, 'utf8'))) {
      if (spec.startsWith('node:')) continue;
      if (spec.startsWith('.')) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), spec));
        if (known.has(target)) edges.add(`${f}\n${target}`);
      } else if (NPM_SPEC.test(spec)) {
        const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        packages.add(pkg); edges.add(`${f}\npkg:${pkg}`);
      }
    }
  }
  return { modules: files, packages: [...packages].sort(), edges: [...edges].sort().map((e) => e.split('\n')) };
}

export function componentDiagram(root = ROOT) {
  const { modules, packages, edges } = componentGraph(root);
  const g = new Diagram('flowchart LR');
  const ids = new Map();
  COMPONENT_DIRS.forEach((dir, di) => {
    const mods = modules.filter((m) => path.posix.dirname(m) === dir);
    if (!mods.length) return;
    g.add(`  subgraph G${di}["${mmText(dir + '/')}"]`);
    for (const m of mods) { const id = `N${ids.size}`; ids.set(m, id); g.add(`    ${id}["${mmText(path.posix.basename(m))}"]`); }
    g.close('  end');
  });
  if (packages.length) {
    g.add('  subgraph GX["paquets npm"]');
    for (const p of packages) { const id = `N${ids.size}`; ids.set(`pkg:${p}`, id); g.add(`    ${id}[("${mmText(p)}")]`); }
    g.close('  end');
  }
  for (const [a, b] of edges) if (ids.has(a) && ids.has(b)) g.add(`  ${ids.get(a)} --> ${ids.get(b)}`, { edge: true });
  return { mermaid: g.text(), truncated: g.truncated, modules: modules.length, packages: packages.length, edges: edges.length };
}

export function componentsPage(root = ROOT) {
  const c = componentDiagram(root);
  const md = `# Composants : modules et dépendances (généré)

> Page **générée** par \`tools/diagrams.mjs\` à partir des \`import\` (statiques et \`import('…')\` littéraux) des fichiers de ${COMPONENT_DIRS.map((d) => `\`${d}/\``).join(', ')} : un cadre par dossier, une flèche par dépendance (A → B : A importe B). Les modules intégrés de Node (\`node:…\`) sont omis ; les paquets npm sont regroupés à part.

${c.modules} modules, ${c.packages} paquets npm, ${c.edges} dépendances. Les modules **purs partagés** (\`public/js/metamodel.js\`, \`expr.js\`, \`system.js\`, \`shared.js\`…) sont importés à la fois par le serveur, le client et les outils.

${fence(c.mermaid)}${truncNote(c)}`;
  return { md, title: 'Composants : modules et dépendances (généré)' };
}

// ---------------------------------------------------------------------------------------------
// 6. Domaines d’exemple versionnés (pour la documentation HTML et les tests)
// ---------------------------------------------------------------------------------------------
/** `domains/*.xrm.json`, `docs/guide/exemples/**\/*.xrm.json` et `docs/auteur/exemples/**\/*.xrm.json` (lot Z4 : l’exemple du guide de l’auteur), chemins relatifs à la racine, triés. */
export function exampleDomainFiles(root = ROOT) {
  const walk = (dir) => (existsSync(dir) ? readdirSync(dir).sort().flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; }) : []);
  const top = existsSync(path.join(root, 'domains')) ? readdirSync(path.join(root, 'domains')).sort().map((n) => path.join(root, 'domains', n)) : [];
  return [...top, ...walk(path.join(root, 'docs', 'guide', 'exemples')), ...walk(path.join(root, 'docs', 'auteur', 'exemples'))]
    .filter((f) => f.endsWith('.xrm.json') && statSync(f).isFile())
    .map((f) => path.relative(root, f).replace(/\\/g, '/'));
}

// ---------------------------------------------------------------------------------------------
// 7. Ligne de commande
// ---------------------------------------------------------------------------------------------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const outAt = argv.indexOf('--out');
  const out = outAt >= 0 ? argv[outAt + 1] : null;
  const rest = outAt >= 0 ? argv.filter((a, i) => i !== outAt && i !== outAt + 1) : argv;
  const emit = (md) => { if (out) { writeFileSync(out, md); console.error(`Écrit : ${out}`); } else process.stdout.write(md); };
  if (!rest.length || rest.includes('--help') || rest.includes('-h')) {
    console.error('Usage : node tools/diagrams.mjs <domaine.xrm.json> | --m2 | --components   [--out page.md]');
    process.exit(rest.length ? 0 : 2);
  }
  if (rest[0] === '--m2') emit(m2Page().md);
  else if (rest[0] === '--components') emit(componentsPage().md);
  else {
    const f = readDomainFile(rest[0]);
    const p = f.ok ? domainPage(f.raw, { source: path.basename(rest[0]) }) : f;
    if (!p.ok) {
      console.error(`Domaine refusé (${rest[0]}) : aucun diagramme produit.`);
      for (const e of p.errors.slice(0, 20)) console.error(`  ${e.path || '(racine)'} : ${e.msg}`);
      if (p.errors.length > 20) console.error(`  … et ${p.errors.length - 20} autre(s) erreur(s)`);
      process.exit(1);
    }
    emit(p.md);
  }
}
