// Générateurs d'environnement (phase 5) : les types `ring`, `grid` et `scatter` déclarés par un domaine (M1, `generators[]`) deviennent
// EXÉCUTABLES. Une entrée `generate[]` de la scène (M0) — ou l'administration — lance un générateur qui produit des INSTANCES
// (`{ id, class, label, p, s, values, overrides }`, le format de `instances[]` d'une scène) à partir de paramètres validés.
// Voir docs/12-generateurs.md (usage) et docs/06-metamodele-mascaret.md § 6.4 (conception).
//
// Module PUR (aucun accès au réseau, aux fichiers ni à l'horloge) : partagé par le serveur (server/domain.js, server/admin.js) et les
// outils (tools/generate.mjs, tools/derive-lib.mjs).
//
// DÉTERMINISME : toute l'aléa vient d'un générateur à GRAINE (public/js/prng.js, jamais Math.random) ; même modèle + même graine + mêmes
// paramètres ⇒ mêmes instances, au bit près. Les positions sont arrondies au centimètre (comme les 24 objets d'origine), ce qui absorbe aussi
// les différences d'arrondi de Math.sin / Math.cos entre moteurs. L'ordre des tirages est FIXE (position, classe, taille, valeurs,
// représentation ; clés triées) : il fait partie du contrat, le changer changerait les environnements générés.
//
// SÛRETÉ : les paramètres sont RELUS champ par champ dans de NOUVEAUX objets (jamais recopiés : pas de pollution de prototype) ; toute clé
// inconnue, tout nombre non fini ou hors bornes, toute liste trop longue est une erreur avec son chemin JSON ; les contraintes sont des
// expressions de expr.js (analysées, jamais `eval`) évaluées avec un BUDGET (nombre d'évaluations et de nœuds) ; un placement impossible
// est une erreur claire, jamais une boucle infinie ni un résultat silencieusement tronqué.
import {
  resolveClass, instantiate, validateScene, getPropValue, FORMAT_SCENE, VERSION, GENERATOR_KINDS, ID,
} from '../public/js/metamodel.js';
import { parseExpr, evalExpr, formatError } from '../public/js/expr.js';
import { LIMITS } from '../public/js/shared.js';
import { mulberry32, hash32 } from '../public/js/prng.js';

export const GEN_LIMITS = {
  maxObjects: 200,        // objets au total (le monde en accepte au plus MAX_OBJECTS = 200 : server/world.js)
  entries: 20,            // entrées generate[] d'une scène
  rings: 20, count: 200, classes: 20, oneOf: 20, constraints: 8, valueKeys: 20, reprNodes: 60, reprDepth: 4,
  attempts: [1, 200], defaultAttempts: 30,
  evals: 50000,           // évaluations d'expressions de contrainte par exécution
  evalSteps: 300,         // nœuds évalués par expression
  num: 1e6,               // valeur absolue maximale d'un nombre de paramètre
  nodes: 600, depth: 7, text: 300, errors: 40,
  idMax: 999999999,       // INSTANCE_ID : obj-<1 à 9 chiffres>
};

/** Une erreur de modèle ou de placement : { path, msg }. Levée en interne, toujours rattrapée par runGenerator (jamais d'exception vers l'appelant). */
class GenError extends Error {
  constructor(path, msg) { super(msg); this.path = path; }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const round = (v, d) => +v.toFixed(d);
const round2 = (v) => +v.toFixed(2);
const shown = (v) => { try { const t = typeof v === 'number' ? String(v) : JSON.stringify(v); return t === undefined ? typeof v : (t.length > 30 ? `${t.slice(0, 30)}…` : t); } catch { return typeof v; } };
const keyName = (k) => String(k).slice(0, 30);
const TWO_PI = Math.PI * 2;

/* ------------------------------------------------------------- lecture des paramètres */
class Errs {
  constructor() { this.list = []; }
  add(path, msg) { if (this.list.length < GEN_LIMITS.errors) this.list.push({ path, msg }); }
  get length() { return this.list.length; }
}

/** Forme des paramètres reçus, AVANT toute lecture : profondeur, nombre de nœuds, longueur des textes. Itératif (pas de récursion sur une donnée hostile). */
function checkShape(v, path, e) {
  let nodes = 0;
  const stack = [[v, 0, path]];
  while (stack.length) {
    const [x, d, p] = stack.pop();
    if (++nodes > GEN_LIMITS.nodes) { e.add(path, `trop de données (plus de ${GEN_LIMITS.nodes} éléments)`); return false; }
    if (typeof x === 'string') { if (x.length > GEN_LIMITS.text) { e.add(p, `texte trop long (${x.length} > ${GEN_LIMITS.text} caractères)`); return false; } continue; }
    if (x === null || typeof x !== 'object') continue;
    if (d >= GEN_LIMITS.depth) { e.add(p, `trop profond (plus de ${GEN_LIMITS.depth} niveaux)`); return false; }
    if (Array.isArray(x)) { if (x.length > GEN_LIMITS.nodes) { e.add(p, `liste trop longue (${x.length} éléments)`); return false; } x.forEach((y, i) => stack.push([y, d + 1, `${p}[${i}]`])); }
    else for (const k of Object.keys(x)) stack.push([x[k], d + 1, `${p}.${keyName(k)}`]);
  }
  return true;
}

function checkKeys(o, allowed, path, e) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) e.add(`${path}.${keyName(k)}`, `clé inconnue (connues : ${allowed.join(', ')})`);
}

