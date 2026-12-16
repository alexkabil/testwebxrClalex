// M2 — métamodèle XR-VEM (XR Virtual Environment Metamodel), inspiré de MASCARET (VEHA / HAVE / behave / VRX-OCL).
// Voir docs/06-metamodele-mascaret.md (conception) et docs/07-guide-modelisation-de-domaine.md (usage).
//
// Module PUR (aucune dépendance Node ni navigateur) : partagé serveur / navigateur / outils, dans l'esprit de shared.js.
//
// Ce qu'il fait (PHASE 0 : le monde actuel est DÉCRIT par un modèle ; PHASE 1 : le serveur le CHARGE — server/domain.js — et les valeurs
// des propriétés, les droits d'écriture (writableBy) et les interfaces générées en dérivent ; machines, procédures, agents restent décrits) :
//   - définit les concepts : domaine (M1), classes d'entités, propriétés, relations, représentation, interaction, machines à états,
//     organisation (rôles, procédures), agents, générateurs, scène (M0) ;
//   - VALIDE un domaine ou une scène en rapportant des erreurs PRÉCISES (chemin JSON + cause) : { path: 'classes[2].properties[0].range', msg } ;
//   - résout l'héritage (resolveClass) et INSTANCIE : domaine + scène → monde (buildWorld), au format de world.json.
//
// Sécurité : un document n'est jamais « cru tel quel » : on lit seulement les clés connues et on construit de NOUVEAUX objets
// (aucune copie d'objet reçu, donc pas de pollution de prototype) ; tailles, profondeurs et longueurs sont bornées.
// Les expressions (gardes, contraintes, pré/post-conditions, buts, arguments d'actions) sont des textes bornés ANALYSÉS dès la validation
// (phase 2, public/js/expr.js) : une erreur de syntaxe est une erreur de domaine (chemin JSON + position dans l'expression) ; une référence
// à une propriété que la classe n'a pas est un avertissement. Elles sont ÉVALUÉES par server/behavior.js (jamais par ce module).
import {
  SHAPES, CATEGORIES, MODEL_ID, LIMITS, defaultMaterial, defaultAnim, defaultExp, defaultSettings,
  sanitizeMaterial, sanitizeAnim, sanitizeSettings, sanitizeObject, EXP_TAGS, EXP_LEVEL_MAX, LEGACY_CLASS,
} from './shared.js';
import { parseExpr, compileArg } from './expr.js';
import { KINDS as DEVICE_KINDS, CAPS as DEVICE_CAPS } from './system.js';   // lot B : vocabulaire fermé de l'appareil (module pur partagé)

export const FORMAT_DOMAIN = 'xr-vem-domain';
export const FORMAT_SCENE = 'xr-vem-scene';
export const VERSION = 1;

export const PROPERTY_TYPES = ['bool', 'int', 'float', 'string', 'enum', 'color', 'ref'];
export const RELATION_KINDS = ['composition', 'physicallyLinked', 'relatedTo'];
export const EVENT_KINDS = ['user.select', 'user.deselect', 'user.hover', 'user.point', 'user.param', 'user.enter', 'user.leave', 'signal', 'time', 'property.changed', 'state.entered'];
export const ACTION_KINDS = ['setProperty', 'sendSignal', 'startMachine', 'playClip', 'setPresentation', 'spawn', 'despawn', 'move', 'notify', 'grant', 'revoke', 'startStep', 'completeStep', 'opaque', 'refuse'];
/**
 * Actions que le BehaviorEngine (phase 2) sait EXÉCUTER. Les autres sont décrites par le M2 (la liste ci-dessus) mais refusées au chargement
 * d'une machine `status: "active"` : une machine active ne contient que des actions qui s'exécutent. `refuse` est ajoutée par la phase 2
 * (rejet motivé d'un événement : `{ kind: 'refuse', reason: 'busy', owner: 'self.holder' }`).
 */
export const IMPLEMENTED_ACTIONS = ['setProperty', 'notify', 'setPresentation', 'sendSignal', 'startMachine', 'opaque', 'refuse', 'move', 'spawn', 'despawn', 'playClip'];
/**
 * Lot M3 : actions 3D exécutables (déplacer, faire apparaître, faire disparaître un objet ; jouer un clip de modèle) et leurs SEULS arguments permis.
 * Elles n'existent que dans les machines actives qui les déclarent (avant ce lot, une telle machine était refusée au chargement) : un domaine qui ne les
 * utilise pas se comporte exactement comme avant. Bornes : position dans le monde (LIMITS de shared.js), M3_LIMITS par dispatch, MAX_OBJECTS du monde.
 */
export const ACTIONS_3D = Object.freeze({
  move: Object.freeze(['target', 'x', 'y', 'z', 'relative']),
  spawn: Object.freeze(['class', 'at', 'x', 'y', 'z', 'label']),
  despawn: Object.freeze(['target']),
  playClip: Object.freeze(['target', 'clip', 'once']),
});
/** Rôle de chaque argument d'action pour l'évaluateur (voir compileArg dans expr.js) : ref = expression, text = texte à {{expressions}}, value = littéral ou expression, literal = tel quel. */
export const ARG_MODES = {
  setProperty: { target: 'ref', value: 'value' },
  notify: { to: 'ref', text: 'text', level: 'literal' },
  setPresentation: { '*': 'value' },
  sendSignal: { to: 'ref', name: 'literal', payload: 'value' },
  startMachine: { machine: 'literal', target: 'ref' },
  refuse: { reason: 'literal', owner: 'ref' },
  opaque: { name: 'literal', '*': 'value' },
  move: { target: 'ref', x: 'value', y: 'value', z: 'value', relative: 'literal' },          // lot M3
  spawn: { class: 'literal', at: 'ref', x: 'value', y: 'value', z: 'value', label: 'text' },
  despawn: { target: 'ref' },
  playClip: { target: 'ref', clip: 'text', once: 'literal' },
};
export const argMode = (kind, key) => ARG_MODES[kind]?.[key] ?? ARG_MODES[kind]?.['*'] ?? 'value';
/** Évènements qui attendent une RÉPONSE du serveur (un refus est une réponse) : si aucune transition ne s'applique, l'événement est refusé. */
export const REQUEST_EVENTS = ['user.select', 'user.deselect'];

/** Champs que toute entité expose aux expressions (en plus des propriétés de sa classe), et ceux des acteurs, des événements, du monde. */
export const ENTITY_FIELDS = ['id', 'label', 'classId', 'selectable', 'blocksRay', 'morph', 'p', 's', 'state', 'states', 'machine', 'holder', 'shape', 'category'];
export const ACTOR_FIELDS = ['kind', 'id', 'name', 'color', 'roles', 'device'];
export const EVENT_FIELDS = ['kind', 'user', 'actor', 'entity', 'name', 'sender', 'key', 'value', 'old', 'property', 'payload', 'elapsed', 'state', 'from', 'machine', 'device'];
/** Lot B : ce que porte `actor.device` et `event.device` (appareil DÉCLARÉ par le client, normalisé par le serveur ; `null` sans déclaration). */
export const DEVICE_FIELDS = ['kind', 'mode', 'caps'];
export { DEVICE_KINDS, DEVICE_CAPS };
export const WORLD_FIELDS = ['selectionMode', 'floorRadius', 'colorMix', 'time', 'objects', 'users'];
export const ACTOR_KINDS = ['human', 'agent'];
/** Exécution d'une procédure : `individual` (une exécution par participant, le défaut : mesurer chacun) ou `shared` (une seule, collective). */
export const PROCEDURE_MODES = ['individual', 'shared'];
/** Agents (phase 4). Mode d'activité d'un agent : suivre sa procédure, poursuivre ses buts, errer, ou rester immobile. Déplacement : marche (vitesse bornée) ou téléportation. */
export const AGENT_MODES = ['procedure', 'goal', 'wander', 'idle'];
export const AGENT_LOCOMOTIONS = ['walk', 'teleport'];
export const GENERATOR_KINDS = ['ring', 'grid', 'scatter'];
export const REPRESENTATION_KINDS = ['primitive', 'model'];
/** Présentation d'une propriété dans les interfaces générées (info-bulle 3D, inspecteur) : `stars` = ★★☆☆☆ (entier borné). */
export const PROPERTY_DISPLAYS = ['stars'];

/** Les propriétés d'une classe qui correspondent à un champ de l'objet actuel (le monde n'est pas encore piloté par le modèle). */
export const LEGACY_PATHS = ['exp.found', 'exp.level', 'exp.tag'];

export const M_LIMITS = {
  classes: 200, properties: 40, relations: 20, constraints: 20, stereotypes: 8,
  machines: 50, states: 30, transitions: 120, actions: 12,
  roles: 20, procedures: 20, steps: 60, listed: 30, devices: 20,
  agents: 20, generators: 20, instances: 200, assignments: 40, imports: 10,
  id: 40, text: 200, expr: 300, enumValues: 20,
  jsonDepth: 4, jsonNodes: 200,
};

export const ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
export const INSTANCE_ID = /^obj-\d{1,9}$/;
/**
 * Lot G : les CLÉS permises de chaque concept du M2 (listes blanches). Le validateur avertit d'une clé hors liste (« clé inconnue (ignorée) ») pour les concepts
 * qu'il a toujours contrôlés ; pour ceux de `M2_STRICT_ONLY`, il ne dit rien (comportement d'avant, conservé) mais le schéma JSON (tools/m2-schema.mjs) et
 * la vérification d'une réponse de modèle de langage (tools/llm-check.mjs) les refusent. Le schéma est DÉRIVÉ de ces listes : une seule source.
 */
export const M2_KEYS = Object.freeze({
  domain: Object.freeze(['format', 'version', 'id', 'name', 'description', 'imports', 'classes', 'machines', 'organisation', 'agents', 'generators', 'devices', 'interaction', 'representation']),
  class: Object.freeze(['id', 'name', 'extends', 'abstract', 'stereotypes', 'properties', 'relations', 'representation', 'interaction', 'machine', 'constraints', 'enforceConstraints', 'description']),
  property: Object.freeze(['name', 'type', 'default', 'range', 'values', 'valueLabels', 'unit', 'label', 'display', 'observable', 'writableBy', 'editableOn', 'topological', 'legacyPath']),
  topological: Object.freeze(['axis']),
  relation: Object.freeze(['kind', 'target', 'cardinality', 'role']),
  representation: Object.freeze(['kind', 'shape', 'model', 'category', 's', 'material', 'anim']),
  interaction: Object.freeze(['selectable', 'blocksRay', 'hoverable', 'morph']),
  machine: Object.freeze(['id', 'initial', 'states', 'transitions', 'status', 'description']),
  state: Object.freeze(['name', 'onEnter', 'onExit']),
  transition: Object.freeze(['from', 'to', 'on', 'guard', 'effect']),
  organisation: Object.freeze(['roles', 'procedures']),
  role: Object.freeze(['id', 'actorKind', 'allowedActions', 'description', 'deviceKinds']),
  procedure: Object.freeze(['id', 'description', 'mode', 'autoStart', 'timeLimitSec', 'entry', 'preconditions', 'postconditions', 'steps', 'deviceKinds', 'requiresCaps', 'enforceSteps']),
  step: Object.freeze(['id', 'role', 'action', 'on', 'description', 'pre', 'preText', 'post', 'next', 'deviceKinds', 'requiresCaps']),
  device: Object.freeze(['id', 'kind', 'extends', 'capabilities', 'tags', 'description']),
  agent: Object.freeze(['id', 'extends', 'perception', 'goals', 'behavior', 'languages', 'description', 'mode', 'speed', 'locomotion', 'simulates']),
  perception: Object.freeze(['radius', 'fov']),
  generator: Object.freeze(['id', 'kind', 'params', 'produces', 'seed', 'description']),
  byDevice: Object.freeze(['byDevice']),
  scene: Object.freeze(['format', 'version', 'domain', 'name', 'meta', 'settings', 'generate', 'instances', 'assignments', 'agents', 'seed']),
  sceneMeta: Object.freeze(['nextObj']),
  generate: Object.freeze(['generator', 'seed']),
  instance: Object.freeze(['id', 'class', 'label', 'p', 'r', 's', 'values', 'overrides']),
  overrides: Object.freeze(['representation', 'interaction']),
  assignment: Object.freeze(['role', 'who']),
  sceneAgent: Object.freeze(['id', 'class', 'name', 'seed', 'role', 'at', 'autoStart']),
});
/** Concepts dont le validateur ne signale PAS les clés inconnues (inchangé) : seuls le schéma et llm-check les refusent. */
export const M2_STRICT_ONLY = Object.freeze(['topological', 'state', 'transition', 'role', 'perception', 'sceneMeta', 'generate', 'assignment']);

/** Lot G : bornes écrites jusqu'ici en dur dans le validateur, rassemblées pour que le schéma JSON les reprenne (mêmes valeurs, mêmes messages). */
export const M2_BOUNDS = Object.freeze({
  name: 80, domainDescription: 600, unit: 16, label: 40, valueLabel: 40, axis: 24, actionName: 60, preText: 120, who: 60, agentName: 20,
  agentSpeed: Object.freeze([0.2, 6]), perceptionRadius: Object.freeze([0.1, 300]), perceptionFov: Object.freeze([1, 360]), timeLimitSec: Object.freeze([1, 86400]),
  seedMax: 2 ** 31, nextObjMax: 1e9, agentAt: 1000, languages: 4,
});
/** Nom d'un argument d'action et d'une clé de JSON libre (paramètres des générateurs). */
export const ARG_NAME = /^[A-Za-z][A-Za-z0-9_]{0,30}$/;
/** Cardinalité d'une relation : 1, 0..1, 1..*, 0..*… */
export const CARDINALITY = /^(\d+|\*)(\.\.(\d+|\*))?$/;

/* ------------------------------------------------------------------ acteurs */
/** Un acteur est un HUMAIN ou un AGENT : le modèle ne suppose jamais « acteur = humain » (décision de conception n° 2). */
export const actorRef = (kind, id) => ({ kind: ACTOR_KINDS.includes(kind) ? kind : 'human', id: String(id ?? '').slice(0, 60) });
export const isActorRef = (a) => !!a && typeof a === 'object' && ACTOR_KINDS.includes(a.kind) && typeof a.id === 'string' && a.id.length > 0;

/* -------------------------------------------- messages d'agents (≈ FIPA-ACL minimal, phase 4) */
/**
 * Un message `agent` : { performative: 'request' | 'inform', to, content, re? }. Le contenu est un JSON BORNÉ d'un VOCABULAIRE BLANC : toute autre
 * performative (propose, cfp, subscribe…), toute clé ou action inconnue, tout contenu trop gros ou trop profond est refusé. L'expéditeur n'y figure
 * jamais : le serveur le déduit de la connexion (un client ne peut pas se faire passer pour un agent). Voir docs/11-agents.md.
 *   request { action: 'moveTo', entity | (x, z) } · { action: 'select', entity } · { action: 'deselect', entity? } · { action: 'tell', what? }
 *   inform  { state | property } avec entity?, reason?, value?, x?, z?, step?, seen?, mode?
 */
export const ACL_PERFORMATIVES = ['request', 'inform'];
export const ACL_REQUEST_ACTIONS = { moveTo: ['entity', 'x', 'z'], select: ['entity'], deselect: ['entity'], tell: ['what'] };
export const ACL_TELL = ['position', 'state', 'step', 'seen'];
export const ACL_INFORM_KEYS = ['state', 'entity', 'reason', 'property', 'value', 'x', 'z', 'step', 'seen', 'mode'];
export const ACL_LIMITS = { json: 600, depth: 3, nodes: 24, text: 80, coord: 1000 };
const ACL_ENTITY = /^[A-Za-z0-9_-]{1,40}$/;
const ACL_RECEIVER = /^[A-Za-z][A-Za-z0-9_-]{0,59}$/;

