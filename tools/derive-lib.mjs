// Rétro-modélisation (phase 0) : à partir d'un monde EXISTANT (data/world.json), déduire un modèle de domaine (M1) et une scène (M0),
// puis VÉRIFIER qu'ils reconstruisent exactement le même monde. Voir docs/06-metamodele-mascaret.md § 4 et docs/07-guide-modelisation-de-domaine.md.
//
// Algorithme (étape 3 du processus) :
//   1. normaliser le monde comme le serveur le fait (World.loadJSON → toJSON) : la référence de comparaison ;
//   2. regrouper les objets par « signature » (genre, forme ou modèle, catégorie, interaction, type de matériau, animations actives) ;
//   3. par groupe : représentation de la classe = valeur la plus fréquente de chaque champ (le MODE), écrite comme un écart par rapport aux
//      valeurs par défaut du monde ; chaque instance ne garde que ses écarts par rapport à la classe (`overrides`) ;
//   4. classes mères : Entite (propriétés d'expérimentation), Interactable (sélectionnable) ou Decor (non sélectionnable) ;
//   5. ajouter ce que le code décide mais ne déclare pas : machine à états de la sélection, rôles, procédure, générateur des anneaux
//      (phase 5 : EXÉCUTABLE, et déclaré seulement s'il reproduit EXACTEMENT les 24 objets d'origine : voir ringsGenerator).
import { World } from '../server/world.js';
import { defaultExp } from '../public/js/shared.js';
import {
  FORMAT_DOMAIN, FORMAT_SCENE, VERSION, validateDomain, validateScene, buildWorld, baseRepresentation, merge, instanceToObject,
} from '../public/js/metamodel.js';
import { runGenerator } from '../server/generators.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (o) => JSON.parse(JSON.stringify(o));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* --------------------------------------------------- monde de référence */
/** Le monde tel que le SERVEUR le construit à partir d'un fichier (mêmes normalisations, mêmes valeurs par défaut). Sans les éditeurs (état de session). */
export function canonicalWorld(json) {
  const w = new World();
  if (!w.loadJSON(json)) throw new Error('monde illisible : { objects: [...] } attendu');
  const out = w.toJSON();
  delete out.editors;
  return out;
}

/* ----------------------------------------------------- aplatir / écarts */
function flat(o, pre = '', out = new Map()) {
  for (const k of Object.keys(o)) {
    const v = o[k], p = pre ? `${pre}.${k}` : k;
    if (isObj(v)) flat(v, p, out); else out.set(p, v);
  }
  return out;
}

function setNested(target, path, v) {
  const keys = path.split('.');
  let cur = target;
  for (const k of keys.slice(0, -1)) cur = (cur[k] ??= {});
  cur[keys.at(-1)] = v;
}

/** Les champs de `rep` qui diffèrent de `base`, sous forme d'objet imbriqué partiel. */
function diffPartial(rep, base) {
  const a = flat(rep), b = flat(base), out = {};
  for (const [p, v] of a) if (!b.has(p) || !same(v, b.get(p))) setNested(out, p, clone(v));
  return out;
}

/** Pour chaque champ, la valeur la plus fréquente parmi les représentations (égalité : la première rencontrée). */
function modalRepresentation(reps) {
  const maps = reps.map((r) => flat(r));
  const out = {};
  for (const path of maps[0].keys()) {
    const counts = new Map();
    for (const m of maps) { const k = JSON.stringify(m.get(path)); counts.set(k, (counts.get(k) ?? 0) + 1); }
    let best = null, n = 0;
    for (const [k, c] of counts) if (c > n) { best = k; n = c; }
    setNested(out, path, JSON.parse(best));
  }
  return out;
}

/* ----------------------------------------------- ce que le code décide */
const SHAPE_NAMES = { box: 'Cube', sphere: 'Sphere', icosa: 'Icosaedre', cylinder: 'Cylindre', torus: 'Tore', cone: 'Cone', octa: 'Octaedre' };

/**
 * La machine à états de la sélection : extraite à la main de World.select / deselect / removeUser (phase 0), EXÉCUTÉE par le BehaviorEngine
 * depuis la phase 2 (`status: "active"`). Le propriétaire (`holder`) est `o.sel` ; les refus (`refuse`) portent les raisons du protocole
 * (`already-selected`, `busy`, `not-owner`, `not-selected`) ; `not-selectable` vient du profil d'interaction de la classe.
 * Les transitions d'un même état sont essayées dans l'ordre : la première dont la garde est vraie s'exécute.
 */
