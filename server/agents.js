// AgentRuntime (phase 4) : des AGENTS VIRTUELS pilotés par le modèle (≈ metamodel « behave » de MASCARET), réalisés comme des JOUEURS côté serveur.
// Voir docs/06-metamodele-mascaret.md (§ 3.2, § 6.5, § 14) et docs/11-agents.md.
//
// Principe : un agent entre dans le monde par la MÊME porte que les humains. Il a un identifiant, un nom, une couleur, une pose ; ses actions
// (pose, hover, select, deselect, setParam, log de téléportation) sont des MESSAGES du protocole traités par la même fonction que ceux d'un client
// (`host.act` → handleClientMessage) : mêmes contrôles (propriétaire, `writableBy`, zone navigable, limites de débit), mêmes événements du
// BehaviorEngine, même ActivityEngine (`actor = { kind: 'agent', id }`), même enregistrement. Aucun chemin privilégié.
//
// Perception : l'agent ne « voit » ni tout le monde ni à travers le décor : objets et joueurs dans un rayon et un champ de vue, hors décor bloquant
// (approximé par des sphères, voir `perceive`). Il n'agit que sur ce qu'il perçoit (ou tient).
//
// Comportement, trois sources, au choix de la classe (`mode`) et modifiables par la machine à états de l'agent :
//   - `procedure` : parmi les étapes ACTIVES de ses exécutions il choisit une étape FAISABLE (ActivityEngine.feasible), la réalise par des actions
//     du protocole (marcher ou se téléporter, sélectionner, régler une propriété par SIMULATION des postconditions), puis enchaîne ;
//   - `goal` : poursuite de buts minimale — les `goals` (expressions de expr.js, `self` = un objet perçu) ; il cherche UNE écriture de propriété
//     que son rôle autorise et qui rend tous les buts vrais, puis la réalise ;
//   - `wander` / `idle` : errer / rester immobile.
//   Réactif : `behavior` référence une machine à états (BehaviorEngine, entité hébergée) qui reçoit les signaux `arrived`, `percept`, `message`,
//   `idle`, `time`, et agit par les actions opaques `agentMode`, `agentGoto`, `agentSelect`, `agentDeselect`, `agentSay` (server/actions.js).
//
// Reproductibilité : toute décision tire dans un générateur à GRAINE (scène.seed, agent.seed) ; l'horloge est injectable (`now`) ; la liste des
// agents traités par tick est à tour de rôle et bornée en NOMBRE. Même scène + même graine + même horloge ⇒ même suite d'actions (`trace`).
//
// Ce module ne connaît ni le réseau ni les fichiers : index.js lui fournit un `host` (voir `AgentRuntime.constructor`).
import { evalExpr, parseExpr, formatError } from '../public/js/expr.js';
import {
  AGENT_MODES, ACL_TELL, validateAclMessage, isActorRef, checkValue, parseStepAction, EVENT_FIELDS,
} from '../public/js/metamodel.js';
import { defaultObject } from '../public/js/shared.js';
import { hash32, mulberry32 } from '../public/js/prng.js';
import { simulatedDevice, simulatedLocomotion, kindLabel } from '../public/js/system.js';

export const AGENT_LIMITS = {
  agents: 20,            // agents vivants en même temps
  decideMs: 250,         // un agent décide au plus 4 fois par seconde
  perTick: 6,            // décisions par tick (à tour de rôle) : borne le NOMBRE de calculs
  budgetMs: 8,           // … et le temps de calcul des décisions d'un tick (mesuré avec `clock`) ; Infinity = désactivé (tests déterministes)
  poseMinMs: 100,        // pose émise au plus à 10 Hz quand l'agent bouge
  idlePoseMs: 1000,      // immobile : une pose par seconde
  eyeY: 1.6,             // hauteur de la tête
  standOff: 1.3,         // distance à laquelle il s'arrête devant un objet
  turnRate: 240,         // degrés par seconde
  perceived: 40,         // objets (et joueurs) retenus par perception
  inbox: 12,             // messages en attente par agent
  trace: 500,            // actions gardées dans la trace (tests, diagnostic)
  think: [350, 1100],    // délai de « réflexion » avant une action (ms), tiré dans la graine
  maxFails: 3,           // une même action ratée 3 fois de suite met sa cible de côté…
  blacklistMs: 20000,    // … pendant 20 s
  exploreTurns: 5,       // quarts de tour sur place avant d'aller voir ailleurs
  planItems: 8,          // éléments de plan exécutés par tick et par agent
  candidateValues: 12,   // valeurs essayées pour une propriété numérique
};

const TAU = Math.PI * 2;
const round2 = (v) => Math.round(v * 100) / 100;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const normYaw = (y) => { let a = y % TAU; if (a > Math.PI) a -= TAU; else if (a <= -Math.PI) a += TAU; return a; };
/** yaw (0 = vers -Z, comme `headInfo` du serveur) d'un vecteur (dx, dz) */
export const yawTo = (dx, dz) => Math.atan2(dx, -dz);

// Empreinte 32 bits d'un texte (FNV-1a) et générateur à graine (mulberry32) : déplacés dans public/js/prng.js (phase 5, partagés avec les
// générateurs d'environnement) ; réexportés ici pour ne rien changer aux importations existantes.
export { hash32, mulberry32 };

/** Quaternion (x, y, z, w) d'une tête qui regarde dans la direction `yaw` (inverse de `headInfo`). */
export const headQuat = (yaw) => [0, Math.sin(-yaw / 2), 0, Math.cos(yaw / 2)];

/* ------------------------------------------------------------------------------------ perception */
/**
 * Ce que voit un observateur placé en `eye` = [x, y, z], tourné vers `yaw`, de perception { radius, fov } : objets et joueurs dans le rayon, dans le
 * champ de vue (angle horizontal), et NON MASQUÉS par un décor bloquant. Résultat trié par distance puis identifiant (déterministe), borné.
 *
 * APPROXIMATION du masquage : le serveur ne connaît pas la géométrie des modèles .glb ; un décor (objet non sélectionnable qui arrête le rayon) est
 * assimilé à une SPHÈRE de diamètre `s` centrée en `p`. Un observateur ou une cible à l'intérieur d'un tel décor (ville creuse…) n'est pas masqué par lui.
 * @returns {{objects:{id:string,d:number,selectable:boolean,label:string}[], users:{id:string,d:number,kind:string,name:string}[]}}
 */