/** @returns {{ok:true, msg:{performative:string,to:string,content:object,re?:string}}|{ok:false, reason:string, detail?:string}} */
export function validateAclMessage(raw) {
  const bad = (reason, detail) => ({ ok: false, reason, ...(detail ? { detail } : {}) });
  if (!isObj(raw)) return bad('invalid');
  if (!ACL_PERFORMATIVES.includes(raw.performative)) return bad('unknown-performative', `attendu : ${ACL_PERFORMATIVES.join(' ou ')}`);
  if (typeof raw.to !== 'string' || !ACL_RECEIVER.test(raw.to)) return bad('invalid-receiver');
  if (!isObj(raw.content)) return bad('invalid-content', 'objet attendu');
  // taille et profondeur d'abord, sur la structure reçue (jamais d'évaluation de texte)
  let nodes = 0;
  const stack = [[raw.content, 1]];
  while (stack.length) {
    const [v, d] = stack.pop();
    if (++nodes > ACL_LIMITS.nodes) return bad('content-too-large', `plus de ${ACL_LIMITS.nodes} éléments`);
    if (v !== null && typeof v === 'object') {
      if (d > ACL_LIMITS.depth) return bad('content-too-deep', `plus de ${ACL_LIMITS.depth} niveaux`);
      for (const x of Object.values(v)) stack.push([x, d + 1]);
    }
  }
  let json;
  try { json = JSON.stringify(raw.content); } catch { return bad('invalid-content'); }
  if (json.length > ACL_LIMITS.json) return bad('content-too-large', `plus de ${ACL_LIMITS.json} caractères`);
  const c = raw.content;
  const out = {};
  const num = (k) => typeof c[k] === 'number' && Number.isFinite(c[k]) && Math.abs(c[k]) <= ACL_LIMITS.coord;
  const text = (k, max = ACL_LIMITS.text) => typeof c[k] === 'string' && c[k].length > 0 && c[k].length <= max && !/[\u0000-\u001f\u007f<>]/.test(c[k]);
  const take = (k, ok, what) => { if (c[k] === undefined) return null; if (!ok) return bad('invalid-content', `${k} : ${what}`); out[k] = c[k]; return null; };
  let e;
  if (raw.performative === 'request') {
    if (typeof c.action !== 'string' || !Object.hasOwn(ACL_REQUEST_ACTIONS, c.action)) return bad('unknown-action', `attendu : ${Object.keys(ACL_REQUEST_ACTIONS).join(', ')}`);
    const allowed = ['action', ...ACL_REQUEST_ACTIONS[c.action]];
    const extra = Object.keys(c).find((k) => !allowed.includes(k));
    if (extra !== undefined) return bad('invalid-content', `clé « ${String(extra).slice(0, 20)} » inconnue pour l’action ${c.action}`);
    out.action = c.action;
    if ((e = take('entity', typeof c.entity === 'string' && ACL_ENTITY.test(c.entity), 'identifiant attendu'))) return e;
    if ((e = take('x', num('x'), 'nombre attendu'))) return e;
    if ((e = take('z', num('z'), 'nombre attendu'))) return e;
    if ((e = take('what', ACL_TELL.includes(c.what), `attendu : ${ACL_TELL.join(', ')}`))) return e;
    if (c.action === 'moveTo' && !(out.entity !== undefined || (out.x !== undefined && out.z !== undefined))) return bad('invalid-content', 'moveTo : « entity » ou « x » et « z » attendus');
    if (c.action === 'select' && out.entity === undefined) return bad('invalid-content', 'select : « entity » attendu');
    if (c.action === 'moveTo' && out.entity !== undefined && (out.x !== undefined || out.z !== undefined)) return bad('invalid-content', 'moveTo : « entity » OU « x » et « z »');
  } else {
    const extra = Object.keys(c).find((k) => !ACL_INFORM_KEYS.includes(k));
    if (extra !== undefined) return bad('invalid-content', `clé « ${String(extra).slice(0, 20)} » inconnue pour inform`);
    if (c.state === undefined && c.property === undefined) return bad('invalid-content', 'inform : « state » ou « property » attendu');
    if ((e = take('state', text('state', 40), 'texte de 40 caractères au plus'))) return e;
    if ((e = take('reason', text('reason'), 'texte de 80 caractères au plus'))) return e;
    if ((e = take('mode', text('mode', 20), 'texte de 20 caractères au plus'))) return e;
    if ((e = take('step', text('step', 40), 'texte de 40 caractères au plus'))) return e;
    if ((e = take('property', typeof c.property === 'string' && ID.test(c.property), 'identifiant de propriété attendu'))) return e;
    if ((e = take('entity', typeof c.entity === 'string' && ACL_ENTITY.test(c.entity), 'identifiant attendu'))) return e;
    if ((e = take('x', num('x'), 'nombre attendu'))) return e;
    if ((e = take('z', num('z'), 'nombre attendu'))) return e;
    if ((e = take('seen', Number.isInteger(c.seen) && c.seen >= 0 && c.seen <= 1000, 'entier attendu'))) return e;
    if ((e = take('value', c.value === null || typeof c.value === 'boolean' || num('value') || text('value'), 'valeur simple attendue (texte, nombre, booléen ou null)'))) return e;
    if (out.property !== undefined && out.entity === undefined) return bad('invalid-content', 'inform { property } : « entity » attendu');
  }
  const msg = { performative: raw.performative, to: raw.to, content: out };
  if (raw.re !== undefined) { if (typeof raw.re !== 'string' || !/^[A-Za-z0-9_-]{1,24}$/.test(raw.re)) return bad('invalid', 're : identifiant de 24 caractères au plus attendu'); msg.re = raw.re; }
  return { ok: true, msg };
}

/* ------------------------------------------------------- action d'une étape */
/**
 * Ce que l'action (texte) d'une étape observe : un événement du protocole (`user.select`, `user.deselect`, `user.param`, `user.leave`…) ou le
 * changement d'une propriété (`setProperty:found`, ou `property.changed:found`). @returns {{kind:'event', event:string}|{kind:'property', name:string}|null}
 */
export function parseStepAction(action) {
  if (typeof action !== 'string') return null;
  const m = /^(setProperty|property\.changed|user\.param):([A-Za-z][A-Za-z0-9_-]{0,39})$/.exec(action);
  if (m) return { kind: 'property', name: m[2] };
  if (EVENT_KINDS.includes(action) && !['time', 'state.entered', 'signal', 'user.hover', 'user.point'].includes(action)) return { kind: 'event', event: action };
  return null;
}

/** Lot M2 : les messages de participant qu'une procédure IMPOSÉE (`enforceSteps`) contrôle, et l'événement que chacun produit. Ce sont les seules actions qu'une étape peut permettre. */
export const ENFORCED_ACTIONS = Object.freeze({ select: 'user.select', deselect: 'user.deselect', setParam: 'user.param' });
/** Lot M2 : l'action de cette étape est-elle une de celles qu'une procédure imposée contrôle (sélection, désélection, réglage) ? */
export function isEnforceableStep(step) {
  const a = parseStepAction(step?.action);
  return !!a && (a.kind === 'property' || Object.values(ENFORCED_ACTIONS).includes(a.event));
}

/* ------------------------------------------------------------------- rôles */
/** Les rôles du modèle correspondant aux interfaces actuelles (player / éditeur / admin / monitor). */
export const ROLE = { PARTICIPANT: 'Participant', EDITOR: 'Editeur', ADMIN: 'Admin', MONITOR: 'Moniteur', METAADMIN: 'MetaAdmin' };

/** Rôles tenus par une session : « player » = Participant (+ Editeur si l'administrateur lui a donné le droit du pupitre). */
export function rolesForSession({ iface = 'player', editor = false } = {}) {
  if (iface === 'admin') return [ROLE.ADMIN];
  if (iface === 'meta') return [ROLE.METAADMIN];   // lot 3 : le niveau « modèle » de l'administration (banc d'essai, sessions de test, domaines)
  if (iface === 'monitor') return [ROLE.MONITOR];
  return editor ? [ROLE.PARTICIPANT, ROLE.EDITOR] : [ROLE.PARTICIPANT];
}

/**
 * Lot B : le rôle `def` est-il TENU depuis l'appareil de l'acteur ? (`Role.deviceKinds`.) Règle de sécurité : l'appareil est DÉCLARÉ, il ne donne jamais un rôle
 * qu'on n'a pas déjà (assigné par la session ou par la scène) : il ne fait que RETIRER un rôle assigné à un acteur dont l'appareil n'est pas dans la liste.
 *   - rôle sans `deviceKinds` (absent ou vide) : tenu de partout (comportement d'avant) ;
 *   - acteur sans clé `device` (agent sans appareil, interface d'administration, de monitoring…) : tenu comme avant (une interface n'a pas d'appareil) ;
 *   - acteur dont l'appareil n'est pas déclaré (`device: null`, client ancien) : NON tenu (échec fermé : omettre sa déclaration ne rend aucun rôle) ;
 *   - sinon : tenu si la classe de son appareil figure dans la liste.
 */
export function heldFromDevice(def, actor) {
  const kinds = def?.deviceKinds;
  if (!Array.isArray(kinds) || !kinds.length) return true;
  if (!actor || actor.device === undefined) return true;
  const k = actor.device?.kind;
  return typeof k === 'string' && kinds.includes(k);
}

/* ------------------------------------------- appareil exigé par une procédure ou une étape (lot D) */
/**
 * Lot D : les exigences d'appareil d'une étape, à plat : une liste de CLAUSES `{ kinds, caps, from }` (celle de la procédure, puis celle de l'étape, si elles en ont) que l'appareil
 * doit satisfaire TOUTES (ET : une étape ne peut qu'ajouter une exigence à celle de la procédure, jamais la lever). Liste vide : aucune exigence (le comportement d'avant).
 * @param {{deviceKinds?:string[], requiresCaps?:string[]}} proc  @param {{deviceKinds?:string[], requiresCaps?:string[]}} step
 */
export function stepNeeds(proc, step) {
  const out = [];
  for (const [src, from] of [[proc, 'procedure'], [step, 'step']]) {
    const kinds = Array.isArray(src?.deviceKinds) ? src.deviceKinds.filter((k) => DEVICE_KINDS.includes(k)) : [];
    const caps = Array.isArray(src?.requiresCaps) ? src.requiresCaps.filter((c) => DEVICE_CAPS.includes(c)) : [];
    if (kinds.length || caps.length) out.push({ kinds, caps, from });
  }
  return out;
}

/** Lot D : les exigences d'appareil cumulées : classes admises (intersection des listes non vides ; `null` = toutes) et capacités (union). */
export function mergeNeeds(clauses) {
  let kinds = null;
  const caps = [];
  for (const c of clauses ?? []) {
    if (c.kinds?.length) kinds = kinds === null ? [...c.kinds] : kinds.filter((k) => c.kinds.includes(k));
    for (const x of c.caps ?? []) if (!caps.includes(x)) caps.push(x);
  }
  return { kinds, caps };
}

/**
 * Lot D : l'APPAREIL d'un acteur convient-il aux exigences ? Fonction pure, lue par le moteur de procédures (`server/activity.js`), le banc d'essai et les tests.
 *   - aucune exigence : `{ ok: true, state: 'free' }` ;
 *   - appareil absent (`null` : client ancien ; `undefined` : agent qui ne simule rien) : `{ ok: false, state: 'undeclared' }` (échec fermé : omettre sa déclaration ne rend pas l'étape accomplie « de la bonne façon ») ;
 *   - classe hors de la liste, ou capacité manquante : `{ ok: false, state: 'mismatch', wrongKind, missing }` ;
 *   - sinon `{ ok: true, state: 'ok' }`.
 * C'est une VÉRIFICATION de ce que l'acteur DÉCLARE : elle ne donne rien (le moteur ne s'en sert ni pour accorder ni pour refuser, il marque). @returns {object}
 */
export function deviceFitness(clauses, device) {
  const need = mergeNeeds(clauses);
  const needs = { kinds: need.kinds ? [...need.kinds] : null, caps: [...need.caps] };
  if (!clauses?.length) return { ok: true, state: 'free', needs };
  if (!isObj(device) || typeof device.kind !== 'string') return { ok: false, state: 'undeclared', needs, missing: [...need.caps], wrongKind: !!need.kinds };
  const caps = Array.isArray(device.caps) ? device.caps : [];
  const wrongKind = need.kinds !== null && !need.kinds.includes(device.kind);
  const missing = need.caps.filter((c) => !caps.includes(c));
  const fit = !wrongKind && !missing.length;
  return { ok: fit, state: fit ? 'ok' : 'mismatch', needs, wrongKind, missing, kind: device.kind, ...(typeof device.mode === 'string' ? { mode: device.mode } : {}) };
}

/**
 * Rôles EFFECTIFS d'un acteur : ceux qu'il porte ET que le domaine autorise pour son genre (un rôle `actorKind: 'human'` n'est
 * jamais tenu par un agent) ET (lot B) qu'il tient depuis son appareil (`Role.deviceKinds`, voir `heldFromDevice`). `roleDefs` = `domain.organisation.roles` ;
 * absent : aucun filtrage (classe implicite Legacy). Retirer un rôle ne peut JAMAIS élargir les droits : les droits sont l'union des rôles restants ;
 * un acteur privé de tous ses rôles ne peut rien faire (échec fermé, comme `allowedActionsOf([])`).
 * @param {{kind:string,id:string,roles?:string[],device?:object|null}} actor
 */
export function effectiveRoles(actor, roleDefs = null) {
  const roles = Array.isArray(actor?.roles) ? actor.roles : [];
  if (!roleDefs) return roles.slice();
  return roles.filter((id) => { const d = roleDefs.find((x) => x.id === id); return !d || ((d.actorKind === 'any' || d.actorKind === actor.kind) && heldFromDevice(d, actor)); });
}

/** Lot B : seulement le filtre d'appareil (sans celui du genre) : les rôles que lit une expression (`role(actor, 'R')`, `actor.roles`). Sans `deviceKinds` : liste inchangée. */
export function roleFilterByDevice(roles, actor, roleDefs = null) {
  if (!roleDefs) return roles.slice();
  return roles.filter((id) => heldFromDevice(roleDefs.find((x) => x.id === id), actor));
}

/**
 * Lot B : les rôles que l'acteur porte (et que son genre permet) mais ne TIENT PAS à cause de son appareil : `[{ role, deviceKinds }]`. Sert à EXPLIQUER un refus
 * ou une perte de droits (message « rôle X réservé à… »), jamais à décider.
 */
export function inactiveRolesOf(actor, roleDefs = null) {
  if (!roleDefs) return [];
  const out = [];
  for (const id of Array.isArray(actor?.roles) ? actor.roles : []) {
    const d = roleDefs.find((x) => x.id === id);
    if (d && (d.actorKind === 'any' || d.actorKind === actor.kind) && !heldFromDevice(d, actor)) out.push({ role: id, deviceKinds: [...d.deviceKinds] });
  }
  return out;
}

/** `Property.writableBy` : la propriété est modifiable par au moins un des rôles. Liste vide : personne (propriété en lecture seule). */
export const canWriteProp = (prop, roles) => Array.isArray(prop?.writableBy) && prop.writableBy.some((r) => roles.includes(r));

/* ----------------------------------------- éditabilité par capacité (lot C : Property.editableOn) */
/** Types pour lesquels l'info-bulle sait proposer une saisie. `color` et `ref` n'ont pas d'interface de saisie : toujours en lecture seule. */
export const EDITABLE_TYPES = ['bool', 'int', 'float', 'enum', 'string'];
/** Types qui, SANS `editableOn`, ne se modifient pas dans l'info-bulle (la règle d'avant le lot C, codée en dur dans tooltip.js : « faute de clavier en VR »). */
export const READONLY_BY_DEFAULT = ['string', 'color', 'ref'];

/**
 * Lot C : la propriété est-elle MODIFIABLE depuis un appareil qui a ces capacités ? Remplace la règle codée en dur de l'info-bulle.
 *   - `editableOn` absent ou vide : la règle d'AVANT (équivalence) — bool, int, float, enum : oui, depuis n'importe quel appareil ; string, color, ref : non ;
 *   - `editableOn` non vide : TOUTES ces capacités sont exigées (et le type doit avoir une saisie : pas color ni ref).
 * C'est une RESTRICTION : elle ne donne jamais le droit d'écrire (`writableBy`, rôles et propriétaire restent exigés). `caps` : capacités DÉCLARÉES de l'appareil
 * (liste ; `null` / absent : appareil non déclaré = aucune capacité, échec fermé).
 */
export function editableOnDevice(prop, caps) {
  if (!prop || !EDITABLE_TYPES.includes(prop.type)) return false;
  const need = Array.isArray(prop.editableOn) ? prop.editableOn : [];
  if (!need.length) return !READONLY_BY_DEFAULT.includes(prop.type);
  return Array.isArray(caps) && need.every((c) => caps.includes(c));
}

/** Les capacités qui manquent à un appareil pour modifier la propriété (liste vide : il le peut, ou la règle par défaut s'applique). */
export const missingCaps = (prop, caps) => (Array.isArray(prop?.editableOn) ? prop.editableOn : []).filter((c) => !Array.isArray(caps) || !caps.includes(c));

