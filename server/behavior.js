// BehaviorEngine (phase 2) : exécute les MACHINES À ÉTATS du modèle (M1) sur les entités du monde (M0).
// Voir docs/06-metamodele-mascaret.md § 3.2 et § 5, et docs/09-comportements-et-contraintes.md.
//
// Une machine à états est une DONNÉE du domaine (`machines[]`, `status: "active"`), rattachée à une classe (`class.machine`). Chaque entité de cette classe
// a sa propre instance : un état courant, une présentation. Le moteur reçoit des ÉVÉNEMENTS (`dispatch`), choisit dans l'ordre de déclaration la
// première transition de l'état courant dont la GARDE est vraie, puis exécute : sortie de l'ancien état → effets de la transition → entrée du nouveau
// (les actions déclaratives, ou les comportements opaques de server/actions.js). Les effets produisent d'autres événements (`property.changed`,
// `state.entered`, `signal`) traités en file, FIFO, sous trois bornes : profondeur de cascade, nombre d'événements, budget d'évaluation.
//
// Garanties :
//   - AUTORITÉ SERVEUR : seul le serveur exécute ; les clients reçoivent le résultat (`estate`, `notify`…) ;
//   - TOUT OU RIEN : tout changement d'un dispatch est journalisé ; un refus (`refuse`), une action en échec ou une borne dépassée ANNULE le dispatch
//     entier (le monde revient à l'état d'avant), sans diffusion ;
//   - ACTEURS : un acteur est un ActorRef { kind: 'human' | 'agent', id } partout ; le moteur ne suppose jamais « acteur = humain » ;
//   - SÛRETÉ : les expressions passent par public/js/expr.js (sans eval, à budget) ; une action opaque est un NOM du registre actions.js.
//
// Ce module ne connaît pas le réseau : il lit et écrit le World (`o.sel` est le « holder » de l'entité) et rend un résultat de même forme que
// World.select : { ok:true, changes } | { ok:false, reason, owner? }.
import { evalExpr, runArg, compileArg, parseExpr, formatError, EXPR_LIMITS } from '../public/js/expr.js';
import {
  ACTIONS_3D, IMPLEMENTED_ACTIONS, REQUEST_EVENTS, EVENT_KINDS, argMode, checkValue, getPropValue, setPropValue, isActorRef, ID, roleFilterByDevice,
} from '../public/js/metamodel.js';
import { deviceOf, hasDevice } from '../public/js/system.js';
import { LEGACY_CLASS, LIMITS as WORLD_LIMITS } from '../public/js/shared.js';
import { DomainError } from './domain.js';
import { getAction, hasAction } from './actions.js';
import { checkConstraints } from './constraints.js';

export const BEHAVIOR_LIMITS = {
  cascadeDepth: 8,       // un événement provoqué par un événement provoqué… : 8 niveaux au plus
  events: 64,            // événements traités par dispatch
  steps: 20000,          // nœuds d'expression évalués par dispatch
  exprSteps: 2000,       // … dont 2000 au plus par expression
  actions: 400,          // actions exécutées par dispatch
  requests: 12,          // demandes qu'une action opaque peut retourner
  diagnostics: 50,
  actors: 200,           // acteurs mémorisés (hors utilisateurs connectés)
  payload: 2000,         // taille (JSON) de la charge d'un événement
  spawns: 8,             // lot M3 : objets créés (spawn) par dispatch — le monde, lui, reste borné par MAX_OBJECTS
  despawns: 8,           // lot M3 : objets retirés (despawn) par dispatch
};