function readNumber(v, path, e, { min = -GEN_LIMITS.num, max = GEN_LIMITS.num, int = false, def } = {}) {
  if (v === undefined) return def;
  if (typeof v !== 'number' || !Number.isFinite(v)) { e.add(path, `nombre attendu (reçu : ${shown(v)})`); return def; }
  if (int && !Number.isInteger(v)) { e.add(path, `entier attendu (reçu : ${shown(v)})`); return def; }
  if (v < min || v > max) { e.add(path, `${int ? 'entier' : 'nombre'} entre ${min} et ${max} attendu (reçu : ${shown(v)})`); return def; }
  return v;
}

function readPair(v, path, e, { limit = LIMITS.xz, def } = {}) {
  if (v === undefined) return def;
  if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= limit)) { e.add(path, `attendu : [x, z] (deux nombres, au plus ${limit} en valeur absolue)`); return def; }
  return [v[0], v[1]];
}

function readText(v, path, e, { max = 28, def } = {}) {
  if (v === undefined) return def;
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u001f\u007f<>]/.test(v)) { e.add(path, `texte de 1 à ${max} caractères attendu (sans caractère de contrôle ni « < > »)`); return def; }
  return v;
}

/* ---- « specs » : un nombre fixe, ou une valeur calculée par objet (tirage ou suite) */
const SPEC_KEYS = ['min', 'max', 'round', 'base', 'step', 'mod', 'oneOf', 'mode'];
const isSpecLike = (v) => isObj(v) && Object.keys(v).length > 0 && Object.keys(v).every((k) => SPEC_KEYS.includes(k));

/**
 * Lit une valeur de paramètre qui peut varier d'un objet à l'autre :
 *   - un littéral (nombre, ou, si `any`, texte / booléen / null) ;
 *   - `{ min, max, round? }`                    tirage uniforme dans [min, max] (arrondi à `round` décimales) ;
 *   - `{ base?, step, mod?, round? }`           suite : base + ((n × step) mod `mod`), n = rang de l'objet (0, 1, 2…) ; `mod` peut valoir "2pi" ;
 *   - `{ oneOf: [...], mode?: 'cycle'|'random' }` une valeur de la liste, à tour de rôle (défaut) ou tirée.
 */
function readSpec(v, path, e, { any = false, lo = -GEN_LIMITS.num, hi = GEN_LIMITS.num } = {}) {
  if (v === undefined) return undefined;
  if (typeof v === 'number') { if (!Number.isFinite(v) || v < lo || v > hi) { e.add(path, `nombre entre ${lo} et ${hi} attendu (reçu : ${shown(v)})`); return undefined; } return { t: 'lit', v }; }
  if (any && (typeof v === 'boolean' || v === null)) return { t: 'lit', v };
  if (any && typeof v === 'string') { if (v.length > 200 || /[\u0000-\u001f\u007f<>]/.test(v)) { e.add(path, 'texte de 200 caractères au plus, sans caractère de contrôle ni « < > »'); return undefined; } return { t: 'lit', v }; }
  if (!isObj(v)) { e.add(path, `${any ? 'valeur simple' : 'nombre'} ou spécification { min, max } / { base, step } / { oneOf } attendu (reçu : ${shown(v)})`); return undefined; }
  if (own(v, 'oneOf')) {
    checkKeys(v, ['oneOf', 'mode'], path, e);
    if (!Array.isArray(v.oneOf) || v.oneOf.length < 1 || v.oneOf.length > GEN_LIMITS.oneOf) { e.add(`${path}.oneOf`, `liste de 1 à ${GEN_LIMITS.oneOf} valeurs attendue`); return undefined; }
    const list = [];
    v.oneOf.forEach((x, i) => { const s = readSpec(x, `${path}.oneOf[${i}]`, e, { any, lo, hi }); if (s?.t === 'lit') list.push(s.v); else if (s) e.add(`${path}.oneOf[${i}]`, 'une valeur simple est attendue (pas de spécification imbriquée)'); });
    const mode = v.mode === undefined ? 'cycle' : v.mode;
    if (mode !== 'cycle' && mode !== 'random') { e.add(`${path}.mode`, 'attendu : cycle ou random'); return undefined; }
    return list.length === v.oneOf.length ? { t: 'oneOf', list, mode } : undefined;
  }
  if (own(v, 'min') || own(v, 'max')) {
    checkKeys(v, ['min', 'max', 'round'], path, e);
    const min = readNumber(v.min, `${path}.min`, e, { min: lo, max: hi }), max = readNumber(v.max, `${path}.max`, e, { min: lo, max: hi });
    if (min === undefined || max === undefined) { if (v.min === undefined || v.max === undefined) e.add(path, '« min » et « max » sont tous deux obligatoires'); return undefined; }
    if (min > max) { e.add(path, `min (${min}) supérieur à max (${max})`); return undefined; }
    const rnd = readNumber(v.round, `${path}.round`, e, { min: 0, max: 6, int: true, def: undefined });
    return { t: 'range', min, max, round: rnd };
  }
  checkKeys(v, ['base', 'step', 'mod', 'round'], path, e);
  if (v.step === undefined && v.base === undefined) { e.add(path, 'spécification vide : { min, max }, { base, step } ou { oneOf } attendu'); return undefined; }
  const base = readNumber(v.base, `${path}.base`, e, { def: 0 }), step = readNumber(v.step, `${path}.step`, e, { def: 0 });
  let mod;
  if (v.mod !== undefined) {
    if (v.mod === '2pi') mod = TWO_PI;
    else { mod = readNumber(v.mod, `${path}.mod`, e, { min: 1e-9 }); if (v.mod !== undefined && mod === undefined && typeof v.mod !== 'number') e.add(`${path}.mod`, 'nombre strictement positif ou "2pi" attendu'); }
  }
  const rnd = readNumber(v.round, `${path}.round`, e, { min: 0, max: 6, int: true, def: undefined });
  return { t: 'seq', base, step, mod, round: rnd };
}