/* ----------------------------------------------- actions contrôlables : Role.allowedActions (lot 2) */
// Vocabulaire FERMÉ des actions qu'un rôle peut autoriser. Une action = un message du protocole (joueurs, agents) ou une famille d'administration /
// de monitoring ; les noms sont ceux du protocole (`msg.t`), sauf pour l'administration (préfixe « a: ») et le monitoring (observe, record).
/** Messages d'un joueur (humain OU agent : même chemin, `handleClientMessage`). `agent` = message à un agent (FIPA-ACL), pas l'action d'un agent. */
export const PLAYER_ACTIONS = ['select', 'deselect', 'hover', 'point', 'setParam', 'setColor', 'rename', 'addObject', 'removeObject', 'agent'];
/** Familles d'administration (interface d'administration : messages `a:*` et routes HTTP `/api/admin/*`). `a:model` = import / suppression de modèles 3D, `a:scene` = import de scène. */
export const ADMIN_ACTIONS = ['a:add', 'a:set', 'a:remove', 'a:duplicate', 'a:settings', 'a:grant', 'a:reset', 'a:model', 'a:scene', 'a:procedure', 'a:agent', 'a:generate', 'a:domain'];
/** Monitoring : `observe` = ouvrir la vue de monitoring (WebSocket « monitor »), `record` = démarrer / arrêter / supprimer un enregistrement. */
export const MONITOR_ACTIONS = ['observe', 'record'];
/** Niveau « modèle » (lot 3, rôle MetaAdmin) : `a:bench` = lancer le banc d'essai d'un domaine, `a:testsession` = créer un billet de session de test (« jouer en tant que »). */
export const META_ACTIONS = ['a:bench', 'a:testsession'];
export const CONTROLLED_ACTIONS = [...PLAYER_ACTIONS, ...ADMIN_ACTIONS, ...MONITOR_ACTIONS, ...META_ACTIONS];
/** Messages d'INFRASTRUCTURE : jamais contrôlés (sans eux, plus de connexion, de position ni de journal). `mode` = changement de mode d'affichage (bureau / VR / AR). */
export const UNCONTROLLED_MESSAGES = ['hello', 'pose', 'log', 'ping', 'stats', 'mode'];
/**
 * Anti-verrouillage : ces actions ne sont JAMAIS refusées à un acteur qui tient le rôle indiqué, quoi que dise le modèle. `a:domain` (lot 1 :
 * charger / recharger / retirer un domaine) est la porte de sortie d'une erreur de modèle : un administrateur ne doit jamais s'enfermer dehors.
 */
export const NEVER_REFUSED = Object.freeze({ 'a:domain': [ROLE.ADMIN] });

/** Les rôles et actions des interfaces d'origine, complets : un domaine dérivé du monde d'origine (derive-lib, XMI par défaut) n'en perd AUCUNE. */
export function standardRoles() {
  return [
    { id: ROLE.PARTICIPANT, actorKind: 'any', allowedActions: ['select', 'deselect', 'hover', 'point', 'setParam', 'setColor', 'rename', 'agent'], description: 'Joueur connecté (humain ou agent).' },
    { id: ROLE.EDITOR, actorKind: 'human', allowedActions: ['addObject', 'removeObject'], description: 'Joueur autorisé à utiliser le pupitre 3D (droit donné par l’administrateur).' },
    { id: ROLE.ADMIN, actorKind: 'human', allowedActions: [...ADMIN_ACTIONS], description: 'Interface d’administration.' },
    { id: ROLE.MONITOR, actorKind: 'human', allowedActions: ['observe', 'record'], description: 'Interface de monitoring (lecture seule + enregistrement).' },
  ];
}

/**
 * Actions permises par un ensemble de rôles EFFECTIFS. `null` = TOUT (aucune restriction) ; sinon l'ensemble (éventuellement vide) des actions permises.
 * Règles (décidées) : par rôle, `allowedActions` absente ou vide = sans restriction ; non vide = seulement ces actions. Un acteur a plusieurs rôles :
 * UNION de leurs actions ; un seul rôle sans restriction suffit pour tout permettre. Un rôle que le modèle ne définit pas n'est pas restreint
 * (même règle que `effectiveRoles`). Sans définitions de rôles (`roleDefs` null : classe implicite Legacy) : tout est permis. Aucun rôle effectif : rien.
 */
export function allowedActionsOf(roles, roleDefs = null) {
  if (!roleDefs) return null;
  const set = new Set();
  for (const id of roles) {
    const d = roleDefs.find((x) => x.id === id);
    if (!d || !Array.isArray(d.allowedActions) || !d.allowedActions.length) return null;
    for (const a of d.allowedActions) set.add(a);
  }
  return set;
}
/** `allowed` (résultat d'allowedActionsOf, ou liste reçue du serveur : `null` = tout, `[]` = rien) permet-il cette action ? Une action d'infrastructure est toujours permise. */
export const canDo = (allowed, action) => UNCONTROLLED_MESSAGES.includes(action) || allowed === null || allowed === undefined || (allowed instanceof Set ? allowed.has(action) : allowed.includes(action));
/** L'acteur peut-il faire cette action ? (Source unique : serveur, navigateur, outils.) @param {{kind:string,id:string,roles?:string[]}} actor */
export function mayDo(actor, action, roleDefs = null) {
  if (UNCONTROLLED_MESSAGES.includes(action)) return true;
  if (!roleDefs) return true;
  const roles = effectiveRoles(actor, roleDefs);
  if (NEVER_REFUSED[action]?.some((r) => roles.includes(r))) return true;
  return canDo(allowedActionsOf(roles, roleDefs), action);
}
/** Liste des actions effectives d'un acteur, telle qu'envoyée aux clients : `null` = tout, sinon un tableau (vide = rien). */
export function actionsOf(actor, roleDefs = null) {
  if (!roleDefs) return null;
  const roles = effectiveRoles(actor, roleDefs);
  const set = allowedActionsOf(roles, roleDefs);
  if (set === null) return null;
  for (const [action, who] of Object.entries(NEVER_REFUSED)) if (who.some((r) => roles.includes(r))) set.add(action);
  return [...set].sort();
}

/**
 * Matrice des droits d'un domaine (banc d'essai, `npm run roles`) : rôle × action. PURE. `domain` = un domaine validé (ou son `organisation`).
 * Chaque rôle : { id, actorKind, restricted (liste non vide), allowed ('all' | actions connues permises), unknown (noms hors vocabulaire), can: { action: bool } }.
 * @returns {{ actions:string[], groups:object, roles:object[], neverRefused:object }}
 */
export function roleMatrix(domain) {
  const defs = domain?.organisation?.roles ?? domain?.roles ?? [];
  const roles = defs.map((r) => {
    const list = Array.isArray(r.allowedActions) ? r.allowedActions : [];
    const restricted = list.length > 0;
    const can = {};
    for (const a of CONTROLLED_ACTIONS) can[a] = !restricted || list.includes(a) || !!NEVER_REFUSED[a]?.includes(r.id);
    return { id: r.id, actorKind: r.actorKind ?? 'any', ...(Array.isArray(r.deviceKinds) && r.deviceKinds.length ? { deviceKinds: [...r.deviceKinds] } : {}), restricted, allowed: restricted ? CONTROLLED_ACTIONS.filter((a) => can[a]) : 'all', unknown: list.filter((a) => !CONTROLLED_ACTIONS.includes(a)), can };
  });
  return { actions: [...CONTROLLED_ACTIONS], groups: { player: [...PLAYER_ACTIONS], admin: [...ADMIN_ACTIONS], monitor: [...MONITOR_ACTIONS], meta: [...META_ACTIONS] }, roles, neverRefused: Object.fromEntries(Object.entries(NEVER_REFUSED).map(([a, w]) => [a, [...w]])) };
}

/* ----------------------------------------------------------------- outils */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Fusion profonde de données simples : les objets sont fusionnés, tout le reste (tableaux compris) est remplacé. */
export function merge(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? clone(a) : clone(b);
  const out = {};
  for (const k of Object.keys(a)) out[k] = clone(a[k]);
  for (const k of Object.keys(b)) out[k] = isObj(a[k]) && isObj(b[k]) ? merge(a[k], b[k]) : clone(b[k]);
  return out;
}

class Report {
  constructor() { this.errors = []; this.warnings = []; this.exprs = []; }
  /** `extra` : { pos } = position (0 = premier caractère) dans l'expression en cause. */
  err(path, msg, extra) { if (this.errors.length < 60) this.errors.push({ path, msg, ...extra }); }
  warn(path, msg, extra) { if (this.warnings.length < 60) this.warnings.push({ path, msg, ...extra }); }
}

/**
 * Analyse une expression (déjà lue comme texte valide) : erreur de syntaxe → erreur de domaine avec la position ; sinon on garde ses
 * références pour le contrôle sémantique (checkRefs). `meta` dit où l'expression vit : { scope: 'machine'|'class'|'step'|'agent', … }.
 */
function checkExpr(src, path, r, meta) {
  const p = parseExpr(src);
  if (!p.ok) { r.err(path, `expression invalide : ${p.error.msg} (position ${p.error.pos + 1})`, { pos: p.error.pos }); return false; }
  r.exprs.push({ path, refs: p.refs, meta });
  return true;
}

/** Argument d'action : analysé selon son rôle (ARG_MODES). Une erreur de syntaxe est une erreur de domaine (chemin + position). */
function checkArg(kind, key, v, path, r, meta) {
  const mode = argMode(kind, key);
  if (mode === 'literal') return;
  if (mode === 'ref' && typeof v !== 'string') { r.err(path, 'une expression (texte) est attendue, par ex. « self.holder » ou « event.user »'); return; }
  const c = compileArg(v, mode);
  if (!c.ok) { r.err(path, `expression invalide : ${c.error.msg} (position ${c.error.pos + 1})`, { pos: c.error.pos }); return; }
  if (c.refs?.length) r.exprs.push({ path, refs: c.refs, meta });
}

function warnUnknown(o, allowed, path, r) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) r.warn(`${path}.${k}`, 'clé inconnue (ignorée)');
}

/** `expr` : une expression (garde, contrainte…) a besoin de « < » et « > » (comparaisons) ; un texte affichable, non. */
function readText(v, path, r, { max = M_LIMITS.text, required = false, expr = false } = {}) {
  if (v === undefined || v === null) { if (required) r.err(path, 'obligatoire'); return ''; }
  if (typeof v !== 'string') { r.err(path, 'doit être du texte'); return ''; }
  if ((expr ? /[\u0000-\u001f\u007f]/ : /[\u0000-\u001f\u007f<>]/).test(v)) r.err(path, expr ? 'caractères de contrôle interdits' : 'caractères de contrôle ou « < > » interdits');
  if (v.length > max) { r.err(path, `trop long (${v.length} > ${max} caractères)`); return v.slice(0, max); }
  return v;
}

function readId(v, path, r, { required = true } = {}) {
  if (v === undefined || v === null || v === '') { if (required) r.err(path, 'identifiant obligatoire'); return null; }
  if (typeof v !== 'string' || !ID.test(v)) { r.err(path, `identifiant invalide (lettre, puis lettres / chiffres / _ / -, ${M_LIMITS.id} caractères au plus)`); return null; }
  return v;
}

function readBool(v, path, r, def) {
  if (v === undefined) return def;
  if (typeof v !== 'boolean') { r.err(path, 'doit être vrai ou faux'); return def; }
  return v;
}

function readList(v, max, path, r, fn) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) { r.err(path, 'doit être une liste'); return []; }
  if (v.length > max) r.err(path, `trop d'éléments (${v.length} > ${max})`);
  return v.slice(0, max).map((x, i) => fn(x, `${path}[${i}]`));
}

function readIdList(v, max, path, r) {
  return readList(v, max, path, r, (x, p) => readId(x, p, r)).filter(Boolean);
}

/**
 * Lot D : l'APPAREIL qu'exige une procédure ou une étape. `deviceKinds` : classes d'appareil (vocabulaire fermé) depuis lesquelles on peut l'accomplir ; `requiresCaps` : capacités
 * (liste blanche) que l'appareil doit TOUTES déclarer. Les clés ne sont ajoutées à `target` que si le document les donne (un domaine d'avant se relit à l'identique).
 * Ce n'est PAS un verrou : le moteur de procédures observe, il marque un acteur dont l'appareil ne convient pas (docs/10 § 9).
 */
function readDeviceNeeds(src, path, r, target) {
  if (src.deviceKinds !== undefined) {
    const seen = new Set();
    target.deviceKinds = readList(src.deviceKinds, DEVICE_KINDS.length + 2, `${path}.deviceKinds`, r, (k, pk) => {
      if (typeof k !== 'string' || !DEVICE_KINDS.includes(k)) { r.err(pk, `classe d'appareil inconnue : ${JSON.stringify(typeof k === 'string' ? k.slice(0, 30) : k)} (attendu : ${DEVICE_KINDS.join(', ')})`); return null; }
      if (seen.has(k)) { r.warn(pk, `« ${k} » en double (ignoré)`); return null; }
      seen.add(k);
      return k;
    }).filter(Boolean);
  }
  if (src.requiresCaps !== undefined) {
    const seen = new Set();
    target.requiresCaps = readList(src.requiresCaps, DEVICE_CAPS.length + 2, `${path}.requiresCaps`, r, (c, pc) => {
      if (typeof c !== 'string' || !DEVICE_CAPS.includes(c)) { r.err(pc, `capacité inconnue : ${JSON.stringify(typeof c === 'string' ? c.slice(0, 40) : c)} (attendu : ${DEVICE_CAPS.join(', ')})`); return null; }
      if (seen.has(c)) { r.warn(pc, `« ${c} » en double (ignorée)`); return null; }
      seen.add(c);
      return c;
    }).filter(Boolean);
  }
}

function readExprList(v, path, r, meta) {
  return readList(v, M_LIMITS.constraints, path, r, (x, p) => {
    const before = r.errors.length;
    const t = readText(x, p, r, { max: M_LIMITS.expr, required: true, expr: true });
    if (t && r.errors.length === before) checkExpr(t, p, r, meta);
    return t;
  }).filter(Boolean);
}

function noDuplicates(items, key, path, r) {
  const seen = new Set();
  items.forEach((it, i) => {
    if (it?.[key] == null) return;
    if (seen.has(it[key])) r.err(`${path}[${i}].${key}`, `identifiant en double : « ${it[key]} »`);
    seen.add(it[key]);
  });
}

/** JSON borné (profondeur, nombre de nœuds) : paramètres libres des générateurs et arguments d'actions. Reconstruit, jamais recopié. */
function boundedJson(v, path, r, budget = { n: M_LIMITS.jsonNodes }, depth = 0) {
  if (budget.n-- <= 0) { r.err(path, 'trop de données'); return null; }
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') { if (!Number.isFinite(v)) { r.err(path, 'nombre invalide'); return 0; } return v; }
  if (typeof v === 'string') { if (v.length > M_LIMITS.text) { r.err(path, 'texte trop long'); return v.slice(0, M_LIMITS.text); } return v; }
  if (depth >= M_LIMITS.jsonDepth) { r.err(path, `trop profond (> ${M_LIMITS.jsonDepth} niveaux)`); return null; }
  if (Array.isArray(v)) return v.slice(0, M_LIMITS.jsonNodes).map((x, i) => boundedJson(x, `${path}[${i}]`, r, budget, depth + 1));
  if (isObj(v)) {
    const out = {};
    for (const k of Object.keys(v)) {
      if (!ARG_NAME.test(k)) { r.err(`${path}.${k}`, 'nom de clé invalide'); continue; }
      out[k] = boundedJson(v[k], `${path}.${k}`, r, budget, depth + 1);
    }
    return out;
  }
  r.err(path, 'type de valeur non supporté');
  return null;
}

/* -------------------------------------------------------------- propriétés */
const TYPE_DEFAULT = { bool: false, int: 0, float: 0, string: '', enum: null, color: '#ffffff', ref: null };

