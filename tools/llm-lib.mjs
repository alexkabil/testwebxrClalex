// Lot G — génération assistée par modèle de langage, VARIANTE A (outillage sans appel d’API) : bibliothèque commune de tools/llm-prompt.mjs,
// tools/llm-check.mjs et tools/llm-eval.mjs. Voir docs/18-generation-assistee.md.
//
// Rien ici n’appelle le réseau ni un modèle de langage : l’utilisateur copie la CONSIGNE dans l’assistant de son choix, colle la RÉPONSE dans un fichier,
// et ce module la vérifie. La réponse est un DOCUMENT HOSTILE :
//   - taille maximale (LLM_LIMITS.responseBytes) contrôlée AVANT toute analyse ;
//   - extraction BORNÉE du JSON (blocs ```json, sinon objets équilibrés repérés par un balayage qui compte la profondeur) ; JSON.parse seulement, jamais eval ;
//   - après analyse : profondeur, nombre de nœuds, longueur des textes et des clés bornés ; clés __proto__ / constructor / prototype REFUSÉES (la réponse
//     entière est rejetée) ;
//   - aucun code : textes qui ressemblent à du JavaScript refusés, pas de GLSL (le schéma exclut shader.code), actions opaques = noms ENREGISTRÉS dans
//     server/actions.js seulement (même dans une machine seulement « déclarée ») ;
//   - puis contrôle de forme (schéma JSON dérivé du M2, tools/m2-schema.mjs), validateDomain / validateScene (mêmes bornes M_LIMITS), et la part
//     STATIQUE du banc d’essai (server/domaincheck.js : aucun serveur, aucun réseau, aucune écriture).
// Un domaine généré n’est JAMAIS chargé : il est écrit, seulement si tout est valide, dans un dossier de sortie choisi (jamais domains/ par défaut).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDomain, validateScene, FORMAT_DOMAIN, FORMAT_SCENE, VERSION, ID, M_LIMITS, EVENT_KINDS, IMPLEMENTED_ACTIONS, CONTROLLED_ACTIONS, ROLE,
} from '../public/js/metamodel.js';
import { ROOTS, FUNCTIONS, FORBIDDEN_NAMES } from '../public/js/expr.js';
import { listActions } from '../server/actions.js';
import { checkStatic, buildReport, renderText as renderBench } from '../server/domaincheck.js';
import { buildSchemas } from './m2-schema.mjs';
import { validateSchema } from './json-schema-lite.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const LLM_LIMITS = Object.freeze({
  responseBytes: 256 * 1024,   // réponse collée : au-delà, refusée sans être lue
  descriptionChars: 4000,      // description de l’utilisateur
  promptChars: 60000,          // consigne produite (affichée ; dépassement = erreur)
  candidates: 6,               // blocs JSON examinés au plus
  depth: 24,                   // profondeur d’imbrication (un domaine réel en a moins de 10)
  nodes: 20000,                // valeurs JSON au total
  stringChars: 4000,           // longueur d’un texte
  keyChars: 64,                // longueur d’une clé
  feedbackItems: 30,           // points listés dans le retour d’erreurs
  messageChars: 300,           // longueur d’un message repris d’un validateur
});