/** Résout une spec pour l'objet de rang `n` (tire dans `rng` seulement pour les specs aléatoires). */
function resolveSpec(s, n, rng) {
  switch (s.t) {
    case 'lit': return s.v;
    case 'range': { const v = s.min + rng() * (s.max - s.min); return s.round === undefined ? v : round(v, s.round); }
    case 'seq': { const raw = n * s.step; const v = s.base + (s.mod === undefined ? raw : raw % s.mod); return s.round === undefined ? v : round(v, s.round); }
    case 'oneOf': return s.mode === 'random' ? s.list[Math.min(s.list.length - 1, Math.floor(rng() * s.list.length))] : s.list[n % s.list.length];
    default: return undefined;
  }
}

/* ---- arbre de représentation (surcharges d'instance) : des feuilles-specs dans une structure libre mais bornée */
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,30}$/;
function readTree(v, path, e, budget, depth = 0) {
  if (isSpecLike(v) || !isObj(v)) {
    const s = readSpec(v, path, e, { any: true });
    return s ? { leaf: s } : null;
  }
  if (depth >= GEN_LIMITS.reprDepth) { e.add(path, `trop profond (plus de ${GEN_LIMITS.reprDepth} niveaux)`); return null; }
  const out = { node: [] };
  for (const k of Object.keys(v).sort()) {
    if (--budget.n < 0) { e.add(path, `trop de champs (plus de ${GEN_LIMITS.reprNodes})`); return null; }
    if (!KEY.test(k)) { e.add(`${path}.${keyName(k)}`, 'nom de champ invalide'); continue; }
    const child = readTree(v[k], `${path}.${k}`, e, budget, depth + 1);
    if (child) out.node.push([k, child]);
  }
  return out;
}
function resolveTree(t, n, rng) {
  if (t.leaf) return resolveSpec(t.leaf, n, rng);
  const out = {};
  for (const [k, c] of t.node) out[k] = resolveTree(c, n, rng);
  return out;
}

/* ---- paramètres communs et propres à chaque type */
const COMMON_KEYS = ['classes', 'classMode', 'size', 'label', 'values', 'representation', 'interaction', 'constraints', 'minDistance', 'maxAttempts', 'onReject'];
const KIND_KEYS = { ring: ['rings', 'jitter'], grid: ['cols', 'rows', 'layers', 'spacing', 'spacingY', 'y', 'center', 'jitter'], scatter: ['count', 'area', 'y'] };
const INTERACTION_KEYS = ['selectable', 'blocksRay', 'hoverable', 'morph'];

/**
 * Lit les paramètres d'un générateur. @returns {object|null} paramètres NORMALISÉS (nouveaux objets, défauts remplis), null si une erreur a été ajoutée.
 * `decl` = { id, kind, produces?, params } du modèle ; `raw` = les paramètres à lire (ceux du modèle, ou un remplacement venu de l'administration).
 */