/** Contrôle une valeur contre la définition d'une propriété. @returns {{ok:boolean, value?:any, error?:string}} */
export function checkValue(prop, v) {
  const range = Array.isArray(prop.range) ? prop.range : null;
  switch (prop.type) {
    case 'bool': return typeof v === 'boolean' ? { ok: true, value: v } : { ok: false, error: 'booléen attendu' };
    case 'int':
    case 'float': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, error: 'nombre attendu' };
      if (prop.type === 'int' && !Number.isInteger(v)) return { ok: false, error: 'entier attendu' };
      if (range && (v < range[0] || v > range[1])) return { ok: false, error: `hors de l'intervalle [${range[0]}, ${range[1]}]` };
      return { ok: true, value: v };
    }
    case 'string': {
      if (typeof v !== 'string' || v.length > M_LIMITS.text) return { ok: false, error: `texte de ${M_LIMITS.text} caractères au plus attendu` };
      return /[\u0000-\u001f\u007f<>]/.test(v) ? { ok: false, error: 'caractères de contrôle ou « < > » interdits' } : { ok: true, value: v };
    }
    case 'enum': return (prop.values ?? []).includes(v) ? { ok: true, value: v } : { ok: false, error: `valeur parmi ${(prop.values ?? []).join(', ')} attendue` };
    case 'color': return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? { ok: true, value: v.toLowerCase() } : { ok: false, error: 'couleur #rrggbb attendue' };
    case 'ref': return v === null || (typeof v === 'string' && ID.test(v)) ? { ok: true, value: v } : { ok: false, error: 'identifiant ou null attendu' };
    default: return { ok: false, error: 'type inconnu' };
  }
}

/** Une valeur invalide est RAMENÉE dans la propriété (nombre borné et arrondi, sinon valeur par défaut) : pour relire un monde sauvegardé. */
export function coerceValue(prop, v) {
  const c = checkValue(prop, v);
  if (c.ok) return c.value;
  if ((prop.type === 'int' || prop.type === 'float') && typeof v === 'number' && Number.isFinite(v)) {
    let n = prop.type === 'int' ? Math.round(v) : v;
    if (Array.isArray(prop.range)) n = Math.min(prop.range[1], Math.max(prop.range[0], n));
    return n;
  }
  return prop.default;
}

/** Valeur d'une propriété sur un objet : le champ historique (`exp.found`) ou, sinon, `values.<nom>` ; à défaut la valeur par défaut. */
export function getPropValue(obj, prop) {
  if (prop.legacyPath) { const [a, b] = prop.legacyPath.split('.'); return obj?.[a]?.[b] ?? prop.default; }
  return obj?.values?.[prop.name] ?? prop.default;
}

/** Écrit la valeur d'une propriété sur un objet (même rangement que getPropValue). */
export function setPropValue(obj, prop, v) {
  if (prop.legacyPath) { const [a, b] = prop.legacyPath.split('.'); if (!isObj(obj[a])) obj[a] = {}; obj[a][b] = v; return; }
  if (!isObj(obj.values)) obj.values = {};
  obj.values[prop.name] = v;
}

/** Pas d'un bouton « − / + » : 1 pour un entier ; pour un décimal, environ 1/20 de l'intervalle (1, 2 ou 5 × puissance de 10), sinon 0,1. */
export function stepOf(prop) {
  if (prop.type === 'int') return 1;
  if (!Array.isArray(prop.range)) return 0.1;
  const raw = (prop.range[1] - prop.range[0]) / 20;
  if (!(raw > 0)) return 0.1;
  const k = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * k).find((s) => s >= raw * 0.99) ?? raw;
}

/** Les trois paramètres d'expérimentation d'avant le métamodèle, vus comme propriétés d'une classe : c'est la classe implicite « Legacy ». */
export function legacyClass() {
  const who = [ROLE.PARTICIPANT, ROLE.ADMIN];
  return {
    id: LEGACY_CLASS, name: 'Hérité (sans classe)', abstract: false, lenient: true, chain: [LEGACY_CLASS],
    properties: [
      { name: 'found', type: 'bool', default: false, observable: true, writableBy: [...who], legacyPath: 'exp.found', label: 'Trouvé' },
      { name: 'level', type: 'int', range: [0, EXP_LEVEL_MAX], default: 0, observable: true, writableBy: [...who], legacyPath: 'exp.level', label: 'Confiance', display: 'stars' },
      { name: 'tag', type: 'enum', values: Object.keys(EXP_TAGS), valueLabels: { ...EXP_TAGS }, default: 'none', observable: true, writableBy: [...who], legacyPath: 'exp.tag', label: 'Étiquette' },
    ],
    relations: [], constraints: [], representation: {}, interaction: {}, machine: null,
  };
}

/** Ce qu'un client a besoin de savoir d'une classe (sans la représentation, qui peut porter du GLSL) : propriétés et interaction. */
export function describeClass(k) {
  return {
    id: k.id, name: k.name, abstract: !!k.abstract, lenient: !!k.lenient, chain: k.chain.slice(),
    properties: k.properties.map((p) => {
      const out = { name: p.name, type: p.type, default: p.default, writableBy: p.writableBy.slice() };
      for (const key of ['range', 'values', 'valueLabels', 'unit', 'label', 'display', 'legacyPath', 'editableOn']) if (p[key] !== undefined) out[key] = clone(p[key]);
      return out;
    }),
    interaction: clone(k.interaction ?? {}),
    selectable: (k.interaction ?? {}).selectable !== false,
  };
}

function readProperty(x, path, r) {
  if (!isObj(x)) { r.err(path, 'doit être un objet'); return null; }
  warnUnknown(x, M2_KEYS.property, path, r);
  const p = { name: readId(x.name, `${path}.name`, r), type: null };
  if (!PROPERTY_TYPES.includes(x.type)) r.err(`${path}.type`, `type inconnu (attendu : ${PROPERTY_TYPES.join(', ')})`); else p.type = x.type;
  if (p.type === 'enum') {
    const vals = readList(x.values, M_LIMITS.enumValues, `${path}.values`, r, (v, pp) => readId(v, pp, r)).filter(Boolean);
    if (vals.length < 2) r.err(`${path}.values`, 'un énuméré demande au moins 2 valeurs'); else p.values = vals;
  } else if (x.values !== undefined) r.warn(`${path}.values`, 'ignoré : réservé au type enum');
  if (x.range !== undefined) {
    if (p.type !== 'int' && p.type !== 'float') r.err(`${path}.range`, 'réservé aux types int et float');
    else if (!Array.isArray(x.range) || x.range.length !== 2 || !x.range.every((n) => typeof n === 'number' && Number.isFinite(n))) r.err(`${path}.range`, 'attendu : [min, max] (deux nombres)');
    else if (x.range[0] > x.range[1]) r.err(`${path}.range`, 'min supérieur à max');
    else p.range = [x.range[0], x.range[1]];
  }
  if (x.unit !== undefined) p.unit = readText(x.unit, `${path}.unit`, r, { max: M2_BOUNDS.unit });
  if (x.label !== undefined) { const t = readText(x.label, `${path}.label`, r, { max: M2_BOUNDS.label }); if (t) p.label = t; }
  if (x.display !== undefined) { if (PROPERTY_DISPLAYS.includes(x.display)) p.display = x.display; else r.err(`${path}.display`, `attendu : ${PROPERTY_DISPLAYS.join(', ')}`); }
  if (x.valueLabels !== undefined) {
    if (p.type !== 'enum') r.warn(`${path}.valueLabels`, 'ignoré : réservé au type enum');
    else if (!isObj(x.valueLabels)) r.err(`${path}.valueLabels`, 'doit être un objet { valeur: libellé }');
    else {
      p.valueLabels = {};
      for (const k of Object.keys(x.valueLabels)) {
        if (!p.values?.includes(k)) { r.err(`${path}.valueLabels.${k}`, `« ${k} » n'est pas une valeur de l'énuméré`); continue; }
        const t = readText(x.valueLabels[k], `${path}.valueLabels.${k}`, r, { max: M2_BOUNDS.valueLabel });
        if (t) p.valueLabels[k] = t;
      }
    }
  }
  p.observable = readBool(x.observable, `${path}.observable`, r, false);
  p.writableBy = readIdList(x.writableBy, M_LIMITS.listed, `${path}.writableBy`, r);
  // lot C : `editableOn` (facultatif, ajouté SEULEMENT quand le document le donne) = capacités d'appareil EXIGÉES pour modifier la propriété. Restriction, jamais un droit.
  if (x.editableOn !== undefined) {
    const seenCap = new Set();
    p.editableOn = readList(x.editableOn, DEVICE_CAPS.length + 2, `${path}.editableOn`, r, (c, pc) => {
      if (typeof c !== 'string' || !DEVICE_CAPS.includes(c)) { r.err(pc, `capacité inconnue : ${JSON.stringify(typeof c === 'string' ? c.slice(0, 40) : c)} (attendu : ${DEVICE_CAPS.join(', ')})`); return null; }
      if (seenCap.has(c)) { r.warn(pc, `« ${c} » en double (ignorée)`); return null; }
      seenCap.add(c);
      return c;
    }).filter(Boolean);
    if (p.type === 'color' || p.type === 'ref') r.warn(`${path}.editableOn`, `sans effet : une propriété de type ${p.type} n'a pas d'interface de saisie (toujours en lecture seule)`);
  }
  if (x.topological !== undefined) {
    if (!isObj(x.topological)) r.err(`${path}.topological`, 'doit être un objet');
    else p.topological = { axis: readText(x.topological.axis, `${path}.topological.axis`, r, { max: M2_BOUNDS.axis }) };
  }
  if (x.legacyPath !== undefined) {
    if (!LEGACY_PATHS.includes(x.legacyPath)) r.err(`${path}.legacyPath`, `chemin inconnu (attendu : ${LEGACY_PATHS.join(', ')})`); else p.legacyPath = x.legacyPath;
  }
  if (p.type) {
    if (x.default === undefined) p.default = p.type === 'enum' ? (p.values?.[0] ?? null) : p.type === 'int' || p.type === 'float' ? (p.range ? Math.min(Math.max(0, p.range[0]), p.range[1]) : 0) : TYPE_DEFAULT[p.type];
    else {
      const c = checkValue(p, x.default);
      if (c.ok) p.default = c.value; else r.err(`${path}.default`, `valeur par défaut invalide : ${c.error}`);
    }
  }
  return p;
}

/* --------------------------------------------------- représentation / interaction */
/** Garde, dans `full` (valeurs normalisées), seulement les clés présentes dans `input` : une déclaration PARTIELLE reste partielle. */
function pickPresent(full, input) {
  if (!isObj(full) || !isObj(input)) return clone(full);
  const out = {};
  for (const k of Object.keys(input)) if (own(full, k)) out[k] = isObj(full[k]) && isObj(input[k]) ? pickPresent(full[k], input[k]) : clone(full[k]);
  return out;
}

const INTERACTION_KEYS = M2_KEYS.interaction;

function readInteraction(x, path, r) {
  if (x === undefined) return undefined;
  if (!isObj(x)) { r.err(path, 'doit être un objet'); return undefined; }
  warnUnknown(x, INTERACTION_KEYS, path, r);
  const out = {};
  for (const k of INTERACTION_KEYS) if (x[k] !== undefined) out[k] = readBool(x[k], `${path}.${k}`, r, true);
  return out;
}

/** Représentation PARTIELLE : seuls les champs déclarés sont gardés (l'héritage et les surcharges d'instance complètent le reste). */
function readRepresentation(x, path, r) {
  if (x === undefined) return undefined;
  if (!isObj(x)) { r.err(path, 'doit être un objet'); return undefined; }
  warnUnknown(x, M2_KEYS.representation, path, r);
  const out = {};
  if (x.kind !== undefined) { if (REPRESENTATION_KINDS.includes(x.kind)) out.kind = x.kind; else r.err(`${path}.kind`, `attendu : ${REPRESENTATION_KINDS.join(' ou ')}`); }
  if (x.shape !== undefined) { if (SHAPES.includes(x.shape)) out.shape = x.shape; else r.err(`${path}.shape`, `forme inconnue (attendu : ${SHAPES.join(', ')})`); }
  if (x.model !== undefined) {
    if (x.model === null || (typeof x.model === 'string' && MODEL_ID.test(x.model))) out.model = x.model; else r.err(`${path}.model`, 'identifiant de modèle invalide (m-xxxxxxxx) ou null');
  }
  if (x.category !== undefined) { if (CATEGORIES.includes(x.category)) out.category = x.category; else r.err(`${path}.category`, `attendu : ${CATEGORIES.join(' ou ')}`); }
  if (x.s !== undefined) {
    if (typeof x.s === 'number' && x.s >= LIMITS.scale[0] && x.s <= LIMITS.scale[1]) out.s = x.s; else r.err(`${path}.s`, `échelle attendue entre ${LIMITS.scale[0]} et ${LIMITS.scale[1]}`);
  }
  if (x.material !== undefined) {
    if (!isObj(x.material)) r.err(`${path}.material`, 'doit être un objet'); else out.material = pickPresent(sanitizeMaterial(x.material), x.material);
  }
  if (x.anim !== undefined) {
    if (!isObj(x.anim)) r.err(`${path}.anim`, 'doit être un objet'); else out.anim = pickPresent(sanitizeAnim(x.anim), x.anim);
  }
  return out;
}

/* ------------------------------------------------------- actions et machines */
function readAction(x, path, r, meta) {
  if (!isObj(x)) { r.err(path, 'doit être un objet'); return null; }
  if (!ACTION_KINDS.includes(x.kind)) { r.err(`${path}.kind`, `action inconnue (attendu : ${ACTION_KINDS.join(', ')})`); return null; }
  const a = { kind: x.kind };
  for (const k of Object.keys(x)) {
    if (k === 'kind') continue;
    if (!ARG_NAME.test(k)) { r.err(`${path}.${k}`, 'nom d\'argument invalide'); continue; }
    const v = x[k];
    if (['string', 'number', 'boolean'].includes(typeof v) || v === null) { a[k] = boundedJson(v, `${path}.${k}`, r); if (meta) checkArg(a.kind, k, v, `${path}.${k}`, r, meta); }
    else r.err(`${path}.${k}`, 'argument simple attendu (texte, nombre, booléen)');
  }
  if (a.kind === 'refuse' && typeof a.reason !== 'string') r.err(`${path}.reason`, 'refuse : « reason » (texte, par ex. « busy ») obligatoire');
  return a;
}

function readMachine(x, path, r) {
  if (!isObj(x)) { r.err(path, 'doit être un objet'); return null; }
  warnUnknown(x, M2_KEYS.machine, path, r);
  const m = { id: readId(x.id, `${path}.id`, r), initial: readId(x.initial, `${path}.initial`, r) };
  m.status = x.status === undefined ? 'declared' : x.status;
  if (!['declared', 'active'].includes(m.status)) { r.err(`${path}.status`, 'attendu : declared ou active'); m.status = 'declared'; }
  if (x.description !== undefined) m.description = readText(x.description, `${path}.description`, r);
  const meta = { scope: 'machine', machine: m.id };
  m.states = readList(x.states, M_LIMITS.states, `${path}.states`, r, (s, p) => {
    if (!isObj(s)) { r.err(p, 'doit être un objet'); return null; }
    const st = { name: readId(s.name, `${p}.name`, r) };
    st.onEnter = readList(s.onEnter, M_LIMITS.actions, `${p}.onEnter`, r, (a, pa) => readAction(a, pa, r, meta)).filter(Boolean);
    st.onExit = readList(s.onExit, M_LIMITS.actions, `${p}.onExit`, r, (a, pa) => readAction(a, pa, r, meta)).filter(Boolean);
    return st;
  }).filter(Boolean);
  noDuplicates(m.states, 'name', `${path}.states`, r);
  const names = new Set(m.states.map((s) => s.name));
  if (m.initial && !names.has(m.initial)) r.err(`${path}.initial`, `état initial inconnu : « ${m.initial} »`);
  m.transitions = readList(x.transitions, M_LIMITS.transitions, `${path}.transitions`, r, (t, p) => {
    if (!isObj(t)) { r.err(p, 'doit être un objet'); return null; }
    const tr = { from: readId(t.from, `${p}.from`, r), to: readId(t.to, `${p}.to`, r), on: null };
    for (const k of ['from', 'to']) if (tr[k] && !names.has(tr[k])) r.err(`${p}.${k}`, `état inconnu : « ${tr[k]} »`);
    if (!EVENT_KINDS.includes(t.on)) r.err(`${p}.on`, `événement inconnu (attendu : ${EVENT_KINDS.join(', ')})`); else tr.on = t.on;
    if (t.guard !== undefined) {
      const before = r.errors.length;
      tr.guard = readText(t.guard, `${p}.guard`, r, { max: M_LIMITS.expr, expr: true });
      if (tr.guard && r.errors.length === before) checkExpr(tr.guard, `${p}.guard`, r, meta);
    }
    tr.effect = readList(t.effect, M_LIMITS.actions, `${p}.effect`, r, (a, pa) => readAction(a, pa, r, meta)).filter(Boolean);
    return tr;
  }).filter(Boolean);
  if (m.status === 'active') checkActiveMachine(m, path, r);
  return m;
}