export function selectionMachine() {
  return {
    id: 'SelectionMachine', initial: 'Libre', status: 'active',
    description: 'Prise de contrôle des objets (World.select / deselect / removeUser) : exécutée par le BehaviorEngine. Modes « takeover » (le dernier qui sélectionne prend l’objet) et « exclusive » (refus busy).',
    states: [
      { name: 'Libre', onEnter: [{ kind: 'setProperty', target: 'self.holder', value: null }, { kind: 'setPresentation', halo: null, emphasis: null }] },
      { name: 'Tenu', onEnter: [{ kind: 'setPresentation', halo: '{{holder.color}}', emphasis: 'held' }] },
    ],
    transitions: [
      { from: 'Libre', to: 'Tenu', on: 'user.select', effect: [{ kind: 'setProperty', target: 'self.holder', value: 'event.user' }] },
      { from: 'Tenu', to: 'Tenu', on: 'user.select', guard: 'self.holder = event.user', effect: [{ kind: 'refuse', reason: 'already-selected' }] },
      { from: 'Tenu', to: 'Tenu', on: 'user.select', guard: "world.selectionMode = 'takeover'",
        effect: [{ kind: 'notify', to: 'self.holder', level: 'debug', text: '{{event.user.name}} vous a pris {{self.label}}' }, { kind: 'setProperty', target: 'self.holder', value: 'event.user' }] },
      { from: 'Tenu', to: 'Tenu', on: 'user.select', guard: "world.selectionMode = 'exclusive'", effect: [{ kind: 'refuse', reason: 'busy', owner: 'self.holder' }] },
      { from: 'Tenu', to: 'Libre', on: 'user.deselect', guard: 'self.holder = event.user' },
      { from: 'Tenu', to: 'Tenu', on: 'user.deselect', guard: 'self.holder != event.user', effect: [{ kind: 'refuse', reason: 'not-owner', owner: 'self.holder' }] },
      { from: 'Libre', to: 'Libre', on: 'user.deselect', effect: [{ kind: 'refuse', reason: 'not-selected' }] },
      { from: 'Tenu', to: 'Libre', on: 'user.leave', guard: 'self.holder = event.user' },
      { from: 'Tenu', to: 'Libre', on: 'property.changed', guard: 'self.selectable = false' },
    ],
  };
}

export function organisationTemplate() {
  return {
    roles: [
      { id: 'Participant', actorKind: 'any', allowedActions: ['select', 'deselect', 'setParam'], description: 'Joueur connecté (humain ou, plus tard, agent).' },
      { id: 'Editeur', actorKind: 'human', allowedActions: ['addObject', 'removeObject'], description: 'Joueur autorisé à utiliser le pupitre 3D (droit donné par l\'administrateur).' },
      { id: 'Admin', actorKind: 'human', allowedActions: ['a:set', 'a:add', 'a:remove', 'a:settings', 'a:grant'], description: 'Interface d\'administration.' },
      { id: 'Moniteur', actorKind: 'human', allowedActions: ['observe', 'record'], description: 'Interface de monitoring (lecture seule + enregistrement).' },
    ],
    procedures: [{
      id: 'TrouverLesCibles',
      description: 'Trouver une cible : la tenir, la déclarer « trouvée », puis lui donner une étiquette (protocole expérimental de l’application d’origine).',
      mode: 'individual', autoStart: false,
      preconditions: [], postconditions: [],
      steps: [
        { id: 'Chercher', role: 'Participant', action: 'user.select', on: 'Interactable', description: 'Visez un objet et sélectionnez-le (gâchette ou clic).', pre: [], post: ['self.holder = actor'], next: ['Evaluer'] },
        { id: 'Evaluer', role: 'Participant', action: 'setProperty:found', on: 'Interactable', description: 'Réglez « Trouvé » sur l’objet que vous tenez.', pre: ['self.holder = actor'], preText: ['tenir l’objet (le sélectionner)'], post: ['self.found'], next: ['Etiqueter'] },
        { id: 'Etiqueter', role: 'Participant', action: 'setProperty:tag', on: 'Interactable', description: 'Donnez une étiquette à l’objet (cible, leurre ou neutre).', pre: ['self.holder = actor', 'self.found'], preText: ['tenir l’objet (le sélectionner)', 'l’objet doit être déclaré trouvé'], post: ["self.tag != 'none'"], next: [] },
      ],
    }],
  };
}