function readParams(model, decl, raw, path, e) {
  const before = e.length;
  if (!GENERATOR_KINDS.includes(decl.kind)) { e.add(`${path}`, `type de générateur inconnu : « ${keyName(decl.kind)} » (attendu : ${GENERATOR_KINDS.join(', ')})`); return null; }
  if (!isObj(raw)) { e.add(path, 'les paramètres doivent être un objet'); return null; }
  if (!checkShape(raw, path, e)) return null;
  checkKeys(raw, [...COMMON_KEYS, ...KIND_KEYS[decl.kind]], path, e);
  const P = { kind: decl.kind };

  // classes produites (en alternance ou tirées) : `classes`, sinon la classe `produces` du générateur
  let classes = decl.produces ? [decl.produces] : [];
  if (raw.classes !== undefined) {
    if (!Array.isArray(raw.classes) || raw.classes.length < 1 || raw.classes.length > GEN_LIMITS.classes) { e.add(`${path}.classes`, `liste de 1 à ${GEN_LIMITS.classes} identifiants de classes attendue`); classes = []; }
    else classes = raw.classes.map((c, i) => { if (typeof c !== 'string' || !ID.test(c)) { e.add(`${path}.classes[${i}]`, 'identifiant de classe attendu'); return null; } return c; }).filter(Boolean);
  }
  if (!classes.length && !e.list.some((x) => x.path.startsWith(`${path}.classes`))) e.add(path, 'aucune classe à produire : renseignez « produces » (générateur) ou « classes » (paramètres)');
  const resolved = new Map();
  classes.forEach((c, i) => {
    const k = resolveClass(model, c);
    const at = raw.classes !== undefined ? `${path}.classes[${i}]` : `${path.replace(/\.params$/, '')}.produces`;
    if (!k) e.add(at, `classe inconnue : « ${c} »`);
    else if (k.abstract) e.add(at, `la classe « ${c} » est abstraite : elle ne s’instancie pas`);
    else resolved.set(c, k);
  });
  P.classes = classes;
  P.classMode = raw.classMode === undefined ? 'cycle' : raw.classMode;
  if (P.classMode !== 'cycle' && P.classMode !== 'random') { e.add(`${path}.classMode`, 'attendu : cycle ou random'); P.classMode = 'cycle'; }

  P.size = readSpec(raw.size, `${path}.size`, e, { lo: LIMITS.scale[0], hi: LIMITS.scale[1] });
  P.label = readText(raw.label, `${path}.label`, e, { def: 'Objet' });
  P.minDistance = readNumber(raw.minDistance, `${path}.minDistance`, e, { min: 0, max: 1000, def: 0 });
  P.maxAttempts = readNumber(raw.maxAttempts, `${path}.maxAttempts`, e, { min: GEN_LIMITS.attempts[0], max: GEN_LIMITS.attempts[1], int: true, def: GEN_LIMITS.defaultAttempts });
  P.onReject = raw.onReject === undefined ? 'error' : raw.onReject;
  if (P.onReject !== 'error' && P.onReject !== 'skip') { e.add(`${path}.onReject`, 'attendu : error ou skip'); P.onReject = 'error'; }

  // valeurs de propriétés : chaque nom doit exister dans TOUTES les classes produites
  P.values = [];
  if (raw.values !== undefined) {
    if (!isObj(raw.values)) e.add(`${path}.values`, 'doit être un objet { propriété: valeur }');
    else {
      const names = Object.keys(raw.values).sort();
      if (names.length > GEN_LIMITS.valueKeys) e.add(`${path}.values`, `trop de propriétés (${names.length} > ${GEN_LIMITS.valueKeys})`);
      for (const name of names.slice(0, GEN_LIMITS.valueKeys)) {
        if (!ID.test(name)) { e.add(`${path}.values.${keyName(name)}`, 'nom de propriété invalide'); continue; }
        const lacking = [...resolved.entries()].filter(([, k]) => !k.properties.some((p) => p.name === name)).map(([id]) => id);
        if (lacking.length) { e.add(`${path}.values.${name}`, `propriété inconnue pour la classe « ${lacking[0]} »`); continue; }
        const s = readSpec(raw.values[name], `${path}.values.${name}`, e, { any: true });
        if (s) P.values.push([name, s]);
      }
    }
  }
  P.representation = null;
  if (raw.representation !== undefined) {
    if (!isObj(raw.representation)) e.add(`${path}.representation`, 'doit être un objet (surcharges de représentation : anim, material, shape…)');
    else P.representation = readTree(raw.representation, `${path}.representation`, e, { n: GEN_LIMITS.reprNodes });
  }
  P.interaction = null;
  if (raw.interaction !== undefined) {
    if (!isObj(raw.interaction)) e.add(`${path}.interaction`, 'doit être un objet');
    else {
      checkKeys(raw.interaction, INTERACTION_KEYS, `${path}.interaction`, e);
      P.interaction = {};
      for (const k of INTERACTION_KEYS) if (raw.interaction[k] !== undefined) { if (typeof raw.interaction[k] === 'boolean') P.interaction[k] = raw.interaction[k]; else e.add(`${path}.interaction.${k}`, 'vrai ou faux attendu'); }
    }
  }
  // contraintes de placement : expressions de expr.js, analysées ici (erreur de syntaxe = erreur de paramètre, avec la position)
  P.constraints = [];
  if (raw.constraints !== undefined) {
    if (!Array.isArray(raw.constraints) || raw.constraints.length > GEN_LIMITS.constraints) e.add(`${path}.constraints`, `liste d’au plus ${GEN_LIMITS.constraints} expressions attendue`);
    else raw.constraints.forEach((src, i) => {
      const at = `${path}.constraints[${i}]`;
      if (typeof src !== 'string') { e.add(at, 'une expression (texte) est attendue'); return; }
      const p = parseExpr(src);
      if (!p.ok) { e.add(at, `expression invalide : ${formatError(p.error)}`); return; }
      P.constraints.push({ src, ast: p.ast, pairwise: p.refs.some((r) => r.root === 'other'), path: at });
    });
  }

  switch (decl.kind) {
    case 'ring': {
      P.jitter = readNumber(raw.jitter, `${path}.jitter`, e, { min: 0, max: 50, def: 0 });
      P.rings = [];
      if (!Array.isArray(raw.rings) || raw.rings.length < 1 || raw.rings.length > GEN_LIMITS.rings) e.add(`${path}.rings`, `liste de 1 à ${GEN_LIMITS.rings} anneaux attendue`);
      else {
        raw.rings.forEach((r, i) => {
          const at = `${path}.rings[${i}]`;
          if (!isObj(r)) { e.add(at, 'un anneau est un objet { count, radius, y, … }'); return; }
          checkKeys(r, ['count', 'radius', 'y', 'yStep', 'yCycle', 'size', 'phase', 'center', 'jitter'], at, e);
          if (r.count === undefined) e.add(`${at}.count`, 'obligatoire');
          if (r.radius === undefined) e.add(`${at}.radius`, 'obligatoire');
          P.rings.push({
            count: readNumber(r.count, `${at}.count`, e, { min: 1, max: GEN_LIMITS.count, int: true, def: 1 }),
            radius: readNumber(r.radius, `${at}.radius`, e, { min: 0.1, max: LIMITS.xz, def: 1 }),
            y: readNumber(r.y, `${at}.y`, e, { min: LIMITS.yMin, max: LIMITS.yMax, def: 1.2 }),
            yStep: readNumber(r.yStep, `${at}.yStep`, e, { min: -50, max: 50, def: 0 }),
            yCycle: readNumber(r.yCycle, `${at}.yCycle`, e, { min: 1, max: 50, int: true, def: 1 }),
            size: readSpec(r.size, `${at}.size`, e, { lo: LIMITS.scale[0], hi: LIMITS.scale[1] }),
            phase: readNumber(r.phase, `${at}.phase`, e, { min: -TWO_PI * 10, max: TWO_PI * 10, def: 0 }),
            center: readPair(r.center, `${at}.center`, e, { def: [0, 0] }),
            jitter: readNumber(r.jitter, `${at}.jitter`, e, { min: 0, max: 50, def: undefined }),
          });
        });
        const total = P.rings.reduce((a, r) => a + r.count, 0);
        if (total > GEN_LIMITS.maxObjects) e.add(`${path}.rings`, `${total} objets demandés : au plus ${GEN_LIMITS.maxObjects}`);
      }
      break;
    }
    case 'grid': {
      P.cols = readNumber(raw.cols, `${path}.cols`, e, { min: 1, max: GEN_LIMITS.count, int: true, def: 1 });
      P.rows = readNumber(raw.rows, `${path}.rows`, e, { min: 1, max: GEN_LIMITS.count, int: true, def: 1 });
      P.layers = readNumber(raw.layers, `${path}.layers`, e, { min: 1, max: GEN_LIMITS.count, int: true, def: 1 });
      if (raw.cols === undefined) e.add(`${path}.cols`, 'obligatoire');
      if (raw.rows === undefined) e.add(`${path}.rows`, 'obligatoire');
      if (P.cols * P.rows * P.layers > GEN_LIMITS.maxObjects) e.add(path, `grille de ${P.cols} × ${P.rows} × ${P.layers} = ${P.cols * P.rows * P.layers} objets : au plus ${GEN_LIMITS.maxObjects}`);
      if (Array.isArray(raw.spacing)) {
        const sp = raw.spacing;
        if (sp.length !== 2 || !sp.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0.05 && n <= 100)) { e.add(`${path}.spacing`, 'attendu : un nombre, ou [x, z], entre 0,05 et 100 m'); P.spacing = [1, 1]; }
        else P.spacing = [sp[0], sp[1]];
      } else { const s = readNumber(raw.spacing, `${path}.spacing`, e, { min: 0.05, max: 100, def: 1 }); P.spacing = [s, s]; }
      P.spacingY = readNumber(raw.spacingY, `${path}.spacingY`, e, { min: 0.05, max: 100, def: 1 });
      P.y = readNumber(raw.y, `${path}.y`, e, { min: LIMITS.yMin, max: LIMITS.yMax, def: 1.2 });
      P.center = readPair(raw.center, `${path}.center`, e, { def: [0, 0] });
      P.jitter = readNumber(raw.jitter, `${path}.jitter`, e, { min: 0, max: 50, def: 0 });
      break;
    }
    case 'scatter': {
      P.count = readNumber(raw.count, `${path}.count`, e, { min: 1, max: GEN_LIMITS.count, int: true, def: 1 });
      if (raw.count === undefined) e.add(`${path}.count`, 'obligatoire');
      P.y = readSpec(raw.y, `${path}.y`, e, { lo: LIMITS.yMin, hi: LIMITS.yMax }) ?? { t: 'lit', v: 1.2 };
      P.area = null;   // null : le disque de la zone navigable
      if (raw.area !== undefined) {
        const a = raw.area, at = `${path}.area`;
        if (!isObj(a)) e.add(at, 'doit être un objet { shape: "disc"|"rect", … }');
        else if (a.shape === 'rect') {
          checkKeys(a, ['shape', 'min', 'max'], at, e);
          const lo = readPair(a.min, `${at}.min`, e), hi = readPair(a.max, `${at}.max`, e);
          if (!lo || !hi) { if (a.min === undefined || a.max === undefined) e.add(at, '« min » et « max » sont obligatoires pour un rectangle'); }
          else if (lo[0] >= hi[0] || lo[1] >= hi[1]) e.add(at, 'rectangle vide : min doit être strictement inférieur à max');
          else P.area = { shape: 'rect', min: lo, max: hi };
        } else if (a.shape === 'disc') {
          checkKeys(a, ['shape', 'center', 'radius', 'innerRadius'], at, e);
          const radius = readNumber(a.radius, `${at}.radius`, e, { min: 0.1, max: LIMITS.xz });
          const inner = readNumber(a.innerRadius, `${at}.innerRadius`, e, { min: 0, max: LIMITS.xz, def: 0 });
          if (radius !== undefined && inner >= radius) e.add(`${at}.innerRadius`, `le rayon intérieur (${inner}) doit être inférieur au rayon (${radius})`);
          P.area = { shape: 'disc', center: readPair(a.center, `${at}.center`, e, { def: [0, 0] }), radius: radius ?? null, innerRadius: inner };
        } else e.add(`${at}.shape`, 'attendu : disc ou rect');
      }
      break;
    }
    default: break;
  }
  return e.length > before ? null : P;
}