/**
 * Une machine ACTIVE est exécutée : elle ne contient que des actions exécutables (IMPLEMENTED_ACTIONS). `refuse` rejette un événement :
 * elle est la seule action d'une transition qui reste dans son état (`to` = `from`), et n'a pas de sens dans onEnter / onExit.
 */
function checkActiveMachine(m, path, r) {
  const bad = (a, p) => {
    if (!IMPLEMENTED_ACTIONS.includes(a.kind)) r.err(p, `action « ${a.kind} » pas encore exécutable : la machine « ${m.id} » est active (status: "active") ; actions exécutables : ${IMPLEMENTED_ACTIONS.join(', ')}. Mettez status: "declared" pour la seule décrire`);
  };
  m.states.forEach((s, i) => {
    s.onEnter.forEach((a, j) => { bad(a, `${path}.states[${i}].onEnter[${j}].kind`); if (a.kind === 'refuse') r.err(`${path}.states[${i}].onEnter[${j}].kind`, '« refuse » n’a de sens que dans l’effet d’une transition'); });
    s.onExit.forEach((a, j) => { bad(a, `${path}.states[${i}].onExit[${j}].kind`); if (a.kind === 'refuse') r.err(`${path}.states[${i}].onExit[${j}].kind`, '« refuse » n’a de sens que dans l’effet d’une transition'); });
  });
  // lot M3 : les actions 3D n'acceptent que leurs arguments, avec les types attendus (une coquille ne doit pas passer pour un argument ignoré)
  const check3d = (a, p) => {
    const allowed = ACTIONS_3D[a.kind];
    if (!allowed) return;
    for (const k of Object.keys(a)) if (k !== 'kind' && !allowed.includes(k)) r.err(`${p}.${k}`, `${a.kind} : argument inconnu (permis : ${allowed.join(', ')})`);
    if (a.kind === 'move' && !['x', 'y', 'z'].some((k) => a[k] !== undefined)) r.err(p, 'move : au moins une coordonnée (x, y ou z) est obligatoire');
    if (a.kind === 'spawn' && (typeof a.class !== 'string' || !ID.test(a.class))) r.err(`${p}.class`, 'spawn : « class » (identifiant d’une classe concrète du domaine) obligatoire');
    if (a.kind === 'playClip' && (a.clip === undefined || a.clip === null)) r.err(`${p}.clip`, 'playClip : « clip » obligatoire (nom du clip du modèle, « * » pour le premier, « » pour arrêter)');
    for (const k of ['relative', 'once']) if (a[k] !== undefined && allowed.includes(k) && typeof a[k] !== 'boolean') r.err(`${p}.${k}`, `${a.kind} : « ${k} » doit être vrai ou faux`);
  };
  m.states.forEach((s, i) => {
    s.onEnter.forEach((a, j) => check3d(a, `${path}.states[${i}].onEnter[${j}]`));
    s.onExit.forEach((a, j) => check3d(a, `${path}.states[${i}].onExit[${j}]`));
  });
  m.transitions.forEach((t, i) => {
    t.effect.forEach((a, j) => check3d(a, `${path}.transitions[${i}].effect[${j}]`));
    t.effect.forEach((a, j) => bad(a, `${path}.transitions[${i}].effect[${j}].kind`));
    if (t.effect.some((a) => a.kind === 'refuse') && (t.effect.length !== 1 || t.from !== t.to)) r.err(`${path}.transitions[${i}].effect`, '« refuse » doit être la seule action de la transition, qui reste dans son état (from = to)');
  });
}

/* ------------------------------------------------------------- organisation */
function readOrganisation(x, path, r) {
  const org = { roles: [], procedures: [] };
  if (x === undefined) return org;
  if (!isObj(x)) { r.err(path, 'doit être un objet'); return org; }
  warnUnknown(x, M2_KEYS.organisation, path, r);
  org.roles = readList(x.roles, M_LIMITS.roles, `${path}.roles`, r, (ro, p) => {
    if (!isObj(ro)) { r.err(p, 'doit être un objet'); return null; }
    const role = { id: readId(ro.id, `${p}.id`, r), actorKind: 'any', allowedActions: [] };
    if (ro.actorKind !== undefined) { if (ACTOR_KINDS.includes(ro.actorKind) || ro.actorKind === 'any') role.actorKind = ro.actorKind; else r.err(`${p}.actorKind`, `attendu : ${[...ACTOR_KINDS, 'any'].join(', ')}`); }
    role.allowedActions = readList(ro.allowedActions, M_LIMITS.listed, `${p}.allowedActions`, r, (a, pa) => readText(a, pa, r, { max: M2_BOUNDS.actionName, required: true })).filter(Boolean);
    // lot 2 : un nom hors du vocabulaire fermé n'est PAS une erreur (les modèles et les XMI existants nomment leurs actions librement) mais un AVERTISSEMENT :
    // le serveur ne l'applique à rien, et une liste sans aucune action connue interdit tout à ce rôle (liste non vide = seules ces actions)
    role.allowedActions.forEach((a, j) => { if (!CONTROLLED_ACTIONS.includes(a)) r.warn(`${p}.allowedActions[${j}]`, `action inconnue : « ${a} » (ignorée ; vocabulaire : ${CONTROLLED_ACTIONS.join(', ')})`); });
    if (role.allowedActions.length && !role.allowedActions.some((a) => CONTROLLED_ACTIONS.includes(a))) r.warn(`${p}.allowedActions`, `aucune action connue : le rôle « ${role.id} » ne pourra rien faire (une liste non vide n'autorise que ses actions ; videz-la pour ne rien restreindre)`);
    if (ro.description !== undefined) role.description = readText(ro.description, `${p}.description`, r);
    // lot B : `deviceKinds` (facultatif, ajouté SEULEMENT quand le document le donne) = classes d'appareil depuis lesquelles le rôle est tenu. Absent ou vide : tenu de partout.
    if (ro.deviceKinds !== undefined) {
      const seen = new Set();
      role.deviceKinds = readList(ro.deviceKinds, DEVICE_KINDS.length + 2, `${p}.deviceKinds`, r, (k, pk) => {
        if (typeof k !== 'string' || !DEVICE_KINDS.includes(k)) { r.err(pk, `classe d'appareil inconnue : ${JSON.stringify(typeof k === 'string' ? k.slice(0, 30) : k)} (attendu : ${DEVICE_KINDS.join(', ')})`); return null; }
        if (seen.has(k)) { r.warn(pk, `« ${k} » en double (ignoré)`); return null; }
        seen.add(k);
        return k;
      }).filter(Boolean);
      if (role.id && [ROLE.ADMIN, ROLE.MONITOR, ROLE.METAADMIN].includes(role.id) && role.deviceKinds.length) r.warn(`${p}.deviceKinds`, `sans effet : le rôle « ${role.id} » est tenu par une interface (administration, monitoring), qui n'a pas d'appareil`);
    }
    return role;
  }).filter(Boolean);
  noDuplicates(org.roles, 'id', `${path}.roles`, r);
  const roleIds = new Set(org.roles.map((ro) => ro.id));
  org.procedures = readList(x.procedures, M_LIMITS.procedures, `${path}.procedures`, r, (pr, p) => {
    if (!isObj(pr)) { r.err(p, 'doit être un objet'); return null; }
    warnUnknown(pr, M2_KEYS.procedure, p, r);
    const proc = { id: readId(pr.id, `${p}.id`, r), mode: 'individual', autoStart: readBool(pr.autoStart, `${p}.autoStart`, r, false), preconditions: readExprList(pr.preconditions, `${p}.preconditions`, r, { scope: 'procedure' }), postconditions: readExprList(pr.postconditions, `${p}.postconditions`, r, { scope: 'procedure' }) };
    if (pr.description !== undefined) proc.description = readText(pr.description, `${p}.description`, r);
    readDeviceNeeds(pr, p, r, proc);   // lot D : appareil exigé par TOUTES les étapes (facultatif)
    if (pr.enforceSteps !== undefined && readBool(pr.enforceSteps, `${p}.enforceSteps`, r, false)) proc.enforceSteps = true;   // lot M2 : procédure IMPOSÉE (clé absente ou false : observée, comme avant)
    if (pr.mode !== undefined) { if (PROCEDURE_MODES.includes(pr.mode)) proc.mode = pr.mode; else r.err(`${p}.mode`, `attendu : ${PROCEDURE_MODES.join(', ')}`); }
    if (pr.timeLimitSec !== undefined && pr.timeLimitSec !== null) {
      if (typeof pr.timeLimitSec === 'number' && Number.isFinite(pr.timeLimitSec) && pr.timeLimitSec >= M2_BOUNDS.timeLimitSec[0] && pr.timeLimitSec <= M2_BOUNDS.timeLimitSec[1]) proc.timeLimitSec = pr.timeLimitSec;
      else r.err(`${p}.timeLimitSec`, 'nombre de secondes entre 1 et 86400 attendu');
    }
    proc.steps = readList(pr.steps, M_LIMITS.steps, `${p}.steps`, r, (st, ps) => {
      if (!isObj(st)) { r.err(ps, 'doit être un objet'); return null; }
      warnUnknown(st, M2_KEYS.step, ps, r);
      const step = { id: readId(st.id, `${ps}.id`, r), role: readId(st.role, `${ps}.role`, r), action: readText(st.action, `${ps}.action`, r, { max: M2_BOUNDS.actionName, required: true }) };
      if (step.role && !roleIds.has(step.role)) r.err(`${ps}.role`, `rôle inconnu : « ${step.role} »`);
      if (st.on !== undefined) step.on = readId(st.on, `${ps}.on`, r);
      if (st.description !== undefined) step.description = readText(st.description, `${ps}.description`, r);
      readDeviceNeeds(st, ps, r, step);   // lot D : appareil exigé par cette étape (facultatif)
      const smeta = { scope: 'step', on: step.on };
      step.pre = readExprList(st.pre, `${ps}.pre`, r, smeta);
      step.post = readExprList(st.post, `${ps}.post`, r, smeta);
      if (st.preText !== undefined) step.preText = readList(st.preText, M_LIMITS.constraints, `${ps}.preText`, r, (t, pt) => readText(t, pt, r, { max: M2_BOUNDS.preText }));
      step.next = readIdList(st.next, M_LIMITS.listed, `${ps}.next`, r);
      return step;
    }).filter(Boolean);
    noDuplicates(proc.steps, 'id', `${p}.steps`, r);
    const stepIds = new Set(proc.steps.map((s) => s.id));
    proc.steps.forEach((s, i) => s.next.forEach((n, j) => { if (!stepIds.has(n)) r.err(`${p}.steps[${i}].next[${j}]`, `étape inconnue : « ${n} »`); }));
    if (pr.entry !== undefined && pr.entry !== null) { proc.entry = readId(pr.entry, `${p}.entry`, r); if (proc.entry && !stepIds.has(proc.entry)) r.err(`${p}.entry`, `étape inconnue : « ${proc.entry} »`); }
    // lot M2 : une étape IMPOSÉE dont l'action n'est ni une sélection, ni une désélection, ni un réglage ne permet rien : tant qu'elle est la seule active, tout est refusé aux participants
    if (proc.enforceSteps) proc.steps.forEach((s, i) => { if (!isEnforceableStep(s)) r.warn(`${p}.steps[${i}].action`, `procédure imposée (enforceSteps) : l’action « ${s.action} » n’est ni user.select, ni user.deselect, ni un réglage (setProperty:<propriété>) ; tant que cette étape est la seule active, toute sélection et tout réglage des participants de l’exécution seront refusés`); });
    return proc;
  }).filter(Boolean);
  noDuplicates(org.procedures, 'id', `${path}.procedures`, r);
  return org;
}

/* --------------------------------------------------- classes d'appareil (lot B) */
/**
 * `devices[]` : des CLASSES D'APPAREIL (`DeviceClass`) que le domaine prévoit. Chacune : `id`, `kind` (vocabulaire fermé de system.js : computer, smartphone,
 * tablet, xr-headset, other ; facultatif seulement si `extends` en hérite), `extends` (une autre classe d'appareil du domaine : spécialiser), `capabilities[]` (liste
 * blanche de system.js), `tags[]`, `description`. Erreurs précises (chemin + cause) ; cycles d'héritage et `kind` incompatible avec celui du parent refusés.
 */
function readDevices(v, r) {
  const list = readList(v, M_LIMITS.devices, 'devices', r, (x, p) => {
    if (!isObj(x)) { r.err(p, 'doit être un objet'); return null; }
    warnUnknown(x, M2_KEYS.device, p, r);
    const dev = { id: readId(x.id, `${p}.id`, r) };
    if (x.kind !== undefined && x.kind !== null) {
      if (typeof x.kind === 'string' && DEVICE_KINDS.includes(x.kind)) dev.kind = x.kind;
      else r.err(`${p}.kind`, `classe d'appareil inconnue : ${JSON.stringify(typeof x.kind === 'string' ? x.kind.slice(0, 30) : x.kind)} (attendu : ${DEVICE_KINDS.join(', ')})`);
    }
    if (x.extends !== undefined && x.extends !== null) dev.extends = readId(x.extends, `${p}.extends`, r);
    const seenCap = new Set();
    dev.capabilities = readList(x.capabilities, DEVICE_CAPS.length + 2, `${p}.capabilities`, r, (c, pc) => {
      if (typeof c !== 'string' || !DEVICE_CAPS.includes(c)) { r.err(pc, `capacité inconnue : ${JSON.stringify(typeof c === 'string' ? c.slice(0, 40) : c)} (attendu : ${DEVICE_CAPS.join(', ')})`); return null; }
      if (seenCap.has(c)) { r.warn(pc, `« ${c} » en double (ignorée)`); return null; }
      seenCap.add(c);
      return c;
    }).filter(Boolean);
    dev.tags = readIdList(x.tags, M_LIMITS.stereotypes, `${p}.tags`, r);
    if (x.description !== undefined) dev.description = readText(x.description, `${p}.description`, r);
    if (!dev.kind && !dev.extends && x.kind === undefined) r.err(`${p}.kind`, "obligatoire (sans « extends » : une classe d'appareil sans parent doit dire quel appareil elle est)");
    return dev;
  }).filter(Boolean);
  noDuplicates(list, 'id', 'devices', r);
  const byId = new Map(list.map((x) => [x.id, x]));
  list.forEach((dev, i) => {
    if (dev.extends && !byId.has(dev.extends)) { r.err(`devices[${i}].extends`, `classe d'appareil parente inconnue : « ${dev.extends} »`); return; }
    const seen = [dev.id];
    let cycle = false;
    for (let cur = dev; cur?.extends && byId.has(cur.extends); cur = byId.get(cur.extends)) {
      if (seen.includes(cur.extends)) { r.err(`devices[${i}].extends`, `cycle d'héritage : ${[...seen, cur.extends].join(' → ')}`); cycle = true; break; }
      seen.push(cur.extends);
    }
    if (cycle) return;
    // `kind` hérité ou compatible : une classe qui étend un casque ne peut pas se dire ordinateur
    let inherited = null;
    for (let cur = dev.extends ? byId.get(dev.extends) : null, n = 0; cur && n < 50; cur = cur.extends ? byId.get(cur.extends) : null, n++) if (cur.kind) { inherited = cur.kind; break; }
    if (dev.kind && inherited && dev.kind !== inherited) r.err(`devices[${i}].kind`, `« ${dev.kind} » incompatible avec le parent (« ${dev.extends} » est de classe « ${inherited} ») : une classe d'appareil spécialise celle de son parent, elle n'en change pas`);
    else if (!dev.kind && !inherited && dev.extends) r.err(`devices[${i}].kind`, `aucune classe d'appareil dans la chaîne d'héritage de « ${dev.id} » : donnez « kind » à l'ancêtre`);
  });
  return list;
}

/** Chaîne d'héritage d'une classe d'appareil, de la racine vers elle (mêmes garde-fous que classChain). */
export function deviceChain(domain, id) {
  const byId = new Map((domain?.devices ?? []).map((x) => [x.id, x]));
  const chain = [];
  for (let cur = byId.get(id), n = 0; cur && n < 50; cur = cur.extends ? byId.get(cur.extends) : null, n++) chain.unshift(cur);
  return chain;
}