function entiteClass() {
  return {
    id: 'Entite', name: 'Entité', abstract: true, stereotypes: ['entityClass'],
    description: 'Racine : les paramètres d\'expérimentation que porte chaque objet du monde actuel (champ « exp »).',
    properties: [
      { name: 'found', type: 'bool', label: 'Trouvé', default: false, observable: true, writableBy: ['Participant', 'Admin'], legacyPath: 'exp.found' },
      { name: 'level', type: 'int', label: 'Confiance', display: 'stars', range: [0, 5], default: 0, observable: true, writableBy: ['Participant', 'Admin'], legacyPath: 'exp.level' },
      { name: 'tag', type: 'enum', label: 'Étiquette', values: ['none', 'target', 'decoy', 'neutral'], valueLabels: { none: '—', target: 'Cible', decoy: 'Leurre', neutral: 'Neutre' }, default: 'none', observable: true, writableBy: ['Participant', 'Admin'], legacyPath: 'exp.tag' },
    ],
  };
}

const PARENT_INTERACTION = {
  Interactable: { selectable: true, blocksRay: true, hoverable: true, morph: true },
  Decor: { selectable: false, blocksRay: true, hoverable: false, morph: true },
};

/**
 * Le générateur « anneaux » : les trois anneaux de World.buildObjects() décrits par des PARAMÈTRES (phase 5 : il s'exécute — server/generators.js).
 * Il alterne les classes de forme à tour de rôle (la forme de l'objet n est SHAPES[n % 7]), fait varier la hauteur par paliers de 0,25 m (i % 3),
 * la vitesse de rotation (9 + (n × 5) mod 15 °/s) et la phase (n × angle d'or mod 2π, arrondie au millième) : exactement les formules du code d'origine.
 */
function ringsParams(classes) {
  return {
    classes,
    rings: [
      { count: 8, radius: 3.2, y: 1, yStep: 0.25, yCycle: 3, size: 0.28, phase: 0.2 },
      { count: 10, radius: 6, y: 1.1, yStep: 0.25, yCycle: 3, size: 0.36, phase: 0 },
      { count: 6, radius: 9, y: 1.3, yStep: 0.25, yCycle: 3, size: 0.5, phase: 0.5 },
    ],
    representation: { anim: { spin: { speed: { base: 9, step: 5, mod: 15 } }, phase: { step: 2.399963, mod: '2pi', round: 3 } } },
  };
}

/**
 * Le générateur « anneaux » est déclaré SEULEMENT s'il reproduit, objet pour objet, les 24 objets d'origine du monde dérivé (positions, tailles,
 * formes, animations, matériaux…, hors paramètres d'expérimentation, qui restent listés dans les instances) : on l'exécute et on compare. Un monde
 * modifié (objet retiré, déplacé, repeint…) n'obtient donc pas un générateur qui mentirait. @returns {object|null} la déclaration, ou null
 */
function ringsGenerator(canon, instanceById, domainWithoutGenerators) {
  const classes = [];
  for (let i = 0; i < 7; i++) { const c = instanceById.get(`obj-${i}`)?.class; if (!c) return null; classes.push(c); }
  const decl = {
    id: 'anneaux', kind: 'ring',
    description: 'Reproduit World.buildObjects() : trois anneaux de 8, 10 et 6 objets animés (24 objets, une classe par forme à tour de rôle). Exécuté par server/generators.js.',
    params: ringsParams(classes),
  };
  const v = validateDomain({ ...domainWithoutGenerators, generators: [decl] });
  if (!v.ok) return null;
  const r = runGenerator(v.domain, v.domain.generators[0], { seed: 0, floorRadius: 300, maxObjects: 200 });
  if (!r.ok || r.instances.length !== 24) return null;
  const strip = (o) => { const c = clone(o); delete c.exp; return c; };
  const made = canonicalWorld({ objects: r.instances.map((inst) => instanceToObject(v.domain, inst)) }).objects.map(strip);
  const want = canon.objects.filter((o) => /^obj-([0-9]|1[0-9]|2[0-3])$/.test(o.id)).map(strip);
  return same(made, want) ? decl : null;
}

/* ------------------------------------------------------------- dérivation */
const idPart = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[^A-Za-z]+/, '').replace(/-+$/, '').slice(0, 28);