/** Nombre d'objets que produiront ces paramètres normalisés. */
const plannedCount = (P) => (P.kind === 'ring' ? P.rings.reduce((a, r) => a + r.count, 0) : P.kind === 'grid' ? P.cols * P.rows * P.layers : P.count);

/* ------------------------------------------------------------------------ validation d'une déclaration */
/**
 * Valide les paramètres d'un générateur DÉCLARÉ (sans l'exécuter) : types, bornes, classes, valeurs, expressions. Sert au chargement d'un domaine
 * (un générateur invalide arrête le serveur, comme une machine invalide) et à l'administration. @returns {{ok:boolean, errors:{path,msg}[]}}
 */
export function validateGeneratorDecl(model, decl, { path = 'generators[0]', params } = {}) {
  const e = new Errs();
  const P = readParams(model, decl, params ?? decl.params ?? {}, `${path}.params`, e);
  return { ok: !!P && e.length === 0, errors: e.list };
}

/* ------------------------------------------------------------------------ exécution */
const snapshotOf = (model, inst, def) => ({ id: inst.id, label: def.label, classId: inst.class, p: def.p.slice(), x: def.p[0], y: def.p[1], z: def.p[2], s: def.s, selectable: def.selectable });

/**
 * Exécute UN générateur. @param {object} model  domaine validé (M1) · @param {object} decl  un élément de `model.generators`
 * @param {{
 *   seed?:number, params?:object, floorRadius?:number, maxObjects?:number,
 *   existing?:{id:string,classId?:string,label?:string,p:number[],s?:number}[],   objets déjà présents (contrainte `other`, minDistance)
 *   baseCount?:number,                                                            nombre d'objets déjà présents (limite)
 *   startId?:number, takenIds?:Set<string>, path?:string, where?:string
 * }} opts
 * @returns {{ok:true, instances:object[], report:object, nextId:number}|{ok:false, errors:{path,msg}[]}}
 */