/**
 * Classe d'appareil « à plat » : `kind` (le plus proche dans la chaîne), `capabilities` et `tags` CUMULÉS (parent d'abord, sans doublon), description de la plus
 * proche. `null` si la classe est inconnue. Le moteur de droits ne s'en sert pas (l'appareil d'un joueur est celui qu'il DÉCLARE) : elle décrit ce que le domaine prévoit.
 */
export function resolveDevice(domain, id) {
  const chain = deviceChain(domain, id);
  if (!chain.length) return null;
  const out = { id, kind: null, extends: chain.at(-1).extends ?? null, chain: chain.map((x) => x.id), capabilities: [], tags: [] };
  for (const x of chain) {
    if (x.kind) out.kind = x.kind;
    for (const c of x.capabilities ?? []) if (!out.capabilities.includes(c)) out.capabilities.push(c);
    for (const t of x.tags ?? []) if (!out.tags.includes(t)) out.tags.push(t);
    if (x.description) out.description = x.description;
  }
  return out;
}

/** Les classes d'appareil d'un domaine, résolues. `[]` si le domaine n'en déclare pas. */
export function resolvedDevices(domain) {
  return (domain?.devices ?? []).map((x) => resolveDevice(domain, x.id)).filter(Boolean);
}

/**
 * Rôles que PLUS AUCUN appareil déclaré ne peut tenir : `deviceKinds` non vide, domaine qui déclare des classes d'appareil, aucune ne porte une de ces classes.
 * (Sans `devices[]`, rien n'est comparé : n'importe quel client peut déclarer n'importe quelle classe.) @returns {{role:string, deviceKinds:string[], offered:string[]}[]}
 */
export function unreachableRoles(domain) {
  const offered = [...new Set(resolvedDevices(domain).map((x) => x.kind).filter(Boolean))];
  if (!offered.length) return [];
  return (domain?.organisation?.roles ?? domain?.roles ?? []).filter((ro) => Array.isArray(ro.deviceKinds) && ro.deviceKinds.length && !ro.deviceKinds.some((k) => offered.includes(k)))
    .map((ro) => ({ role: ro.id, deviceKinds: [...ro.deviceKinds], offered }));
}

/* ------------------------------------------- interaction par appareil (lot C : interaction.byDevice) */
/**
 * LISTE BLANCHE des réglages d'interaction qu'un domaine peut adapter par classe d'appareil. Chaque réglage a un type fermé et des bornes : jamais de texte libre.
 * `def` = valeur quand le domaine n'en dit rien (c'est le comportement d'avant le lot C). Le client applique ces réglages ; le serveur ne les lit que pour les servir.
 */
export const INTERACTION_SETTINGS = Object.freeze({
  tooltipScale:  Object.freeze({ type: 'number', min: 0.5, max: 3, def: 1, doc: 'échelle de l\'info-bulle (1 = taille d\'avant)' }),
  hoverFeedback: Object.freeze({ type: 'bool', def: true, doc: 'retour de survol : halo local, impulsion de la manette, curseur, et diffusion du survol aux autres joueurs' }),
  morph:         Object.freeze({ type: 'bool', def: true, doc: 'un objet tenu prend la forme de son propriétaire et grossit (faux : jamais sur cet appareil ; l\'attribut de l\'objet reste exigé en plus)' }),
  pointing:      Object.freeze({ type: 'enum', values: Object.freeze(['cursor', 'ray']), def: 'cursor', doc: 'pointage en 2D : cursor = sous le curseur ou le doigt (comme avant) ; ray = au centre de l\'écran (réticule) ; sans effet en VR / AR (rayon des manettes)' }),
  panelScale:    Object.freeze({ type: 'number', min: 0.5, max: 2.5, def: 1, doc: 'taille du pupitre 3D (1 = taille d\'avant)' }),
  panelHeight:   Object.freeze({ type: 'number', min: 0.5, max: 2, def: null, doc: 'hauteur de la tablette du pupitre 3D, en mètres (absent = celle de la scène)' }),
  help:          Object.freeze({ type: 'bool', def: true, doc: 'afficher l\'aide (texte en bas de l\'écran)' }),
  lookSpeed:     Object.freeze({ type: 'number', min: 0.3, max: 3, def: 1, doc: 'sensibilité du regard au glissement (souris ou doigt)' }),
  speedScale:    Object.freeze({ type: 'number', min: 0.5, max: 2, def: 1, doc: 'multiplicateur de la vitesse de déplacement choisie par le joueur' }),
});
export const INTERACTION_KEYS_BY_DEVICE = Object.freeze(Object.keys(INTERACTION_SETTINGS));

/** Les réglages d'interaction par défaut (ceux d'avant le lot C). */
export const interactionDefaults = () => Object.fromEntries(INTERACTION_KEYS_BY_DEVICE.map((k) => [k, INTERACTION_SETTINGS[k].def]));

/** Contrôle la valeur d'UN réglage d'une liste blanche (`table` : INTERACTION_SETTINGS ou REPRESENTATION_SETTINGS). @returns {{ok:boolean, value?:any, error?:string}} */
function checkSettingIn(table, key, v) {
  const spec = Object.hasOwn(table, key) ? table[key] : null;
  if (!spec) return { ok: false, error: 'réglage inconnu' };
  if (spec.type === 'bool') return typeof v === 'boolean' ? { ok: true, value: v } : { ok: false, error: 'vrai ou faux attendu' };
  if (spec.type === 'enum') return typeof v === 'string' && spec.values.includes(v) ? { ok: true, value: v } : { ok: false, error: `valeur parmi ${spec.values.join(', ')} attendue` };
  if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, error: 'nombre attendu' };
  if (v < spec.min || v > spec.max) return { ok: false, error: `nombre entre ${spec.min} et ${spec.max} attendu (reçu : ${v})` };
  return { ok: true, value: v };
}
/** Contrôle la valeur d'UN réglage d'interaction. */
export const checkInteractionSetting = (key, v) => checkSettingIn(INTERACTION_SETTINGS, key, v);

/**
 * Réglages lus d'un objet quelconque (document, message du réseau) : SEULES les clés de la liste blanche aux valeurs valides sont gardées,
 * dans un objet neuf (jamais de copie : pas de pollution de prototype). Le reste est ignoré sans bruit. @returns {object} partiel
 */
function sanitizeIn(table, raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const k of Object.keys(table)) {
    if (!Object.hasOwn(raw, k)) continue;
    const c = checkSettingIn(table, k, raw[k]);
    if (c.ok) out[k] = c.value;
  }
  return out;
}
/** Réglages d'interaction lus d'un objet quelconque (voir sanitizeIn). */
export const sanitizeInteraction = (raw) => sanitizeIn(INTERACTION_SETTINGS, raw);

/** Les réglages COMPLETS : les valeurs par défaut, complétées par ce que le domaine a servi (valeurs bornées de nouveau : le réseau n'est pas cru). */
export const withInteractionDefaults = (partial) => ({ ...interactionDefaults(), ...sanitizeInteraction(partial) });

/**
 * Lit un bloc `{ byDevice: { classe d'appareil : réglages } }` du domaine (`interaction` du lot C, `representation` du lot E : MÊME lecture, mêmes messages). Les clés de `byDevice` :
 * une des cinq classes d'appareil, ou l'identifiant d'une classe de `devices[]` (déjà lue). `table` = la liste blanche du bloc ; `example` = l'exemple cité dans l'erreur.
 */
function readByDevice(block, table, example, x, d, r) {
  if (!isObj(x)) { r.err(block, `doit être un objet (par ex. ${example})`); return undefined; }
  warnUnknown(x, M2_KEYS.byDevice, block, r);
  const out = {};
  if (x.byDevice === undefined) return out;
  if (!isObj(x.byDevice)) { r.err(`${block}.byDevice`, 'doit être un objet { classe d\'appareil : réglages }'); return out; }
  const ids = new Map((d.devices ?? []).map((dv) => [dv.id, dv]));
  const keys = Object.keys(x.byDevice);
  const max = DEVICE_KINDS.length + M_LIMITS.devices;
  if (keys.length > max) r.err(`${block}.byDevice`, `trop d'entrées (${keys.length} > ${max})`);
  out.byDevice = {};
  for (const key of keys.slice(0, max)) {
    const label = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) ? `${block}.byDevice.${key}` : `${block}.byDevice[${JSON.stringify(key.slice(0, 40))}]`;
    const isKind = DEVICE_KINDS.includes(key);
    const dev = ids.get(key);
    if (!isKind && !dev) { r.err(label, `classe d'appareil inconnue : ${JSON.stringify(key.slice(0, 40))} (attendu : ${DEVICE_KINDS.join(', ')}${ids.size ? `, ou un identifiant de devices[] : ${[...ids.keys()].join(', ')}` : ''})`); continue; }
    if (isKind && dev && dev.kind && dev.kind !== key) { r.err(label, `ambigu : « ${key} » est à la fois une classe du vocabulaire et l'identifiant d'une classe d'appareil de classe « ${dev.kind} » (renommez la classe d'appareil)`); continue; }
    const e = x.byDevice[key];
    if (!isObj(e)) { r.err(label, 'doit être un objet de réglages'); continue; }
    const entry = {};
    for (const k of Object.keys(e)) {
      if (!Object.hasOwn(table, k)) { r.warn(`${label}.${/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(k) ? k : JSON.stringify(k.slice(0, 30))}`, `réglage inconnu (ignoré ; réglages : ${Object.keys(table).join(', ')})`); continue; }
      const c = checkSettingIn(table, k, e[k]);
      if (c.ok) entry[k] = c.value; else r.err(`${label}.${k}`, c.error);
    }
    out.byDevice[key] = entry;
  }
  return out;
}
const readDomainInteraction = (x, d, r) => readByDevice('interaction', INTERACTION_SETTINGS, '{ "byDevice": { "smartphone": { "tooltipScale": 1.5 } } }', x, d, r);
const readDomainRepresentation = (x, d, r) => readByDevice('representation', REPRESENTATION_SETTINGS, '{ "byDevice": { "smartphone": { "materials": "light", "animations": "reduced" } } }', x, d, r);

/**
 * Les réglages d'interaction qui s'appliquent à un appareil DÉCLARÉ (`system` : { kind, caps } normalisé, voir system.js) : fonction pure, utilisée par le serveur (pour les servir)
 * et par le banc d'essai. Résolution, du plus général au plus précis (le dernier l'emporte, réglage par réglage) :
 *   1. l'entrée de la CLASSE du vocabulaire (`byDevice.smartphone`) ;
 *   2. pour chaque classe d'appareil de `devices[]` de cette classe dont TOUTES les capacités sont déclarées par l'appareil : sa chaîne d'héritage (`extends`), racine d'abord
 *      (une classe qui étend une autre en hérite les réglages et peut les redéfinir) ; les classes plus profondes passent après les moins profondes, à égalité dans l'ordre du document.
 * Appareil non déclaré (`null`) ou domaine sans `byDevice` : `{}` (aucun réglage : comportement d'avant). Ne donne JAMAIS de droit : ce ne sont que des réglages d'interface.
 * @returns {object} réglages PARTIELS (seulement ceux que le domaine déclare), tous valides
 */
export function interactionFor(domain, system) { return byDeviceFor(domain, domain?.interaction?.byDevice, system, sanitizeInteraction); }

/** La résolution par appareil, COMMUNE à `interaction.byDevice` (lot C) et `representation.byDevice` (lot E) : `by` = le tableau du bloc, `sanitize` = sa liste blanche. */
function byDeviceFor(domain, by, system, sanitize) {
  if (!isObj(by) || !isObj(system) || typeof system.kind !== 'string') return {};
  const caps = Array.isArray(system.caps) ? system.caps : [];
  const out = {};
  const apply = (id) => { if (Object.hasOwn(by, id)) Object.assign(out, sanitize(by[id])); };
  if (DEVICE_KINDS.includes(system.kind)) apply(system.kind);
  const matching = resolvedDevices(domain).map((dv, i) => ({ dv, i })).filter(({ dv }) => dv.kind === system.kind && dv.capabilities.every((c) => caps.includes(c)))
    .sort((a, b) => a.dv.chain.length - b.dv.chain.length || a.i - b.i);
  const done = new Set();
  for (const { dv } of matching) for (const id of dv.chain) if (!done.has(id)) { done.add(id); if (!DEVICE_KINDS.includes(id)) apply(id); }
  return out;
}

/** Ce domaine déclare-t-il des réglages d'interaction par appareil ? (Sinon rien n'est servi aux clients : messages identiques à ceux d'avant.) */
export const hasDeviceInteraction = (domain) => isObj(domain?.interaction?.byDevice) && Object.keys(domain.interaction.byDevice).length > 0;

/* ------------------------------------------- représentation par appareil (lot E : representation.byDevice) */
/**
 * LISTE BLANCHE des réglages de REPRÉSENTATION (qualité du rendu) qu'un domaine peut adapter par classe d'appareil : même forme que INTERACTION_SETTINGS (type fermé, bornes, jamais de texte libre).
 * `def` = la valeur d'avant le lot E (sans domaine qui la déclare : rendu identique). Le client les applique ; le serveur ne fait que les servir. Ce sont des réglages de RENDU : ils ne touchent
 * ni l'état partagé, ni les droits, ni l'enregistrement. Il n'y a pas de réglage d'ombres : l'application n'en dessine aucune.
 */
export const REPRESENTATION_SETTINGS = Object.freeze({
  maxPixelRatio: Object.freeze({ type: 'number', min: 0.5, max: 2, def: 2, doc: 'plafond du rapport de pixels du rendu 2D (2 = comme avant : jamais plus de deux pixels par pixel CSS ; 1 = un seul, écran net mais deux à quatre fois moins de pixels à dessiner) ; sans effet en VR / AR' }),
  xrScale:       Object.freeze({ type: 'number', min: 0.5, max: 1.5, def: 1, doc: 'échelle de la résolution du rendu en VR / AR (1 = comme avant) ; lue au lancement de la session immersive' }),
  materials:     Object.freeze({ type: 'enum', values: Object.freeze(['full', 'light']), def: 'full', doc: 'full = comme avant ; light = matériaux plus légers : standard et verni → Lambert (sans reflets), shader personnalisé → couleur unie, matériaux d\'origine des modèles → Lambert' }),
  animations:    Object.freeze({ type: 'enum', values: Object.freeze(['full', 'reduced', 'off']), def: 'full', doc: 'full = comme avant ; reduced = mouvements calculés (rotation, ballant, orbite, pulsation) mais plus de clips de modèles ; off = tout est immobile sur cet appareil' }),
});
export const REPRESENTATION_KEYS_BY_DEVICE = Object.freeze(Object.keys(REPRESENTATION_SETTINGS));

/** Les réglages de représentation par défaut (ceux d'avant le lot E). */
export const representationDefaults = () => Object.fromEntries(REPRESENTATION_KEYS_BY_DEVICE.map((k) => [k, REPRESENTATION_SETTINGS[k].def]));
/** Contrôle la valeur d'UN réglage de représentation. */
export const checkRepresentationSetting = (key, v) => checkSettingIn(REPRESENTATION_SETTINGS, key, v);
/** Réglages de représentation lus d'un objet quelconque (voir sanitizeIn) : bornés, jamais crus tels quels. */
export const sanitizeRepresentation = (raw) => sanitizeIn(REPRESENTATION_SETTINGS, raw);
/** Les réglages COMPLETS : les valeurs par défaut, complétées par ce que le domaine a servi (valeurs bornées de nouveau : le réseau n'est pas cru). */
export const withRepresentationDefaults = (partial) => ({ ...representationDefaults(), ...sanitizeRepresentation(partial) });
/**
 * Les réglages de représentation qui s'appliquent à un appareil DÉCLARÉ (`system` : { kind, caps }) : MÊME résolution que `interactionFor` (classe du vocabulaire, puis classes de `devices[]`
 * dont toutes les capacités sont déclarées, `extends` racine d'abord, réglage par réglage). Appareil non déclaré ou domaine sans `representation.byDevice` : `{}` (rendu d'avant).
 * @returns {object} réglages PARTIELS (seulement ceux que le domaine déclare), tous valides
 */