export function perceive(world, { eye, yaw, radius, fov, selfId = null, limit = AGENT_LIMITS.perceived }) {
  const fx = Math.sin(yaw), fz = -Math.cos(yaw);
  const cosHalf = fov >= 360 ? -2 : Math.cos((fov / 2) * Math.PI / 180);
  const blockers = [];
  for (const o of world.objects.values()) if (o.selectable === false && o.blocksRay !== false) blockers.push(o);
  const inView = (px, py, pz) => {
    const dx = px - eye[0], dy = py - eye[1], dz = pz - eye[2];
    const d = Math.hypot(dx, dy, dz);
    if (d > radius) return null;
    const dh = Math.hypot(dx, dz);
    if (dh > 0.05 && (dx * fx + dz * fz) / dh < cosHalf) return null;
    return d;
  };
  const hidden = (to, targetId) => {
    for (const b of blockers) {
      if (b.id === targetId) continue;
      const r = (b.s ?? 1) * 0.5;
      const c = b.p;
      if (Math.hypot(eye[0] - c[0], eye[1] - c[1], eye[2] - c[2]) < r || Math.hypot(to[0] - c[0], to[1] - c[1], to[2] - c[2]) < r) continue;   // à l'intérieur : ne masque pas
      const vx = to[0] - eye[0], vy = to[1] - eye[1], vz = to[2] - eye[2];
      const len2 = vx * vx + vy * vy + vz * vz;
      if (len2 < 1e-9) continue;
      const t = Math.max(0, Math.min(1, ((c[0] - eye[0]) * vx + (c[1] - eye[1]) * vy + (c[2] - eye[2]) * vz) / len2));
      if (Math.hypot(eye[0] + vx * t - c[0], eye[1] + vy * t - c[1], eye[2] + vz * t - c[2]) < r) return true;
    }
    return false;
  };
  const objects = [];
  for (const o of world.objects.values()) {
    if (o.selectable === false) continue;   // le décor se contourne, il ne se « perçoit » pas comme une cible
    const d = inView(o.p[0], o.p[1], o.p[2]);
    if (d === null || hidden(o.p, o.id)) continue;
    objects.push({ id: o.id, d: round2(d), selectable: true, label: o.label });
  }
  const users = [];
  for (const u of world.users.values()) {
    if (u.id === selfId || !u.pose?.h) continue;
    const h = u.pose.h;
    const d = inView(h[0], h[1], h[2]);
    if (d === null || hidden([h[0], h[1], h[2]], null)) continue;
    users.push({ id: u.id, d: round2(d), kind: u.actorKind ?? 'human', name: u.name });
  }
  const by = (x, y) => x.d - y.d || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
  return { objects: objects.sort(by).slice(0, limit), users: users.sort(by).slice(0, limit) };
}

/** Valeurs qu'un agent peut essayer pour une propriété (poursuite de but par simulation) : toutes pour bool / enum, un échantillon pour les nombres. */
export function candidateValues(prop, max = AGENT_LIMITS.candidateValues) {
  if (prop.type === 'bool') return [true, false];
  if (prop.type === 'enum') return (prop.values ?? []).slice(0, 20);
  if ((prop.type === 'int' || prop.type === 'float') && Array.isArray(prop.range)) {
    const [lo, hi] = prop.range;
    if (prop.type === 'int') { const n = hi - lo + 1; if (n <= max) return Array.from({ length: n }, (_, i) => lo + i); }
    const out = [];
    for (let i = 0; i < max; i++) { const v = lo + ((hi - lo) * i) / (max - 1); out.push(prop.type === 'int' ? Math.round(v) : round2(v)); }
    return [...new Set(out)];
  }
  return [];
}

/* ------------------------------------------------------------------------------------- moteur */
export class AgentRuntime {
  /**
   * @param {{
   *   world: import('./world.js').World, domain: import('./domain.js').Domain,
   *   views: object,                 un BehaviorEngine (actif ou non) : vues des entités, acteurs et monde pour les expressions
   *   behavior?: object|null,        le BehaviorEngine s'il a des machines actives (machine d'agent, signaux)
   *   activity?: object|null,        l'ActivityEngine s'il y a des procédures
   *   host: { join(user):object|null, act(agent,msg):void, leave(agent):void, send(userId,msg):void, record?(ev):void, log?(level,msg,user):void },
   *   now?: ()=>number,              horloge simulée / réelle (ms), injectable
   *   clock?: ()=>number,            chronomètre du budget de calcul (ms), injectable
   *   limits?: object,
   * }} p
   */
  constructor({ world, domain, views, behavior = null, activity = null, host, now = Date.now, clock = () => performance.now(), limits = {} }) {
    this.world = world; this.domain = domain; this.views = views; this.behavior = behavior; this.activity = activity; this.host = host;
    this.now = now; this.clock = clock;
    this.limits = { ...AGENT_LIMITS, ...limits };
    this.classes = new Map((domain.model?.agents ?? []).map((c) => [c.id, c]));
    this.declared = (domain.scene?.agents ?? []).map((a) => ({ ...a }));
    this.sceneSeed = domain.scene?.seed ?? 0;
    this.agents = new Map();         // identifiant d'acteur → agent
    this.warnings = [];
    this.trace = [];
    this.stats = { ticks: 0, decisions: 0, skipped: 0, acts: 0, denied: 0, maxTickMs: 0, lastTickMs: 0, messages: 0, refused: 0 };
    this.cursor = 0;
    this.counter = 0;
    this.t0 = now();
    this.lastTickAt = null;
    this.goalCache = new Map();
    for (const c of this.classes.values()) {
      if (c.behavior && !behavior?.machines.has(c.behavior)) this.warnings.push(`agent « ${c.id} » : la machine « ${c.behavior} » n’est pas active (status: "active") : l’agent n’aura pas de comportement réactif`);
      if (c.simulates && c.locomotion && simulatedLocomotion(simulatedDevice(c.simulates)?.caps, c.locomotion) !== c.locomotion) this.warnings.push(`agent « ${c.id} » : locomotion « ${c.locomotion} » impossible pour l’appareil qu’il simule (${kindLabel(c.simulates)}) : l’appareil restreint, il se déplacera en « ${simulatedLocomotion(simulatedDevice(c.simulates).caps, c.locomotion)} »`);
      if (c.mode === 'procedure' && !activity) this.warnings.push(`agent « ${c.id} » : mode « procedure » mais le domaine ne déclare aucune procédure`);
    }
    if (behavior) behavior.onChange((changes) => this.onChanges(changes));
  }

  /** Au moins une classe d'agent dans le modèle ? (Sinon le serveur n'instancie même pas le moteur.) */
  get active() { return this.classes.size > 0; }
  get count() { return this.agents.size; }