export function runGenerator(model, decl, opts = {}) {
  const {
    params, floorRadius = 18, existing = [], baseCount = existing.length, startId = 0, takenIds = new Set(),
    path = 'generators[0]', where = `générateur « ${decl.id} »`,
  } = opts;
  const maxObjects = Math.min(GEN_LIMITS.maxObjects, Number.isInteger(opts.maxObjects) ? opts.maxObjects : GEN_LIMITS.maxObjects);
  const seed = Number.isInteger(opts.seed) && opts.seed >= 0 && opts.seed < 2 ** 32 ? opts.seed : (Number.isInteger(decl.seed) ? decl.seed : hash32(`0:${decl.id}`));
  const e = new Errs();
  const P = readParams(model, decl, params ?? decl.params ?? {}, `${path}.params`, e);
  if (!P || e.length) return { ok: false, errors: e.list };
  try {
    return { ok: true, ...place(model, decl, P, { seed, floorRadius, maxObjects, existing, baseCount, startId, takenIds, where, path }) };
  } catch (err) {
    if (err instanceof GenError) return { ok: false, errors: [{ path: err.path ?? path, msg: err.message }] };
    throw err;
  }
}

function place(model, decl, P, o) {
  const { seed, floorRadius, maxObjects, existing, baseCount, takenIds, where, path } = o;
  const total = plannedCount(P);
  if (baseCount + total > maxObjects) throw new GenError(path, `${where} : ${total} objet(s) à produire, ${baseCount} déjà présent(s) : au plus ${maxObjects} objets au total`);
  const rng = mulberry32(seed);
  const placed = [], snaps = existing.map((x) => ({ ...x, p: x.p.slice(), x: x.p[0], y: x.p[1], z: x.p[2] }));
  const rejected = new Map();
  const perClass = {};
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  let evals = 0, attemptsTotal = 0, skipped = 0, nid = o.startId;
  const peekId = () => { while (takenIds.has(`obj-${nid}`)) nid++; if (nid > GEN_LIMITS.idMax) throw new GenError(path, `${where} : identifiants d’objets épuisés`); return nid; };
  const reject = (reason) => rejected.set(reason, (rejected.get(reason) ?? 0) + 1);

  const evalConstraint = (c, ctx) => {
    if (++evals > GEN_LIMITS.evals) throw new GenError(c.path, `${where} : budget de contraintes dépassé (plus de ${GEN_LIMITS.evals} évaluations) : simplifiez les contraintes, réduisez le nombre d’objets ou d’essais`);
    const r = evalExpr(c.ast, ctx, { maxSteps: GEN_LIMITS.evalSteps });
    if (!r.ok) throw new GenError(c.path, `${where} : contrainte « ${c.src} » : ${formatError(r.error)}`);
    if (typeof r.value !== 'boolean') throw new GenError(c.path, `${where} : la contrainte « ${c.src} » doit être vraie ou fausse (valeur obtenue : ${shown(r.value)})`);
    return r.value;
  };

  // les emplacements : une fonction (rang de l'emplacement, essai) → candidat { x, y, z, ring? } ; les tirages de position viennent AVANT tout autre
  const slots = [];
  if (P.kind === 'ring') {
    P.rings.forEach((r, ri) => { for (let i = 0; i < r.count; i++) slots.push({ ring: ri, i }); });
  } else for (let i = 0; i < total; i++) slots.push({ i });

  const candidate = (slot, n) => {
    if (P.kind === 'ring') {
      const r = P.rings[slot.ring], a = r.phase + (slot.i / r.count) * TWO_PI, j = r.jitter ?? P.jitter;
      let x = r.center[0] + Math.cos(a) * r.radius, z = r.center[1] + Math.sin(a) * r.radius;
      if (j > 0) { x += (rng() * 2 - 1) * j; z += (rng() * 2 - 1) * j; }
      return { x: round2(x), y: round2(r.y + (slot.i % r.yCycle) * r.yStep), z: round2(z), ringSize: r.size };
    }
    if (P.kind === 'grid') {
      const per = P.cols * P.rows, layer = Math.floor(slot.i / per), rem = slot.i % per, row = Math.floor(rem / P.cols), col = rem % P.cols;
      let x = P.center[0] + (col - (P.cols - 1) / 2) * P.spacing[0], z = P.center[1] + (row - (P.rows - 1) / 2) * P.spacing[1];
      if (P.jitter > 0) { x += (rng() * 2 - 1) * P.jitter; z += (rng() * 2 - 1) * P.jitter; }
      return { x: round2(x), y: round2(P.y + layer * P.spacingY), z: round2(z) };
    }
    // scatter : un point tiré uniformément dans la zone (disque, couronne ou rectangle), puis la hauteur
    const area = P.area ?? { shape: 'disc', center: [0, 0], radius: null, innerRadius: 0 };
    let x, z;
    if (area.shape === 'rect') { x = area.min[0] + rng() * (area.max[0] - area.min[0]); z = area.min[1] + rng() * (area.max[1] - area.min[1]); }
    else {
      const R = area.radius ?? floorRadius, r0 = area.innerRadius, rr = Math.sqrt(r0 * r0 + rng() * (R * R - r0 * r0)), th = rng() * TWO_PI;
      x = area.center[0] + Math.cos(th) * rr; z = area.center[1] + Math.sin(th) * rr;
    }
    return { x: round2(x), y: round2(Number(resolveSpec(P.y, n, rng))), z: round2(z) };
  };

  for (let k = 0; k < slots.length; k++) {
    const n = placed.length;
    let accepted = null, lastReason = '';
    for (let a = 0; a < P.maxAttempts && !accepted; a++) {
      attemptsTotal++;
      const c = candidate(slots[k], n);
      const cls = P.classMode === 'random' ? P.classes[Math.min(P.classes.length - 1, Math.floor(rng() * P.classes.length))] : P.classes[n % P.classes.length];
      const sizeSpec = c.ringSize ?? P.size;
      const size = sizeSpec ? resolveSpec(sizeSpec, n, rng) : undefined;
      const values = {};
      for (const [name, spec] of P.values) values[name] = resolveSpec(spec, n, rng);
      const repr = P.representation ? resolveTree(P.representation, n, rng) : null;
      const id = `obj-${peekId()}`;
      const inst = { id, class: cls, label: `${P.label} ${Number(id.slice(4)) + 1}`.slice(0, LIMITS.label), p: [c.x, c.y, c.z] };
      if (size !== undefined) inst.s = size;
      if (P.values.length) inst.values = values;
      if (repr || P.interaction) inst.overrides = { ...(repr ? { representation: repr } : {}), ...(P.interaction && Object.keys(P.interaction).length ? { interaction: { ...P.interaction } } : {}) };

      // 1) bornes natives : limites de position, zone navigable
      let why = '', key = '';
      if (Math.abs(c.x) > LIMITS.xz || Math.abs(c.z) > LIMITS.xz || c.y < LIMITS.yMin || c.y > LIMITS.yMax) why = key = `position hors des limites (${LIMITS.xz} m, hauteur ${LIMITS.yMin} à ${LIMITS.yMax} m)`;
      else if (Math.hypot(c.x, c.z) > floorRadius) why = key = `hors de la zone navigable (rayon ${floorRadius} m)`;
      // 2) l'instance est valide pour le modèle (classe, valeurs, surcharges) : erreur de PARAMÈTRE, pas de placement : on s'arrête
      const sc = validateScene({ format: FORMAT_SCENE, version: VERSION, domain: model.id, name: 'generation', instances: [inst] }, model);
      if (!sc.ok) {
        const er = sc.errors[0];
        const at = er.path.replace(/^instances\[0\]\.overrides\./, `${path}.params.`).replace(/^instances\[0\]\.values\./, `${path}.params.values.`).replace(/^instances\[0\]\./, `${path}.params : objet n°${n + 1}, `);
        throw new GenError(at, `${where} : objet généré n°${n + 1} (${id}) invalide — ${er.msg}`);
      }
      const def = instantiate(model, inst);
      const me = snapshotOf(model, inst, def);
      // 3) distance minimale, puis contraintes (propriétés de `self` : champs de l'objet et valeurs de sa classe)
      const others = snaps.concat(placed.map((q) => q.snap));
      if (!why && P.minDistance > 0) {
        const near = others.find((q) => Math.hypot(q.p[0] - c.x, q.p[1] - c.y, q.p[2] - c.z) < P.minDistance);
        if (near) { why = `trop près de ${near.id} (distance minimale ${P.minDistance} m)`; key = `trop près d’un autre objet (distance minimale ${P.minDistance} m)`; }
      }
      if (!why && P.constraints.length) {
        const cls0 = resolveClass(model, cls);
        const self = {};
        for (const pr of cls0.properties) self[pr.name] = getPropValue(def, pr);
        Object.assign(self, me, { p: me.p, index: n, blocksRay: def.blocksRay, morph: def.morph });
        const ctx = { self, event: { kind: 'generate', name: decl.id, index: n, attempt: a, seed }, world: { floorRadius, count: placed.length, objects: baseCount + placed.length, zone: { center: [0, c.y, 0], radius: floorRadius } } };
        for (const cn of P.constraints) {
          if (!cn.pairwise) { if (!evalConstraint(cn, ctx)) { why = key = `contrainte « ${cn.src} » non satisfaite`; break; } continue; }
          const bad = others.find((q) => !evalConstraint(cn, { ...ctx, other: q }));
          if (bad) { why = `contrainte « ${cn.src} » non satisfaite avec ${bad.id}`; key = `contrainte « ${cn.src} » non satisfaite (avec un autre objet)`; break; }
        }
      }
      if (why) { reject(key); lastReason = why; continue; }
      accepted = { inst, snap: me };
    }
    if (!accepted) {
      if (P.onReject === 'skip') { skipped++; continue; }
      const top = [...rejected.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([r, c2]) => `${r} (×${c2})`).join(' ; ');
      const ring = P.kind === 'ring' ? `, anneau n°${slots[k].ring + 1}` : '';
      throw new GenError(path, `${where} : impossible de placer l’objet n°${placed.length + 1}${ring} après ${P.maxAttempts} essai(s) — ${lastReason}. Raisons : ${top}. Agrandissez la zone, réduisez le nombre d’objets ou assouplissez les contraintes (ou « onReject »: "skip")`);
    }
    nid = Number(accepted.inst.id.slice(4)) + 1;
    placed.push(accepted);
    const q = accepted.inst;
    perClass[q.class] = (perClass[q.class] ?? 0) + 1;
    for (let i = 0; i < 3; i++) { bounds.min[i] = Math.min(bounds.min[i], q.p[i]); bounds.max[i] = Math.max(bounds.max[i], q.p[i]); }
  }
  const instances = placed.map((q) => q.inst);
  const report = {
    generator: decl.id, kind: P.kind, seed, requested: total, count: instances.length, skipped, attempts: attemptsTotal, evals,
    rejected: Object.fromEntries([...rejected.entries()].sort((x, y) => y[1] - x[1])), perClass,
    bounds: instances.length ? bounds : null, firstId: instances[0]?.id ?? null, lastId: instances.at(-1)?.id ?? null,
  };
  return { instances, report, nextId: nid };
}