export const representationFor = (domain, system) => byDeviceFor(domain, domain?.representation?.byDevice, system, sanitizeRepresentation);
/** Ce domaine déclare-t-il des réglages de représentation par appareil ? (Sinon rien n'est servi : messages identiques à ceux d'avant.) */
export const hasDeviceRepresentation = (domain) => isObj(domain?.representation?.byDevice) && Object.keys(domain.representation.byDevice).length > 0;

/* ------------------------------------------------------------------ domaine */
/**
 * Valide un domaine (M1). @returns {{ok:boolean, errors:{path,msg}[], warnings:{path,msg}[], domain:object|null}}
 * `domain` est la version NORMALISÉE (nouveaux objets, clés connues seulement) ; il n'est fourni que si ok.
 */
export function validateDomain(input) {
  const r = new Report();
  if (!isObj(input)) { r.err('', 'le domaine doit être un objet JSON'); return { ok: false, errors: r.errors, warnings: r.warnings, domain: null }; }
  warnUnknown(input, M2_KEYS.domain, '', r);
  if (input.format !== FORMAT_DOMAIN) r.err('format', `attendu : « ${FORMAT_DOMAIN} »`);
  if (input.version !== VERSION) r.err('version', `version ${VERSION} attendue (reçu : ${JSON.stringify(input.version)})`);
  const d = { format: FORMAT_DOMAIN, version: VERSION, id: readId(input.id, 'id', r), name: readText(input.name, 'name', r, { max: M2_BOUNDS.name }) || (typeof input.id === 'string' ? input.id : '') };
  if (input.description !== undefined) d.description = readText(input.description, 'description', r, { max: M2_BOUNDS.domainDescription });
  d.imports = readIdList(input.imports, M_LIMITS.imports, 'imports', r);
  if (d.imports.length) r.warn('imports', 'les imports ne sont pas résolus en phase 0');

  d.machines = readList(input.machines, M_LIMITS.machines, 'machines', r, (m, p) => readMachine(m, p, r)).filter(Boolean);
  noDuplicates(d.machines, 'id', 'machines', r);
  d.organisation = readOrganisation(input.organisation, 'organisation', r);
  const roleIds = new Set(d.organisation.roles.map((x) => x.id));
  const machineIds = new Set(d.machines.map((x) => x.id));

  d.classes = readList(input.classes, M_LIMITS.classes, 'classes', r, (c, p) => {
    if (!isObj(c)) { r.err(p, 'doit être un objet'); return null; }
    warnUnknown(c, M2_KEYS.class, p, r);
    const k = { id: readId(c.id, `${p}.id`, r), name: readText(c.name, `${p}.name`, r, { max: M2_BOUNDS.name }), abstract: readBool(c.abstract, `${p}.abstract`, r, false) };
    if (!k.name) k.name = k.id ?? '';
    if (c.extends !== undefined && c.extends !== null) k.extends = readId(c.extends, `${p}.extends`, r);
    k.stereotypes = readIdList(c.stereotypes, M_LIMITS.stereotypes, `${p}.stereotypes`, r);
    if (c.description !== undefined) k.description = readText(c.description, `${p}.description`, r);
    k.properties = readList(c.properties, M_LIMITS.properties, `${p}.properties`, r, (x, pp) => readProperty(x, pp, r)).filter(Boolean);
    noDuplicates(k.properties, 'name', `${p}.properties`, r);
    k.properties.forEach((prop, i) => prop.writableBy.forEach((role, j) => { if (!roleIds.has(role)) r.err(`${p}.properties[${i}].writableBy[${j}]`, `rôle inconnu : « ${role} »`); }));
    k.relations = readList(c.relations, M_LIMITS.relations, `${p}.relations`, r, (x, pp) => {
      if (!isObj(x)) { r.err(pp, 'doit être un objet'); return null; }
      warnUnknown(x, M2_KEYS.relation, pp, r);
      const rel = { kind: null, target: readId(x.target, `${pp}.target`, r), cardinality: '0..*' };
      if (!RELATION_KINDS.includes(x.kind)) r.err(`${pp}.kind`, `attendu : ${RELATION_KINDS.join(', ')}`); else rel.kind = x.kind;
      if (x.cardinality !== undefined) { if (typeof x.cardinality === 'string' && CARDINALITY.test(x.cardinality)) rel.cardinality = x.cardinality; else r.err(`${pp}.cardinality`, 'attendu : 1, 0..1, 1..*, 0..*…'); }
      if (x.role !== undefined) rel.role = readId(x.role, `${pp}.role`, r);
      return rel;
    }).filter(Boolean);
    const rep = readRepresentation(c.representation, `${p}.representation`, r); if (rep) k.representation = rep;
    const inter = readInteraction(c.interaction, `${p}.interaction`, r); if (inter) k.interaction = inter;
    if (c.machine !== undefined && c.machine !== null) {
      k.machine = readId(c.machine, `${p}.machine`, r);
      if (k.machine && !machineIds.has(k.machine)) r.err(`${p}.machine`, `machine inconnue : « ${k.machine} »`);
    }
    k.constraints = readExprList(c.constraints, `${p}.constraints`, r, { scope: 'class', classId: k.id });
    // lot M1 : contraintes IMPOSÉES par le moteur (opt-in, par classe : server/constraints.js). Absente ou fausse, la clé n’est pas gardée : domaine identique à avant
    if (c.enforceConstraints !== undefined && readBool(c.enforceConstraints, `${p}.enforceConstraints`, r, false)) {
      k.enforceConstraints = true;
      if (!k.constraints.length) r.warn(`${p}.enforceConstraints`, 'la classe ne déclare aucune contrainte : rien à imposer (une contrainte héritée n’est imposée que si la classe qui la DÉCLARE le demande)');
    }
    return k;
  }).filter(Boolean);
  noDuplicates(d.classes, 'id', 'classes', r);

  // héritage : parent connu, pas de cycle ; relations vers des classes connues
  const byId = new Map(d.classes.map((k) => [k.id, k]));
  d.organisation.procedures.forEach((proc, i) => proc.steps.forEach((st, j) => {
    if (st.on && !byId.has(st.on)) r.err(`organisation.procedures[${i}].steps[${j}].on`, `classe inconnue : « ${st.on} »`);
  }));
  // lot M3 : `spawn` d'une machine active crée un objet d'une classe CONCRÈTE du domaine
  d.machines.forEach((m, i) => {
    if (m.status !== 'active') return;
    const at = (list, where) => list.forEach((a, j) => {
      if (a.kind !== 'spawn' || typeof a.class !== 'string' || !ID.test(a.class)) return;
      const k = byId.get(a.class);
      if (!k) r.err(`machines[${i}].${where}[${j}].class`, `spawn : classe inconnue : « ${a.class} »`);
      else if (k.abstract) r.err(`machines[${i}].${where}[${j}].class`, `spawn : la classe « ${a.class} » est abstraite : elle ne s'instancie pas`);
    });
    m.states.forEach((s, si) => { at(s.onEnter, `states[${si}].onEnter`); at(s.onExit, `states[${si}].onExit`); });
    m.transitions.forEach((t, ti) => at(t.effect, `transitions[${ti}].effect`));
  });
  d.classes.forEach((k, i) => {
    if (k.extends && !byId.has(k.extends)) r.err(`classes[${i}].extends`, `classe parente inconnue : « ${k.extends} »`);
    const seen = [k.id];
    for (let cur = k; cur?.extends && byId.has(cur.extends); cur = byId.get(cur.extends)) {
      if (seen.includes(cur.extends)) { r.err(`classes[${i}].extends`, `cycle d'héritage : ${[...seen, cur.extends].join(' → ')}`); break; }
      seen.push(cur.extends);
    }
    k.relations.forEach((rel, j) => { if (rel.target && !byId.has(rel.target)) r.err(`classes[${i}].relations[${j}].target`, `classe inconnue : « ${rel.target} »`); });
  });

  d.agents = readList(input.agents, M_LIMITS.agents, 'agents', r, (a, p) => {
    if (!isObj(a)) { r.err(p, 'doit être un objet'); return null; }
    warnUnknown(a, M2_KEYS.agent, p, r);
    const ag = { id: readId(a.id, `${p}.id`, r), extends: readId(a.extends, `${p}.extends`, r, { required: false }), perception: { radius: 10, fov: 120 } };
    // phase 4 : champs facultatifs, ajoutés SEULEMENT quand le document les donne (un domaine d'avant se relit à l'identique)
    if (a.description !== undefined) ag.description = readText(a.description, `${p}.description`, r);
    if (a.mode !== undefined) { if (AGENT_MODES.includes(a.mode)) ag.mode = a.mode; else r.err(`${p}.mode`, `attendu : ${AGENT_MODES.join(', ')}`); }
    if (a.locomotion !== undefined) { if (AGENT_LOCOMOTIONS.includes(a.locomotion)) ag.locomotion = a.locomotion; else r.err(`${p}.locomotion`, `attendu : ${AGENT_LOCOMOTIONS.join(', ')}`); }
    // lot D : la classe d'appareil que l'agent SIMULE (vocabulaire fermé de system.js) ; facultatif, ajouté seulement quand le document le donne
    if (a.simulates !== undefined && a.simulates !== null) { if (typeof a.simulates === 'string' && DEVICE_KINDS.includes(a.simulates)) ag.simulates = a.simulates; else r.err(`${p}.simulates`, `classe d'appareil inconnue : ${JSON.stringify(typeof a.simulates === 'string' ? a.simulates.slice(0, 30) : a.simulates)} (attendu : ${DEVICE_KINDS.join(', ')})`); }
    if (a.speed !== undefined) { if (typeof a.speed === 'number' && a.speed >= M2_BOUNDS.agentSpeed[0] && a.speed <= M2_BOUNDS.agentSpeed[1]) ag.speed = a.speed; else r.err(`${p}.speed`, 'vitesse de marche entre 0,2 et 6 m/s attendue'); }
    if (ag.extends && !byId.has(ag.extends)) r.err(`${p}.extends`, `classe parente inconnue : « ${ag.extends} »`);
    if (a.perception !== undefined) {
      if (!isObj(a.perception)) r.err(`${p}.perception`, 'doit être un objet');
      else {
        for (const [k, [lo, hi]] of [['radius', M2_BOUNDS.perceptionRadius], ['fov', M2_BOUNDS.perceptionFov]]) {
          if (a.perception[k] === undefined) continue;
          if (typeof a.perception[k] === 'number' && a.perception[k] >= lo && a.perception[k] <= hi) ag.perception[k] = a.perception[k]; else r.err(`${p}.perception.${k}`, `nombre entre ${lo} et ${hi} attendu`);
        }
      }
    }
    ag.goals = readExprList(a.goals, `${p}.goals`, r, { scope: 'agent', extends: ag.extends });
    if (a.behavior !== undefined && a.behavior !== null) { ag.behavior = readId(a.behavior, `${p}.behavior`, r); if (ag.behavior && !machineIds.has(ag.behavior)) r.err(`${p}.behavior`, `machine inconnue : « ${ag.behavior} »`); }
    ag.languages = readList(a.languages, M2_BOUNDS.languages, `${p}.languages`, r, (l, pl) => (l === 'fipa-acl' ? l : (r.err(pl, 'seul « fipa-acl » est prévu'), null))).filter(Boolean);
    return ag;
  }).filter(Boolean);
  noDuplicates(d.agents, 'id', 'agents', r);

  d.generators = readList(input.generators, M_LIMITS.generators, 'generators', r, (g, p) => {
    if (!isObj(g)) { r.err(p, 'doit être un objet'); return null; }
    warnUnknown(g, M2_KEYS.generator, p, r);
    const gen = { id: readId(g.id, `${p}.id`, r), kind: null, params: {} };
    if (!GENERATOR_KINDS.includes(g.kind)) r.err(`${p}.kind`, `attendu : ${GENERATOR_KINDS.join(', ')}`); else gen.kind = g.kind;
    if (g.params !== undefined) { if (isObj(g.params)) gen.params = boundedJson(g.params, `${p}.params`, r, { n: M_LIMITS.jsonNodes }, -1); else r.err(`${p}.params`, 'doit être un objet'); }
    if (g.produces !== undefined) { gen.produces = readId(g.produces, `${p}.produces`, r); if (gen.produces && !byId.has(gen.produces)) r.err(`${p}.produces`, `classe inconnue : « ${gen.produces} »`); }
    if (g.seed !== undefined) { if (Number.isInteger(g.seed) && g.seed >= 0 && g.seed < M2_BOUNDS.seedMax) gen.seed = g.seed; else r.err(`${p}.seed`, 'entier positif attendu'); }
    if (g.description !== undefined) gen.description = readText(g.description, `${p}.description`, r);
    return gen;
  }).filter(Boolean);
  noDuplicates(d.generators, 'id', 'generators', r);

  // lot B : classes d'appareil (facultatives : le champ n'existe dans le domaine normalisé que si le document le donne)
  if (input.devices !== undefined) d.devices = readDevices(input.devices, r);
  // lot C : interaction par classe d'appareil (facultative : la clé n'existe dans le domaine normalisé que si le document la donne ; lue APRÈS devices[] dont elle cite les identifiants)
  if (input.interaction !== undefined) { const it = readDomainInteraction(input.interaction, d, r); if (it) d.interaction = it; }
  // lot E : représentation (qualité du rendu) par classe d'appareil : même lecture que interaction.byDevice, même place (APRÈS devices[])
  if (input.representation !== undefined) { const rp = readDomainRepresentation(input.representation, d, r); if (rp) d.representation = rp; }

  checkReferences(d, r);

  const ok = r.errors.length === 0;
  return { ok, errors: r.errors, warnings: r.warnings, domain: ok ? d : null };
}

/* ------------------------------------------------ contrôle sémantique des expressions */
/**
 * Les expressions sont déjà analysées (syntaxe). Ici on vérifie ce qu'elles RÉFÉRENCENT, selon l'endroit où elles vivent :
 *   - `self.x` : x est un champ d'entité, ou une propriété d'au moins une des classes concernées (celles qui portent la machine, la classe
 *     de la contrainte, la classe `on` de l'étape) ; sinon AVERTISSEMENT (la coquille est probable, mais on ne bloque pas) ;
 *   - `actor.x`, `holder.x`, `event.user.x`… : x est un champ d'acteur ; `event.x` : un champ d'événement ; `world.x` : un champ du monde.
 * On ne vérifie rien quand les classes concernées sont inconnues (aucune classe ne porte la machine, étape sans `on`…).
 */