/** Textes qui ressemblent à du code : refusés partout (noms, descriptions, expressions, arguments). Motifs choisis pour ne pas viser le français courant. */
export const CODE_PATTERNS = Object.freeze([
  [/\bfunction\s*\*?\s*[A-Za-z_$]*\s*\(/, 'définition de fonction'], [/=>/, 'fonction fléchée « => »'], [/\brequire\s*\(/, 'require('],
  [/\bimport\s*\(/, 'import('], [/\beval\s*\(/, 'eval('], [/\bnew\s+Function\b/, 'new Function'], [/\bprocess\.[A-Za-z]/, 'process.'],
  [/\bglobalThis\b/, 'globalThis'], [/\bwindow\.[A-Za-z]/, 'window.'], [/\bdocument\.[A-Za-z]/, 'document.'], [/<\s*\/?\s*script\b/i, 'balise <script>'],
  [/\bchild_process\b/, 'child_process'], [/\bfetch\s*\(/, 'fetch('], [/\bXMLHttpRequest\b/, 'XMLHttpRequest'], [/\bset(?:Timeout|Interval)\s*\(/, 'setTimeout / setInterval'],
  [/\bconsole\.[A-Za-z]/, 'console.'], [/\b(?:gl_FragColor|vec[234]\s*\(|(?:vec[234]|mat[234]|float)\s+\w+\s*\(|uniform\s+\w)/, 'code GLSL'],
]);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cut = (s, n = LLM_LIMITS.messageChars) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const keyPath = (base, k) => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? (base ? `${base}.${k}` : k) : `${base}[${JSON.stringify(String(k).slice(0, 40))}]`);

let SCHEMAS = null;
export const schemas = () => (SCHEMAS ??= buildSchemas());

/* ================================================================================================ extraction */
/**
 * Balaye un texte JSON SANS l’analyser : profondeur maximale et fin de la valeur qui commence à `start` (« { » ou « [ »). Chaînes et échappements suivis.
 * @returns {{ end: number, depth: number }|{ error: string, depth: number }}  end = indice après la valeur
 */
export function scanJson(text, start, maxDepth = LLM_LIMITS.depth) {
  let depth = 0, max = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') { depth++; if (depth > max) max = depth; if (depth > maxDepth) return { error: `imbrication trop profonde (plus de ${maxDepth} niveaux)`, depth }; }
    else if (c === '}' || c === ']') { depth--; if (depth === 0) return { end: i + 1, depth: max }; if (depth < 0) return { error: 'accolade fermante sans ouvrante', depth: max }; }
  }
  return { error: 'JSON inachevé (accolade ou crochet non fermé)', depth: max };
}

/**
 * Première erreur de syntaxe JSON d’un texte, en français : { pos, msg } (pos = indice dans le texte), ou null si le texte est du JSON strict.
 * Analyseur par descente récursive, appelé seulement après scanJson (profondeur déjà bornée). Ne construit aucune valeur.
 */
export function jsonSyntaxError(t) {
  let i = 0;
  const fail = (msg, at = i) => { throw Object.assign(new Error(msg), { pos: at }); };
  const show = (c) => (c === undefined ? 'la fin du texte' : `« ${c} »`);
  const ws = () => { while (i < t.length && ' \t\n\r'.includes(t[i])) i++; };
  const unexpected = (what) => {
    const c = t[i];
    if (c === '/' && (t[i + 1] === '/' || t[i + 1] === '*')) fail('commentaire interdit en JSON (// ou /* … */)');
    if (c === "'") fail('guillemets simples interdits : utilise des guillemets doubles « " »');
    if (/[A-Za-z_]/.test(c ?? '')) fail(`${what} attendu, trouvé un mot sans guillemets (${JSON.stringify(t.slice(i, i + 12))})`);
    fail(`${what} attendu, trouvé ${show(c)}`);
  };
  const str = () => {
    i++;
    while (i < t.length) {
      const c = t[i];
      if (c === '"') { i++; return; }
      if (c < ' ') fail('caractère de contrôle (retour à la ligne, tabulation) dans un texte : écris \\n ou retire-le');
      if (c === '\\') { const e = t[i + 1]; if (e === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(t.slice(i + 2, i + 6))) fail('échappement \\u invalide'); i += 6; continue; } if (!'"\\/bfnrt'.includes(e ?? '#')) fail(`échappement invalide « \\${e ?? ''} »`); i += 2; continue; }
      i++;
    }
    fail('texte non terminé (guillemet fermant manquant)');
  };
  const value = () => {
    ws();
    const c = t[i];
    if (c === '{') {
      i++; ws();
      if (t[i] === '}') { i++; return; }
      for (;;) {
        ws();
        if (t[i] !== '"') { if (t[i] === '}') fail('virgule en trop avant « } »'); unexpected('nom de clé entre guillemets doubles'); }
        str(); ws();
        if (t[i] !== ':') unexpected('« : »');
        i++; value(); ws();
        if (t[i] === ',') { i++; continue; }
        if (t[i] === '}') { i++; return; }
        unexpected('« , » ou « } »');
      }
    }
    if (c === '[') {
      i++; ws();
      if (t[i] === ']') { i++; return; }
      for (;;) {
        ws();
        if (t[i] === ']') fail('virgule en trop avant « ] »');
        value(); ws();
        if (t[i] === ',') { i++; continue; }
        if (t[i] === ']') { i++; return; }
        unexpected('« , » ou « ] »');
      }
    }
    if (c === '"') { str(); return; }
    const num = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(t.slice(i, i + 40));
    if (num && num[0]) { i += num[0].length; return; }
    for (const w of ['true', 'false', 'null']) if (t.startsWith(w, i)) { i += w.length; return; }
    unexpected('une valeur (texte, nombre, objet, liste, true, false ou null)');
  };
  try { value(); ws(); if (i < t.length) fail(`texte inattendu après la valeur : ${show(t[i])}`); return null; }
  catch (e) { return { pos: Math.min(e.pos ?? i, t.length), msg: e.message }; }
}

/** Ligne et colonne (à partir de 1) d’une position dans un texte. */
const lineCol = (text, pos) => { const before = text.slice(0, pos); const line = before.split('\n').length; return { line, col: pos - before.lastIndexOf('\n') }; };

/**
 * Parcourt une valeur déjà analysée : bornes (profondeur, nœuds, textes, clés) et clés interdites. Ne copie rien.
 * @returns {{ path: string, msg: string, code: string }[]}
 */
export function inspectValue(v, base = '') {
  const out = [];
  let nodes = 0;
  const walk = (x, p, depth) => {
    if (out.length >= 20) return;
    if (++nodes > LLM_LIMITS.nodes) { if (nodes === LLM_LIMITS.nodes + 1) out.push({ path: p, msg: `trop de valeurs (plus de ${LLM_LIMITS.nodes})`, code: 'taille' }); return; }
    if (depth > LLM_LIMITS.depth) { out.push({ path: p, msg: `imbrication trop profonde (plus de ${LLM_LIMITS.depth} niveaux)`, code: 'profondeur' }); return; }
    if (typeof x === 'string') { if (x.length > LLM_LIMITS.stringChars) out.push({ path: p, msg: `texte trop long (${x.length} > ${LLM_LIMITS.stringChars} caractères)`, code: 'taille' }); return; }
    if (Array.isArray(x)) { x.forEach((y, i) => walk(y, `${p}[${i}]`, depth + 1)); return; }
    if (isObj(x)) {
      for (const k of Object.keys(x)) {
        const pk = keyPath(p, k);
        if (FORBIDDEN_NAMES.includes(k) || k.startsWith('__')) { out.push({ path: pk, msg: `clé interdite « ${k.slice(0, 20)} » (prototype)`, code: 'prototype' }); continue; }
        if (k.length > LLM_LIMITS.keyChars) { out.push({ path: keyPath(p, k.slice(0, 20)), msg: `clé trop longue (${k.length} > ${LLM_LIMITS.keyChars} caractères)`, code: 'taille' }); continue; }
        walk(x[k], pk, depth + 1);
      }
    }
  };
  walk(v, base, 0);
  return out;
}

/** Les textes (et clés) qui ressemblent à du code. @returns {{ path, msg, code:'code' }[]} */
export function findCode(v, base = '') {
  const out = [];
  const test = (s, p) => { for (const [re, what] of CODE_PATTERNS) if (re.test(s)) { out.push({ path: p, msg: `code interdit [${what}] : « ${cut(s, 60)} »`, code: 'code' }); return; } };
  const walk = (x, p, d) => {
    if (out.length >= 20 || d > LLM_LIMITS.depth) return;
    if (typeof x === 'string') test(x, p);
    else if (Array.isArray(x)) x.forEach((y, i) => walk(y, `${p}[${i}]`, d + 1));
    else if (isObj(x)) for (const k of Object.keys(x)) { test(k, keyPath(p, k)); walk(x[k], keyPath(p, k), d + 1); }
  };
  walk(v, base, 0);
  return out;
}

/**
 * Extrait le ou les JSON d’une réponse (texte libre autour toléré). Ordre : blocs de code ``` (json ou sans langue) qui commencent par « { » ou « [ » ;
 * sinon, chaque valeur équilibrée qui commence par « { » hors d’un bloc déjà pris. Aucune évaluation : JSON.parse sur des morceaux bornés.
 * @returns {{ values: { value, source: string, at: {line,col} }[], errors: { path, msg, code }[], notes: string[] }}
 */
export function extractJson(text) {
  const errors = [], values = [], notes = [];
  if (typeof text !== 'string') return { values, errors: [{ path: '', msg: 'réponse illisible (texte attendu)', code: 'lecture' }], notes };
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > LLM_LIMITS.responseBytes) return { values, errors: [{ path: '', msg: `réponse trop grande (${bytes} octets > ${LLM_LIMITS.responseBytes}) : refusée sans être lue`, code: 'taille' }], notes };
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const pieces = [];
  for (const m of src.matchAll(/```[ \t]*([A-Za-z0-9_-]*)[^\n]*\n([\s\S]*?)```/g)) {
    const body = m[2];
    const off = body.search(/\S/);
    if (off < 0 || !'{['.includes(body[off])) continue;
    if (m[1] && !/^(json|json5|jsonc|javascript|js)$/i.test(m[1])) continue;
    pieces.push({ start: m.index + m[0].indexOf(body) + off, text: body, inner: off, fence: m[1] || 'sans langue' });
  }
  if (!pieces.length) {
    for (let i = src.indexOf('{'); i >= 0 && pieces.length < LLM_LIMITS.candidates + 1; i = src.indexOf('{', i + 1)) {
      const s = scanJson(src, i);
      if (s.error) { pieces.push({ start: i, text: src.slice(i), inner: 0, fence: null, scanError: s.error }); break; }
      pieces.push({ start: i, text: src.slice(i, s.end), inner: 0, fence: null });
      i = s.end - 1;
    }
  } else if (src.replace(/```[\s\S]*?```/g, '').match(/\{\s*"format"\s*:/)) notes.push('du JSON hors des blocs ``` a été ignoré : seuls les blocs de code sont lus');
  if (pieces.length > LLM_LIMITS.candidates) { errors.push({ path: '', msg: `trop de blocs JSON (plus de ${LLM_LIMITS.candidates}) : renvoie seulement le domaine et la scène`, code: 'taille' }); return { values, errors, notes }; }
  if (!pieces.length) { errors.push({ path: '', msg: 'aucun JSON trouvé dans la réponse', code: 'absent' }); return { values, errors, notes }; }
  for (const [n, p] of pieces.entries()) {
    const where = lineCol(src, p.start);
    const label = `bloc ${n + 1} (ligne ${where.line})`;
    const body = p.text.slice(p.inner);
    const sc = p.scanError ? { error: p.scanError } : scanJson(body, 0);
    if (sc.error) { errors.push({ path: label, msg: `JSON invalide : ${sc.error}`, code: sc.error.includes('profonde') ? 'profondeur' : 'json' }); continue; }
    const tail = body.slice(sc.end).trim();
    if (tail && p.fence) notes.push(`${label} : texte après la valeur JSON ignoré`);
    let value;
    try { value = JSON.parse(body.slice(0, sc.end)); }
    catch {
      // message en français et position calculés par notre propre analyseur (celui de JSON.parse change d’une version de Node à l’autre)
      const se = jsonSyntaxError(body.slice(0, sc.end)) ?? { pos: 0, msg: 'syntaxe JSON invalide' };
      const at = lineCol(src, p.start + se.pos);
      errors.push({ path: label, msg: `JSON invalide (ligne ${at.line}, colonne ${at.col}) : ${se.msg}`, code: 'json' });
      continue;
    }
    const bad = inspectValue(value, label);
    if (bad.length) { errors.push(...bad); continue; }
    values.push({ value, source: label, at: where });
  }
  return { values, errors, notes };
}

/**
 * Range les valeurs extraites : domaine (format xr-vem-domain) et scène (xr-vem-scene). Une enveloppe { "domaine": …, "scene": … } ou une liste est ouverte
 * sur UN niveau. @returns {{ domain, scene, errors, notes }}
 */
export function classify(values) {
  const domains = [], scenes = [], notes = [], errors = [];
  const take = (v, source) => {
    if (isObj(v) && v.format === FORMAT_DOMAIN) { domains.push({ doc: v, source }); return true; }
    if (isObj(v) && v.format === FORMAT_SCENE) { scenes.push({ doc: v, source }); return true; }
    return false;
  };
  for (const { value, source } of values) {
    if (take(value, source)) continue;
    const inner = Array.isArray(value) ? value.map((x, i) => [x, `${source}[${i}]`]) : isObj(value) ? Object.keys(value).map((k) => [value[k], keyPath(source, k)]) : [];
    const n = inner.filter(([x, s]) => take(x, s)).length;
    if (!n) notes.push(`${source} : ni domaine (format « ${FORMAT_DOMAIN} ») ni scène (format « ${FORMAT_SCENE} ») : ignoré`);
  }
  if (!domains.length) errors.push({ path: 'réponse', msg: `aucun domaine : un objet JSON avec "format": "${FORMAT_DOMAIN}" est attendu`, code: 'absent' });
  if (domains.length > 1) errors.push({ path: 'réponse', msg: `${domains.length} domaines : un seul est attendu`, code: 'plusieurs' });
  if (!scenes.length) errors.push({ path: 'réponse', msg: `aucune scène : un objet JSON avec "format": "${FORMAT_SCENE}" est attendu`, code: 'absent' });
  if (scenes.length > 1) errors.push({ path: 'réponse', msg: `${scenes.length} scènes : une seule est attendue`, code: 'plusieurs' });
  return { domain: domains[0] ?? null, scene: scenes[0] ?? null, errors, notes };
}

/** Actions opaques d’un domaine brut : leur nom doit être enregistré (server/actions.js), que la machine soit active ou seulement déclarée. */
export function checkOpaque(domain) {
  const out = [];
  const known = listActions();
  const acts = (list, p) => (Array.isArray(list) ? list : []).forEach((a, i) => {
    if (!isObj(a) || a.kind !== 'opaque') return;
    if (typeof a.name !== 'string' || !known.includes(a.name)) out.push({ path: `${p}[${i}].name`, msg: `action opaque « ${String(a.name ?? '').slice(0, 40)} » non enregistrée (server/actions.js)`, code: 'action' });
  });
  (Array.isArray(domain?.machines) ? domain.machines : []).forEach((m, i) => {
    if (!isObj(m)) return;
    (Array.isArray(m.states) ? m.states : []).forEach((s, j) => { if (isObj(s)) { acts(s.onEnter, `machines[${i}].states[${j}].onEnter`); acts(s.onExit, `machines[${i}].states[${j}].onExit`); } });
    (Array.isArray(m.transitions) ? m.transitions : []).forEach((t, j) => { if (isObj(t)) acts(t.effect, `machines[${i}].transitions[${j}].effect`); });
  });
  return out;
}

/* ================================================================================================ vérification */
/** Consigne de correction d’après la cause (première règle qui s’applique). */
const FIXES = [
  [/clé interdite/, () => 'Supprime cette clé : __proto__, constructor et prototype sont interdits.'],
  [/code interdit/, () => 'Remplace ce code par des DONNÉES : une action déclarative (setProperty, notify, sendSignal, startMachine) ou une action opaque enregistrée.'],
  [/action opaque/, () => `Utilise seulement une action enregistrée : ${listActions().join(', ')} ; sinon une action déclarative.`],
  [/clé inconnue/, () => 'Supprime cette clé : seules les clés du schéma sont permises.'],
  [/expression invalide/, () => `Réécris l’expression dans le langage permis : racines ${ROOTS.join(', ')} ; opérateurs = <> < <= > >= and or not implies + - * / ; textes entre apostrophes ; fonctions ${Object.keys(FUNCTIONS).join(', ')}.`],
  [/min supérieur à max/, () => 'Inverse les bornes : [min, max] avec min ≤ max.'],
  [/hors de l'intervalle|hors de l’intervalle/, () => 'Donne une valeur comprise dans l’intervalle « range » de la propriété.'],
  [/réservé aux humains/, () => 'Un agent ne tient qu’un rôle dont « actorKind » est "agent" ou "any" : change l’actorKind du rôle, ou retire ce rôle de l’agent.'],
  [/rôle inconnu/, () => 'Déclare ce rôle dans organisation.roles, ou utilise un rôle déjà déclaré.'],
  [/classe (parente |d'agent )?inconnue/, () => 'Déclare cette classe, ou corrige l’identifiant pour citer une classe déclarée.'],
  [/machine inconnue/, () => 'Déclare cette machine dans machines[], ou corrige l’identifiant.'],
  [/état (initial )?inconnu/, () => 'Cite un état déclaré dans « states » de la même machine.'],
  [/étape inconnue/, () => 'Cite une étape déclarée dans « steps » de la même procédure.'],
  [/générateur inconnu/, () => 'Cite un générateur déclaré dans « generators » du domaine.'],
  [/propriété inconnue/, () => 'Ne donne des valeurs qu’aux propriétés de la classe de l’instance (héritées comprises).'],
  [/vise le domaine/, () => 'Mets dans la scène "domain" = l’« id » du domaine.'],
  [/identifiant d'instance|identifiant d’instance|motif \^obj-/, () => 'Nomme les instances obj-0, obj-1, obj-2… (uniques).'],
  [/identifiant invalide|identifiant obligatoire|motif \^\[A-Za-z\]/, () => 'Identifiant : une lettre, puis lettres, chiffres, _ ou - (40 caractères au plus), sans espace ni accent.'],
  [/en double/, () => 'Rends cet identifiant unique.'],
  [/abstraite/, () => 'Instancie une classe concrète (sans "abstract": true).'],
  [/active|pas encore exécutable/, () => `Dans une machine "status": "active", n’utilise que ${IMPLEMENTED_ACTIONS.join(', ')} ; sinon mets "status": "declared".`],
  [/énuméré demande au moins 2/, () => 'Donne au moins deux valeurs à « values » (identifiants).'],
  [/valeur par défaut invalide/, () => 'Donne une valeur par défaut du bon type (et dans l’intervalle ou parmi les valeurs).'],
  [/caractères de contrôle|« < > »/, () => 'Retire de ce texte les caractères < > et les retours à la ligne.'],
  [/trop long/, () => 'Raccourcis ce texte sous la borne indiquée.'],
  [/trop d.éléments|trop d.entrées|trop de blocs|trop de valeurs/, () => 'Réduis le nombre d’éléments sous la borne indiquée.'],
  [/trop profond|imbrication/, () => 'Aplatis la structure : le M2 n’imbrique pas les objets si profondément.'],
  [/trop grande/, () => 'Renvoie une réponse plus courte : un domaine et une scène, sans répétition.'],
  [/JSON invalide|JSON inachevé/, () => 'Renvoie du JSON strict : guillemets doubles, pas de virgule finale, pas de commentaire, accolades fermées.'],
  [/aucun domaine|aucune scène|aucun JSON/, () => 'Renvoie le domaine ET la scène, chacun dans un bloc ```json.'],
  [/domaines :|scènes :/, () => 'Renvoie un seul domaine et une seule scène.'],
  [/obligatoire/, () => 'Ajoute ce champ.'],
  [/action inconnue/, () => `Dans allowedActions, utilise seulement : ${CONTROLLED_ACTIONS.join(', ')}.`],
  [/valeur parmi|attendu :|type attendu|type inconnu|valeur attendue|forme invalide|nombre|booléen|vrai ou faux|couleur/, () => 'Donne une valeur du type et de la forme indiqués.'],
];
export const fixFor = (msg) => (FIXES.find(([re]) => re.test(msg))?.[1]() ?? 'Corrige cette valeur selon la règle indiquée.');

/**
 * Vérifie une réponse (texte collé). Étapes : lecture et extraction bornées → gardes (prototype, code, actions opaques) → schéma → validateurs → banc
 * d’essai statique (seulement si tout ce qui précède est valide).
 * @param {string} text
 * @param {{ bench?: boolean }} [opts]
 * @returns {{ ok, refused, stage, errors, warnings, notes, domain, scene, normalized, bench }}
 *   errors / warnings : { doc: 'réponse'|'domaine'|'scène', path, msg, code, source, fix }
 */
export function checkResponse(text, { bench = true } = {}) {
  const res = { ok: false, refused: false, stage: 'extraction', errors: [], warnings: [], notes: [], domain: null, scene: null, normalized: null, bench: null };
  const add = (list, doc, source) => (e) => res[list].push({ doc, path: e.path ?? '', msg: cut(String(e.msg)), code: e.code ?? source, source, fix: fixFor(String(e.msg)) });

  const x = extractJson(text);
  res.notes.push(...x.notes);
  x.errors.forEach(add('errors', 'réponse', 'extraction'));
  // une clé interdite, une réponse trop grande ou trop profonde : réponse REFUSÉE entière (document hostile), rien d’autre n’est examiné
  if (x.errors.some((e) => ['prototype', 'taille', 'profondeur'].includes(e.code))) { res.refused = true; return res; }
  const c = classify(x.values);
  res.notes.push(...c.notes);
  // un bloc illisible explique déjà l’absence du domaine ou de la scène : on ne le répète pas
  const unreadable = x.errors.some((e) => e.code === 'json');
  c.errors.filter((e) => !(unreadable && e.code === 'absent')).forEach(add('errors', 'réponse', 'extraction'));
  res.domain = c.domain?.doc ?? null;
  res.scene = c.scene?.doc ?? null;
  if (!res.domain) return res;

  res.stage = 'contenu';
  const code = [...findCode(res.domain).map((e) => ['domaine', e]), ...(res.scene ? findCode(res.scene).map((e) => ['scène', e]) : [])];
  for (const [doc, e] of code) add('errors', doc, 'garde')(e);
  if (code.length) res.refused = true;
  checkOpaque(res.domain).forEach(add('errors', 'domaine', 'garde'));

  // validateurs (autorité) puis schéma (forme) ; une erreur du schéma au même chemin qu’une erreur du validateur n’est pas répétée
  const vd = validateDomain(res.domain);
  const vs = res.scene ? validateScene(res.scene, vd.domain) : null;
  const sd = validateSchema(schemas().domain, res.domain);
  const ss = res.scene ? validateSchema(schemas().scene, res.scene) : { errors: [] };
  const merge = (doc, validator, schema) => {
    const vPaths = new Set(validator.errors.map((e) => e.path));
    validator.errors.forEach(add('errors', doc, 'validateur'));
    schema.errors.filter((e) => !vPaths.has(e.path)).forEach(add('errors', doc, 'schéma'));
    const sPaths = new Set(schema.errors.map((e) => e.path));
    validator.warnings.filter((w) => !(sPaths.has(w.path) && /clé inconnue/.test(w.msg))).forEach(add('warnings', doc, 'validateur'));
  };
  merge('domaine', vd, sd);
  if (vs) merge('scène', vs, ss);
  if (res.errors.length) return res;

  res.normalized = { domain: vd.domain, scene: vs.scene };
  if (bench) {
    res.stage = 'banc';
    const st = checkStatic({ model: res.domain, scene: res.scene, source: { model: 'réponse (domaine)', scene: 'réponse (scène)' } });
    res.bench = buildReport({ layers: st.layers, domain: vd.domain });
    for (const l of res.bench.layers) for (const f of l.findings) {
      if (f.level === 'error') add('errors', 'banc', 'banc')({ path: f.where ? `${l.id} › ${f.where}` : l.id, msg: f.message + (f.advice ? ` (${f.advice})` : ''), code: f.code });
      else if (f.level === 'warn') add('warnings', 'banc', 'banc')({ path: f.where ? `${l.id} › ${f.where}` : l.id, msg: f.message + (f.advice ? ` (${f.advice})` : ''), code: f.code });
    }
  }
  res.stage = 'fin';
  res.ok = res.errors.length === 0;
  return res;
}

/* ================================================================================================ rendus */
const line = (e) => `${e.doc} › ${e.path || '(racine)'} : ${e.msg}`;

/** Rapport lisible par l’utilisateur. */
export function renderReport(res, { file = null } = {}) {
  const out = [];
  out.push(`VÉRIFICATION D’UNE RÉPONSE DE MODÈLE DE LANGAGE${file ? ` — ${file}` : ''}`);
  const verdict = res.ok ? '✔ VALIDE' : res.refused ? '✗ REFUSÉE (document hostile ou hors bornes)' : '✗ NON VALIDE';
  out.push(`Résultat : ${verdict}${res.domain ? ` — domaine « ${String(res.domain.id ?? '?').slice(0, 40)} »` : ''}`);
  out.push(`Étapes : extraction ${res.stage === 'extraction' ? '✗' : '✔'} · contenu (gardes, schéma, validateurs) ${res.stage === 'extraction' ? '–' : res.stage === 'contenu' ? '✗' : '✔'} · banc d’essai statique ${res.bench ? (res.bench.status === 'échec' ? '✗' : '✔') : '–'}`);
  for (const n of res.notes) out.push(`  note : ${n}`);
  if (res.errors.length) { out.push('', `Erreurs (${res.errors.length}) :`); for (const e of res.errors) out.push(`  ✗ [${e.source}] ${line(e)}`); }
  if (res.warnings.length) { out.push('', `Avertissements (${res.warnings.length}) :`); for (const w of res.warnings.slice(0, 40)) out.push(`  ⚠ [${w.source}] ${line(w)}`); }
  if (res.bench) out.push('', renderBench(res.bench, { verbose: false }));
  return out.join('\n');
}

/**
 * Le RETOUR D’ERREURS à recoller à l’assistant pour l’essai suivant : chemin JSON + cause + consigne de correction, sans paraphrase.
 * @param {object} res résultat de checkResponse
 * @param {{ attempt?: number }} [opts]
 */
export function renderFeedback(res, { attempt = null } = {}) {
  if (res.ok) return '';
  const out = [];
  const head = attempt ? ` (essai ${attempt})` : '';
  if (res.refused) out.push(`RETOUR DU VÉRIFICATEUR${head} : réponse REFUSÉE. Elle contient ce qui est interdit (code, clé de prototype, taille ou profondeur hors bornes).`);
  else out.push(`RETOUR DU VÉRIFICATEUR${head} : la réponse n’est pas encore valide.`);
  out.push('Corrige SEULEMENT les points ci-dessous, sans rien changer d’autre, puis renvoie le domaine ET la scène COMPLETS, chacun dans son propre bloc ```json.');
  out.push('');
  const n = LLM_LIMITS.feedbackItems;
  out.push(`Erreurs (${res.errors.length}) :`);
  res.errors.slice(0, n).forEach((e, i) => { out.push(`${i + 1}. ${line(e)}`); out.push(`   → ${e.fix}`); });
  if (res.errors.length > n) out.push(`… et ${res.errors.length - n} autre(s) : corrige d’abord celles-ci.`);
  const warn = res.warnings.filter((w) => w.source !== 'banc');
  if (warn.length && res.errors.length < n) {
    out.push('', `À corriger aussi (avertissements, ${warn.length}) :`);
    warn.slice(0, n - res.errors.length).forEach((w, i) => { out.push(`${i + 1}. ${line(w)}`); out.push(`   → ${w.fix}`); });
  }
  out.push('', 'Rappel : uniquement des données JSON (aucun code), seulement les clés du schéma, actions opaques enregistrées seulement'
    + ` (${listActions().join(', ')}), expressions du langage permis.`);
  return out.join('\n');
}

/* ================================================================================================ écriture */
/**
 * Écrit le domaine et la scène VALIDES dans `outDir` : `<id>.xrm.json` et `<id>.xrs.json` (id déjà validé : lettres, chiffres, _ et -). Jamais ailleurs :
 * chaque chemin est vérifié contenu dans le dossier. Refuse d’écraser sans `force`. Le document écrit est la réponse RELUE (JSON.parse puis JSON.stringify).
 * @returns {{ model: string, scene: string }}
 */
export function writeOutputs(res, outDir, { force = false } = {}) {
  if (!res?.ok || !res.domain || !res.scene) throw new Error('rien à écrire : la réponse n’est pas valide');
  if (typeof res.domain.id !== 'string' || !ID.test(res.domain.id)) throw new Error('identifiant de domaine invalide');
  const dir = path.resolve(outDir);
  const files = { model: path.join(dir, `${res.domain.id}.xrm.json`), scene: path.join(dir, `${res.domain.id}.xrs.json`) };
  for (const f of Object.values(files)) {
    if (path.dirname(f) !== dir) throw new Error(`chemin hors du dossier de sortie : ${f}`);
    if (!force && fs.existsSync(f)) throw new Error(`le fichier existe déjà : ${f} (option --force pour l’écraser)`);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(files.model, `${JSON.stringify(res.domain, null, 2)}\n`);
  fs.writeFileSync(files.scene, `${JSON.stringify(res.scene, null, 2)}\n`);
  return files;
}

/** Le dossier `domains/` du projet (pour avertir quand on y écrit explicitement). */
export const isInsideDomains = (dir) => { const d = path.resolve(dir), lib = path.join(ROOT, 'domains'); return d === lib || d.startsWith(lib + path.sep); };

/** Les commandes à lancer ensuite (rien n’est chargé automatiquement). */
export function nextSteps(files) {
  const rel = (p) => { const r = path.relative(process.cwd(), p); return (r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p).split(path.sep).join('/'); };
  const m = rel(files.model);
  return [
    'Prochaines étapes (RIEN n’a été chargé) :',
    `  1. banc d’essai complet (couches dynamiques comprises) : npm run bench -- ${m}`,
    `  2. relire les fichiers, puis charger le domaine :`,
    `       PowerShell : $env:DOMAIN="${m}"; npm start`,
    `       Bash       : DOMAIN=${m} npm start`,
    '     (ou depuis l’administration, bibliothèque de domaines, après l’avoir copié dans domains/ : voir docs/14).',
  ].join('\n');
}

/* ================================================================================================ lecture bornée */
/** Lit un fichier texte en refusant d’abord ce qui dépasse `max` octets (taille lue sur le disque, avant toute lecture). */
export function readBounded(file, max = LLM_LIMITS.responseBytes) {
  const st = fs.statSync(file);
  if (!st.isFile()) throw new Error(`${file} : pas un fichier`);
  if (st.size > max) { const e = new Error(`${file} : trop grand (${st.size} octets > ${max}) : refusé sans être lu`); e.code = 'TOO_BIG'; throw e; }
  return fs.readFileSync(file, 'utf8');
}

export { FORMAT_DOMAIN, FORMAT_SCENE, VERSION, ROLE, EVENT_KINDS };