/** Événements délivrés à TOUTES les entités qui ont une machine quand on ne vise personne. */
const BROADCAST = ['user.leave', 'user.enter', 'time'];
/** Écritures directes d'un champ de l'objet (profil d'interaction). */
const BOOL_FIELDS = ['selectable', 'blocksRay', 'morph'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Borne dépassée ou action en échec : le dispatch est ANNULÉ (code = `reason` du résultat). */
class Abort extends Error {
  constructor(reason, detail) { super(detail ?? reason); this.reason = reason; this.detail = detail; }
}

/* ------------------------------------------------------------------------------------------ compilation */
/** Un argument est compilé une fois (arbre d'expression) selon son rôle (ARG_MODES). */
function compileAction(a, path, errors, ctx) {
  const out = { kind: a.kind, path, args: {} };
  const bad = (p, msg) => errors.push({ path: p, msg });
  if (!IMPLEMENTED_ACTIONS.includes(a.kind)) {
    bad(`${path}.kind`, `action « ${a.kind} » pas encore exécutable : la machine « ${ctx.machine} » est active (status: "active") ; actions exécutables : ${IMPLEMENTED_ACTIONS.join(', ')}`);
    return out;
  }
  for (const [k, v] of Object.entries(a)) {
    if (k === 'kind') continue;
    if (ACTIONS_3D[a.kind] && !ACTIONS_3D[a.kind].includes(k)) { bad(`${path}.${k}`, `${a.kind} : argument inconnu (permis : ${ACTIONS_3D[a.kind].join(', ')})`); continue; }   // lot M3
    const mode = argMode(a.kind, k);
    if (mode === 'literal') { out.args[k] = { kind: 'literal', value: v }; continue; }
    if (mode === 'ref' && typeof v !== 'string') { bad(`${path}.${k}`, 'une expression (texte) est attendue, par ex. « self.holder »'); continue; }
    const c = compileArg(v, mode);
    if (!c.ok) { bad(`${path}.${k}`, `expression invalide : ${formatError(c.error)}`); continue; }
    out.args[k] = c;
  }
  const need = (k, what) => { if (!(k in out.args)) bad(`${path}.${k}`, `${a.kind} : « ${k} » obligatoire (${what})`); };
  switch (a.kind) {
    case 'setProperty':
      need('target', 'ex. « self.holder » : objet.propriété'); need('value', 'littéral ou expression');
      if (out.args.target?.kind === 'expr' && out.args.target.ast.type !== 'member') bad(`${path}.target`, 'la cible doit être de la forme « objet.propriété » (ex. self.holder)');
      break;
    case 'notify': need('text', 'le message'); break;
    case 'sendSignal': need('name', 'nom du signal'); if (typeof a.name !== 'string' || !ID.test(a.name)) bad(`${path}.name`, 'sendSignal : nom de signal invalide (lettre, puis lettres / chiffres / _ / -)'); break;
    case 'startMachine': need('machine', 'identifiant de la machine'); break;
    case 'refuse': need('reason', 'ex. « busy »'); break;
    // lot M3 : actions 3D
    case 'move': if (!['x', 'y', 'z'].some((k) => k in out.args)) bad(path, 'move : au moins une coordonnée (x, y ou z) est obligatoire'); break;
    case 'spawn': need('class', 'classe concrète du domaine'); if (typeof a.class !== 'string' || !ID.test(a.class)) bad(`${path}.class`, 'spawn : identifiant de classe attendu'); else if (ctx.classes && (!ctx.classes.has(a.class) || ctx.classes.get(a.class).abstract)) bad(`${path}.class`, `spawn : « ${a.class} » n’est pas une classe concrète du domaine`); break;
    case 'playClip': need('clip', 'nom du clip, « * » pour le premier, « » pour arrêter'); break;
    case 'despawn': break;
    case 'opaque':
      need('name', 'action enregistrée dans server/actions.js');
      if (typeof a.name === 'string' && !hasAction(a.name)) bad(`${path}.name`, `action opaque « ${a.name} » non enregistrée (server/actions.js) : on n’exécute que des actions nommées à l’avance`);
      break;
    default: break;
  }
  return out;
}

/**
 * Compile les machines ACTIVES d'un domaine. Toute erreur (action non exécutable, expression invalide, action opaque inconnue…) arrête le chargement :
 * DomainError avec le chemin JSON de l'erreur. @returns {Map<string, object>} machines compilées par identifiant
 */
export function compileMachines(model, file = null) {
  const errors = [];
  const out = new Map();
  const classes = new Map((model?.classes ?? []).map((k) => [k.id, k]));   // lot M3 : la classe d'un spawn est recontrôlée ici (défense en profondeur)
  (model?.machines ?? []).forEach((m, mi) => {
    if (m.status !== 'active') return;
    const base = `machines[${mi}]`;
    const ctx = { machine: m.id, classes };
    const states = new Map();
    m.states.forEach((s, si) => states.set(s.name, {
      name: s.name,
      onEnter: s.onEnter.map((a, i) => compileAction(a, `${base}.states[${si}].onEnter[${i}]`, errors, ctx)),
      onExit: s.onExit.map((a, i) => compileAction(a, `${base}.states[${si}].onExit[${i}]`, errors, ctx)),
      on: new Map(),
    }));
    const kinds = new Set();
    m.transitions.forEach((t, ti) => {
      const p = `${base}.transitions[${ti}]`;
      const tr = { from: t.from, to: t.to, on: t.on, path: p, guardSrc: t.guard ?? null, guard: null, effect: t.effect.map((a, i) => compileAction(a, `${p}.effect[${i}]`, errors, ctx)) };
      if (t.guard) { const g = parseExpr(t.guard); if (g.ok) tr.guard = g.ast; else errors.push({ path: `${p}.guard`, msg: `expression invalide : ${formatError(g.error)}` }); }
      const refuse = tr.effect.find((a) => a.kind === 'refuse');
      if (refuse && (tr.effect.length !== 1 || t.from !== t.to)) errors.push({ path: `${p}.effect`, msg: '« refuse » doit être la seule action de la transition, qui reste dans son état (from = to)' });
      if (refuse) tr.refuse = refuse;
      const st = states.get(t.from);
      if (!st) { errors.push({ path: `${p}.from`, msg: `état inconnu : « ${t.from} »` }); return; }
      if (!states.has(t.to)) errors.push({ path: `${p}.to`, msg: `état inconnu : « ${t.to} »` });
      if (!st.on.has(t.on)) st.on.set(t.on, []);
      st.on.get(t.on).push(tr);
      kinds.add(t.on);
    });
    if (!states.has(m.initial)) errors.push({ path: `${base}.initial`, msg: `état initial inconnu : « ${m.initial} »` });
    out.set(m.id, { id: m.id, initial: m.initial, states, kinds, usesTime: kinds.has('time') });
  });
  // startMachine : la machine démarrée doit être elle-même une machine active compilée
  for (const [id, cm] of out) {
    for (const st of cm.states.values()) {
      const all = [...st.onEnter, ...st.onExit, ...[...st.on.values()].flat().flatMap((t) => t.effect)];
      for (const a of all) {
        if (a.kind !== 'startMachine') continue;
        const name = a.args.machine?.value;
        if (typeof name === 'string' && !out.has(name)) errors.push({ path: `${a.path}.machine`, msg: `startMachine : la machine « ${name} » n’existe pas ou n’est pas active (depuis « ${id} »)` });
      }
    }
  }
  if (errors.length) throw new DomainError(errors.map((e) => ({ file, ...e })));
  return out;
}

/* --------------------------------------------------------------------------------------------- moteur */
export class BehaviorEngine {
  /**
   * @param {{world:object, domain?:object, now?:()=>number, limits?:object}} p
   *   world : le World (M0 vivant) ; domain : par défaut world.domain ; now : horloge (ms), injectable pour les tests.
   * @throws {DomainError} machine active invalide
   */
  constructor({ world, domain = world.domain, now = Date.now, limits = {} }) {
    this.world = world;
    this.domain = domain;
    this.now = now;
    this.limits = { ...BEHAVIOR_LIMITS, ...limits };
    this.machines = compileMachines(domain.model, domain.source?.model ?? null);
    this.instances = new Map();     // id d'entité → { obj, classId, machines: Map(id machine → { state, since }), presentation }
    this.views = new Map();         // id d'entité → { obj, classId, view }
    this.actors = new Map();        // acteurs non connectés (agents) déjà vus : id → { kind, id, name, roles }
    this.hosted = new Map();        // phase 4 : entités HÉBERGÉES hors du monde (la « personne » d'un agent) : id → objet ; leur machine s'exécute comme les autres
    this.listeners = [];
    this.diagListeners = [];
    this.diagnostics = [];
    this.busy = false;
    this.startedAt = now();
  }

  /** Au moins une machine active ? (Sinon le moteur ne sert à rien : le serveur garde ses règles d'avant.) */
  get active() { return this.machines.size > 0; }
  /** Une machine réagit-elle au temps ? Le serveur n'arme sa minuterie que dans ce cas. */
  get usesTime() { return [...this.machines.values()].some((m) => m.usesTime); }

  /** Abonnement aux changements validés d'un dispatch : `cb(changes, event)`. Retourne la fonction de désabonnement. */
  onChange(cb) { this.listeners.push(cb); return () => { this.listeners = this.listeners.filter((x) => x !== cb); }; }
  /** Abonnement aux diagnostics (garde en erreur…) : `cb({ts, where, msg})`. */
  onDiagnostic(cb) { this.diagListeners.push(cb); }

  diag(where, msg, extra = null) {
    const d = { ts: this.now(), where, msg, ...(extra ?? {}) };   // lot M1 : extra = { cause: 'constraint', constraint } pour une annulation par contrainte imposée
    this.diagnostics.push(d);
    if (this.diagnostics.length > this.limits.diagnostics) this.diagnostics.shift();
    for (const cb of this.diagListeners) { try { cb(d); } catch { /* un abonné défaillant ne casse pas le moteur */ } }
  }

  /* ----------------------------------------------------------------------------------- instances */
  /** Met les instances en accord avec le monde (objets ajoutés, retirés, remplacés, classe changée). Appelé avant chaque dispatch. */
  sync() {
    const w = this.world.objects;
    for (const id of this.instances.keys()) if (!w.has(id) && !this.hosted.has(id)) this.instances.delete(id);
    for (const id of this.views.keys()) if (!w.has(id) && !this.hosted.has(id)) this.views.delete(id);
    for (const [id, o] of w) {
      const cur = this.instances.get(id);
      if (cur && cur.obj === o && cur.classId === (o.classId ?? null)) continue;
      this.instances.delete(id);
      const cm = this.machines.get(this.domain.classOf(o.classId).machine);
      if (!cm) continue;
      this.instances.set(id, { obj: o, classId: o.classId ?? null, machines: new Map([[cm.id, { state: cm.initial, since: this.now() }]]), presentation: {} });
    }
  }

  /**
   * Héberge une entité qui n'est PAS un objet du monde (phase 4 : la personne d'un agent, `obj` = { id, label, p, s, classId?, exp?, sel: null… }) :
   * la machine `machineId` s'exécute pour elle comme pour un objet (signaux, `time`, gardes, actions). Elle n'est jamais diffusée aux clients.
   * @returns {boolean} faux si la machine n'existe pas ou n'est pas active
   */
  host(obj, machineId) {
    const cm = this.machines.get(machineId);
    if (!cm || !obj?.id || this.world.objects.has(obj.id)) return false;
    this.hosted.set(obj.id, obj);
    this.instances.set(obj.id, { obj, classId: obj.classId ?? null, machines: new Map([[cm.id, { state: cm.initial, since: this.now() }]]), presentation: {}, hosted: true });
    return true;
  }
  unhost(id) { this.hosted.delete(id); this.instances.delete(id); this.views.delete(id); }
  hosts(id) { return this.hosted.has(id); }

  /** L'entité est-elle pilotée par une machine qui traite cet événement ? (Sinon le serveur applique ses règles d'avant.) */
  handles(entityId, kind) {
    this.sync();
    const inst = this.instances.get(entityId);
    if (!inst) return false;
    for (const mid of inst.machines.keys()) if (this.machines.get(mid)?.kinds.has(kind)) return true;
    return false;
  }

  /** { machine, state, states:{ machine: état } } d'une entité, ou null. */
  stateOf(entityId) {
    this.sync();
    const inst = this.instances.get(entityId);
    if (!inst || !inst.machines.size) return null;
    const states = Object.fromEntries([...inst.machines].map(([id, ms]) => [id, ms.state]));
    const [machine, ms] = inst.machines.entries().next().value;
    return { machine, state: ms.state, states, presentation: { ...inst.presentation } };
  }

  /** État de toutes les entités pilotées : { id: { machine, state, presentation? } } (pour `welcome`). */
  snapshotStates() {
    this.sync();
    const out = {};
    for (const [id, inst] of this.instances) {
      if (inst.hosted) continue;   // la machine d'un agent n'est pas une entité de la scène : les clients ne la voient pas
      const [machine, ms] = inst.machines.entries().next().value ?? [];
      if (machine) out[id] = { machine, state: ms.state, ...(Object.keys(inst.presentation).length ? { presentation: { ...inst.presentation } } : {}) };
    }
    return out;
  }

  /* --------------------------------------------------------------------------------------- vues */
  /** Vue d'un acteur pour les expressions : { kind, id, name, color, roles, device }. Un acteur inconnu garde au moins son identité. */
  actorView(ref) {
    if (!ref || typeof ref.id !== 'string') return null;
    const u = this.world.users.get(ref.id);
    const known = this.actors.get(ref.id);
    const v = Object.create(null);
    const kind = u ? (u.actorKind ?? 'human') : (ref.kind ?? known?.kind ?? 'human');
    v.kind = kind; v.id = ref.id;
    v.name = u ? u.name : (ref.name ?? known?.name ?? ref.id);
    v.color = u ? u.color : null;
    const roles = Array.isArray(ref.roles) ? ref.roles.slice() : u ? this.world.rolesOf(u) : (known?.roles ?? []).slice();
    // lot B : `actor.device` = l'appareil DÉCLARÉ du joueur, lu dans la fiche serveur (jamais dans la référence ni la charge utile) : { kind, mode, caps } ou null.
    // Un agent (ou une interface) n'a pas d'appareil : null, et ses rôles ne sont pas filtrés (Role.deviceKinds ne vise que les joueurs).
    // Lot D : un agent qui SIMULE un appareil (AgentClass.simulates) en a un, comme un joueur (appareil fixé par le modèle) : ses rôles à deviceKinds suivent la même règle.
    const human = u && hasDevice(u);
    v.device = human ? deviceOf(u) : null;
    v.roles = roleFilterByDevice(roles, human ? { device: v.device } : {}, this.domain.roleDefs);   // un rôle non tenu depuis cet appareil n'est pas lu comme tenu
    return v;
  }
  actorViewById(id) {
    if (typeof id !== 'string' || !id) return null;
    const k = this.actors.get(id);
    return this.actorView({ kind: k?.kind, id });
  }

  /** Vue d'une entité : champs prédéfinis + propriétés de la classe, en LECTURE (des accesseurs sur l'objet vivant : toujours à jour). */
  viewOf(o) {
    if (!o) return null;
    const cached = this.views.get(o.id);
    if (cached && cached.obj === o && cached.classId === (o.classId ?? null)) return cached.view;
    const eng = this;
    const v = Object.create(null);
    const def = (name, get) => Object.defineProperty(v, name, { enumerable: true, get });
    const reserved = new Set(['id', 'label', 'classId', 'selectable', 'blocksRay', 'morph', 'p', 's', 'shape', 'category', 'state', 'states', 'machine', 'holder']);
    for (const p of this.domain.classOf(o.classId).properties) if (!reserved.has(p.name)) def(p.name, () => getPropValue(o, p));
    def('id', () => o.id); def('label', () => o.label); def('classId', () => o.classId ?? LEGACY_CLASS);
    for (const f of BOOL_FIELDS) def(f, () => o[f] !== false);
    def('p', () => o.p.slice()); def('s', () => o.s); def('shape', () => o.shape); def('category', () => o.category);
    const inst = () => eng.instances.get(o.id);
    def('state', () => { const i = inst(); return i ? i.machines.values().next().value?.state ?? null : null; });
    def('states', () => { const i = inst(); return i ? [...i.machines.values()].map((m) => m.state) : []; });
    def('machine', () => { const i = inst(); return i ? i.machines.keys().next().value ?? null : null; });
    def('holder', () => eng.actorViewById(o.sel));
    this.views.set(o.id, { obj: o, classId: o.classId ?? null, view: v });
    return v;
  }

  worldView() {
    const eng = this, w = this.world;
    const v = Object.create(null);
    const def = (name, get) => Object.defineProperty(v, name, { enumerable: true, get });
    def('selectionMode', () => w.settings.selectionMode); def('floorRadius', () => w.settings.floorRadius); def('colorMix', () => w.settings.colorMix);
    def('time', () => (eng.now() - eng.startedAt) / 1000);
    def('objects', () => [...w.objects.values()].map((o) => eng.viewOf(o)));
    def('users', () => [...w.users.keys()].map((id) => eng.actorViewById(id)));
    return v;
  }

  /** Contexte d'évaluation { self, actor, event, world, holder } pour un événement délivré à une instance. */
  context(inst, ev, ms) {
    const o = inst.obj;
    const actor = this.actorView(ev.actor);
    const e = Object.create(null);
    e.kind = ev.kind; e.user = actor; e.actor = actor;
    e.entity = ev.entity ? this.viewOf(this.world.objects.get(ev.entity)) : null;
    e.name = ev.name ?? null; e.sender = ev.sender ? this.viewOf(this.world.objects.get(ev.sender)) ?? this.actorViewById(ev.sender) : null;
    e.key = ev.key ?? null; e.value = ev.value ?? null; e.old = ev.old ?? null; e.property = ev.property ?? null;
    e.payload = ev.payload ?? null; e.state = ev.state ?? null; e.from = ev.from ?? null; e.machine = ev.machine ?? null;
    e.elapsed = ev.kind === 'time' && ms ? Math.max(0, (this.now() - ms.since) / 1000) : null;
    e.device = actor ? actor.device : null;   // lot B : l'appareil de l'acteur, rempli par le SERVEUR (jamais par la charge utile d'un client)
    return { self: this.viewOf(o), actor, event: e, world: this.worldView(), holder: this.actorViewById(o.sel) };
  }

  /* ----------------------------------------------------------------------------------- dispatch */
  /**
   * Traite un événement et tout ce qu'il provoque. Tout ou rien : un refus, une action en échec ou une borne dépassée annule le dispatch.
   * @param {{kind:string, entity?:string, actor?:{kind:string,id:string,roles?:string[],name?:string}, name?:string, key?:string, value?:any, old?:any, property?:string, payload?:any}} ev
   * @returns {{ok:true, changes:object[], events:number, steps:number}|{ok:false, reason:string, owner?:string|null, detail?:string}}
   */
  dispatch(ev) {
    if (!isObj(ev) || !EVENT_KINDS.includes(ev.kind)) return { ok: false, reason: 'invalid-event', detail: `événement inconnu : ${String(ev?.kind).slice(0, 40)}` };
    if (ev.actor !== undefined && ev.actor !== null && !isActorRef(ev.actor)) return { ok: false, reason: 'invalid-actor', detail: 'ActorRef { kind: "human" | "agent", id } attendu' };
    if (ev.entity !== undefined && typeof ev.entity !== 'string') return { ok: false, reason: 'invalid-event', detail: 'entity : identifiant attendu' };
    if (this.busy) return { ok: false, reason: 'reentrant', detail: 'dispatch appelé pendant un dispatch (action opaque ?)' };
    const known = ev.actor ? this.world.users.get(ev.actor.id) : null;
    if (ev.actor && known && (known.actorKind ?? 'human') !== ev.actor.kind) return { ok: false, reason: 'invalid-actor', detail: `l’identifiant « ${ev.actor.id} » désigne un acteur de genre ${known.actorKind ?? 'human'}` };
    this.sync();
    if (ev.actor && !known) this.rememberActor(ev.actor);

    const run = { queue: [], undo: [], changes: [], events: 0, steps: 0, actions: 0, refusal: null, spawns: 0, despawns: 0 };
    this.busy = true;
    try {
      const first = this.norm(ev, 0);
      // admission : le profil d'interaction de l'entité (selectable) précède les machines
      if (ev.kind === 'user.select') {
        const o = this.world.objects.get(first.entity);
        if (!o) return { ok: false, reason: 'unknown-object' };
        if (o.selectable === false) return { ok: false, reason: 'not-selectable' };
      }
      if (REQUEST_EVENTS.includes(ev.kind) && !this.world.objects.has(first.entity)) return { ok: false, reason: 'unknown-object' };
      run.queue.push(first);
      let answered = false;
      while (run.queue.length) {
        const e = run.queue.shift();
        if (++run.events > this.limits.events) throw new Abort('event-limit', `plus de ${this.limits.events} événements pour un seul dispatch`);
        if (e.depth > this.limits.cascadeDepth) throw new Abort('cascade-limit', `cascade de plus de ${this.limits.cascadeDepth} niveaux (boucle de machines ?)`);
        const fired = this.deliver(e, run);
        if (e === first && REQUEST_EVENTS.includes(e.kind)) answered = fired;
      }
      if (REQUEST_EVENTS.includes(ev.kind) && !answered) throw new Abort('not-allowed', 'aucune transition ne traite cet événement dans l’état courant');
      this.enforceConstraints(run);
    } catch (err) {
      this.rollback(run);
      if (err instanceof Abort) {
        if (err.refusal) return { ok: false, reason: err.refusal.reason, owner: err.refusal.owner ?? null };
        this.diag(`dispatch ${ev.kind}`, `${err.reason} : ${err.detail ?? ''}`, err.extra ? { cause: err.extra.cause, constraint: err.extra.constraint } : null);
        return { ok: false, reason: err.reason, detail: err.detail, ...(err.extra ?? {}) };
      }
      this.diag(`dispatch ${ev.kind}`, `erreur interne : ${err?.stack ?? err}`);
      return { ok: false, reason: 'internal-error', detail: String(err?.message ?? err) };
    } finally {
      this.busy = false;
    }
    const result = { ok: true, changes: run.changes, events: run.events, steps: run.steps };
    for (const cb of this.listeners) { try { cb(run.changes, ev); } catch (e) { this.diag('listener', String(e?.stack ?? e)); } }
    return result;
  }

  /**
   * Lot M1 : contraintes IMPOSÉES, contrôlées sur l'état du monde APRÈS le dispatch (avant de le valider). Les entités dont une propriété ou un état a
   * changé sont contrôlées (toutes leurs contraintes imposées), les autres seulement pour les contraintes qui lisent `world`. Une violation ANNULE le
   * dispatch comme une action en échec (`action-failed`), avec la cause : { cause: 'constraint', constraint, entity }. Sans contrainte imposée : rien.
   */
  enforceConstraints(run) {
    if (!this.domain.enforcing) return;
    const focus = new Set(run.changes.filter((c) => (c.type === 'property' || c.type === 'state' || c.type === 'spawn') && this.world.objects.has(c.entity)).map((c) => c.entity));
    const removed = run.changes.some((c) => c.type === 'despawn');   // lot M3 : un retrait ne touche que les contraintes qui lisent `world`
    if (!focus.size && !removed) return;
    const v = checkConstraints({ enforced: this.domain.enforced, objects: this.world.objects.values(), focus, views: this })[0];
    if (!v) return;
    const err = new Abort('action-failed', v.message);
    err.extra = { cause: 'constraint', constraint: v.constraint, entity: v.entity };
    throw err;
  }

  /** Événement normalisé pour la file. */
  norm(ev, depth) {
    const e = { kind: ev.kind, entity: ev.entity ?? null, actor: ev.actor ?? null, depth };
    for (const k of ['name', 'sender', 'key', 'value', 'old', 'property', 'state', 'from', 'machine']) if (ev[k] !== undefined) e[k] = ev[k];
    if (ev.payload !== undefined) {
      const s = JSON.stringify(ev.payload);
      if (s !== undefined && s.length > this.limits.payload) throw new Abort('invalid-event', `charge trop grosse (> ${this.limits.payload} caractères)`);
      e.payload = s === undefined ? null : JSON.parse(s);
    }
    return e;
  }

  rememberActor(ref) {
    if (this.actors.has(ref.id)) this.actors.delete(ref.id);
    this.actors.set(ref.id, { kind: ref.kind, name: ref.name, roles: Array.isArray(ref.roles) ? ref.roles.slice(0, 20) : [] });
    if (this.actors.size > this.limits.actors) this.actors.delete(this.actors.keys().next().value);
  }

  rollback(run) {
    for (let i = run.undo.length - 1; i >= 0; i--) { try { run.undo[i](); } catch { /* le journal d'annulation ne doit pas lever */ } }
    run.undo.length = 0;
    run.changes.length = 0;
  }

  /** Livre un événement aux instances concernées. @returns {boolean} une transition a-t-elle été exécutée ? */
  deliver(e, run) {
    let targets;
    if (e.entity) { const inst = this.instances.get(e.entity); targets = inst ? [inst] : []; }
    else if (BROADCAST.includes(e.kind)) targets = [...this.instances.values()];
    else targets = [];
    let fired = false;
    for (const inst of targets) {
      for (const [mid, ms] of [...inst.machines]) {
        const cm = this.machines.get(mid);
        if (!cm || inst.machines.get(mid) !== ms) continue;
        const list = cm.states.get(ms.state)?.on.get(e.kind);
        if (!list) continue;
        for (const tr of list) {
          if (tr.guard) {
            const g = this.evalWith(run, tr.guard, this.context(inst, e, ms), `garde ${tr.path}`);
            if (!g.ok) { this.diag(`garde ${tr.path}`, `${formatError(g.error)} — « ${tr.guardSrc} »`); if (g.error.code === 'budget' && run.steps >= this.limits.steps) throw new Abort('budget', 'budget d’évaluation du dispatch dépassé'); continue; }
            if (g.value !== true) continue;
          }
          this.take(inst, mid, ms, cm, tr, e, run);
          fired = true;
          break;
        }
      }
    }
    return fired;
  }

  /** Évalue une expression en comptant le budget du dispatch. */
  evalWith(run, ast, ctx, where) {
    const room = this.limits.steps - run.steps;
    if (room <= 0) throw new Abort('budget', `budget d’évaluation du dispatch dépassé (${this.limits.steps} nœuds)`);
    const r = evalExpr(ast, ctx, { maxSteps: Math.min(this.limits.exprSteps, room) });
    run.steps += r.steps;
    if (!r.ok && r.error.code === 'budget' && this.limits.steps - run.steps <= 0) throw new Abort('budget', `budget d’évaluation du dispatch dépassé (${this.limits.steps} nœuds)`);
    return r;
  }

  /** Valeur d'un argument compilé ; une erreur d'évaluation fait ÉCHOUER l'action (donc annule le dispatch). */
  argValue(run, c, ctx, where) {
    if (c.kind === 'literal') return c.value;
    const room = this.limits.steps - run.steps;
    if (room <= 0) throw new Abort('budget', 'budget d’évaluation du dispatch dépassé');
    const r = runArg(c, ctx, { maxSteps: Math.min(this.limits.exprSteps, room) });
    run.steps += r.steps ?? 0;
    if (!r.ok) throw new Abort('action-failed', `${where} : ${formatError(r.error)}`);
    return r.value;
  }

  /* ------------------------------------------------------------------------ transitions et actions */
  take(inst, mid, ms, cm, tr, e, run) {
    const ctxAt = () => this.context(inst, e, ms);
    if (tr.refuse) {
      const owner = tr.refuse.args.owner ? this.argValue(run, tr.refuse.args.owner, ctxAt(), `${tr.refuse.path}.owner`) : null;
      const err = new Abort('refused', String(tr.refuse.args.reason.value));
      err.refusal = { reason: String(tr.refuse.args.reason.value), owner: isObj(owner) && typeof owner.id === 'string' ? owner.id : typeof owner === 'string' ? owner : null };
      throw err;
    }
    const from = ms.state;
    const target = cm.states.get(tr.to);
    // sortie de l'état quitté → effets de la transition → entrée du nouvel état (une transition vers le même état sort et rentre : sémantique « externe » d'UML)
    for (const a of cm.states.get(from).onExit) this.exec(a, inst, e, ms, run);
    for (const a of tr.effect) this.exec(a, inst, e, ms, run);
    const prevState = ms.state, prevSince = ms.since;
    ms.state = tr.to; ms.since = this.now();
    run.undo.push(() => { ms.state = prevState; ms.since = prevSince; });
    for (const a of target.onEnter) this.exec(a, inst, e, ms, run);
    if (!inst.hosted && !this.world.objects.has(inst.obj.id)) return;   // lot M3 : l'entité s'est retirée elle-même (despawn) : plus d'état à diffuser ni d'événement à livrer
    if (prevState !== tr.to) run.changes.push({ type: 'state', entity: inst.obj.id, machine: mid, from: prevState, to: tr.to, ...(e.actor ? { by: e.actor.id } : {}) });
    run.queue.push(this.norm({ kind: 'state.entered', entity: inst.obj.id, state: tr.to, from: prevState, machine: mid, actor: e.actor }, e.depth + 1));
  }

  exec(a, inst, e, ms, run) {
    if (++run.actions > this.limits.actions) throw new Abort('action-limit', `plus de ${this.limits.actions} actions pour un seul dispatch`);
    const ctx = this.context(inst, e, ms);
    const val = (k) => this.argValue(run, a.args[k], ctx, `${a.path}.${k}`);
    switch (a.kind) {
      case 'setProperty': {
        const tgt = a.args.target.ast;
        const owner = this.run1(run, tgt.obj, ctx, `${a.path}.target`);
        this.writeProperty(owner, tgt.name, val('value'), run, e, a.path);
        break;
      }
      case 'notify': {
        const to = a.args.to ? val('to') : (ctx.actor ?? null);
        this.pushNotify(this.recipients(to), val('text'), a.args.level ? a.args.level.value : 'info', inst.obj.id, run);
        break;
      }
      case 'setPresentation': {
        const patch = {};
        for (const k of Object.keys(a.args)) {
          const v = val(k);
          if (!(v === null || ['string', 'number', 'boolean'].includes(typeof v))) throw new Abort('action-failed', `${a.path}.${k} : valeur simple attendue (texte, nombre, booléen ou null)`);
          patch[k] = v;
        }
        this.writePresentation(inst, patch, run);
        break;
      }
      case 'sendSignal': {
        const to = a.args.to ? val('to') : ctx.self;
        if (!isObj(to) || typeof to.id !== 'string' || !this.world.objects.has(to.id)) throw new Abort('action-failed', `${a.path}.to : une entité est attendue`);
        this.pushSignal(a.args.name.value, to.id, a.args.payload ? val('payload') : null, inst.obj.id, e, run);
        break;
      }
      case 'startMachine': {
        const name = a.args.machine.value;
        const cm = this.machines.get(name);
        if (!cm) throw new Abort('action-failed', `${a.path}.machine : machine « ${name} » inconnue ou inactive`);
        const target = a.args.target ? val('target') : ctx.self;
        const ti = isObj(target) ? this.instances.get(target.id) : null;
        const to = isObj(target) ? this.world.objects.get(target.id) : null;
        if (!to) throw new Abort('action-failed', `${a.path}.target : une entité est attendue`);
        const target2 = ti ?? this.createInstance(to, run);
        const old = target2.machines.get(name);
        const fresh = { state: cm.initial, since: this.now() };
        target2.machines.set(name, fresh);
        run.undo.push(() => { if (old) target2.machines.set(name, old); else target2.machines.delete(name); });
        run.changes.push({ type: 'state', entity: to.id, machine: name, from: old?.state ?? null, to: cm.initial, ...(e.actor ? { by: e.actor.id } : {}) });
        run.queue.push(this.norm({ kind: 'state.entered', entity: to.id, state: cm.initial, from: old?.state ?? null, machine: name, actor: e.actor }, e.depth + 1));
        break;
      }
      case 'opaque': this.execOpaque(a, inst, e, ctx, run, val); break;
      case 'move': this.execMove(a, ctx, e, run, val); break;            // lot M3
      case 'spawn': this.execSpawn(a, ctx, e, run, val); break;
      case 'despawn': this.execDespawn(a, ctx, e, run, val); break;
      case 'playClip': this.execClip(a, ctx, e, run, val); break;
      default: throw new Abort('action-failed', `${a.path} : action « ${a.kind} » non exécutable`);
    }
  }

  /* --------------------------------------------------------------------------- actions 3D (lot M3) */
  /** L'objet du MONDE désigné par l'argument `key` (par défaut : self). Une entité hébergée (personne d'un agent) n'est pas un objet de la scène. */
  worldObjectArg(a, ctx, key, val) {
    const v = a.args[key] ? val(key) : ctx.self;
    const o = isObj(v) && typeof v.id === 'string' && !this.hosted.has(v.id) ? this.world.objects.get(v.id) : null;
    if (!o) throw new Abort('action-failed', `${a.path}.${key} : un objet de la scène est attendu`);
    return o;
  }

  /** Position bornée au monde (mêmes bornes que les objets de l'administration), arrondie au millimètre ; hors du monde : l'action échoue. */
  checkedPos(a, p) {
    const q = p.map((v) => Math.round(v * 1000) / 1000);
    const L = WORLD_LIMITS;
    if (!q.every(Number.isFinite) || Math.abs(q[0]) > L.xz || Math.abs(q[2]) > L.xz || q[1] < L.yMin || q[1] > L.yMax) throw new Abort('action-failed', `${a.path} : position hors du monde (${q.join(', ')}) : |x|, |z| ≤ ${L.xz}, ${L.yMin} ≤ y ≤ ${L.yMax}`);
    return q;
  }

  coord(a, k, val) {
    const v = val(k);
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Abort('action-failed', `${a.path}.${k} : nombre attendu (reçu ${JSON.stringify(v) ?? 'rien'})`);
    return v;
  }

  /** `move` : position absolue, ou décalage si `relative: true`. Les clients glissent vers la nouvelle position (comme pour un déplacement par l'administration). */
  execMove(a, ctx, e, run, val) {
    const o = this.worldObjectArg(a, ctx, 'target', val);
    const rel = a.args.relative?.value === true;
    const p = o.p.slice();
    ['x', 'y', 'z'].forEach((k, i) => { if (a.args[k]) { const v = this.coord(a, k, val); p[i] = rel ? p[i] + v : v; } });
    const to = this.checkedPos(a, p);
    if (sameJson(o.p, to)) return;
    const old = o.p;
    o.p = to;
    run.undo.push(() => { o.p = old; });
    run.changes.push({ type: 'move', entity: o.id, from: old.slice(), to: to.slice(), ...(e.actor ? { by: e.actor.id } : {}) });
  }

  /** `spawn` : un objet neuf de la classe CONCRÈTE `class`, à la position de `at` (par défaut self) décalée de x, y, z. Sa machine démarre aussitôt. */
  execSpawn(a, ctx, e, run, val) {
    if (++run.spawns > this.limits.spawns) throw new Abort('action-limit', `plus de ${this.limits.spawns} objets créés (spawn) pour un seul dispatch`);
    const cls = a.args.class.value;
    const atV = a.args.at ? val('at') : ctx.self;
    const from = isObj(atV) && typeof atV.id === 'string' ? (this.world.objects.get(atV.id) ?? this.hosted.get(atV.id)) : null;
    if (!from || !Array.isArray(from.p)) throw new Abort('action-failed', `${a.path}.at : une entité (dont la position sert de repère) est attendue`);
    const p = from.p.slice();
    ['x', 'y', 'z'].forEach((k, i) => { if (a.args[k]) p[i] += this.coord(a, k, val); });
    const pos = this.checkedPos(a, p);
    const label = a.args.label ? String(val('label') ?? '').trim().slice(0, 60) : '';
    const n = this.world.nextObj;
    const r = this.world.addObject({ classId: cls, p: pos, ...(label ? { label } : {}) }, { checkConstraints: false });   // contraintes imposées : contrôlées à la fin du dispatch (enforceConstraints)
    if (!r.ok) throw new Abort('action-failed', `${a.path} : spawn de « ${cls} » impossible (${r.reason === 'too-many' ? 'le monde a déjà le nombre maximal d’objets' : r.reason})`);
    const id = r.obj.id, o = this.world.objects.get(id);
    run.undo.push(() => { this.world.objects.delete(id); if (this.world.nextObj === n + 1) this.world.nextObj = n; });
    const cm = this.machines.get(this.domain.classOf(cls).machine);
    if (cm) {
      this.instances.set(id, { obj: o, classId: cls, machines: new Map([[cm.id, { state: cm.initial, since: this.now() }]]), presentation: {} });
      run.undo.push(() => { this.instances.delete(id); });
    }
    run.changes.push({ type: 'spawn', entity: id, classId: cls, ...(e.actor ? { by: e.actor.id } : {}) });
  }

  /** `despawn` : retire un objet (par défaut self). Tenu : il est lâché (`heldBy` : qui le tenait AVANT ce dispatch). Les actions suivantes sur lui échouent. */
  execDespawn(a, ctx, e, run, val) {
    if (++run.despawns > this.limits.despawns) throw new Abort('action-limit', `plus de ${this.limits.despawns} objets retirés (despawn) pour un seul dispatch`);
    const o = this.worldObjectArg(a, ctx, 'target', val);
    const objs = this.world.objects;
    const idx = [...objs.keys()].indexOf(o.id);
    const inst = this.instances.get(o.id), view = this.views.get(o.id);
    const takenNow = run.changes.some((c) => c.type === 'property' && c.property === 'holder' && c.entity === o.id);   // propriétaire changé PENDANT ce dispatch (pris ou lâché) : la sélection est déjà enregistrée par ce changement
    objs.delete(o.id); this.instances.delete(o.id); this.views.delete(o.id);
    run.undo.push(() => {
      const list = [...objs]; list.splice(idx, 0, [o.id, o]); objs.clear();
      for (const [k, v] of list) objs.set(k, v);   // même ordre qu'avant (la Map est partagée : on la remet en place sans la remplacer)
      if (inst) this.instances.set(o.id, inst);
      if (view) this.views.set(o.id, view);
    });
    run.changes.push({ type: 'despawn', entity: o.id, label: o.label, ...(o.sel && !takenNow ? { heldBy: o.sel } : {}), ...(e.actor ? { by: e.actor.id } : {}) });
  }

  /** `playClip` : joue un clip du modèle (objet `kind: model`, `category: animated`) ; `once` : une fois depuis maintenant, sinon en boucle ; « » arrête. */
  execClip(a, ctx, e, run, val) {
    const o = this.worldObjectArg(a, ctx, 'target', val);
    if (o.kind !== 'model' || o.category !== 'animated') throw new Abort('action-failed', `${a.path} : playClip : « ${o.label} » n’est pas un modèle animé (kind « model », category « animated »)`);
    const v = val('clip');
    const clip = v === null || v === undefined ? '' : String(v).trim().slice(0, 60);
    const once = !!clip && a.args.once?.value === true;
    const before = o.anim;
    if (!once && before.clip === clip && !before.once) return;
    const next = { ...before, clip };
    delete next.once; delete next.clipAt;
    if (once) { next.once = true; next.clipAt = this.now(); }   // horloge du serveur (ms) : tous les clients jouent le clip depuis le même instant
    o.anim = next;
    run.undo.push(() => { o.anim = before; });
    run.changes.push({ type: 'clip', entity: o.id, clip, ...(once ? { once: true } : {}), ...(e.actor ? { by: e.actor.id } : {}) });
  }

  /** Instance « à la demande » pour une entité sans machine de classe (cible d'un startMachine). */
  createInstance(o, run) {
    const inst = { obj: o, classId: o.classId ?? null, machines: new Map(), presentation: {} };
    this.instances.set(o.id, inst);
    run.undo.push(() => { if (this.instances.get(o.id) === inst) this.instances.delete(o.id); });
    return inst;
  }

  run1(run, ast, ctx, where) { return this.argValue(run, { kind: 'expr', ast }, ctx, where); }

  execOpaque(a, inst, e, ctx, run, val) {
    const fn = getAction(a.args.name.value);
    if (!fn) throw new Abort('action-failed', `${a.path}.name : action opaque « ${a.args.name.value} » absente du registre`);
    const args = {};
    for (const k of Object.keys(a.args)) if (k !== 'name') args[k] = val(k);
    let reqs;
    try { reqs = fn({ self: ctx.self, actor: ctx.actor, event: ctx.event, world: ctx.world, args }); }
    catch (err) { throw new Abort('action-failed', `action opaque « ${a.args.name.value} » : ${err?.message ?? err}`); }
    if (reqs === undefined || reqs === null) return;
    if (!Array.isArray(reqs) || reqs.length > this.limits.requests) throw new Abort('action-failed', `action opaque « ${a.args.name.value} » : au plus ${this.limits.requests} demandes (liste attendue)`);
    for (const rq of reqs) {
      if (!isObj(rq)) throw new Abort('action-failed', `action opaque « ${a.args.name.value} » : demande invalide`);
      if (rq.kind === 'setProperty') {
        const o = rq.entity ? this.viewOf(this.world.objects.get(rq.entity)) : ctx.self;
        if (!o) throw new Abort('action-failed', `action opaque « ${a.args.name.value} » : entité inconnue`);
        this.writeProperty(o, String(rq.property), rq.value, run, e, a.path);
      } else if (rq.kind === 'intent') {
        // phase 4 : la machine d'un AGENT lui demande une action (aller, sélectionner, dire…). Elle n'est transmise que si le dispatch aboutit :
        // le moteur d'agents lit les changements de type « intent » (onChange). Hors d'une entité hébergée, la demande est refusée.
        if (!inst.hosted) throw new Abort('action-failed', `action opaque « ${a.args.name.value} » : seule la machine d’un agent peut demander une intention`);
        const it = { name: String(rq.name ?? '').slice(0, 20) };
        for (const k of Object.keys(isObj(rq.args) ? rq.args : {}).slice(0, 6)) { const v = rq.args[k]; if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) it[k] = typeof v === 'string' ? v.slice(0, 80) : v; }
        run.changes.push({ type: 'intent', entity: inst.obj.id, intent: it });
      } else if (rq.kind === 'notify') this.pushNotify((Array.isArray(rq.to) ? rq.to : []).filter((x) => typeof x === 'string'), String(rq.text ?? '').slice(0, 200), rq.level ?? 'info', inst.obj.id, run);
      else if (rq.kind === 'sendSignal') {
        const id = rq.to ?? inst.obj.id;
        if (!this.world.objects.has(id) || typeof rq.name !== 'string' || !ID.test(rq.name)) throw new Abort('action-failed', `action opaque « ${a.args.name.value} » : signal invalide`);
        this.pushSignal(rq.name, id, rq.payload ?? null, inst.obj.id, e, run);
      } else throw new Abort('action-failed', `action opaque « ${a.args.name.value} » : demande « ${String(rq.kind)} » inconnue`);
    }
  }

  /** Destinataires d'une notification : un acteur, une liste d'acteurs, ou personne. @returns {string[]} identifiants */
  recipients(v) {
    const list = Array.isArray(v) ? v : [v];
    return [...new Set(list.filter((x) => isObj(x) && typeof x.id === 'string' && typeof x.kind === 'string').map((x) => x.id))].slice(0, 50);
  }

  pushNotify(to, text, level, entity, run) {
    const lv = ['debug', 'info', 'warn'].includes(level) ? level : 'info';
    run.changes.push({ type: 'notify', to, level: lv, text: String(text).slice(0, 200), entity });
  }

  pushSignal(name, to, payload, from, e, run) {
    run.changes.push({ type: 'signal', from, to, name });
    run.queue.push(this.norm({ kind: 'signal', entity: to, name, payload, sender: from, actor: e.actor }, e.depth + 1));
  }

  writePresentation(inst, patch, run) {
    const before = inst.presentation;
    const next = { ...before };
    for (const [k, v] of Object.entries(patch)) { if (v === null) delete next[k]; else next[k] = v; }
    if (sameJson(before, next)) return;
    inst.presentation = next;
    run.undo.push(() => { inst.presentation = before; });
    run.changes.push({ type: 'presentation', entity: inst.obj.id, presentation: { ...next } });
  }

  /** Écriture d'une propriété d'entité par le MODÈLE (le modèle fait autorité : `writableBy` s'applique aux joueurs, pas aux machines). */
  writeProperty(entityView, name, value, run, e, where) {
    const o = isObj(entityView) && typeof entityView.id === 'string' ? this.world.objects.get(entityView.id) : null;
    if (!o) throw new Abort('action-failed', `${where} : l’objet de la cible n’est pas une entité`);
    let old, put;
    if (name === 'holder') {
      if (value !== null && !(isObj(value) && typeof value.id === 'string' && typeof value.kind === 'string')) throw new Abort('action-failed', `${where} : holder attend un acteur ou null`);
      value = value === null ? null : value.id;
      old = o.sel ?? null;
      put = (v) => { o.sel = v; };
    } else if (BOOL_FIELDS.includes(name)) {
      if (typeof value !== 'boolean') throw new Abort('action-failed', `${where} : « ${name} » attend un booléen`);
      old = o[name] !== false;
      put = (v) => { o[name] = v; };
    } else {
      const prop = this.domain.classOf(o.classId).properties.find((p) => p.name === name);
      if (!prop) throw new Abort('action-failed', `${where} : la classe « ${o.classId ?? LEGACY_CLASS} » n’a pas de propriété « ${name} »`);
      const c = checkValue(prop, value);
      if (!c.ok) throw new Abort('action-failed', `${where} : ${prop.name} : ${c.error}`);
      value = c.value;
      old = getPropValue(o, prop);
      put = (v) => setPropValue(o, prop, v);
    }
    if (sameJson(old, value)) return;
    put(value);
    run.undo.push(() => put(old));
    run.changes.push({ type: 'property', entity: o.id, property: name, from: old, to: value });
    run.queue.push(this.norm({ kind: 'property.changed', entity: o.id, property: name, value, old, actor: e.actor }, e.depth + 1));
  }

  /* -------------------------------------------------------------------------------- aides serveur */
  /**
   * Appelé par World.updateObject quand l'administrateur modifie un objet : le moteur voit changer `selectable` (événement property.changed).
   * @returns {string|null|undefined} l'acteur qui tenait l'objet et l'a perdu ; `undefined` : l'objet n'est pas piloté, le monde applique sa règle d'avant
   */
  onObjectUpdated(o, before) {
    if (!this.handles(o.id, 'property.changed')) return undefined;
    const holder = o.sel ?? null;
    const changed = before && before.selectable !== o.selectable;
    if (!changed && !(o.selectable === false && holder)) return null;
    const r = this.dispatch({ kind: 'property.changed', entity: o.id, property: 'selectable', value: o.selectable, old: before?.selectable ?? null });
    if (!r.ok) { this.diag('onObjectUpdated', `property.changed refusé : ${r.reason}`); return null; }
    return holder && !o.sel ? holder : null;
  }

  /** Fait avancer les machines sensibles au temps (événement `time` : `event.elapsed` = secondes passées dans l'état courant). */
  tick() {
    if (!this.usesTime) return { ok: true, changes: [], events: 0, steps: 0 };
    return this.dispatch({ kind: 'time' });
  }
}