/**
 * @param {object} worldJson  contenu de data/world.json (ou World.toJSON())
 * @param {{id?:string, name?:string, models?:{id:string,name:string}[]}} opts
 * @returns {{domain:object, scene:object, report:object}}
 */
export function deriveFromWorld(worldJson, opts = {}) {
  const canon = canonicalWorld(worldJson);
  const modelNames = new Map((opts.models ?? []).map((m) => [m.id, idPart(String(m.name ?? '').replace(/\.glb$/i, ''))]));
  const repOf = (o) => ({ kind: o.kind, shape: o.shape, model: o.model, category: o.category, s: o.s, material: clone(o.material), anim: clone(o.anim) });
  const animOn = (o) => ['spin', 'bob', 'orbit', 'pulse'].map((k) => (o.anim[k].on ? k[0] : '-')).join('');
  const signature = (o) => [o.kind, o.kind === 'model' ? o.model : o.shape, o.category, o.selectable, o.blocksRay, o.morph, o.material.type, animOn(o)].join('|');

  // 1) groupes, dans l'ordre de première apparition
  const groups = new Map();
  for (const o of canon.objects) {
    const key = signature(o);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }

  // 2) classes
  const used = new Set(['Entite', 'Interactable', 'Decor']);
  const uniqueId = (base) => { let id = base || 'Classe', n = 2; while (used.has(id)) id = `${base}-${n++}`; used.add(id); return id; };
  const classes = [];
  const parentsUsed = new Set();
  const instanceById = new Map();
  let overrideCount = 0;
  const perClass = [];
  const base = baseRepresentation();
  for (const members of groups.values()) {
    const first = members[0];
    const parent = first.selectable ? 'Interactable' : 'Decor';
    parentsUsed.add(parent);
    const shapeName = first.kind === 'model' ? (modelNames.get(first.model) || `Modele-${first.model.slice(2)}`) : (SHAPE_NAMES[first.shape] ?? first.shape);
    const id = uniqueId(`${first.selectable ? '' : 'Decor-'}${shapeName}`);
    const modal = modalRepresentation(members.map(repOf));
    const interaction = {};
    for (const k of ['selectable', 'blocksRay', 'morph']) if (first[k] !== PARENT_INTERACTION[parent][k]) interaction[k] = first[k];
    const cls = { id, name: id, extends: parent, abstract: false, representation: diffPartial(modal, base) };
    if (Object.keys(interaction).length) cls.interaction = interaction;
    classes.push(cls);
    let overrides = 0;
    for (const o of members) {
      const rep = repOf(o);
      const inst = { id: o.id, class: id, label: o.label, p: o.p };
      if (!same(o.r, [0, 0, 0])) inst.r = o.r;
      if (o.s !== modal.s) inst.s = o.s;
      delete rep.s; const m2 = clone(modal); delete m2.s;
      const diff = diffPartial(rep, m2);
      if (Object.keys(diff).length) { inst.overrides = { representation: diff }; overrides++; }
      const values = {};
      for (const k of Object.keys(defaultExp())) if (o.exp[k] !== defaultExp()[k]) values[k] = o.exp[k];
      if (Object.keys(values).length) inst.values = values;
      instanceById.set(o.id, inst);
    }
    overrideCount += overrides;
    perClass.push({ id, parent, instances: members.length, withOverrides: overrides });
  }

  const instances = canon.objects.map((o) => instanceById.get(o.id));   // dans l'ordre d'origine (l'ordre des objets fait partie du monde)

  // 3) classes mères + ce que le code décide mais ne déclare pas
  const parents = [entiteClass()];
  if (parentsUsed.has('Interactable')) parents.push({ id: 'Interactable', name: 'Interactable', extends: 'Entite', abstract: true, stereotypes: ['entityClass'], machine: 'SelectionMachine', interaction: PARENT_INTERACTION.Interactable, description: 'Objet que les joueurs peuvent pointer, sélectionner et déplacer.' });
  if (parentsUsed.has('Decor')) parents.push({ id: 'Decor', name: 'Décor', extends: 'Entite', abstract: true, stereotypes: ['entityClass'], interaction: PARENT_INTERACTION.Decor, description: 'Objet non sélectionnable (ville, sol, mur…) : il peut arrêter le rayon de pointage.' });
  const domainId = opts.id ?? 'monde-derive';
  const domainBase = {
    format: FORMAT_DOMAIN, version: VERSION, id: domainId, name: opts.name ?? 'Monde dérivé',
    description: 'Modèle de domaine déduit du monde existant (rétro-modélisation, phase 0). Voir docs/07-guide-modelisation-de-domaine.md.',
    classes: [...parents, ...classes],
    machines: parentsUsed.has('Interactable') ? [selectionMachine()] : [],
    organisation: organisationTemplate(),
    agents: [agentTemplate()], generators: [],
  };
  const ringDecl = ringsGenerator(canon, instanceById, domainBase);
  const generators = ringDecl ? [ringDecl] : [];
  const domain = { ...domainBase, generators };
  const scene = {
    format: FORMAT_SCENE, version: VERSION, domain: domainId, name: opts.name ?? 'Monde dérivé',
    meta: { nextObj: canon.nextObj }, settings: canon.settings, generate: [], instances,
    assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Admin', who: 'admin' }, { role: 'Moniteur', who: 'monitor' }],
  };
  const report = { objects: canon.objects.length, classes: classes.length, parentClasses: parents.length, overrides: overrideCount, perClass, generators: generators.length };
  return { domain, scene, report };
}

