// ActivityEngine (phase 3) : exécute les PROCÉDURES du modèle (M1, `organisation.procedures`) et les JOURNALISE pour l'analyse.
// Voir docs/06-metamodele-mascaret.md § 3.2 et § 5, et docs/10-activites-et-procedures.md.
//
// Une procédure (HAVE) est un graphe d'ÉTAPES. Une étape dit QUI (`role`), FAIT QUOI (`action` : un événement du protocole, ou le changement
// d'une propriété, sur une entité de la classe `on`), à quelles CONDITIONS (`pre`, `post`, expressions de public/js/expr.js) et ce qui vient
// ensuite (`next`). Par défaut le moteur n'EMPÊCHE rien : il OBSERVE (les actions hors procédure restent possibles, elles sont comptées comme des détours).
// Lot M2 : une procédure qui déclare `enforceSteps: true` est IMPOSÉE : pendant une de ses exécutions, `permits(ev)` refuse AVANT qu'elle soit appliquée
// une sélection, une désélection ou un réglage d'un participant qu'aucune étape active n'attend (docs/10 § 11).
//
// MODÈLE D'EXÉCUTION — une exécution (« run ») :
//   - `individual` (défaut) : une exécution PAR PARTICIPANT, indépendantes ; c'est ce qui permet de MESURER chaque personne sur la même tâche ;
//   - `shared` : une seule exécution collective ; toute personne qui tient le rôle d'une étape peut la faire ; elle accueille les arrivants.
//   Une exécution démarre avec l'étape d'entrée (`entry`, sinon la première) : l'étape est alors ACTIVE. Quand l'acteur fait l'action attendue
//   sur une entité de la bonne classe ET que la postcondition est vraie après l'action, l'étape est TERMINÉE et les étapes de `next` deviennent
//   actives. Sans `next`, l'exécution se termine en SUCCÈS ; elle peut aussi se terminer par `stopped` (arrêt demandé), `abandoned` (le dernier
//   acteur part) ou `timeout` (`timeLimitSec`). Les postconditions de la procédure, vérifiées après chaque étape, terminent aussi en succès.
//   L'état d'exécution n'est PAS persisté (décision n° 5) : un redémarrage du serveur repart de zéro ; seuls les enregistrements gardent les résultats.
//
// ACTEURS : un acteur est un ActorRef { kind: 'human' | 'agent', id } partout ; un agent est traité comme un humain (mêmes événements,
// mêmes journaux, `actor.kind` conservé). Les RÔLES d'un acteur sont ceux de sa session (World.actorOf) PLUS ceux de `scene.assignments`.
//
// FAISABILITÉ : `feasible(étape, acteur)` → { ok, missing[] } : lisible par les humains (panneau « Tâche en cours ») et par les agents.
//
// Ce module ne connaît ni le réseau ni les fichiers : il lit le monde (World + vues du BehaviorEngine) et ÉMET des enregistrements et des
// messages par `onEmit` ; index.js les envoie. Il n'évalue les expressions que par expr.js (sans eval, à budget).
import { evalExpr, parseExpr, formatError } from '../public/js/expr.js';
import { isActorRef, parseStepAction, stepNeeds, deviceFitness } from '../public/js/metamodel.js';
import { deviceOf, hasDevice, kindLabel } from '../public/js/system.js';