/* ------------------------------------------------------------------------ scène */
/** Graine d'une entrée : celle de l'entrée (scène), sinon celle du générateur (modèle), sinon une graine dérivée de la graine de scène et de l'identifiant. */
export function seedFor(entry, decl, scene) {
  if (Number.isInteger(entry?.seed)) return entry.seed;
  if (Number.isInteger(decl.seed)) return decl.seed;
  return hash32(`${Number.isInteger(scene?.seed) ? scene.seed : 0}:${decl.id}`);
}

/**
 * Exécute les entrées `generate[]` d'une scène (M0), dans l'ordre. Les ids générés commencent à `obj-0` et sautent ceux des instances explicites :
 * aucun id n'est jamais en double. @param {object} model  domaine validé · @param {object} scene  scène validée
 * @param {{seed?:number, floorRadius?:number, maxObjects?:number, only?:string}} [opts] `seed` : remplace la graine de TOUTES les entrées (outil) ;
 *   `only` : n'exécute que les entrées de ce générateur
 * @returns {{ok:boolean, errors:{path,msg}[], instances:object[], reports:object[]}}
 */
export function expandScene(model, scene, opts = {}) {
  const floorRadius = opts.floorRadius ?? scene.settings?.floorRadius ?? 18;
  const maxObjects = opts.maxObjects ?? GEN_LIMITS.maxObjects;
  const explicit = scene.instances ?? [];
  const entries = scene.generate ?? [];
  const out = { ok: true, errors: [], instances: [], reports: [] };
  if (!entries.length) return out;
  if (entries.length > GEN_LIMITS.entries) return { ...out, ok: false, errors: [{ path: 'generate', msg: `trop d’entrées (${entries.length} > ${GEN_LIMITS.entries})` }] };
  const taken = new Set(explicit.map((i) => i.id));
  const existing = [];
  for (const inst of explicit) {
    let def; try { def = instantiate(model, inst); } catch { continue; }
    existing.push({ id: inst.id, label: def.label, classId: inst.class, p: def.p.slice(), s: def.s, selectable: def.selectable });
  }
  let next = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const decl = model.generators.find((g) => g.id === entry.generator);
    if (!decl) { out.errors.push({ path: `generate[${i}].generator`, msg: `générateur inconnu : « ${keyName(entry.generator)} »` }); continue; }
    if (opts.only && decl.id !== opts.only) continue;
    const r = runGenerator(model, decl, {
      seed: opts.seed ?? seedFor(entry, decl, scene), floorRadius, maxObjects,
      existing: existing.concat(out.instances.map((q) => snapOf(model, q))), baseCount: explicit.length + out.instances.length,
      startId: next, takenIds: taken, path: `generators[${model.generators.indexOf(decl)}]`, where: `générateur « ${decl.id} » (generate[${i}])`,
    });
    if (!r.ok) { out.errors.push(...r.errors.map((x) => (x.path.startsWith('generators[') && !x.path.includes('.params') ? { ...x, path: `generate[${i}]` } : x))); continue; }
    for (const q of r.instances) taken.add(q.id);
    out.instances.push(...r.instances);
    out.reports.push({ ...r.report, entry: i });
    next = r.nextId;
  }
  out.ok = out.errors.length === 0;
  return out;
}