/** Phase 4 : un agent DÉCLARÉ (jamais instancié par la scène dérivée) qui suit la procédure du modèle comme un participant. */
function agentTemplate() {
  return {
    id: 'Chercheur', description: 'Agent qui suit la procédure « TrouverLesCibles » comme un participant : il choisit une étape faisable, la réalise par les actions du protocole, puis enchaîne.',
    perception: { radius: 14, fov: 140 }, goals: [], languages: ['fipa-acl'], mode: 'procedure', locomotion: 'walk', speed: 1.6,
  };
}

/* ------------------------------------------------------------- vérification */
/** Différences entre deux documents JSON (chemin, valeur a, valeur b), au plus `max`. */
export function diffJson(a, b, path = '', out = [], max = 20) {
  if (out.length >= max) return out;
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffJson(a[k], b[k], path ? `${path}.${k}` : k, out, max);
  } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((x, i) => diffJson(x, b[i], `${path}[${i}]`, out, max));
  } else if (!same(a, b)) out.push({ path, a, b });
  return out;
}

/**
 * LA boucle de vérification (étape 5) : valide M1 et M0, reconstruit le monde, le normalise comme le serveur et le compare au monde d'origine.
 * @returns {{ok:boolean, stage?:string, errors?:object[], warnings?:object[], diffs?:object[], world?:object}}
 */
export function verifyRoundTrip(worldJson, domainJson, sceneJson) {
  const d = validateDomain(domainJson);
  if (!d.ok) return { ok: false, stage: 'domaine', errors: d.errors, warnings: d.warnings };
  const s = validateScene(sceneJson, d.domain);
  if (!s.ok) return { ok: false, stage: 'scène', errors: s.errors, warnings: s.warnings };
  const rebuilt = canonicalWorld(buildWorld(d.domain, s.scene));
  const original = canonicalWorld(worldJson);
  const diffs = diffJson(original, rebuilt);
  if (!same(original.objects.map((o) => o.id), rebuilt.objects.map((o) => o.id))) diffs.unshift({ path: 'objects[*].id', a: 'ordre ou ensemble différent', b: '' });
  return { ok: diffs.length === 0, stage: 'comparaison', diffs, warnings: [...d.warnings, ...s.warnings], world: rebuilt };
}

/* ------------------------------------------------------------------ écriture */
/** JSON lisible : les petites listes de nombres / textes restent sur une ligne (positions, rotations…). */
export function pretty(v, indent = 0) {
  const pad = '  '.repeat(indent);
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (v.length <= 12 && v.every((x) => x === null || ['number', 'string', 'boolean'].includes(typeof x)) && JSON.stringify(v).length < 90) return JSON.stringify(v);
    return `[\n${v.map((x) => `${pad}  ${pretty(x, indent + 1)}`).join(',\n')}\n${pad}]`;
  }
  if (isObj(v)) {
    const keys = Object.keys(v);
    if (!keys.length) return '{}';
    return `{\n${keys.map((k) => `${pad}  ${JSON.stringify(k)}: ${pretty(v[k], indent + 1)}`).join(',\n')}\n${pad}}`;
  }
  return JSON.stringify(v);
}

export { merge };