  /* ----------------------------------------------------------------------------- vie des agents */
  /**
   * Fait entrer un agent dans le monde. @param {{class:string, id?:string, name?:string, seed?:number, role?:string, at?:number[], source?:string}} o
   * @returns {{ok:true, agent:object}|{ok:false, reason:string, detail?:string}}
   */
  spawn(o) {
    const cls = this.classes.get(o?.class);
    if (!cls) return { ok: false, reason: 'unknown-class', detail: `classe d’agent inconnue : « ${String(o?.class).slice(0, 40)} »` };
    if (this.agents.size >= this.limits.agents) return { ok: false, reason: 'too-many', detail: `${this.limits.agents} agents au plus` };
    const defId = typeof o.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(o.id) ? o.id : `a${++this.counter}`;
    const id = `ag-${defId}`;
    if (this.agents.has(id)) return { ok: false, reason: 'already-here', detail: `l’agent « ${defId} » est déjà dans le monde` };
    if (o.role) {
      const def = this.domain.roleDefs?.find((r) => r.id === o.role);
      if (!def) return { ok: false, reason: 'unknown-role', detail: `rôle inconnu : « ${String(o.role).slice(0, 40)} »` };
      if (def.actorKind === 'human') return { ok: false, reason: 'role-for-humans', detail: `le rôle « ${o.role} » est réservé aux humains` };
    }
    let name = (typeof o.name === 'string' && o.name.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20)) || cls.id.slice(0, 20);
    for (let n = 2; [...this.agents.values()].some((x) => x.name === name); n++) name = `${(o.name || cls.id).slice(0, 17)} ${n}`;   // deux agents ne portent pas le même nom
    const seed = Number.isInteger(o.seed) ? o.seed : hash32(`${this.sceneSeed}:${defId}`);
    const rng = mulberry32(seed);
    const now = this.now();
    // lot D : l'appareil que la classe SIMULE (fixé par le modèle, jamais par un client) : lu par les rôles à deviceKinds, les expressions (actor.device, hasCap) et les exigences des procédures ; il RESTREINT ou ADAPTE, il ne donne rien
    const sim = cls.simulates ? simulatedDevice(cls.simulates) : null;
    const sys = sim ? { ...sim, declared: true, simulated: true } : null;
    const conn = { virtual: true, ws: null, ip: 'agent', msgIn: 0, msgOut: 0, isMonitor: false, isAdmin: false, alive: true, user: null, captured: null, onMessage: null };
    const user = {
      id, name, device: 'agent', mode: 'desktop', xr: false, ua: 'agent', system: sys,   // lot A : un agent n’a pas d’appareil (regroupé sous « agent » dans l’analyse) ; lot D : sauf s’il en simule un (simulates)
      rtt: null, fps: null, pose: null, poseDirty: false,
      connectedAt: now, errors: 0, bucket: 30, bucketAt: now, conn, agentId: defId, agentClass: cls.id, extraRoles: o.role ? [o.role] : [],
      ...(sim ? { simulates: sim.kind } : {}),
    };
    conn.user = user;
    const a = {
      id, defId, name, cls, seed, rng, user, conn, role: o.role ?? null, source: o.source ?? 'admin', paused: false,
      mode: cls.mode ?? (this.activity ? 'procedure' : cls.goals.length ? 'goal' : 'wander'),
      pos: { x: 0, z: 0 }, yaw: 0, plan: [], inbox: [], state: 'idle', stepInfo: null, explore: 0, nextDecideAt: now, lastPoseAt: -Infinity, poseDirty: true,
      speed: cls.speed ?? 1.6, locomotion: cls.locomotion ?? 'walk', interaction: {}, turnScale: 1, device: sim, blocked: new Map(), last: { sig: null, n: 0 }, nearest: null, perceivedCount: 0,
      stats: { decisions: 0, acts: 0, denied: 0, messages: 0 }, entity: null, hosted: false, wasIdle: false, goalOf: null,
    };
    // position de départ : celle de la scène, sinon sur un cercle autour du centre (tirée dans la graine : reproductible)
    const R = Math.max(1, this.world.settings.floorRadius - 0.5);
    if (Array.isArray(o.at)) { a.pos.x = o.at[0]; a.pos.z = o.at[1]; }
    else { const ang = rng() * TAU, r = Math.min(R, 3.5 + rng() * 2.5); a.pos.x = round2(Math.sin(ang) * r); a.pos.z = round2(-Math.cos(ang) * r); }
    if (!this.world.inZone(a.pos.x, a.pos.z)) return { ok: false, reason: 'out-of-zone', detail: `départ hors de la zone navigable (rayon ${this.world.settings.floorRadius} m)` };
    a.yaw = normYaw(yawTo(-a.pos.x, -a.pos.z));
    if (sim) {   // lot D : ce que l'appareil simulé change à la façon d'agir (locomotion, vitesse, regard, retour de survol) — jamais un droit
      a.locomotion = simulatedLocomotion(sim.caps, cls.locomotion);
      a.interaction = this.domain.interactionFor?.(sim) ?? {};
      if (typeof a.interaction.speedScale === 'number') a.speed = Math.round(a.speed * a.interaction.speedScale * 1000) / 1000;
      if (typeof a.interaction.lookSpeed === 'number') a.turnScale = a.interaction.lookSpeed;
    }
    conn.onMessage = (m) => this.onDirect(a, m);
    const joined = this.host.join(user);
    if (!joined) return { ok: false, reason: 'refused', detail: 'le monde a refusé l’agent' };
    // la « personne » de l'agent : entité hébergée (machine réactive, expressions : self.p, self.found…)
    a.entity = this.makeEntity(a);
    if (cls.behavior && this.behavior?.machines.has(cls.behavior)) a.hosted = this.behavior.host(a.entity, cls.behavior);
    this.agents.set(id, a);
    this.host.log?.('info', `Agent « ${name} » (${cls.id}, mode ${a.mode}, graine ${seed}${o.role ? `, rôle ${o.role}` : ''})`, user);
    this.sendPose(a, this.now());
    return { ok: true, agent: a };
  }

  makeEntity(a) {
    const cid = a.cls.extends && this.domain.has(a.cls.extends) ? a.cls.extends : null;
    const base = cid ? this.world.domain.newObjectBase(cid, a.id, a.name) : { ...defaultObject(), id: a.id, label: a.name };
    return Object.assign(base, { id: a.id, label: a.name, p: [a.pos.x, this.limits.eyeY, a.pos.z], s: 1, selectable: false, blocksRay: false, morph: false, sel: null, agent: true });
  }

  remove(id) {
    const a = this.agents.get(id) ?? this.byDef(id);
    if (!a) return false;
    this.behavior?.unhost(a.id);
    this.agents.delete(a.id);
    this.host.leave(a);
    return true;
  }

  pause(id, on = true) {
    const a = this.agents.get(id) ?? this.byDef(id);
    if (!a) return false;
    a.paused = !!on;
    if (a.paused) a.plan.length = 0;
    return true;
  }

  byDef(defId) { for (const a of this.agents.values()) if (a.defId === defId) return a; return null; }

  /** Les agents de la scène qui démarrent avec le serveur (`autoStart` ≠ false). @returns {string[]} identifiants démarrés */
  startScene() {
    const out = [];
    for (const d of this.declared) {
      if (d.autoStart === false) continue;
      const r = this.spawn({ class: d.class, id: d.id, name: d.name, seed: d.seed, role: d.role, at: d.at, source: 'scene' });
      if (r.ok) out.push(r.agent.id); else this.warnings.push(`agent « ${d.id} » : ${r.detail ?? r.reason}`);
    }
    return out;
  }

  /** Démarre un agent DÉCLARÉ par la scène (autoStart: false) ou en ajoute un nouveau. */
  start(defId) {
    const d = this.declared.find((x) => x.id === defId);
    if (!d) return { ok: false, reason: 'unknown-agent', detail: `aucun agent « ${String(defId).slice(0, 40)} » dans la scène` };
    return this.spawn({ class: d.class, id: d.id, name: d.name, seed: d.seed, role: d.role, at: d.at, source: 'scene' });
  }

  /* ------------------------------------------------------------------------------------ outils */
  actorRef(a) { return { kind: 'agent', id: a.id }; }
  held(a) { return [...this.world.objects.values()].filter((o) => o.sel === a.id); }
  think(a) { const [lo, hi] = this.limits.think; return Math.round(lo + a.rng() * (hi - lo)); }

  /** Envoie un message du protocole « comme un client » (host.act) et rend les messages directs que le serveur a adressés à l'agent (deny…). */
  act(a, msg) {
    a.conn.captured = [];
    a.conn.msgIn++;
    try { this.host.act(a, msg); } finally { /* le tampon est lu ci-dessous */ }
    const out = a.conn.captured;
    a.conn.captured = null;
    return out;
  }

  onDirect(a, m) {
    if (a.conn.captured) a.conn.captured.push(m);
    if (m?.t === 'step') a.stepInfo = { procedure: m.procedure, step: m.step, status: m.status };
    else if (m?.t === 'deny') a.stats.denied++;
  }

  record(a, what) {
    const ms = this.now() - this.t0;
    this.trace.push({ ms, agent: a.id, ...what });
    if (this.trace.length > this.limits.trace) this.trace.shift();
  }

  /** Point où s'arrêter devant (tx, tz) ; null si l'agent est déjà assez près. Ramené dans la zone navigable. */
  standPoint(a, tx, tz) {
    let dx = a.pos.x - tx, dz = a.pos.z - tz, d = Math.hypot(dx, dz);
    if (d < 1e-3) { dx = 0; dz = 1; d = 1; }
    if (d <= this.limits.standOff + 0.25) return null;
    let x = tx + (dx / d) * this.limits.standOff, z = tz + (dz / d) * this.limits.standOff;
    const R = this.world.settings.floorRadius - 0.3, r = Math.hypot(x, z);
    if (r > R) { x *= R / r; z *= R / r; }
    return { x: round2(x), z: round2(z) };
  }

  /** Éléments de plan pour se rendre devant (tx, tz) puis le regarder. */
  approach(a, tx, tz) {
    const items = [];
    const p = this.standPoint(a, tx, tz);
    if (p) items.push({ op: 'goto', x: p.x, z: p.z });
    items.push({ op: 'face', x: tx, z: tz });
    return items;
  }

  positionOf(id) {
    const o = this.world.objects.get(id);
    if (o) return { x: o.p[0], z: o.p[2], y: o.p[1], kind: 'object', selectable: o.selectable !== false };
    const u = this.world.users.get(id);
    if (u?.pose?.h) return { x: u.pose.h[0], z: u.pose.h[2], y: u.pose.h[1], kind: 'user', selectable: false };
    return null;
  }

  perceiveFor(a) {
    const p = perceive(this.world, { eye: [a.pos.x, this.limits.eyeY, a.pos.z], yaw: a.yaw, radius: a.cls.perception.radius, fov: a.cls.perception.fov, selfId: a.id, limit: this.limits.perceived });
    a.perceivedCount = p.objects.length + p.users.length;
    return p;
  }

  /* ------------------------------------------------------------------------------- le tick */
  /**
   * À appeler souvent (≈ 10 Hz) : fait avancer les plans (marche, rotation, actions), émet les poses, puis laisse décider les agents au repos — au plus
   * `perTick` par tick, à tour de rôle, et dans la limite de `budgetMs` (les autres attendent le tick suivant : `stats.skipped`).
   */
  tick(now = this.now()) {
    const t0 = this.clock();
    const dt = this.lastTickAt === null ? 0 : Math.min(1, Math.max(0, (now - this.lastTickAt) / 1000));
    this.lastTickAt = now;
    this.stats.ticks++;
    const list = [...this.agents.values()];
    const n = list.length;
    let decided = 0;
    for (let k = 0; k < n; k++) {
      const a = list[(this.cursor + k) % n];
      if (a.paused || !this.agents.has(a.id)) continue;
      try {
        this.processInbox(a, now);
        this.advance(a, now, dt);
        this.keepInZone(a);
        this.sendPose(a, now);
        if (a.plan.length || now < a.nextDecideAt) continue;
        if (decided >= this.limits.perTick || this.clock() - t0 > this.limits.budgetMs) { this.stats.skipped++; continue; }
        decided++;
        this.decideFor(a, now);
      } catch (err) {
        this.host.log?.('error', `agent « ${a.name} » : ${err?.stack ?? err}`, a.user);
        a.plan.length = 0; a.nextDecideAt = now + 1000;
      }
    }
    if (n) this.cursor = (this.cursor + 1) % n;
    const ms = this.clock() - t0;
    this.stats.lastTickMs = Math.round(ms * 100) / 100;
    this.stats.maxTickMs = Math.max(this.stats.maxTickMs, this.stats.lastTickMs);
    return { decided, agents: n };
  }

  decideFor(a, now) {
    this.stats.decisions++; a.stats.decisions++;
    this.behavior?.sync();
    a.target = null;
    const plan = this.decide(a, now);
    a.nextDecideAt = now + this.limits.decideMs;
    if (a.plan.length) { a.wasIdle = false; return; }   // la machine de l'agent (intention agentGoto…) a déjà décidé pendant la perception : elle prime
    if (plan?.length) { a.plan = plan; a.state = plan.some((i) => i.op === 'goto') ? 'moving' : 'working'; a.wasIdle = false; }
    else {
      if (a.state !== 'idle' && a.state !== 'blocked') { a.state = 'idle'; }
      if (!a.wasIdle) { a.wasIdle = true; this.signal(a, 'idle', { mode: a.mode }); }
    }
  }

  decide(a, now) {
    if (a.hosted && (a.mode === 'idle' || a.mode === 'wander')) this.noteNearest(a, this.perceiveFor(a));   // une machine réactive doit pouvoir « voir » même au repos (signal percept)
    switch (a.mode) {
      case 'procedure': return this.decideProcedure(a, now);
      case 'goal': return this.decideGoal(a, now);
      case 'wander': return this.wanderPlan(a, 2, 7);
      default: return null;
    }
  }

  /* ------------------------------------------------------------- exécution des plans */
  advance(a, now, dt) {
    for (let guard = 0; guard < this.limits.planItems && a.plan.length; guard++) {
      const it = a.plan[0];
      if (it.op === 'wait') {
        if (it.until === undefined) it.until = now + it.ms;
        if (now < it.until) return;
        a.plan.shift();
      } else if (it.op === 'turn' || it.op === 'face') {
        const target = it.op === 'turn' ? normYaw(it.yaw) : yawTo(it.x - a.pos.x, it.z - a.pos.z);
        const diff = normYaw(target - a.yaw);
        const step = (this.limits.turnRate * a.turnScale * Math.PI / 180) * dt;
        if (a.locomotion === 'teleport' || Math.abs(diff) <= step) { a.yaw = normYaw(target); a.poseDirty = true; a.plan.shift(); }
        else { a.yaw = normYaw(a.yaw + Math.sign(diff) * step); a.poseDirty = true; return; }
      } else if (it.op === 'goto') {
        if (!this.world.inZone(it.x, it.z)) { this.record(a, { a: 'refused', why: 'out-of-zone' }); a.plan.length = 0; return; }
        if (a.locomotion === 'teleport') {
          if (it.until === undefined) { it.until = now; this.teleport(a, it.x, it.z); }
          a.plan.shift(); continue;
        }
        if (it.recorded === undefined) { it.recorded = true; this.record(a, { a: 'goto', x: it.x, z: it.z }); }
        const dx = it.x - a.pos.x, dz = it.z - a.pos.z, d = Math.hypot(dx, dz), step = a.speed * dt;
        if (d <= Math.max(step, 0.02)) { a.pos.x = it.x; a.pos.z = it.z; this.syncEntity(a); a.poseDirty = true; a.plan.shift(); continue; }
        a.pos.x += (dx / d) * step; a.pos.z += (dz / d) * step;
        a.yaw = yawTo(dx, dz);
        this.syncEntity(a); a.poseDirty = true;
        return;
      } else if (it.op === 'act') {
        a.plan.shift();
        this.doAct(a, it, now);
      } else if (it.op === 'call') {
        a.plan.shift();
        it.fn();
      } else a.plan.shift();
    }
    if (!a.plan.length && a.pendingArrived) { a.pendingArrived = false; this.signal(a, 'arrived', { x: round2(a.pos.x), z: round2(a.pos.z) }); }
  }

  teleport(a, x, z) {
    a.pos.x = x; a.pos.z = z; this.syncEntity(a); a.poseDirty = true;
    this.record(a, { a: 'teleport', x, z });
    this.act(a, { t: 'log', level: 'info', cat: 'locomotion', msg: 'téléportation (agent)', data: JSON.stringify({ x, z, via: 'agent' }) });
    this.sendPose(a, this.now(), true);
  }

  syncEntity(a) { if (a.entity) { a.entity.p[0] = a.pos.x; a.entity.p[2] = a.pos.z; } }

  keepInZone(a) {
    if (this.world.inZone(a.pos.x, a.pos.z)) return;
    const R = this.world.settings.floorRadius - 0.3, r = Math.hypot(a.pos.x, a.pos.z);
    a.pos.x = round2((a.pos.x * R) / r); a.pos.z = round2((a.pos.z * R) / r); this.syncEntity(a); a.poseDirty = true;
  }

  sendPose(a, now, force = false) {
    const moving = a.poseDirty;
    if (!force && now - a.lastPoseAt < (moving ? this.limits.poseMinMs : this.limits.idlePoseMs)) return;
    a.lastPoseAt = now; a.poseDirty = false;
    const q = headQuat(a.yaw);
    this.act(a, { t: 'pose', h: [round2(a.pos.x), this.limits.eyeY, round2(a.pos.z), ...q.map((v) => Math.round(v * 1e5) / 1e5)], c: [] });
  }

  /** Une action du plan : un message du protocole. Une action refusée est comptée ; trois fois la même de suite met sa cible de côté. */
  doAct(a, it, now) {
    const sig = `${it.msg.t}|${it.msg.id ?? ''}|${it.msg.key ?? ''}|${JSON.stringify(it.msg.value ?? null)}`;
    const captured = this.act(a, it.msg);
    this.stats.acts++; a.stats.acts++;
    const deny = captured.find((m) => m.t === 'deny') ?? null;
    const byProc = deny?.cause === 'procedure';   // lot M2 : refus d'une procédure IMPOSÉE (n'existe qu'avec enforceSteps)
    if (it.trace !== false) this.record(a, { a: it.msg.t, ...(it.msg.id ? { obj: it.msg.id } : {}), ...(it.msg.key ? { key: it.msg.key, value: it.msg.value } : {}), ...(deny ? { denied: deny.reason } : {}), ...(byProc ? { cause: 'procedure' } : {}) });
    if (deny) this.stats.denied++;
    if (it.msg.t === 'select' || it.msg.t === 'setParam' || it.msg.t === 'deselect') {
      if (a.last.sig === sig) a.last.n++; else a.last = { sig, n: 1 };
      // la même action 3 fois de suite : on lâche cette cible ; refusée par une procédure imposée : dès la première fois (réessayer ne servirait à rien tant que l'étape attendue n'a pas changé)
      if ((a.last.n >= this.limits.maxFails || byProc) && it.msg.id) { a.blocked.set(it.msg.id, now + this.limits.blacklistMs); a.last = { sig: null, n: 0 }; }
      if (byProc) a.plan = a.plan.filter((x) => !(x.op === 'act' && ['select', 'setParam'].includes(x.msg?.t)));   // le reste du plan (prendre, régler) serait refusé aussi : abandonné, l'agent redécide ; lâcher l'objet (deselect) reste tenté
    }
    it.then?.(deny);
  }

  /* --------------------------------------------------------------------- mode « procédure » */
  decideProcedure(a, now) {
    if (!this.activity) return null;
    const steps = this.activity.activeStepsFor(this.actorRef(a));
    if (!steps.length) { a.state = 'idle'; a.stepInfo = null; return null; }
    const free = steps.filter((s) => !a.blocked.has(`${s.run}:${s.step}`) || a.blocked.get(`${s.run}:${s.step}`) <= now);
    const ok = free.filter((s) => s.feasible.ok);
    if (!ok.length) {
      a.state = 'blocked';
      a.stepInfo = { procedure: steps[0].procedure, step: steps[0].step, status: 'blocked', missing: steps[0].feasible.missing.slice(0, 4) };
      return null;
    }
    const chosen = ok.length === 1 ? ok[0] : ok[Math.floor(a.rng() * ok.length)];   // parmi les étapes FAISABLES
    a.stepInfo = { procedure: chosen.procedure, step: chosen.step, status: 'working' };
    const plan = this.planStep(a, chosen, now);
    if (!plan) { a.blocked.set(`${chosen.run}:${chosen.step}`, now + this.limits.blacklistMs); return null; }
    return plan;
  }

  classOk(o, classId) { return !classId || (this.world.classOf(o).chain ?? [o.classId]).includes(classId); }

  /** Plan d'une étape : selon son action observable. @returns {object[]|null} null : rien à faire maintenant (ou rien de possible) */
  planStep(a, s, now) {
    const action = parseStepAction(s.action);
    if (!action) return null;
    const ref = this.actorRef(a);
    const stand = (id) => { const p = this.positionOf(id); return p ? this.approach(a, p.x, p.z) : []; };
    if (action.kind === 'event' && action.event === 'user.select') {
      const perceived = this.perceiveFor(a);
      this.noteNearest(a, perceived);
      const allowed = s.feasible.candidates.length ? new Set(s.feasible.candidates) : null;
      const claimed = new Set([...this.agents.values()].filter((x) => x !== a && x.target).map((x) => x.target));   // les agents se coordonnent : pas la même cible
      let cand = perceived.objects.filter((p) => {
        const o = this.world.objects.get(p.id);
        return o && o.selectable !== false && this.classOk(o, s.on) && o.sel !== a.id && (!allowed || allowed.has(o.id)) && !claimed.has(o.id) && !((a.blocked.get(o.id) ?? 0) > now);
      });
      const free = cand.filter((p) => !this.world.objects.get(p.id).sel);
      if (free.length) cand = free;
      if (!cand.length) return this.explorePlan(a);
      a.explore = 0;
      const pick = cand[Math.floor(a.rng() * Math.min(3, cand.length))];   // l'un des trois plus proches
      a.target = pick.id;
      return [...stand(pick.id), { op: 'wait', ms: this.think(a) }, ...this.selectItems(a, pick.id)];
    }
    if (action.kind === 'event' && action.event === 'user.deselect') {
      const mine = this.held(a).filter((o) => this.classOk(o, s.on) && !((a.blocked.get(o.id) ?? 0) > now));
      if (!mine.length) return null;
      return [{ op: 'wait', ms: this.think(a) }, { op: 'act', msg: { t: 'deselect', id: mine[0].id } }];
    }
    if (action.kind === 'property' || (action.kind === 'event' && action.event === 'user.param')) {
      const name = action.kind === 'property' ? action.name : null;
      if (!name) return null;
      const actor = this.activity.resolve(ref);
      const targets = (s.feasible.candidates.length ? s.feasible.candidates.map((id) => this.world.objects.get(id)).filter(Boolean) : this.held(a)).filter((o) => this.classOk(o, s.on) && !((a.blocked.get(o.id) ?? 0) > now));
      for (const o of targets) {
        if (o.sel !== a.id) continue;   // setParam exige de TENIR l'objet (règle du serveur) : on ne tente pas autre chose
        const prop = this.world.classOf(o).properties.find((p) => p.name === name);
        if (!prop || !this.domain.mayWrite(actor, prop)) continue;
        const cur = this.readValue(o, prop);
        const good = candidateValues(prop, this.limits.candidateValues).filter((v) => JSON.stringify(v) !== JSON.stringify(cur) && checkValue(prop, v).ok
          && this.activity.simulatePost(s.step, ref, o.id, name, v, { procedure: s.procedure }).ok);   // « et si… ? » : les postconditions de l'étape sont-elles vraies ?
        if (!good.length) continue;
        const value = good[Math.floor(a.rng() * good.length)];
        return [{ op: 'wait', ms: this.think(a) }, { op: 'act', msg: { t: 'setParam', id: o.id, key: name, value } }];
      }
      return null;
    }
    return null;
  }

  readValue(o, prop) {
    const v = this.views.viewOf(o);
    return v ? v[prop.name] : undefined;
  }

  selectItems(a, id) {
    if (a.interaction.hoverFeedback === false) return [{ op: 'act', msg: { t: 'select', id } }];   // lot D : l'appareil simulé n'a pas de retour de survol (interaction.byDevice) : l'agent ne pointe pas avant de sélectionner
    return [
      { op: 'act', msg: { t: 'hover', ids: [id] }, trace: false },
      { op: 'wait', ms: 150 },
      { op: 'act', msg: { t: 'select', id } },
      { op: 'act', msg: { t: 'hover', ids: [] }, trace: false },
    ];
  }

  noteNearest(a, perceived) {
    const id = perceived.objects[0]?.id ?? null;
    if (id !== a.nearest) { a.nearest = id; if (id) this.signal(a, 'percept', { entity: id, d: perceived.objects[0].d, seen: perceived.objects.length }); }
  }

  /** Rien de perçu à faire : quarts de tour sur place, puis un déplacement vers un autre endroit (tout est tiré dans la graine). */
  explorePlan(a) {
    if (a.explore < this.limits.exploreTurns) { a.explore++; return [{ op: 'turn', yaw: a.yaw + (TAU / 5) }, { op: 'wait', ms: 300 }]; }
    a.explore = 0;
    return this.wanderPlan(a, 3, 7);
  }

  wanderPlan(a, dmin, dmax) {
    const R = this.world.settings.floorRadius - 0.5;
    let x = 0, z = 0;
    for (let i = 0; i < 4; i++) {
      const ang = a.rng() * TAU, dist = dmin + a.rng() * (dmax - dmin);
      x = round2(a.pos.x + Math.sin(ang) * dist); z = round2(a.pos.z - Math.cos(ang) * dist);
      if (Math.hypot(x, z) <= R) break;
      x = 0; z = 0;
    }
    return [{ op: 'goto', x, z }, { op: 'wait', ms: Math.round(800 + a.rng() * 1500) }];
  }

  /* ------------------------------------------------------------------------ mode « but » */
  compileGoals(a) {
    const key = a.cls.id;
    if (!this.goalCache.has(key)) this.goalCache.set(key, a.cls.goals.map((src) => { const p = parseExpr(src); return { src, ast: p.ok ? p.ast : null }; }));
    return this.goalCache.get(key);
  }

  goalContext(a, o, self) {
    const actor = this.views.actorView(this.actorRef(a));
    const event = Object.create(null);
    for (const f of EVENT_FIELDS) event[f] = null;
    event.kind = 'agent.goal'; event.actor = actor; event.user = actor; event.device = actor?.device ?? null;   // lot B : un agent n'a pas d'appareil (null) tant qu'il n'en simule pas un (étape 4)
    return { self: self ?? this.views.viewOf(o), actor, event, world: this.views.worldView(), holder: this.views.actorViewById(o.sel) };
  }

  goalsHold(a, goals, o, self) {
    const ctx = this.goalContext(a, o, self);
    return goals.every((g) => g.ast && evalExpr(g.ast, ctx, { maxSteps: 500 }).value === true);
  }

  /**
   * Poursuite de but minimale : parmi les objets perçus (de la classe dont l'agent hérite, sinon tous), le plus proche dont les buts ne sont pas tous
   * vrais ; on cherche UNE propriété, modifiable par le rôle de l'agent, et une valeur qui rendent tous les buts vrais (simulation sur une copie de
   * la vue) ; puis on s'en approche, on le sélectionne, on règle la propriété, on le lâche.
   */
  decideGoal(a, now) {
    const goals = this.compileGoals(a);
    if (!goals.length) return null;
    const ref = this.actorRef(a);
    const actor = this.activity?.resolve(ref) ?? { ...ref, roles: this.world.rolesOf(a.user) };
    const perceived = this.perceiveFor(a);
    this.noteNearest(a, perceived);
    const klass = a.cls.extends ?? null;
    for (const p of perceived.objects) {
      const o = this.world.objects.get(p.id);
      if (!o || o.selectable === false || !this.classOk(o, klass) || (a.blocked.get(o.id) ?? 0) > now) continue;
      if (o.sel && o.sel !== a.id) continue;
      if (this.goalsHold(a, goals, o)) continue;
      const fix = this.findFix(a, goals, o, actor);
      if (!fix) { a.blocked.set(o.id, now + this.limits.blacklistMs); continue; }
      a.explore = 0;
      a.goalOf = o.id;
      const items = [];
      if (o.sel !== a.id) items.push(...this.approach(a, o.p[0], o.p[2]), { op: 'wait', ms: this.think(a) }, ...this.selectItems(a, o.id));
      items.push({ op: 'wait', ms: this.think(a) }, { op: 'act', msg: { t: 'setParam', id: o.id, key: fix.prop.name, value: fix.value } }, { op: 'act', msg: { t: 'deselect', id: o.id } });
      return items;
    }
    return this.explorePlan(a);
  }

  findFix(a, goals, o, actor) {
    const props = this.world.classOf(o).properties;
    const view = this.views.viewOf(o);
    for (const prop of props) {
      if (!this.domain.mayWrite(actor, prop)) continue;
      const cur = view[prop.name];
      const good = candidateValues(prop, this.limits.candidateValues).filter((v) => {
        if (JSON.stringify(v) === JSON.stringify(cur) || !checkValue(prop, v).ok) return false;
        const self = Object.create(null);
        for (const k of Object.keys(view)) self[k] = view[k];
        self[prop.name] = v;
        return this.goalsHold(a, goals, o, self);
      });
      if (good.length) return { prop, value: good[Math.floor(a.rng() * good.length)] };
    }
    return null;
  }

  /* ----------------------------------------------------------------- machine à états réactive */
  /** Un signal à la machine de l'agent (si elle existe) : `arrived`, `percept`, `message`, `idle`. */
  signal(a, name, payload) {
    if (!a.hosted || !this.behavior) return;
    const r = this.behavior.dispatch({ kind: 'signal', entity: a.id, name, payload, actor: this.actorRef(a) });
    if (!r.ok && r.reason !== 'unknown-object') this.host.log?.('warn', `signal « ${name} » refusé par la machine de ${a.name} : ${r.reason}${r.detail ? ` (${r.detail})` : ''}`, a.user);
  }

  /** Changements validés d'un dispatch : les demandes « intent » des machines d'agents. */
  onChanges(changes) {
    for (const c of changes) {
      if (c.type !== 'intent') continue;
      const a = this.agents.get(c.entity);
      if (a && !a.paused) this.applyIntent(a, c.intent);
    }
  }

  applyIntent(a, it) {
    const now = this.now();
    switch (it.name) {
      case 'mode': if (AGENT_MODES.includes(it.mode)) { a.mode = it.mode; a.wasIdle = false; a.nextDecideAt = now; if (a.mode === 'idle') a.plan.length = 0; } break;
      case 'goto': {
        const p = it.entity ? this.positionOf(it.entity) : Number.isFinite(it.x) && Number.isFinite(it.z) ? { x: it.x, z: it.z } : null;
        if (!p) return;
        if (!it.entity && !this.world.inZone(p.x, p.z)) { this.record(a, { a: 'refused', why: 'out-of-zone' }); return; }
        a.plan = it.entity ? this.approach(a, p.x, p.z) : [{ op: 'goto', x: round2(p.x), z: round2(p.z) }];
        a.pendingArrived = true; a.state = 'moving';
        break;
      }
      case 'select': {
        const o = it.entity ? this.world.objects.get(it.entity) : null;
        if (!o || o.selectable === false || !this.perceiveFor(a).objects.some((x) => x.id === o.id)) { this.record(a, { a: 'refused', why: 'not-perceived', obj: it.entity }); return; }
        a.plan = [...this.approach(a, o.p[0], o.p[2]), { op: 'wait', ms: this.think(a) }, ...this.selectItems(a, o.id)];
        a.state = 'working';
        break;
      }
      case 'deselect': {
        const id = it.entity ?? this.held(a)[0]?.id;
        if (id) a.plan = [{ op: 'act', msg: { t: 'deselect', id } }];
        break;
      }
      case 'say': if (it.to) this.reply(a, it.to, { state: 'say', reason: String(it.text ?? '').slice(0, 80) }); break;
      default: break;
    }
  }

  /* ---------------------------------------------------------------------- messages (≈ FIPA-ACL) */
  /**
   * Un message `agent` (déjà validé par validateAclMessage) d'un acteur vers un agent. L'EXPÉDITEUR est celui de la connexion : un client ne peut pas
   * se faire passer pour un agent. @param {object} sender un joueur du monde (humain OU agent) @returns {{ok:boolean, reason?:string}}
   */
  deliver(sender, msg) {
    const target = this.agents.get(msg.to) ?? this.byDef(msg.to);
    if (!target) { this.stats.refused++; return { ok: false, reason: 'unknown-agent' }; }
    if (target.id === sender.id) { this.stats.refused++; return { ok: false, reason: 'self' }; }
    if (target.inbox.length >= this.limits.inbox) { this.stats.refused++; return { ok: false, reason: 'busy' }; }
    const from = { kind: sender.actorKind === 'agent' ? 'agent' : 'human', id: sender.id, name: sender.name };
    target.inbox.push({ from, performative: msg.performative, content: msg.content, ...(msg.re ? { re: msg.re } : {}) });
    this.stats.messages++; target.stats.messages++;
    this.host.record?.({ e: 'agent.msg', from: from.id, to: target.id, performative: msg.performative, ...(msg.content.action ? { action: msg.content.action } : msg.content.state ? { state: msg.content.state } : {}) });
    return { ok: true, to: target.id };
  }

  /** Un agent répond ou informe : message `agent` de performative « inform » vers un humain (envoyé) ou un autre agent (boîte de réception). */
  reply(a, toId, content, re) {
    const v = validateAclMessage({ performative: 'inform', to: toId, content, ...(re ? { re } : {}) });
    if (!v.ok) { this.host.log?.('warn', `réponse d’agent invalide (${v.reason}) : ${JSON.stringify(content).slice(0, 80)}`, a.user); return; }
    const other = this.agents.get(toId);
    const envelope = { t: 'agent', performative: 'inform', from: { kind: 'agent', id: a.id, name: a.name }, to: toId, content: v.msg.content, ...(re ? { re } : {}) };
    if (other) { if (other.inbox.length < this.limits.inbox) other.inbox.push({ from: envelope.from, performative: 'inform', content: v.msg.content, ...(re ? { re } : {}) }); }
    else this.host.send(toId, envelope);
    this.host.record?.({ e: 'agent.msg', from: a.id, to: toId, performative: 'inform', state: String(content.state ?? content.property ?? '').slice(0, 40) });
  }

  processInbox(a, now) {
    const m = a.inbox.shift();
    if (!m) return;
    if (!a.cls.languages.includes('fipa-acl')) { this.reply(a, m.from.id, { state: 'refused', reason: 'not-understood' }, m.re); return; }
    const c = m.content;
    if (m.performative === 'inform') { this.signal(a, 'message', { from: m.from.id, performative: 'inform', state: c.state ?? null, property: c.property ?? null, entity: c.entity ?? null, value: c.value ?? null }); return; }
    this.signal(a, 'message', { from: m.from.id, performative: 'request', action: c.action });
    const refuse = (reason) => { this.reply(a, m.from.id, { state: 'refused', reason }, m.re); this.record(a, { a: 'refused', why: reason }); };
    const done = (state, extra = {}) => ({ op: 'call', fn: () => this.reply(a, m.from.id, { state, ...extra }, m.re) });
    if (c.action === 'tell') {
      const what = ACL_TELL.includes(c.what) ? c.what : 'state';
      if (what === 'position') this.reply(a, m.from.id, { state: 'at', x: round2(a.pos.x), z: round2(a.pos.z) }, m.re);
      else if (what === 'step') this.reply(a, m.from.id, { state: a.stepInfo?.status ?? 'idle', ...(a.stepInfo?.step ? { step: a.stepInfo.step } : {}) }, m.re);
      else if (what === 'seen') { const p = this.perceiveFor(a); this.reply(a, m.from.id, { state: 'seen', seen: p.objects.length + p.users.length, ...(p.objects[0] ? { entity: p.objects[0].id } : {}) }, m.re); }
      else this.reply(a, m.from.id, { state: a.paused ? 'paused' : a.plan.length ? 'busy' : 'idle', mode: a.mode }, m.re);
      return;
    }
    if (c.action === 'moveTo') {
      const p = c.entity ? this.positionOf(c.entity) : { x: c.x, z: c.z };
      if (!p) return refuse('unknown-entity');
      if (!c.entity && !this.world.inZone(p.x, p.z)) return refuse('out-of-zone');
      a.plan = [{ op: 'wait', ms: 200 }, ...(c.entity ? this.approach(a, p.x, p.z) : [{ op: 'goto', x: round2(p.x), z: round2(p.z) }]), done('arrived', c.entity ? { entity: c.entity } : {})];
      a.state = 'moving';
      return;
    }
    if (c.action === 'select') {
      const o = this.world.objects.get(c.entity);
      if (!o) return refuse('unknown-entity');
      if (o.selectable === false) return refuse('not-selectable');
      if (!this.perceiveFor(a).objects.some((x) => x.id === o.id) && o.sel !== a.id) return refuse('not-perceived');
      a.plan = [{ op: 'wait', ms: 200 }, ...this.approach(a, o.p[0], o.p[2]), ...(o.sel === a.id ? [] : this.selectItems(a, o.id).map((it) => (it.msg?.t === 'select' ? { ...it, then: (deny) => this.reply(a, m.from.id, deny ? { state: 'refused', reason: String(deny.reason).slice(0, 40), entity: o.id } : { state: 'selected', entity: o.id }, m.re) } : it))), ...(o.sel === a.id ? [done('selected', { entity: o.id })] : [])];
      a.state = 'working';
      return;
    }
    if (c.action === 'deselect') {
      const id = c.entity ?? this.held(a)[0]?.id;
      if (!id) return refuse('nothing-held');
      a.plan = [{ op: 'act', msg: { t: 'deselect', id }, then: (deny) => this.reply(a, m.from.id, deny ? { state: 'refused', reason: String(deny.reason).slice(0, 40), entity: id } : { state: 'idle', entity: id }, m.re) }];
    }
  }

  /* ------------------------------------------------------------------------------ vues */
  overview({ light = false } = {}) {
    return {
      ...(light ? {} : { classes: this.classesView(), declared: this.declaredView() }),
      agents: this.agentsView(),
      stats: { ...this.stats },
    };
  }

  classesView() {
    return [...this.classes.values()].map((c) => ({ id: c.id, description: c.description ?? '', mode: c.mode ?? null, ...(c.simulates ? { simulates: c.simulates } : {}), radius: c.perception.radius, fov: c.perception.fov, behavior: c.behavior ?? null, languages: c.languages.slice(), locomotion: c.locomotion ?? 'walk', goals: c.goals.length }));
  }

  declaredView() { return this.declared.map((d) => ({ id: d.id, class: d.class, autoStart: d.autoStart !== false, running: this.agents.has(`ag-${d.id}`) })); }

  agentsView() {
    return [...this.agents.values()].map((a) => ({
      id: a.id, agentId: a.defId, name: a.name, class: a.cls.id, mode: a.mode, ...(a.device ? { simulates: a.device.kind, locomotion: a.locomotion } : {}), state: a.paused ? 'paused' : a.state, paused: a.paused, source: a.source, seed: a.seed, role: a.role,
      pos: [round2(a.pos.x), round2(a.pos.z)], yaw: Math.round((a.yaw * 180) / Math.PI), step: a.stepInfo ? `${a.stepInfo.step ?? ''}${a.stepInfo.status ? ` (${a.stepInfo.status})` : ''}`.trim() : null,
      machine: a.hosted ? (this.behavior?.stateOf(a.id)?.state ?? null) : null, perceived: a.perceivedCount, plan: a.plan.length, inbox: a.inbox.length, stats: { ...a.stats },
    }));
  }
}