function snapOf(model, inst) {
  const def = instantiate(model, inst);
  return { id: inst.id, label: def.label, classId: inst.class, p: def.p.slice(), s: def.s, selectable: def.selectable };
}

/** Scène complète : instances générées d'abord, puis instances explicites (l'ordre des objets du monde). */
export function expandedScene(scene, generated) {
  return { ...scene, generate: [], instances: [...generated, ...scene.instances] };
}

/* ------------------------------------------------------------------------ vue pour les interfaces */
/** Ce que l'administration affiche d'un générateur : identité, classes, graine, paramètres déclarés (pour les modifier), présence dans la scène. */
export function describeGenerators(model, scene = null) {
  if (!model) return [];
  return model.generators.map((g) => ({
    id: g.id, kind: g.kind, description: g.description ?? '', produces: g.produces ?? null, seed: Number.isInteger(g.seed) ? g.seed : null,
    defaultSeed: seedFor(scene?.generate?.find((x) => x.generator === g.id), g, scene),   // graine utilisée sans réglage : celle de la scène, du modèle, ou dérivée
    classes: Array.isArray(g.params?.classes) ? g.params.classes.slice(0, GEN_LIMITS.classes) : g.produces ? [g.produces] : [],
    params: JSON.parse(JSON.stringify(g.params ?? {})),
    inScene: !!scene?.generate?.some((x) => x.generator === g.id),
  }));
}