function checkReferences(d, r) {
  const byId = new Map(d.classes.map((k) => [k.id, k]));
  const resolved = new Map();
  const propsOf = (id) => {
    if (!byId.has(id)) return null;
    if (!resolved.has(id)) resolved.set(id, new Set(resolveClass(d, id)?.properties.map((p) => p.name) ?? []));
    return resolved.get(id);
  };
  const usersOf = (machine) => d.classes.filter((k) => resolveClass(d, k.id)?.machine === machine).map((k) => k.id);
  const RESERVED = new Set(ENTITY_FIELDS);
  d.classes.forEach((k, i) => k.properties.forEach((p, j) => { if (RESERVED.has(p.name)) r.warn(`classes[${i}].properties[${j}].name`, `« ${p.name} » masque le champ prédéfini des entités du même nom dans les expressions`); }));

  // startMachine : la machine démarrée doit exister et être active
  const machineById = new Map(d.machines.map((m) => [m.id, m]));
  d.machines.forEach((m, i) => {
    const each = (a, p) => {
      if (a.kind !== 'startMachine') return;
      const target = machineById.get(a.machine);
      if (typeof a.machine !== 'string' || !target) r.err(`${p}.machine`, `startMachine : machine inconnue « ${a.machine ?? ''} »`);
      else if (m.status === 'active' && target.status !== 'active') r.err(`${p}.machine`, `startMachine : la machine « ${a.machine} » n’est pas active (status: "active" requis, car « ${m.id} » est exécutée)`);
    };
    m.states.forEach((s, j) => { s.onEnter.forEach((a, k) => each(a, `machines[${i}].states[${j}].onEnter[${k}]`)); s.onExit.forEach((a, k) => each(a, `machines[${i}].states[${j}].onExit[${k}]`)); });
    m.transitions.forEach((t, j) => t.effect.forEach((a, k) => each(a, `machines[${i}].transitions[${j}].effect[${k}]`)));
  });

  const warned = new Set();
  const warn = (path, msg, pos) => { const key = `${path}|${msg}`; if (!warned.has(key)) { warned.add(key); r.warn(path, msg, { pos }); } };
  for (const { path, refs, meta } of r.exprs) {
    let classes = null;
    if (meta.scope === 'machine') { const u = usersOf(meta.machine); classes = u.length ? u : null; }
    else if (meta.scope === 'class') classes = [meta.classId];
    else if (meta.scope === 'step') classes = meta.on ? [meta.on] : null;
    else if (meta.scope === 'agent') classes = meta.extends ? [meta.extends] : null;
    for (const { root, path: names, pos } of refs) {
      const first = names[0];
      if (first === undefined) continue;
      const at = pos + 1;
      const msgOf = (what, allowed) => `« ${root}.${names.join('.')} » : ${what} (position ${at}) ; connu : ${allowed.slice(0, 14).join(', ')}${allowed.length > 14 ? '…' : ''}`;
      if (root === 'self') {
        if (ENTITY_FIELDS.includes(first)) {
          if (first === 'holder' && names[1] !== undefined && !ACTOR_FIELDS.includes(names[1])) warn(path, msgOf('champ inconnu pour un acteur', ACTOR_FIELDS), pos);
          continue;
        }
        if (!classes) continue;
        const known = classes.map(propsOf).filter(Boolean);
        if (known.length && !known.some((set) => set.has(first))) warn(path, msgOf(`propriété inconnue pour ${classes.length > 1 ? 'les classes' : 'la classe'} ${classes.join(', ')}`, [...new Set(known.flatMap((x) => [...x]))].concat(ENTITY_FIELDS)), pos);
      } else if (root === 'actor' || root === 'holder') {
        if (!ACTOR_FIELDS.includes(first)) warn(path, msgOf('champ inconnu pour un acteur', ACTOR_FIELDS), pos);
        else if (first === 'device' && names[1] !== undefined && !DEVICE_FIELDS.includes(names[1])) warn(path, msgOf('champ inconnu pour un appareil', DEVICE_FIELDS), pos);
      } else if (root === 'event') {
        if (!EVENT_FIELDS.includes(first)) warn(path, msgOf('champ inconnu pour un événement', EVENT_FIELDS), pos);
        else if (first === 'device' && names[1] !== undefined && !DEVICE_FIELDS.includes(names[1])) warn(path, msgOf('champ inconnu pour un appareil', DEVICE_FIELDS), pos);
        else if ((first === 'user' || first === 'actor' || first === 'sender') && names[1] !== undefined && !ACTOR_FIELDS.includes(names[1]) && !ENTITY_FIELDS.includes(names[1])) warn(path, msgOf('champ inconnu pour un acteur', ACTOR_FIELDS), pos);
        else if ((first === 'user' || first === 'actor') && names[1] === 'device' && names[2] !== undefined && !DEVICE_FIELDS.includes(names[2])) warn(path, msgOf('champ inconnu pour un appareil', DEVICE_FIELDS), pos);
      } else if (root === 'world') {
        if (!WORLD_FIELDS.includes(first)) warn(path, msgOf('champ inconnu pour le monde', WORLD_FIELDS), pos);
      }
    }
  }
}

/* ------------------------------------------------------- héritage, instances */
/** Chaîne d'héritage, de la racine vers la classe. */
export function classChain(domain, id) {
  const byId = new Map(domain.classes.map((k) => [k.id, k]));
  const chain = [];
  for (let cur = byId.get(id), n = 0; cur && n < 50; cur = cur.extends ? byId.get(cur.extends) : null, n++) chain.unshift(cur);
  return chain;
}

/**
 * Classe « à plat » : propriétés héritées (une redéclaration du même nom remplace), représentation et interaction fusionnées
 * (l'enfant l'emporte), machine la plus proche, contraintes et relations cumulées. null si la classe est inconnue.
 */
export function resolveClass(domain, id) {
  const chain = classChain(domain, id);
  if (!chain.length) return null;
  const out = { id, name: chain.at(-1).name, abstract: chain.at(-1).abstract, chain: chain.map((k) => k.id), properties: [], relations: [], constraints: [], representation: {}, interaction: {}, machine: null };
  for (const k of chain) {
    for (const p of k.properties) {
      const i = out.properties.findIndex((q) => q.name === p.name);
      if (i >= 0) out.properties[i] = clone(p); else out.properties.push(clone(p));
    }
    out.relations.push(...clone(k.relations));
    out.constraints.push(...k.constraints);
    out.representation = merge(out.representation, k.representation ?? {});
    out.interaction = merge(out.interaction, k.interaction ?? {});
    if (k.machine) out.machine = k.machine;
  }
  return out;
}

/** Ce que reçoit une instance quand ni sa classe ni elle-même ne disent rien : les valeurs par défaut du monde actuel (shared.js). */
export const baseRepresentation = () => ({ kind: 'primitive', shape: 'box', model: null, category: 'static', s: 0.3, material: defaultMaterial(), anim: defaultAnim() });
export const baseInteraction = () => ({ selectable: true, blocksRay: true, morph: true });

/** Descend dans « exp.found » sur un objet. */
function setPath(o, path, v) {
  const [a, b] = path.split('.');
  if (!isObj(o[a])) o[a] = {};
  o[a][b] = v;
}

/**
 * Instancie : domaine + instance → définition d'objet (avant sanitizeObject). Ordre de priorité, du plus faible au plus fort :
 * défauts du monde actuel < classe (héritage compris) < surcharges de l'instance.
 */
export function instantiate(domain, inst) {
  const k = resolveClass(domain, inst.class);
  if (!k) throw new Error(`classe inconnue : ${inst.class}`);
  const rep = merge(merge(baseRepresentation(), k.representation), inst.overrides?.representation ?? {});
  const inter = merge(merge(baseInteraction(), k.interaction), inst.overrides?.interaction ?? {});
  const obj = {
    id: inst.id, label: inst.label ?? inst.id,
    kind: rep.kind, shape: rep.shape, model: rep.model, category: rep.category, s: inst.s ?? rep.s,
    p: clone(inst.p ?? [0, 1.2, 0]), r: clone(inst.r ?? [0, 0, 0]),
    material: rep.material, anim: rep.anim,
    selectable: inter.selectable, blocksRay: inter.blocksRay, morph: inter.morph,
    exp: defaultExp(), classId: inst.class,
  };
  // valeurs : défauts de la classe, puis valeurs de l'instance ; un champ historique (exp.found…) ou, sinon, `values.<nom>`
  const values = {};
  for (const p of k.properties) { if (p.legacyPath) setPath(obj, p.legacyPath, p.default); else values[p.name] = p.default; }
  for (const [name, v] of Object.entries(inst.values ?? {})) {
    const p = k.properties.find((q) => q.name === name);
    if (!p) continue;
    if (p.legacyPath) setPath(obj, p.legacyPath, v); else values[name] = v;
  }
  if (Object.keys(values).length) obj.values = values;
  return obj;
}

/* -------------------------------------------------------------------- scène */
const num3 = (v, path, r, def) => {
  if (v === undefined) return def;
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) { r.err(path, 'attendu : [x, y, z] (trois nombres)'); return def; }
  return v.slice();
};

/**
 * Valide une scène (M0). Si `domain` est fourni (déjà validé), contrôle aussi les classes et les valeurs des instances.
 * @returns {{ok:boolean, errors:{path,msg}[], warnings:{path,msg}[], scene:object|null}}
 */
export function validateScene(input, domain = null) {
  const r = new Report();
  if (!isObj(input)) { r.err('', 'la scène doit être un objet JSON'); return { ok: false, errors: r.errors, warnings: r.warnings, scene: null }; }
  warnUnknown(input, M2_KEYS.scene, '', r);
  if (input.format !== FORMAT_SCENE) r.err('format', `attendu : « ${FORMAT_SCENE} »`);
  if (input.version !== VERSION) r.err('version', `version ${VERSION} attendue (reçu : ${JSON.stringify(input.version)})`);
  const s = { format: FORMAT_SCENE, version: VERSION, domain: readId(input.domain, 'domain', r), name: readText(input.name, 'name', r, { max: M2_BOUNDS.name }) };
  if (domain && s.domain && s.domain !== domain.id) r.err('domain', `la scène vise le domaine « ${s.domain} », pas « ${domain.id} »`);
  s.meta = {};
  if (input.meta !== undefined) {
    if (!isObj(input.meta)) r.err('meta', 'doit être un objet');
    else if (input.meta.nextObj !== undefined) { if (Number.isInteger(input.meta.nextObj) && input.meta.nextObj >= 0 && input.meta.nextObj < M2_BOUNDS.nextObjMax) s.meta.nextObj = input.meta.nextObj; else r.err('meta.nextObj', 'entier positif attendu'); }
  }
  s.settings = sanitizeSettings(isObj(input.settings) ? input.settings : {}, defaultSettings());
  s.generate = readList(input.generate, M_LIMITS.generators, 'generate', r, (g, p) => {
    if (!isObj(g)) { r.err(p, 'doit être un objet'); return null; }
    const out = { generator: readId(g.generator, `${p}.generator`, r) };
    if (out.generator && domain && !domain.generators.some((x) => x.id === out.generator)) r.err(`${p}.generator`, `générateur inconnu : « ${out.generator} »`);
    if (g.seed !== undefined) { if (Number.isInteger(g.seed) && g.seed >= 0 && g.seed < M2_BOUNDS.seedMax) out.seed = g.seed; else r.err(`${p}.seed`, 'entier positif attendu'); }
    return out;
  }).filter(Boolean);

  s.instances = readList(input.instances, M_LIMITS.instances, 'instances', r, (x, p) => {
    if (!isObj(x)) { r.err(p, 'doit être un objet'); return null; }
    warnUnknown(x, M2_KEYS.instance, p, r);
    const inst = { id: null, class: readId(x.class, `${p}.class`, r) };
    if (typeof x.id === 'string' && INSTANCE_ID.test(x.id)) inst.id = x.id; else r.err(`${p}.id`, 'identifiant d\'instance invalide (obj-<nombre>)');
    if (x.label !== undefined) { const t = readText(x.label, `${p}.label`, r, { max: LIMITS.label }); if (t) inst.label = t; }
    if (x.p !== undefined) inst.p = num3(x.p, `${p}.p`, r, undefined);
    if (x.r !== undefined) inst.r = num3(x.r, `${p}.r`, r, undefined);
    if (x.s !== undefined) { if (typeof x.s === 'number' && x.s >= LIMITS.scale[0] && x.s <= LIMITS.scale[1]) inst.s = x.s; else r.err(`${p}.s`, `échelle attendue entre ${LIMITS.scale[0]} et ${LIMITS.scale[1]}`); }
    if (x.overrides !== undefined) {
      if (!isObj(x.overrides)) r.err(`${p}.overrides`, 'doit être un objet');
      else {
        warnUnknown(x.overrides, M2_KEYS.overrides, `${p}.overrides`, r);
        inst.overrides = {};
        const rep = readRepresentation(x.overrides.representation, `${p}.overrides.representation`, r); if (rep) inst.overrides.representation = rep;
        const it = readInteraction(x.overrides.interaction, `${p}.overrides.interaction`, r); if (it) inst.overrides.interaction = it;
      }
    }
    if (x.values !== undefined) {
      if (!isObj(x.values)) r.err(`${p}.values`, 'doit être un objet');
      else {
        inst.values = {};
        const k = domain && inst.class ? resolveClass(domain, inst.class) : null;
        for (const name of Object.keys(x.values)) {
          if (!ID.test(name)) { r.err(`${p}.values.${name}`, 'nom de propriété invalide'); continue; }
          if (!domain) { inst.values[name] = boundedJson(x.values[name], `${p}.values.${name}`, r); continue; }
          const prop = k?.properties.find((q) => q.name === name);
          if (!prop) { r.err(`${p}.values.${name}`, `propriété inconnue pour la classe « ${inst.class} »`); continue; }
          const c = checkValue(prop, x.values[name]);
          if (c.ok) inst.values[name] = c.value; else r.err(`${p}.values.${name}`, c.error);
        }
      }
    }
    if (domain && inst.class) {
      const k = resolveClass(domain, inst.class);
      if (!k) r.err(`${p}.class`, `classe inconnue : « ${inst.class} »`);
      else if (k.abstract) r.err(`${p}.class`, `la classe « ${inst.class} » est abstraite : elle ne s'instancie pas`);
    }
    return inst;
  }).filter(Boolean);
  noDuplicates(s.instances, 'id', 'instances', r);

  s.assignments = readList(input.assignments, M_LIMITS.assignments, 'assignments', r, (a, p) => {
    if (!isObj(a)) { r.err(p, 'doit être un objet'); return null; }
    const out = { role: readId(a.role, `${p}.role`, r), who: readText(a.who, `${p}.who`, r, { max: M2_BOUNDS.who, required: true }) };
    if (out.role && domain && !domain.organisation.roles.some((x) => x.id === out.role)) r.err(`${p}.role`, `rôle inconnu : « ${out.role} »`);
    return out;
  }).filter(Boolean);

  // phase 4 — graine de la scène et agents à instancier ; ajoutés SEULEMENT quand le document les donne (une scène d'avant se relit à l'identique)
  if (input.seed !== undefined) { if (Number.isInteger(input.seed) && input.seed >= 0 && input.seed < M2_BOUNDS.seedMax) s.seed = input.seed; else r.err('seed', 'entier positif attendu (graine des décisions des agents)'); }
  if (input.agents !== undefined) {
    s.agents = readList(input.agents, M_LIMITS.agents, 'agents', r, (a, p) => {
      if (!isObj(a)) { r.err(p, 'doit être un objet'); return null; }
      warnUnknown(a, M2_KEYS.sceneAgent, p, r);
      const ag = { id: readId(a.id, `${p}.id`, r), class: readId(a.class, `${p}.class`, r), autoStart: readBool(a.autoStart, `${p}.autoStart`, r, true) };
      if (ag.class && domain && !domain.agents.some((x) => x.id === ag.class)) r.err(`${p}.class`, `classe d'agent inconnue : « ${ag.class} »${domain.agents.length ? ` (connues : ${domain.agents.map((x) => x.id).join(', ')})` : ' (le domaine ne déclare aucun agent : « agents » du modèle)'}`);
      if (a.name !== undefined) { const t = readText(a.name, `${p}.name`, r, { max: M2_BOUNDS.agentName }); if (t.trim()) ag.name = t.trim(); }
      if (a.seed !== undefined) { if (Number.isInteger(a.seed) && a.seed >= 0 && a.seed < M2_BOUNDS.seedMax) ag.seed = a.seed; else r.err(`${p}.seed`, 'entier positif attendu'); }
      if (a.role !== undefined && a.role !== null) {
        ag.role = readId(a.role, `${p}.role`, r);
        const def = ag.role && domain ? domain.organisation.roles.find((x) => x.id === ag.role) : null;
        if (ag.role && domain && !def) r.err(`${p}.role`, `rôle inconnu : « ${ag.role} »`);
        else if (def && def.actorKind === 'human') r.err(`${p}.role`, `le rôle « ${ag.role} » est réservé aux humains (actorKind: "human") : un agent ne peut pas le tenir`);
      }
      if (a.at !== undefined) {
        if (!Array.isArray(a.at) || a.at.length !== 2 || !a.at.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= M2_BOUNDS.agentAt)) r.err(`${p}.at`, 'attendu : [x, z] (deux nombres, en mètres)');
        else ag.at = a.at.slice();
      }
      return ag;
    }).filter(Boolean);
    noDuplicates(s.agents, 'id', 'agents', r);
  }

  const ok = r.errors.length === 0;
  return { ok, errors: r.errors, warnings: r.warnings, scene: ok ? s : null };
}

/** Une instance → l'objet du monde (assaini par sanitizeObject, comme le serveur le fait pour tout objet). */
export function instanceToObject(domain, inst) {
  const def = instantiate(domain, inst);
  return { ...sanitizeObject(def, { ...sanitizeObject({}), id: inst.id, label: def.label }), id: inst.id };
}

/**
 * M1 + M0 → monde, au format de data/world.json (celui que World.loadJSON lit). Chaque objet passe par sanitizeObject : le monde produit
 * est donc exactement celui que le serveur construirait. `domain` et `scene` doivent être déjà validés.
 */
export function buildWorld(domain, scene) {
  const objects = scene.instances.map((inst) => instanceToObject(domain, inst));
  const maxId = objects.reduce((m, o) => Math.max(m, Number(o.id.slice(4)) + 1), 0);
  return { version: 1, nextObj: Math.max(scene.meta?.nextObj ?? 0, maxId), settings: scene.settings, editors: [], objects };
}