export const ACTIVITY_LIMITS = {
  runs: 300,            // exécutions en cours
  finished: 100,        // exécutions terminées gardées en mémoire (vue de monitoring)
  doneSteps: 200,       // étapes terminées retenues par exécution (vue de monitoring)
  actors: 100,          // acteurs d'une exécution partagée
  candidates: 200,      // entités examinées pour une précondition
  exprSteps: 500,       // budget d'une expression
  blockedAfterSec: 30,  // une étape active, jamais faisable, est déclarée « bloquée » après ce délai
  diagnostics: 50,
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const refOf = (a) => ({ kind: a.kind, id: a.id });

export class ActivityEngine {
  /**
   * @param {{
   *   domain: import('./domain.js').Domain,
   *   world: import('./world.js').World,
   *   views: { viewOf:Function, actorView:Function, worldView:Function, sync:Function },   un BehaviorEngine (actif ou non) : les vues lisibles par les expressions
   *   now?: ()=>number,                                    horloge en ms (injectable)
   *   listActors?: ()=>object[],                           acteurs présents (joueurs, agents, interfaces) : ActorRef avec `roles`
   *   limits?: object,
   * }} p
   */
  constructor({ domain, world, views, now = Date.now, listActors = null, limits = {} }) {
    this.domain = domain;
    this.world = world;
    this.views = views;
    this.now = now;
    this.limits = { ...ACTIVITY_LIMITS, ...limits };
    this.listActorsFn = listActors;
    this.procs = new Map();
    this.warnings = [];
    this.runs = new Map();            // exécutions EN COURS : id → run
    this.finished = [];               // dernières exécutions terminées (résumés)
    this.seq = 0;
    this.listeners = [];
    this.diagnostics = [];
    this.agents = new Map();          // acteurs enregistrés par un moteur d'agents (phase 4) : id → ActorRef
    this.assignments = (domain.scene?.assignments ?? []).map((a) => ({ role: a.role, who: String(a.who) }));
    this.compile();
  }

  /* ------------------------------------------------------------------------------ compilation */
  compile() {
    const org = this.domain.model?.organisation;
    for (const who of this.assignments) if (!ActivityEngine.knownWho(who.who)) this.warnings.push(`scene.assignments : « ${who.who} » n’est pas reconnu (any-player, any-agent, editor, admin, monitor, user:<id>, agent:<id>, name:<pseudo>)`);
    for (const pr of org?.procedures ?? []) {
      if (!pr.steps.length) { this.warnings.push(`procédure « ${pr.id} » : aucune étape, ignorée`); continue; }
      const steps = new Map();
      const compileList = (list) => list.map((src) => { const p = parseExpr(src); return { src, ast: p.ok ? p.ast : null }; });
      for (const st of pr.steps) {
        const action = parseStepAction(st.action);
        if (!action) this.warnings.push(`procédure « ${pr.id} », étape « ${st.id} » : l’action « ${st.action} » n’est pas observable (attendu : user.select, user.deselect, user.param, user.leave, user.enter, setProperty:<propriété>) ; l’étape ne se terminera jamais`);
        steps.set(st.id, { id: st.id, role: st.role, on: st.on ?? null, action, actionText: st.action, description: st.description ?? '', next: st.next.slice(), pre: compileList(st.pre), post: compileList(st.post), preText: st.preText ?? [], needs: stepNeeds(pr, st) });   // lot D : `needs` = exigences d'appareil (procédure ET étape), [] sans exigence
      }
      const entry = pr.entry ?? pr.steps[0].id;
      this.procs.set(pr.id, {
        id: pr.id, description: pr.description ?? '', mode: pr.mode ?? 'individual', autoStart: !!pr.autoStart,
        timeLimitMs: pr.timeLimitSec ? pr.timeLimitSec * 1000 : null, entry, order: pr.steps.map((s) => s.id), steps,
        pre: compileList(pr.preconditions), post: compileList(pr.postconditions),
        hasDeviceNeeds: [...steps.values()].some((s) => s.needs.length > 0),
        enforce: !!pr.enforceSteps, roles: [...new Set(pr.steps.map((s) => s.role))],   // lot M2 : procédure IMPOSÉE ; ses rôles (un acteur qui n'en tient aucun n'est pas concerné)
      });
    }
  }

  /** Au moins une procédure ? (Sinon le serveur n'instancie même pas le moteur.) */
  get active() { return this.procs.size > 0; }

  onEmit(cb) { this.listeners.push(cb); return () => { this.listeners = this.listeners.filter((x) => x !== cb); }; }
  /** `cb({ rec?, msg?, to? })` : `rec` = événement d'enregistrement ; `msg` = message pour les acteurs `to` (identifiants). */
  emit(o) { for (const cb of this.listeners) { try { cb(o); } catch (e) { this.diag('listener', String(e?.stack ?? e)); } } }
  diag(where, msg) { this.diagnostics.push({ ts: this.now(), where, msg }); if (this.diagnostics.length > this.limits.diagnostics) this.diagnostics.shift(); }

  /* ----------------------------------------------------------------------------------- acteurs */
  /** Les formes de `who` d'une affectation (scène M0) que le moteur comprend. */
  static knownWho(w) { return ['any-player', 'any-agent', 'editor', 'admin', 'monitor'].includes(w) || /^(user|agent|name):.+$/.test(w); }

  /** Une affectation `who` s'applique-t-elle à cet acteur ? */
  whoMatches(who, actor) { return this.world.whoMatches(who, actor); }   // la règle vit dans World (aussi utilisée par les droits d'agir, lot 2)

  /** Acteur complet : ses rôles de session (World.actorOf, ou ceux de la référence) + ceux de `scene.assignments`, filtrés par genre (humain / agent). */
  resolve(ref) {
    if (!isActorRef(ref)) return null;
    const u = this.world.users.get(ref.id);
    const known = this.agents.get(ref.id);
    const kind = u ? (u.actorKind ?? 'human') : ref.kind;
    const base = u ? this.world.rolesOf(u) : Array.isArray(ref.roles) ? ref.roles : (known?.roles ?? []);
    const actor = { kind, id: ref.id, roles: [...base] };
    if (u && hasDevice(u)) actor.device = deviceOf(u);   // lot B : appareil DÉCLARÉ du joueur (Role.deviceKinds) ; un agent n'en a pas (rôles tenus comme avant), sauf s'il en SIMULE un (lot D)
    if (!u?.forcedRoles) for (const a of this.assignments) if (!actor.roles.includes(a.role) && this.whoMatches(a.who, actor)) actor.roles.push(a.role);   // lot 3 : rôles forcés d'une session de test = exactement ceux demandés
    actor.roles = this.domain.rolesOf(actor);
    if (u) actor.name = u.name; else if (ref.name || known?.name) actor.name = ref.name ?? known.name;
    if (!u) this.views.rememberActor?.(actor);   // un acteur absent du monde (agent) : les vues d'entités (self.holder…) doivent le reconnaître comme tel
    return actor;
  }

  /** Les acteurs présents (joueurs connectés, agents enregistrés, interfaces) : ActorRef avec `roles` assignés. */
  actors() {
    const raw = this.listActorsFn ? this.listActorsFn() : [...this.world.users.keys()].map((id) => this.world.actorOf(id));
    const seen = new Set(), out = [];
    for (const r of [...raw, ...this.agents.values()]) { const a = this.resolve(r); if (a && !seen.has(a.id)) { seen.add(a.id); out.push(a); } }
    return out;
  }

  /** Un moteur d'agents (phase 4) déclare ses agents : ils participent comme les humains. */
  registerAgent(ref) {
    if (!isActorRef(ref) || ref.kind !== 'agent') return false;
    this.agents.set(ref.id, { kind: 'agent', id: ref.id, name: ref.name, roles: Array.isArray(ref.roles) ? ref.roles.slice(0, 20) : [] });
    return true;
  }
  unregisterAgent(id) { this.agents.delete(id); }

  /* ----------------------------------------------------------------------------------- vues */
  entitiesOf(classId) {
    const out = [];
    for (const o of this.world.objects.values()) {
      if (classId && !(this.domain.classOf(o.classId).chain ?? [o.classId]).includes(classId)) continue;
      out.push(o);
      if (out.length >= this.limits.candidates) break;
    }
    return out;
  }

  eventView(ev, actorView) {
    const e = Object.create(null);
    e.kind = ev.kind; e.user = actorView; e.actor = actorView;
    e.entity = ev.entity ? this.views.viewOf(this.world.objects.get(ev.entity)) : null;
    e.name = null; e.sender = null; e.key = ev.key ?? ev.property ?? null; e.value = ev.value ?? null; e.old = ev.old ?? null; e.property = ev.property ?? ev.key ?? null;
    e.payload = null; e.state = null; e.from = null; e.machine = null; e.elapsed = null;
    e.device = actorView?.device ?? null;   // lot B : l'appareil de l'acteur, lu CÔTÉ SERVEUR (jamais dans une charge utile du client)
    return e;
  }

  /** Contexte d'évaluation { self, actor, event, world, holder } d'une expression de procédure. */
  context(actor, obj, ev = null) {
    const av = this.views.actorView(actor);
    return { self: obj ? this.views.viewOf(obj) : null, actor: av, event: ev ? this.eventView(ev, av) : this.eventView({ kind: 'user.select' }, av), world: this.views.worldView(), holder: obj ? this.views.actorViewById(obj.sel) : null };
  }

  /** Évalue une liste d'expressions : { ok, failed: [{ i, src, why? }] }. Faux, null ou erreur = condition non satisfaite. */
  evalList(list, ctx, where) {
    const failed = [];
    list.forEach((c, i) => {
      if (!c.ast) { failed.push({ i, src: c.src, why: 'expression invalide' }); return; }
      const r = evalExpr(c.ast, ctx, { maxSteps: this.limits.exprSteps });
      if (!r.ok) { failed.push({ i, src: c.src, why: formatError(r.error) }); this.diag(where, `${formatError(r.error)} — « ${c.src} »`); return; }
      if (r.value !== true) failed.push({ i, src: c.src });
    });
    return { ok: failed.length === 0, failed };
  }

  /* ------------------------------------------------------------------------------- faisabilité */
  stepOf(step, procedureId = null) {
    if (isObj(step)) return step;
    const m = /^([A-Za-z][\w-]*)[./]([A-Za-z][\w-]*)$/.exec(String(step));
    const pid = procedureId ?? m?.[1], sid = m ? m[2] : step;
    const proc = this.procs.get(pid);
    const st = proc?.steps.get(sid);
    return st ? { proc, st } : null;
  }

  /**
   * Faisabilité d'une étape pour un acteur, dans le monde ACTUEL : { ok, missing[], details[], candidates[] }.
   *   - le rôle de l'étape est-il tenu ? (sinon « rôle « X » requis ») ;
   *   - les `pre` sont-elles vraies pour AU MOINS une entité de la classe `on` ? (`candidates` : celles pour lesquelles elles le sont ; pour une
   *     étape sans entité visée, `self` est null) ; sinon `missing` donne les conditions qui font défaut pour l'entité la plus proche de les satisfaire.
   * Le texte d'une condition manquante est `preText[i]` (aide lisible) si le modèle en donne une, sinon l'expression.
   * @param {string|object} step  « Procédure.Etape », « Etape » (avec `opts.procedure`) ou l'étape compilée
   * @param {{kind:string,id:string,roles?:string[]}} actorRef
   * @returns {{ok:boolean, missing:string[], details:object[], candidates:string[], all:boolean}}
   */
  feasible(step, actorRef, opts = {}) {
    const found = this.stepOf(step, opts.procedure ?? null);
    const actor = this.resolve(actorRef);
    if (!found || !actor) return { ok: false, missing: [!found ? 'étape inconnue' : 'acteur invalide'], details: [{ kind: 'error' }], candidates: [], all: false };
    this.views.sync();
    return this.feasibleStep(found.st, actor);
  }

  /**
   * Les étapes ACTIVES des exécutions auxquelles un acteur participe, avec leur faisabilité POUR LUI (phase 4 : un agent choisit parmi elles).
   * @returns {{run:string, procedure:string, step:string, role:string, action:string, on:string|null, description:string, feasible:object}[]}
   */
  activeStepsFor(actorRef) {
    const actor = this.resolve(actorRef);
    if (!actor) return [];
    this.views.sync();
    const out = [];
    for (const run of this.runs.values()) {
      if (run.status !== 'running' || !run.actors.has(actor.id)) continue;
      const proc = this.procs.get(run.procedure);
      for (const a of run.active.values()) {
        const st = proc.steps.get(a.step);
        out.push({ run: run.id, procedure: proc.id, step: st.id, role: st.role, action: st.actionText, on: st.on, description: st.description, feasible: this.feasibleStep(st, actor) });
      }
    }
    return out;
  }

  /**
   * « Et si la propriété `property` de l'entité valait `value` ? » : évalue les POSTCONDITIONS d'une étape sur une copie de la vue de l'entité,
   * sans rien modifier (l'évaluation est pure). C'est ainsi qu'un agent trouve la valeur qui accomplit une étape (poursuite de but).
   * @returns {{ok:boolean, failed:string[]}}
   */
  simulatePost(step, actorRef, entityId, property, value, opts = {}) {
    const found = this.stepOf(step, opts.procedure ?? null);
    const actor = this.resolve(actorRef);
    const obj = this.world.objects.get(entityId);
    if (!found || !actor || !obj) return { ok: false, failed: ['étape, acteur ou objet inconnu'] };
    this.views.sync();
    const ev = { kind: 'user.param', entity: entityId, actor: { kind: actor.kind, id: actor.id }, property, key: property, value };
    const ctx = this.context(actor, obj, ev);
    const self = Object.create(null);
    for (const k of Object.keys(ctx.self)) self[k] = ctx.self[k];
    self[property] = value;
    const r = this.evalList(found.st.post, { ...ctx, self }, `simulation ${found.st.id}`);
    return { ok: r.ok, failed: r.failed.map((f) => f.src) };
  }

  /**
   * Faisabilité d'une étape pour un acteur. Lot D : si l'étape (ou sa procédure) EXIGE un appareil (`deviceKinds`, `requiresCaps`), un appareil qui ne convient pas la rend NON
   * FAISABLE pour cet acteur (`ok: false`, détail `kind: 'device'`, texte lisible dans `missing`) — c'est ce que lisent le panneau « Tâche en cours » et les agents. Le moteur
   * N'IMPOSE rien pour autant : si l'acteur fait l'action attendue, l'étape est accomplie et MARQUÉE (`step.end.device.ok = false`). `baseOk` / `baseMissing` : la faisabilité
   * SANS l'appareil (les préconditions et le rôle seuls). Sans exigence d'appareil, le résultat est celui d'avant, sans clé de plus.
   */
  feasibleStep(st, actor) {
    const base = this.feasibleBase(st, actor);
    if (!st.needs.length || base.details.some((d) => d.kind === 'role')) return base;
    const fit = deviceFitness(st.needs, actor.device);
    if (fit.ok) return { ...base, device: fit };
    const text = ActivityEngine.deviceText(fit);
    return { ...base, ok: false, baseOk: base.ok, baseMissing: base.missing, missing: [text, ...base.missing], details: [{ kind: 'device', text, state: fit.state, needs: fit.needs, ...(fit.missing?.length ? { missingCaps: fit.missing } : {}) }, ...base.details], device: fit };
  }

  /** Lot D : le texte lisible d'un appareil qui ne convient pas (jamais le texte d'un client : classes et capacités du vocabulaire fermé). */
  static deviceText(fit) {
    const parts = [];
    if (fit.needs.kinds) parts.push(fit.needs.kinds.length ? `appareil requis : ${fit.needs.kinds.map(kindLabel).join(' ou ')}` : 'appareil requis : aucun ne convient (exigences de la procédure et de l’étape incompatibles)');
    if (fit.needs.caps.length) parts.push(`capacité requise : ${fit.needs.caps.join(' + ')}`);
    const who = fit.state === 'undeclared' ? 'appareil non déclaré' : `appareil de l’acteur : ${kindLabel(fit.kind)}${fit.mode ? ` / ${fit.mode}` : ''}${fit.missing?.length ? `, il manque ${fit.missing.join(' + ')}` : ''}`;
    return `${parts.join(' ; ')} (${who})`;
  }

  /** Lot D : ce que l'enregistrement garde de l'adéquation d'un appareil (classe et mode du vocabulaire fermé, exigences) ; seulement pour une étape qui en exige un. */
  static deviceRecord(fit) {
    return {
      ok: fit.ok, state: fit.state,
      ...(fit.kind ? { kind: fit.kind, ...(fit.mode ? { mode: fit.mode } : {}) } : {}),
      ...(fit.ok ? {} : { needs: { ...(fit.needs.kinds ? { kinds: fit.needs.kinds } : {}), ...(fit.needs.caps.length ? { caps: fit.needs.caps } : {}) }, ...(fit.missing?.length ? { missing: fit.missing } : {}) }),
    };
  }

  feasibleBase(st, actor) {
    const details = [];
    if (!actor.roles.includes(st.role)) details.push({ kind: 'role', role: st.role, text: `rôle « ${st.role} » requis` });
    if (details.length) return { ok: false, missing: details.map((d) => d.text), details, candidates: [], all: false };
    const entities = st.on ? this.entitiesOf(st.on) : [null];
    if (st.on && !entities.length) {
      details.push({ kind: 'entity', on: st.on, text: `aucun objet de classe « ${st.on} »` });
      return { ok: false, missing: details.map((d) => d.text), details, candidates: [], all: false };
    }
    if (!st.pre.length) return { ok: true, missing: [], details: [], candidates: [], all: true };
    const candidates = [];
    let best = null;
    for (const o of entities) {
      const r = this.evalList(st.pre, this.context(actor, o), `pre ${st.id}`);
      if (r.ok) { candidates.push(o?.id ?? null); continue; }
      if (!best || r.failed.length < best.failed.length) best = { failed: r.failed, entity: o?.id ?? null };
    }
    if (candidates.length) return { ok: true, missing: [], details: [], candidates: candidates.filter(Boolean), all: false };
    for (const f of best?.failed ?? []) details.push({ kind: 'pre', index: f.i, expr: f.src, text: st.preText[f.i] || f.src, entity: best.entity, ...(f.why ? { error: f.why } : {}) });
    return { ok: false, missing: details.map((d) => d.text), details, candidates: [], all: false };
  }

  /* ------------------------------------------------------------------- imposition (lot M2) */
  /** Au moins une procédure IMPOSÉE (`enforceSteps`) ? Sinon `permits` ne refuse jamais rien (le serveur ne l'appelle même pas). */
  get enforcing() { for (const p of this.procs.values()) if (p.enforce) return true; return false; }

  /**
   * Lot M2 : l'action `ev` (examinée AVANT d'être appliquée) est-elle permise par les procédures IMPOSÉES ?
   * CONCERNÉ : un acteur qui participe à une exécution EN COURS d'une procédure imposée ET qui tient un rôle de cette procédure ; sinon `null`
   * (non concerné : rien ne change pour lui). PERMISE si UNE étape active d'une de ces exécutions l'attend : même action (`matches`), entité de la
   * classe `on`, rôle de l'étape tenu, préconditions vraies POUR CETTE entité dans le monde actuel, appareil qui convient si l'étape en exige un
   * (lot D). La postcondition n'est pas exigée : une tentative ratée reste une tentative (`step.attempt`), comme dans une procédure observée.
   * Les actions contrôlées sont celles que les étapes savent observer : `user.select`, `user.deselect`, `user.param` (voir ENFORCED_ACTIONS).
   * Ne fait que RETIRER des possibilités : appelée après les droits (allowedActions), elle ne rend jamais permise une action refusée ailleurs.
   * @param {{kind:string, entity?:string, actor:{kind:string,id:string}, property?:string, key?:string}} ev
   * @returns {null | {procedure:string, run:string, steps:string[], step?:string, message:string, device?:object}} null = permise ou non concerné
   */
  permits(ev) {
    if (!isObj(ev) || typeof ev.kind !== 'string' || !isActorRef(ev.actor) || !this.enforcing) return null;
    const runs = [];
    for (const r of this.runs.values()) if (r.status === 'running' && r.actors.has(ev.actor.id) && this.procs.get(r.procedure).enforce) runs.push(r);
    if (!runs.length) return null;
    this.views.sync();
    const actor = this.resolve(ev.actor);
    if (!actor) return null;
    const concerned = runs.filter((r) => this.procs.get(r.procedure).roles.some((x) => actor.roles.includes(x)));
    if (!concerned.length) return null;
    const obj = ev.entity ? this.world.objects.get(ev.entity) ?? null : null;
    let best = null;   // la raison la plus utile : une étape qui attendait bien cette action mais dont une condition manque
    for (const run of concerned) {
      const proc = this.procs.get(run.procedure);
      for (const stepId of proc.order) {
        if (!run.active.has(stepId)) continue;
        const st = proc.steps.get(stepId);
        const why = this.stepRefusal(st, actor, ev, obj);
        if (!why) return null;
        if (why.match && !best) best = { run, proc, st, why };
      }
    }
    const { run, proc } = best ?? { run: concerned[0], proc: this.procs.get(concerned[0].procedure) };
    run.refusals = (run.refusals ?? 0) + 1;
    const steps = proc.order.filter((id) => run.active.has(id));
    const expected = steps.map((id) => { const s = proc.steps.get(id); return `« ${id} » (${s.actionText}${s.on ? ` sur ${s.on}` : ''}${s.role ? `, rôle ${s.role}` : ''})`; });
    const label = this.world.objects.get(ev.entity ?? '')?.label;
    const what = ev.kind === 'user.select' ? 'sélectionner' : ev.kind === 'user.deselect' ? 'désélectionner' : `régler « ${ev.property ?? ev.key ?? '?'} »`;
    const message = `procédure imposée « ${proc.id} » : ${what}${label ? `${ev.kind === 'user.param' ? ' de' : ''} ${label}` : ''} n’est pas permis maintenant ; ${steps.length ? `${steps.length > 1 ? 'étapes attendues' : 'étape attendue'} : ${expected.join(', ')}` : 'aucune étape active'}${best ? ` — l’étape « ${best.st.id} » attend bien cette action, mais : ${best.why.text}` : ''}`;
    return { procedure: proc.id, run: run.id, steps, ...(best ? { step: best.st.id } : {}), message: message.slice(0, 400), ...(best?.why.device ? { device: best.why.device } : {}) };
  }

  /** Lot M2 : pourquoi cette étape active ne permet-elle pas cette action ? null = elle la permet ; `match` = l'étape attend bien cette action (une condition manque). */
  stepRefusal(st, actor, ev, obj) {
    if (!ActivityEngine.matches(st, ev) || !this.classOk(st, ev.entity)) return { match: false };
    if (!actor.roles.includes(st.role)) return { match: true, text: `rôle « ${st.role} » requis` };
    if (st.needs.length) {
      const fit = deviceFitness(st.needs, actor.device);
      if (!fit.ok) return { match: true, text: ActivityEngine.deviceText(fit), device: ActivityEngine.deviceRecord(fit) };   // lot D + M2 : l'appareil inadapté n'est REFUSÉ que dans une procédure imposée
    }
    if (st.pre.length) {
      const r = this.evalList(st.pre, this.context(actor, st.on ? obj : null), `pre ${st.id}`);
      if (!r.ok) return { match: true, text: r.failed.map((f) => st.preText[f.i] || f.src).join(' ; ') };
    }
    return null;
  }

  /* ------------------------------------------------------------------------------- démarrage */
  /**
   * Démarre une procédure. `individual` : une exécution par acteur éligible (celui qui tient le rôle de l'étape d'entrée), sauf si une
   * exécution de cette procédure est déjà en cours pour lui ; `shared` : une exécution (si aucune n'est en cours).
   * @param {string} procedureId
   * @param {{actors?:object[]}} [opts] limiter à ces acteurs (ActorRef) ; par défaut tous les acteurs éligibles présents
   * @returns {{ok:boolean, reason?:string, runs:string[], skipped:{actor:string, reason:string}[], missing?:string[]}}
   */
  start(procedureId, opts = {}) {
    const proc = this.procs.get(procedureId);
    if (!proc) return { ok: false, reason: 'unknown-procedure', runs: [], skipped: [] };
    this.views.sync();
    const entryRole = proc.steps.get(proc.entry).role;
    const pool = (opts.actors ? opts.actors.map((r) => this.resolve(r)).filter(Boolean) : this.actors()).filter((a) => a.roles.includes(entryRole));
    const skipped = [], runs = [];
    if (proc.mode === 'shared') {
      if (this.running(procedureId).length) return { ok: false, reason: 'already-running', runs: [], skipped: [] };
      if (!pool.length) return { ok: false, reason: 'no-actor', runs: [], skipped: [], missing: [`aucun acteur ne tient le rôle « ${entryRole} »`] };
      const pre = this.procedureConditions(proc, 'pre', pool[0]);
      if (!pre.ok) return { ok: false, reason: 'preconditions', runs: [], skipped: [], missing: pre.missing };
      runs.push(this.begin(proc, pool.slice(0, this.limits.actors)).id);
    } else {
      for (const a of pool) {
        if (this.running(procedureId).some((r) => r.actors.has(a.id))) { skipped.push({ actor: a.id, reason: 'already-running' }); continue; }
        const pre = this.procedureConditions(proc, 'pre', a);
        if (!pre.ok) { skipped.push({ actor: a.id, reason: 'preconditions', missing: pre.missing }); continue; }
        if (this.runs.size >= this.limits.runs) { skipped.push({ actor: a.id, reason: 'too-many-runs' }); continue; }
        runs.push(this.begin(proc, [a]).id);
      }
      if (!runs.length && !pool.length) return { ok: false, reason: 'no-actor', runs, skipped, missing: [`aucun acteur ne tient le rôle « ${entryRole} »`] };
    }
    return { ok: runs.length > 0, ...(runs.length ? {} : { reason: skipped[0]?.reason ?? 'nothing-started' }), runs, skipped };
  }

  procedureConditions(proc, which, actor) {
    const list = proc[which];
    if (!list.length) return { ok: true, missing: [] };
    const r = this.evalList(list, this.context(actor, null), `${which} ${proc.id}`);
    return { ok: r.ok, missing: r.failed.map((f) => f.src) };
  }

  running(procedureId = null) { return [...this.runs.values()].filter((r) => !procedureId || r.procedure === procedureId); }

  begin(proc, actors) {
    const t = this.now();
    const run = { id: `run-${++this.seq}`, procedure: proc.id, mode: proc.mode, actors: new Map(actors.map((a) => [a.id, refOf(a)])), startedAt: t, endedAt: null, status: 'running', active: new Map(), done: [], doneCount: 0, detours: 0, attempts: 0, offDevice: 0 };
    this.runs.set(run.id, run);
    this.emit({ rec: { ts: t, e: 'procedure.start', runId: run.id, procedureId: proc.id, mode: proc.mode, actors: [...run.actors.values()], entry: proc.entry } });
    this.activate(run, proc, proc.entry, null);
    return run;
  }

  /** Une étape devient ACTIVE : step.start (enregistré), message `step` aux acteurs concernés. */
  activate(run, proc, stepId, from) {
    const st = proc.steps.get(stepId);
    const t = this.now();
    const actor = run.mode === 'individual' ? [...run.actors.values()][0] : null;
    const f = actor ? this.feasibleStep(st, this.resolve(actor) ?? actor) : this.bestFeasible(st, run);
    const baseOk = f.baseOk ?? f.ok;   // lot D : « prête » = rôle et préconditions ; l'appareil se lit à part (`device`)
    const a = { step: stepId, since: t, readyAt: baseOk ? t : null, snap: f, blockedSent: false, key: JSON.stringify(f.missing), attempts: 0, devKey: f.device ? JSON.stringify(ActivityEngine.deviceRecord(f.device)) : null };
    run.active.set(stepId, a);
    this.emit({ rec: { ts: t, e: 'step.start', runId: run.id, procedureId: proc.id, step: stepId, role: st.role, ...(actor ? { actor } : {}), ...(from ? { from } : {}), pre: { ok: baseOk, missing: f.baseMissing ?? f.missing }, ...(f.device && actor ? { device: ActivityEngine.deviceRecord(f.device) } : {}) } });
    this.send(run, proc, st, 'start', f.missing, { to: this.audience(run, st), index: proc.order.indexOf(stepId) + 1, total: proc.order.length });
  }

  /** Pour une exécution partagée : l'étape est faisable si UN des acteurs de l'exécution peut la faire. */
  bestFeasible(st, run) {
    let best = null;
    for (const ref of run.actors.values()) {
      const f = this.feasibleStep(st, this.resolve(ref) ?? ref);
      if (f.ok) return f;
      if (!best || f.missing.length < best.missing.length) best = f;
    }
    return best ?? { ok: false, missing: [`rôle « ${st.role} » requis`], details: [], candidates: [], all: false };
  }

  /** Les acteurs à prévenir d'une étape : l'exécution individuelle → son acteur ; partagée → ceux qui tiennent le rôle de l'étape. */
  audience(run, st) {
    if (run.mode === 'individual') return [...run.actors.keys()];
    return [...run.actors.values()].filter((r) => this.resolve(r)?.roles.includes(st.role)).map((r) => r.id);
  }

  /** Message `step` aux acteurs (voir docs/10 § 4). `missing` : conditions manquantes (lisibles). */
  send(run, proc, st, status, missing, extra = {}) {
    const { to, ...rest } = extra;
    const actor = run.mode === 'individual' ? [...run.actors.values()][0] : null;
    const msg = { t: 'step', run: run.id, procedure: proc.id, step: st?.id ?? null, role: st?.role ?? null, status, ...(missing?.length ? { missing: missing.slice(0, 8) } : {}), ...(actor ? { actor } : {}), ...rest };
    if (st) { if (st.description) msg.desc = st.description; msg.action = st.actionText; }
    if (proc.description && (status === 'start' || status === 'end')) msg.title = proc.description;
    this.emit({ msg, to: to ?? [...run.actors.keys()] });
  }

  /* ---------------------------------------------------------------------------- événements */
  /**
   * Un acteur a AGI (le serveur a déjà appliqué l'action) : fait avancer les exécutions qu'elle concerne, puis réévalue la faisabilité de
   * toutes les étapes actives (le monde a changé).
   * @param {{kind:string, entity?:string, actor:{kind:string,id:string}, property?:string, key?:string, value?:any, old?:any}} ev
   * @returns {{handled:number}} nombre d'exécutions qui ont traité l'événement (terminé une étape, tentative ou détour)
   */
  notify(ev) {
    if (!isObj(ev) || typeof ev.kind !== 'string' || !isActorRef(ev.actor)) return { handled: 0 };
    this.views.sync();
    const actor = this.resolve(ev.actor);
    let handled = 0;
    if (actor) for (const run of [...this.runs.values()]) {
      if (run.status !== 'running' || !run.actors.has(actor.id)) continue;
      handled += this.handle(run, actor, ev) ? 1 : 0;
    }
    if (handled || !ev.unchanged) this.refresh();   // un réglage sans changement n’a rien changé au monde : pas de réévaluation s’il n’a servi à rien
    return { handled };
  }

  /** L'événement correspond-il à l'action de l'étape ? */
  static matches(st, ev) {
    const a = st.action;
    if (!a) return false;
    if (a.kind === 'event') return ev.kind === a.event;
    return (ev.kind === 'user.param' || ev.kind === 'property.changed') && (ev.property ?? ev.key) === a.name;
  }

  classOk(st, entityId) {
    if (!st.on) return true;
    const o = entityId ? this.world.objects.get(entityId) : null;
    return !!o && (this.domain.classOf(o.classId).chain ?? [o.classId]).includes(st.on);
  }

  handle(run, actor, ev) {
    const proc = this.procs.get(run.procedure);
    const obj = ev.entity ? this.world.objects.get(ev.entity) ?? null : null;
    // 1. une étape ACTIVE correspond-elle ? (dans l'ordre de déclaration du modèle)
    for (const stepId of proc.order) {
      const a = run.active.get(stepId);
      if (!a) continue;
      const st = proc.steps.get(stepId);
      if (!ActivityEngine.matches(st, ev) || !this.classOk(st, ev.entity)) continue;
      if (!actor.roles.includes(st.role)) {
        if (ev.unchanged) return false;   // sans changement et sans le rôle : comme avant, rien (pas de détour)
        this.detour(run, proc, actor, ev, 'role', st.id);   // la bonne action, par quelqu'un qui n'a pas le rôle de l'étape
        return true;
      }
      const post = this.evalList(st.post, this.context(actor, obj, ev), `post ${st.id}`);
      if (!post.ok) {
        a.attempts++; run.attempts++;
        this.emit({ rec: { ts: this.now(), e: 'step.attempt', runId: run.id, procedureId: proc.id, step: st.id, role: st.role, actor: refOf(actor), ...(ev.entity ? { entity: ev.entity } : {}), via: ev.kind, ...(ev.unchanged ? { unchanged: true } : {}), post: { ok: false, missing: post.failed.map((f) => f.src) } } });
        return true;
      }
      this.complete(run, proc, st, a, actor, ev, post);
      return true;
    }
    // 2. aucune étape active : un détour (étape déjà faite, étape pas encore active, action hors modèle)
    //    … sauf pour un réglage ACCEPTÉ MAIS SANS CHANGEMENT (`ev.unchanged`) : il n’a rien fait, il n’est utile que pour accomplir une étape active (ci-dessus)
    if (ev.unchanged) return false;
    let kind = 'off-model', step = null;
    for (const stepId of proc.order) {
      const st = proc.steps.get(stepId);
      if (!ActivityEngine.matches(st, ev) || !this.classOk(st, ev.entity)) continue;
      step = st.id;
      kind = run.done.some((d) => d.step === st.id) || run.doneCount > run.done.length ? 'repeat' : 'out-of-order';
      break;
    }
    this.detour(run, proc, actor, ev, kind, step);
    return true;
  }

  detour(run, proc, actor, ev, kind, step) {
    run.detours++;
    this.emit({ rec: { ts: this.now(), e: 'step.detour', runId: run.id, procedureId: proc.id, kind, ...(step ? { step } : {}), actor: refOf(actor), via: ev.kind, ...(ev.property || ev.key ? { property: ev.property ?? ev.key } : {}), ...(ev.entity ? { entity: ev.entity } : {}) } });
  }

  complete(run, proc, st, a, actor, ev, post) {
    const t = this.now();
    const snap = a.snap;
    const preOk = (snap.baseOk ?? snap.ok) && (snap.all || !ev.entity || !snap.candidates.length || snap.candidates.includes(ev.entity));
    const baseMissing = snap.baseMissing ?? snap.missing;
    const pre = { ok: preOk, ...(preOk ? {} : { missing: baseMissing.length ? baseMissing : ['condition non satisfaite au moment de l’action'] }) };
    // lot D : l'appareil de l'acteur AU MOMENT où il accomplit l'étape (seulement si l'étape en exige un). Le moteur n'impose rien : l'étape est accomplie, et marquée si l'appareil ne convient pas.
    const dev = st.needs.length ? deviceFitness(st.needs, actor.device) : null;
    if (dev && !dev.ok) run.offDevice++;
    run.active.delete(st.id);
    run.doneCount++;
    run.done.push({ step: st.id, role: st.role, actor: refOf(actor), startedAt: a.since, endedAt: t, durationMs: t - a.since, preOk: pre.ok });
    if (run.done.length > this.limits.doneSteps) run.done.shift();
    this.emit({ rec: { ts: t, e: 'step.end', runId: run.id, procedureId: proc.id, step: st.id, role: st.role, actor: refOf(actor), ...(ev.entity ? { entity: ev.entity } : {}), via: ev.kind, ...(ev.unchanged ? { unchanged: true } : {}), pre, post: { ok: true }, ...(dev ? { device: ActivityEngine.deviceRecord(dev) } : {}), durationMs: t - a.since, ...(a.readyAt !== null && a.readyAt !== a.since ? { waitMs: a.readyAt - a.since } : {}), ...(a.attempts ? { attempts: a.attempts } : {}), next: st.next.slice() } });
    this.send(run, proc, st, 'done', [], { to: this.audience(run, st), next: st.next.slice() });
    // la suite : les étapes de `next` deviennent actives ; sans suite, ou si les postconditions de la procédure sont vraies : succès
    const procPost = proc.post.length ? this.evalList(proc.post, this.context(actor, null, ev), `post ${proc.id}`).ok : false;
    if (!st.next.length || procPost) {
      this.finish(run, 'success');
      return;
    }
    for (const n of st.next) if (!run.active.has(n)) this.activate(run, proc, n, st.id);
  }

  /**
   * Termine une exécution. `status` : success | stopped | abandoned | timeout. Les étapes encore actives sont consignées dans `procedure.end`
   * (`pending`) avec leur faisabilité : c'est là qu'on lit les BLOCAGES (précondition jamais satisfaite).
   */
  finish(run, status) {
    if (run.status !== 'running') return;
    const t = this.now();
    const proc = this.procs.get(run.procedure);
    run.status = status; run.endedAt = t;
    const pending = [...run.active.values()].map((a) => { const st = proc.steps.get(a.step); return { step: a.step, role: st.role, ready: a.readyAt !== null, ...(a.readyAt === null ? { missing: a.snap.missing } : {}), sinceMs: t - a.since }; });
    this.emit({ rec: { ts: t, e: 'procedure.end', runId: run.id, procedureId: proc.id, status, actors: [...run.actors.values()], durationMs: t - run.startedAt, steps: run.doneCount, detours: run.detours, ...(run.attempts ? { attempts: run.attempts } : {}), ...(run.offDevice ? { offDevice: run.offDevice } : {}), ...(run.refusals ? { refusals: run.refusals } : {}), ...(pending.length ? { pending } : {}) } });
    this.send(run, proc, null, 'end', [], { result: status, durationMs: t - run.startedAt, steps: run.doneCount });
    run.active.clear();
    this.runs.delete(run.id);
    this.finished.push({ id: run.id, procedure: run.procedure, status, startedAt: run.startedAt, endedAt: t, durationMs: t - run.startedAt, actors: [...run.actors.values()], steps: run.doneCount, detours: run.detours });
    if (this.finished.length > this.limits.finished) this.finished.shift();
  }

  /** Arrêt demandé (administrateur, monitoring) : `procedureId` absent = toutes. @returns {number} exécutions arrêtées */
  stop(procedureId = null, status = 'stopped') {
    let n = 0;
    for (const run of this.running(procedureId)) { this.finish(run, status); n++; }
    return n;
  }

  /* ------------------------------------------------------------------------ temps et monde */
  /** Réévalue la faisabilité des étapes actives : message `update` si les conditions manquantes changent, `step.ready` quand elles deviennent vraies. */
  refresh() {
    if (!this.runs.size) return;
    this.views.sync();
    const t = this.now();
    for (const run of [...this.runs.values()]) {
      const proc = this.procs.get(run.procedure);
      for (const a of run.active.values()) {
        const st = proc.steps.get(a.step);
        const f = run.mode === 'individual' ? this.feasibleStep(st, this.resolve([...run.actors.values()][0]) ?? [...run.actors.values()][0]) : this.bestFeasible(st, run);
        a.snap = f;
        const key = JSON.stringify(f.missing);
        if (f.device) {   // lot D : l'appareil de l'acteur a changé (un ordinateur qui entre en VR) ou l'étape n'est pas à sa portée : enregistré seulement quand l'adéquation CHANGE
          const dk = JSON.stringify(ActivityEngine.deviceRecord(f.device));
          if (dk !== a.devKey) { a.devKey = dk; this.emit({ rec: { ts: t, e: 'step.device', runId: run.id, procedureId: proc.id, step: st.id, ...(run.mode === 'individual' ? { actor: [...run.actors.values()][0] } : {}), device: ActivityEngine.deviceRecord(f.device) } }); }
        }
        if ((f.baseOk ?? f.ok) && a.readyAt === null) {
          a.readyAt = t;
          this.emit({ rec: { ts: t, e: 'step.ready', runId: run.id, procedureId: proc.id, step: st.id, waitMs: t - a.since } });
        }
        if (key !== a.key) { a.key = key; this.send(run, proc, st, 'update', f.missing, { to: this.audience(run, st) }); }
      }
    }
  }

  /** À appeler régulièrement (≈ 1 s) : délai limite des procédures, étapes bloquées, et réévaluation (les changements de monde non notifiés). */
  tick() {
    if (!this.runs.size) return;
    const t = this.now();
    for (const run of [...this.runs.values()]) {
      const proc = this.procs.get(run.procedure);
      if (proc.timeLimitMs && t - run.startedAt >= proc.timeLimitMs) { this.finish(run, 'timeout'); continue; }
    }
    this.refresh();
    for (const run of this.runs.values()) {
      const proc = this.procs.get(run.procedure);
      for (const a of run.active.values()) {
        if (a.readyAt !== null || a.blockedSent || t - a.since < this.limits.blockedAfterSec * 1000) continue;
        a.blockedSent = true;
        const st = proc.steps.get(a.step);
        this.emit({ rec: { ts: t, e: 'step.blocked', runId: run.id, procedureId: proc.id, step: st.id, role: st.role, missing: a.snap.missing, sinceMs: t - a.since } });
        this.send(run, proc, st, 'blocked', a.snap.missing, { to: this.audience(run, st) });
      }
    }
  }

  /* ----------------------------------------------------------------- arrivées et départs */
  /** Un acteur arrive (joueur connecté, agent) : démarrage automatique (`autoStart`) ; une exécution partagée l'accueille. */
  actorJoined(ref) {
    const actor = this.resolve(ref);
    if (!actor) return [];
    this.views.sync();
    const started = [];
    for (const proc of this.procs.values()) {
      if (proc.mode === 'shared') {
        const run = this.running(proc.id)[0];
        if (run) {
          if (!run.actors.has(actor.id) && run.actors.size < this.limits.actors && proc.order.some((id) => actor.roles.includes(proc.steps.get(id).role))) {
            run.actors.set(actor.id, refOf(actor));
            for (const a of run.active.values()) this.send(run, proc, proc.steps.get(a.step), 'start', a.snap.missing, { to: [actor.id] });
          }
          continue;
        }
      }
      if (!proc.autoStart) continue;
      if (!actor.roles.includes(proc.steps.get(proc.entry).role)) continue;
      const r = this.start(proc.id, { actors: [actor] });
      started.push(...r.runs);
    }
    return started;
  }

  /** Un acteur part : ses exécutions individuelles sont ABANDONNÉES ; une exécution partagée perd un acteur (abandonnée s'il n'en reste aucun). */
  actorLeft(ref) {
    if (!isActorRef(ref)) return;
    for (const run of [...this.runs.values()]) {
      if (!run.actors.has(ref.id)) continue;
      if (run.actors.size > 1) { run.actors.delete(ref.id); continue; }
      this.finish(run, 'abandoned');
    }
  }

  /* --------------------------------------------------------------------------- vues */
  nameOf(ref) { return this.world.users.get(ref.id)?.name ?? this.agents.get(ref.id)?.name ?? ref.id; }

  /** Vue d'ensemble pour le monitoring et l'administration. */
  overview() {
    const t = this.now();
    return {
      procedures: [...this.procs.values()].map((p) => ({ id: p.id, description: p.description, mode: p.mode, autoStart: p.autoStart, steps: p.order.length, timeLimitSec: p.timeLimitMs ? p.timeLimitMs / 1000 : null, running: this.running(p.id).length, ...(p.enforce ? { enforceSteps: true } : {}) })),
      runs: [...this.runs.values()].map((r) => {
        const proc = this.procs.get(r.procedure);
        return {
          id: r.id, procedure: r.procedure, mode: r.mode, startedAt: r.startedAt, elapsedMs: t - r.startedAt, steps: r.doneCount, total: proc.order.length, detours: r.detours, attempts: r.attempts,
          actors: [...r.actors.values()].map((a) => ({ ...a, name: this.nameOf(a) })),
          active: [...r.active.values()].map((a) => ({ step: a.step, role: proc.steps.get(a.step).role, sinceMs: t - a.since, ready: a.readyAt !== null, missing: a.snap.missing, blocked: a.blockedSent, ...(a.snap.device && !a.snap.device.ok ? { device: { state: a.snap.device.state, ...(a.snap.device.kind ? { kind: a.snap.device.kind } : {}) } } : {}) })),
          ...(r.offDevice ? { offDevice: r.offDevice } : {}),
          ...(r.refusals ? { refusals: r.refusals } : {}),   // lot M2 : actions refusées par la procédure imposée
        };
      }),
      recent: this.finished.slice(-20).reverse().map((f) => ({ ...f, actors: f.actors.map((a) => ({ ...a, name: this.nameOf(a) })) })),
    };
  }

  /** Les définitions des procédures, compactes : l'enregistrement les embarque pour que l'analyse sache quel est le modèle. */
  definitions() {
    return [...this.procs.values()].map((p) => ({ id: p.id, mode: p.mode, entry: p.entry, ...(p.enforce ? { enforceSteps: true } : {}), steps: p.order.map((id) => { const s = p.steps.get(id); return { id, role: s.role, action: s.actionText, ...(s.on ? { on: s.on } : {}), next: s.next.slice(), ...(s.needs.length ? { needs: s.needs.map((c) => ({ ...(c.kinds.length ? { deviceKinds: [...c.kinds] } : {}), ...(c.caps.length ? { requiresCaps: [...c.caps] } : {}), from: c.from })) } : {}) }; }) }));
  }

  /** Ce qu'un enregistrement qui démarre doit savoir des exécutions déjà en cours (comme les joueurs déjà connectés). */
  recordingSnapshot() {
    const t = this.now(), events = [];
    for (const run of this.runs.values()) {
      const proc = this.procs.get(run.procedure);
      events.push({ ts: t, e: 'procedure.start', runId: run.id, procedureId: proc.id, mode: run.mode, actors: [...run.actors.values()], entry: proc.entry, existing: true, startedAtRun: run.startedAt });
      for (const a of run.active.values()) {
        const actor = run.mode === 'individual' ? [...run.actors.values()][0] : null;
        events.push({ ts: t, e: 'step.start', runId: run.id, procedureId: proc.id, step: a.step, role: proc.steps.get(a.step).role, ...(actor ? { actor } : {}), pre: { ok: a.snap.ok, missing: a.snap.missing }, existing: true });
      }
    }
    return { procedures: this.definitions(), events };
  }
}

