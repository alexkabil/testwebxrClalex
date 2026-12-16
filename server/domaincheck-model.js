// Banc d’essai de domaine (lot 3) — les couches qui parlent de COMPORTEMENT : machines à états, procédures, agents, appareils.
// Voir docs/17-banc-d-essai-metaadmin.md et server/domaincheck.js (le cadre : couches, constats, rapport).
//
// Part statique : analyse de graphes (états inatteignables, puits, transitions jamais déclenchables ou masquées ; étapes inatteignables, boucles sans
// fin ; classes d’agents incohérentes), sans rien exécuter. Seule exception, dans le même processus : la SIMULATION de scénarios d’événements scriptés
// contre le VRAI BehaviorEngine, sur un monde candidat construit à part (World.candidate) avec une horloge factice : rien de vivant n’est touché, tout
// est borné (instances, événements, budgets du moteur lui-même). La part dynamique des procédures, des agents et des appareils (participants simulés
// qui jouent pour de bon sur un serveur éphémère) est dans bench.js.
import { compileMachines, BehaviorEngine } from './behavior.js';
import { DomainError } from './domain.js';
import { World } from './world.js';
import { candidateValues } from './agents.js';
import { mulberry32, hash32 } from '../public/js/prng.js';
import { resolveClass, parseStepAction, setPropValue, getPropValue, checkValue, ROLE, resolvedDevices, unreachableRoles, hasDeviceInteraction, INTERACTION_KEYS_BY_DEVICE, REPRESENTATION_KEYS_BY_DEVICE, stepNeeds, mergeNeeds, deviceFitness, heldFromDevice } from '../public/js/metamodel.js';
import { KINDS as DEVICE_KINDS, capsFor, kindLabel, simulatedDevice, simulatedLocomotion } from '../public/js/system.js';
import { IMPLEMENTED_ACTIONS, ACTIONS_3D } from '../public/js/metamodel.js';
import { LIMITS as WORLD_LIMITS } from '../public/js/shared.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** Les événements que le serveur émet réellement vers les machines (index.js) ; les autres types du vocabulaire sont déclarés mais jamais émis. */
export const SERVER_EVENTS = ['user.select', 'user.deselect', 'user.leave', 'user.param', 'property.changed', 'state.entered', 'signal', 'time'];
/** L’action de joueur qui produit l’événement (sans elle, l’événement n’arrive jamais). */
const EVENT_NEEDS = { 'user.select': 'select', 'user.deselect': 'deselect', 'user.param': 'setParam' };
/** Les signaux que le moteur d’agents envoie à la machine d’un agent (server/agents.js : signal()). */
export const AGENT_SIGNALS = ['idle', 'arrived', 'percept', 'message'];
const HARD_REASONS = new Set(['cascade-limit', 'event-limit', 'budget', 'action-limit', 'action-failed', 'internal-error', 'reentrant', 'invalid-event', 'invalid-actor']);

const playerRoleIds = (obtainable) => obtainable.filter((o) => ![ROLE.ADMIN, ROLE.MONITOR, ROLE.METAADMIN].includes(o.id)).map((o) => o.id);

/* ================================================================================================ ACTIONS 3D (lot M3) */
/** Les classes qu'une machine ACTIVE fait apparaître (spawn). */
function spawnedClasses(model) {
  const out = new Set();
  for (const m of model.machines) if (m.status === 'active') forEachAction(m, (a) => { if (a.kind === 'spawn' && typeof a.class === 'string') out.add(a.class); });
  return out;
}

/**
 * Lot M3 : actions 3D des machines actives (move, spawn, despawn, playClip). Ce que l'on peut savoir SANS exécuter : une coordonnée absolue littérale hors
 * du monde (l'action échouera toujours : erreur) ; des objets créés que rien ne retire (accumulation jusqu'au maximum du monde) ; un spawn sur le temps sans
 * garde ; un clip demandé à une classe qui n'est pas un modèle animé (l'action échouera et annulera tout le dispatch).
 */
function check3d(model, concrete, L) {
  const used = new Map();
  let anyDespawn = false;
  for (const m of model.machines) {
    if (m.status !== 'active') continue;
    const users = concrete.filter((k) => k.machine === m.id);
    const count = {};
    const visit = (a, where, on = null, guarded = false) => {
      if (!ACTIONS_3D[a.kind]) return;
      count[a.kind] = (count[a.kind] ?? 0) + 1;
      if (a.kind === 'despawn') anyDespawn = true;
      if (a.kind === 'move' && a.relative !== true) {
        ['x', 'y', 'z'].forEach((k, i) => {
          const v = a[k];
          if (typeof v !== 'number') return;
          const out = i === 1 ? v < WORLD_LIMITS.yMin || v > WORLD_LIMITS.yMax : Math.abs(v) > WORLD_LIMITS.xz;
          if (out) L.error('move-out-of-world', `machine ${m.id} ${where}`, `move : ${k} = ${v} est hors du monde : l’action échouera toujours (et annulera l’événement entier)`, `bornes : |x|, |z| ≤ ${WORLD_LIMITS.xz}, ${WORLD_LIMITS.yMin} ≤ y ≤ ${WORLD_LIMITS.yMax}`);
        });
      }
      if (a.kind === 'spawn' && on === 'time' && !guarded) L.warn('spawn-on-time', `machine ${m.id} ${where}`, 'spawn à chaque événement « time » sans garde : un objet de plus à chaque pas de la minuterie, jusqu’au maximum du monde', 'ajoutez une garde (ex. event.elapsed >= 10) ou un état qui ne reboucle pas');
      if (a.kind === 'playClip' && a.target === undefined && users.length) {
        const bad = users.filter((k) => k.representation?.kind !== 'model' || k.representation?.category !== 'animated').map((k) => k.id);
        if (bad.length) L.warn('clip-not-animated', `machine ${m.id} ${where}`, `playClip sur self, mais ${bad.join(', ')} n’est pas un modèle animé (representation.kind « model », category « animated ») : l’action échouera et annulera l’événement entier`, 'donnez à la classe un modèle animé, ou visez un autre objet (target)');
      }
    };
    m.states.forEach((s) => { s.onEnter.forEach((a, j) => visit(a, `état « ${s.name} » onEnter[${j}]`)); s.onExit.forEach((a, j) => visit(a, `état « ${s.name} » onExit[${j}]`)); });
    m.transitions.forEach((t, i) => t.effect.forEach((a, j) => visit(a, `transitions[${i}] ${t.from}→${t.to} sur ${t.on} effect[${j}]`, t.on, !!t.guard)));
    if (Object.keys(count).length) used.set(m.id, count);
  }
  if (!used.size) return;
  const spawned = spawnedClasses(model);
  if (spawned.size && !anyDespawn) L.warn('spawn-never-removed', `classes ${[...spawned].join(', ')}`, 'des machines font apparaître ces objets (spawn) mais aucune machine ne retire jamais d’objet (despawn) : ils s’accumulent jusqu’au maximum du monde (200 objets), puis spawn échoue', 'ajoutez un despawn (objet jeté, consommé, expiré…) ou bornez le nombre d’apparitions par une garde');
  L.info('actions-3d', 'machines', `actions 3D (lot M3) : ${[...used].map(([id, c]) => `${id} (${Object.entries(c).map(([k, n]) => `${k} ×${n}`).join(', ')})`).join(' ; ')} — elles modifient la scène pour tous les joueurs ; un échec annule tout l’événement`);
}

/* ================================================================================================ COMPORTEMENTS */
export function checkBehaviors(ctx, L, h) {
  if (!ctx.model) return L.skip('non exécutée : la structure est invalide');
  const model = ctx.model;
  const roles = h.rawRoles(ctx.modelDoc);
  const obtainable = h.obtainableRoles(roles, ctx.sceneDoc);
  const players = playerRoleIds(obtainable);
  const classes = model.classes.map((k) => resolveClass(model, k.id));
  const concrete = classes.filter((k) => !k.abstract);

  // 1) les machines actives doivent compiler (une machine invalide arrête le serveur au chargement)
  try { compileMachines(model, null); } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    for (const er of e.errors) L.error('compile-failed', `${er.path ?? ''}`.trim() || 'machines', er.msg, `une machine active n’accepte que des actions exécutables (${IMPLEMENTED_ACTIONS.join(', ')} ; opaque : une action nommée)`);
  }
  check3d(model, concrete, L);   // lot M3
  for (const w of ctx.structureWarnings ?? []) if (/^machines\[/.test(w.path ?? '')) L.warn('reference', `machines ${w.path}`, w.msg, 'coquille probable : vérifiez le nom cité (aussi signalé par la structure)');

  // 2) qui utilise quelle machine ; quels signaux peut-on envoyer ?
  const sent = new Set();
  let opaqueUsed = false;
  const startTargets = new Set();
  for (const m of model.machines) forEachAction(m, (a) => {
    if (a.kind === 'sendSignal' && typeof a.name === 'string') sent.add(a.name);
    if (a.kind === 'opaque') opaqueUsed = true;
    if (a.kind === 'startMachine' && typeof a.machine === 'string') startTargets.add(a.machine);
  });
  const agentBehaviors = new Set(model.agents.map((a) => a.behavior).filter(Boolean));
  const data = { machines: [] };
  for (const m of model.machines) {
    const where = (extra = '') => `machine ${m.id}${extra}`;
    const usedBy = concrete.filter((k) => k.machine === m.id).map((k) => k.id);
    const abstractUsers = classes.filter((k) => k.abstract && k.machine === m.id).map((k) => k.id);
    const asAgent = agentBehaviors.has(m.id), started = startTargets.has(m.id);
    if (m.status !== 'active') L.info('machine-declared', where(), 'machine seulement décrite (status « declared ») : le serveur ne l’exécute pas');
    if (!usedBy.length && !asAgent && !started) L.warn('machine-unused', where(), abstractUsers.length ? `aucune classe concrète ne l’utilise (seulement la classe abstraite ${abstractUsers.join(', ')}, sans enfant concret)` : 'aucune classe, aucun agent (behavior) ni startMachine ne l’utilise : elle ne s’exécutera jamais', 'rattachez-la à une classe (champ machine) ou à un agent (behavior), ou retirez-la');
    // graphe
    const names = m.states.map((s) => s.name);
    const next = new Map(names.map((n) => [n, []]));
    for (const t of m.transitions) next.get(t.from)?.push(t.to);
    const reach = new Set([m.initial]);
    for (const stack = [m.initial]; stack.length;) for (const t of next.get(stack.pop()) ?? []) if (!reach.has(t)) { reach.add(t); stack.push(t); }
    const unreachable = names.filter((n) => !reach.has(n));
    for (const n of unreachable) L.warn('state-unreachable', where(` état « ${n} »`), `état inatteignable depuis l’état initial « ${m.initial} » : aucune suite de transitions n’y mène`, 'ajoutez une transition qui y entre, ou retirez l’état');
    const sinks = names.filter((n) => reach.has(n) && names.length > 1 && !m.transitions.some((t) => t.from === n && t.to !== n));
    for (const n of sinks) L.warn('state-sink', where(` état « ${n} »`), 'état sans sortie : une fois dedans, la machine n’en sort plus', 'ajoutez une transition de sortie ; si c’est un état final voulu, ignorez cet avertissement');
    m.transitions.forEach((t, i) => {
      const tw = where(` transitions[${i}] ${t.from}→${t.to} sur ${t.on}`);
      if (!reach.has(t.from)) L.warn('transition-dead', tw, `jamais déclenchable : l’état de départ « ${t.from} » est inatteignable`);
      if (!SERVER_EVENTS.includes(t.on)) L.warn('event-never-emitted', tw, `l’événement « ${t.on} » est déclaré par le vocabulaire mais le serveur ne l’émet jamais : cette transition ne se déclenchera pas`, `événements émis : ${SERVER_EVENTS.join(', ')}`);
      const need = EVENT_NEEDS[t.on];
      if (need && !players.some((id) => h.roleCan(roles, id, need))) L.warn('event-no-actor', tw, `aucun rôle de joueur ne permet « ${need} » : l’événement « ${t.on} » n’arrivera jamais`, `ajoutez « ${need} » à la liste d’un rôle de joueur`);
      if ((t.on === 'user.select' || t.on === 'user.deselect') && usedBy.length && usedBy.every((id) => concrete.find((k) => k.id === id).interaction.selectable === false)) L.warn('event-no-class', tw, `« ${t.on} » ne concerne aucune classe : toutes les classes qui utilisent cette machine sont non sélectionnables (${usedBy.join(', ')})`, 'rendez une classe sélectionnable ou retirez la transition');
      if (t.on === 'signal') {
        const wanted = [...(t.guard ?? '').matchAll(/event\.name\s*=\s*(?:'([^']*)'|"([^"]*)")/g)].map((x) => x[1] ?? x[2]);
        const runtime = asAgent && agentBehaviors.has(m.id) ? AGENT_SIGNALS : [];
        if (wanted.length) { for (const w of wanted) if (!sent.has(w) && !runtime.includes(w)) (opaqueUsed ? L.info : L.warn).call(L, 'signal-never-sent', tw, `attend le signal « ${w} » mais aucune action sendSignal de ce nom n’existe${runtime.length ? ' et le moteur d’agents n’envoie que ' + runtime.join(', ') : ''}${opaqueUsed ? ' (une action opaque peut en envoyer : non vérifiable)' : ''}`, 'ajoutez un sendSignal de ce nom, ou corrigez le nom'); }
        else if (!sent.size && !runtime.length && !opaqueUsed) L.warn('signal-never-sent', tw, 'attend un signal mais aucune machine n’en envoie jamais', 'ajoutez une action sendSignal');
      }
    });
    // transitions masquées : la première transition dont la garde est vraie gagne ; une transition sans garde masque toutes les suivantes
    for (const st of names) for (const on of new Set(m.transitions.filter((t) => t.from === st).map((t) => t.on))) {
      const list = m.transitions.map((t, i) => ({ t, i })).filter((x) => x.t.from === st && x.t.on === on);
      const open = list.findIndex((x) => !x.t.guard);
      if (open >= 0) for (const x of list.slice(open + 1)) L.warn('transition-shadowed', where(` transitions[${x.i}] ${x.t.from}→${x.t.to} sur ${x.t.on}`), `masquée par transitions[${list[open].i}], qui n’a pas de garde et passe avant elle : elle ne s’exécutera jamais`, 'ajoutez une garde à la première, ou réordonnez');
    }
    data.machines.push({ id: m.id, status: m.status, states: names.length, transitions: m.transitions.length, unreachable, sinks, usedBy, asAgent: asAgent || undefined });
  }

  // 3) simulation contre le vrai BehaviorEngine, sur un monde candidat (rien de vivant)
  if (!ctx.domain) { L.info('no-simulation', 'simulation', 'simulation non jouée : le domaine ne s’instancie pas (voir la couche Instanciation)'); }
  else {
    const sims = [];
    try { sims.push(...simulateBehaviors(ctx, L, h)); } catch (e) { L.error('simulation-crashed', 'simulation', `la simulation a échoué de façon inattendue : ${e.message}`, 'signalez ce défaut du banc d’essai'); }
    data.simulation = sims;
  }
  L.data = data;
  const act = data.machines.filter((m) => m.status === 'active').length;
  L.summary = `${plural(model.machines.length, 'machine')} (${act} active(s))${data.simulation ? `, ${plural(data.simulation.reduce((n, s) => n + s.events, 0), 'événement')} simulé(s) contre le BehaviorEngine` : ''}`;
  return L;
}
function forEachAction(machine, fn) {
  for (const s of machine.states) { s.onEnter.forEach(fn); s.onExit.forEach(fn); }
  for (const t of machine.transitions) t.effect.forEach(fn);
}

/* ------------------------------------------------------------------------- simulation d’événements scriptés */
const SIM = { instances: 2, walk: 60, params: 3, values: 3, seed: 7 };
const ACTOR_A = Object.freeze({ kind: 'human', id: 'sim-a', roles: Object.freeze(['Participant']), name: 'Alice (banc)' });
const ACTOR_B = Object.freeze({ kind: 'human', id: 'sim-b', roles: Object.freeze(['Participant']), name: 'Bob (banc)' });

/** Joue, pour chaque machine active, des scénarios scriptés contre un BehaviorEngine neuf sur un monde candidat neuf (horloge factice). @returns {object[]} un résumé par machine */
function simulateBehaviors(ctx, L, h) {
  const { domain } = ctx;
  const out = [];
  const active = domain.model.machines.filter((m) => m.status === 'active');
  const concrete = [...domain.classes.values()].filter((k) => !k.abstract);
  const agentBehaviors = new Set(domain.model.agents.map((a) => a.behavior).filter(Boolean));
  for (const m of active) {
    const usedBy = concrete.filter((k) => k.machine === m.id);
    const seen = new Set();
    const rec = { machine: m.id, targets: [], events: 0, refusals: {}, visited: new Set(), fired: 0, errors: 0 };
    const sentNames = new Set();
    forEachAction(m, (a) => { if (a.kind === 'sendSignal' && typeof a.name === 'string') sentNames.add(a.name); });
    for (const t of m.transitions) if (t.on === 'signal') for (const x of (t.guard ?? '').matchAll(/event\.name\s*=\s*(?:'([^']*)'|"([^"]*)")/g)) sentNames.add(x[1] ?? x[2]);

    // (a) machine de classe : sur au plus SIM.instances instances (sélectionnables d’abord)
    if (usedBy.length) {
      const probe = World.candidate(domain, { checkConstraints: false });   // lot M1 : une scène qui viole une contrainte imposée est signalée par la couche « instanciation »
      const pick = [...probe.objects.values()].filter((o) => usedBy.some((k) => (domain.classOf(o.classId).chain ?? []).includes(k.id) || k.id === o.classId)).sort((a, b) => (b.selectable !== false) - (a.selectable !== false)).slice(0, SIM.instances);
      for (const o of pick) { rec.targets.push(o.id); playClass(domain, m, o.id, sentNames, rec, L, seen); }
      const spawned = usedBy.filter((k) => spawnedClasses(domain.model).has(k.id)).map((k) => k.id);   // lot M3 : ses objets n'apparaissent que par spawn
      if (!pick.length) L.info('sim-no-instance', `machine ${m.id}`, spawned.length ? `aucune instance de ses classes dans la scène : ses objets (${spawned.join(', ')}) n’apparaissent que par spawn ; la machine est jouée sur le serveur éphémère` : 'aucune instance de ses classes dans la scène : la machine n’est pas simulée sur un objet (elle n’est jamais exécutée telle quelle)');
    }
    // (b) machine d’agent : entité hébergée, signaux du moteur d’agents
    if (agentBehaviors.has(m.id)) { rec.targets.push('(agent)'); playAgent(domain, m, rec, L, seen); }
    out.push({ machine: m.id, targets: rec.targets, events: rec.events, fired: rec.fired, visited: [...rec.visited], refusals: rec.refusals, errors: rec.errors });
    const reach = m.states.map((s) => s.name);
    const missed = reach.filter((n) => !rec.visited.has(n));
    if (rec.targets.length && missed.length && rec.errors === 0) L.info('sim-states-not-visited', `machine ${m.id}`, `états non visités par la simulation : ${missed.join(', ')} (la simulation ne joue que sélection, désélection, départ, réglage, signaux et temps)`);
  }
  void h;
  return out;
}

/** Un moteur neuf sur un monde candidat neuf, horloge factice. */
function freshEngine(domain) {
  const clock = { t: 1_000_000 };
  const world = World.candidate(domain, { checkConstraints: false });
  const engine = new BehaviorEngine({ world, domain, now: () => clock.t });
  return { clock, world, engine };
}

function note(rec, L, seen, scenario, res, { expect = null, machine, entity = null }) {
  rec.events++;
  if (res.ok) {
    for (const c of res.changes) if (c.type === 'state') { rec.fired++; rec.visited.add(c.to); }
    return res;
  }
  const key = `${scenario}|${res.reason}`;
  rec.refusals[res.reason] = (rec.refusals[res.reason] ?? 0) + 1;
  if (res.cause === 'constraint') {
    // lot M1 : annulation par une contrainte IMPOSÉE : c'est le comportement voulu du domaine (pas une erreur de la machine) ; signalé une fois par scénario
    if (!seen.has(key)) { seen.add(key); L.info('sim-constraint-refusal', `machine ${machine}${entity ? ` sur ${entity}` : ''} — ${scenario}`, `annulé par la contrainte imposée ${res.constraint} : ${res.detail ?? ''}`.slice(0, 300)); }
    return res;
  }
  if (HARD_REASONS.has(res.reason)) {
    rec.errors++;
    if (!seen.has(key)) { seen.add(key); L.error(`sim-${res.reason}`, `machine ${machine}${entity ? ` sur ${entity}` : ''} — ${scenario}`, `${res.reason}${res.detail ? ` : ${res.detail}` : ''}`, hardAdvice(res.reason)); }
  } else if (expect === 'ok' && !seen.has(key)) {
    seen.add(key);
    L.warn('sim-unexpected-refusal', `machine ${machine}${entity ? ` sur ${entity}` : ''} — ${scenario}`, `refus inattendu (${res.reason}${res.owner ? `, détenu par ${res.owner}` : ''}) alors que ce scénario devait réussir`, 'vérifiez les gardes de la machine pour cet événement dans cet état');
  }
  return res;
}
const hardAdvice = (r) => ({
  'cascade-limit': 'les événements s’enchaînent sans fin (signal → transition → signal…) : cassez la boucle (garde, état intermédiaire)',
  'event-limit': 'trop d’événements pour un seul dispatch : une boucle d’effets probable',
  budget: 'une expression est trop coûteuse : simplifiez-la',
  'action-limit': 'trop d’actions pour un seul événement',
  'action-failed': 'une action échoue (cible absente, valeur invalide, propriété inconnue…) : l’événement est annulé tout entier',
}[r] ?? 'voir le détail de l’erreur');

function playClass(domain, m, entityId, sentNames, rec, L, seen) {
  const { clock, world, engine } = freshEngine(domain);
  const cm = engine.machines.get(m.id);
  const o = world.objects.get(entityId);
  const base = { machine: m.id, entity: entityId };
  const disp = (scenario, ev, expect = null) => note(rec, L, seen, scenario, engine.dispatch(ev), { ...base, expect });
  const sel = (a, scenario, expect) => disp(scenario, { kind: 'user.select', entity: entityId, actor: a }, expect);
  const holder = () => o.sel ?? null;
  const st0 = engine.stateOf(entityId);
  if (st0?.state) rec.visited.add(st0.state);
  const selectable = o.selectable !== false;

  if (cm.states.get(st0?.state)?.on.has('user.select') || [...cm.states.values()].some((s) => s.on.has('user.select'))) {
    if (selectable) {
      sel(ACTOR_A, 'A sélectionne l’objet libre', 'ok');
      sel(ACTOR_A, 'A sélectionne une 2e fois (déjà à lui)');
      sel(ACTOR_B, 'B sélectionne l’objet tenu par A (prise de contrôle ou refus « busy »)');
      disp('B désélectionne', { kind: 'user.deselect', entity: entityId, actor: ACTOR_B });
      const h1 = holder();
      if (h1) disp('le détenteur désélectionne', { kind: 'user.deselect', entity: entityId, actor: h1 === ACTOR_A.id ? ACTOR_A : ACTOR_B }, 'ok');
      sel(ACTOR_A, 'A resélectionne', 'ok');
      disp('B désélectionne un objet qu’il ne tient pas', { kind: 'user.deselect', entity: entityId, actor: ACTOR_B });
      disp('A part (user.leave) en tenant l’objet', { kind: 'user.leave', actor: ACTOR_A }, 'ok');
      if (holder() === ACTOR_A.id && [...cm.states.values()].some((s) => s.on.has('user.leave'))) L.warn('sim-leave-keeps-holder', `machine ${m.id} sur ${entityId}`, 'le départ du joueur qui tient l’objet ne le libère pas (il reste « tenu » par un absent)', 'ajoutez une transition sur « user.leave » qui libère l’objet');
    } else disp('désélection d’un objet non sélectionnable', { kind: 'user.deselect', entity: entityId, actor: ACTOR_A });
  }
  // réglages : chaque propriété de la classe, quelques valeurs ; comme le serveur : écrire dans le monde, puis user.param + property.changed
  const cls = domain.classOf(o.classId);
  let nProps = 0;
  if (selectable) sel(ACTOR_B, 'B sélectionne avant de régler');
  for (const prop of cls.properties) {
    if (nProps >= SIM.params) break;
    const vals = candidateValues(prop, 6).slice(0, SIM.values);
    if (!vals.length) continue;
    nProps++;
    for (const v of vals) {
      const c = checkValue(prop, v);
      if (!c.ok) continue;
      const before = getPropValue(o, prop);
      if (JSON.stringify(before) === JSON.stringify(c.value)) continue;
      setPropValue(o, prop, c.value);
      disp(`réglage ${prop.name} = ${JSON.stringify(c.value)} (user.param)`, { kind: 'user.param', entity: entityId, actor: ACTOR_B, key: prop.name, value: c.value });
      disp(`réglage ${prop.name} = ${JSON.stringify(c.value)} (property.changed)`, { kind: 'property.changed', entity: entityId, actor: ACTOR_B, property: prop.name, value: c.value, old: before });
    }
  }
  for (const name of sentNames) disp(`signal « ${name} »`, { kind: 'signal', entity: entityId, name, payload: null, sender: entityId, actor: ACTOR_A });
  if (engine.usesTime) for (const dt of [1000, 4000, 25000, 90000]) { clock.t += dt; rec.events++; const r = engine.tick(); note(rec, L, seen, `minuterie : +${dt / 1000} s`, r, { ...base, expect: null }); }
  // promenade aléatoire à graine fixe : événements possibles dans l’état courant
  const rng = mulberry32(hash32(`${SIM.seed}:${m.id}:${entityId}`));
  const kinds = ['user.select', 'user.deselect', 'user.leave', 'time', ...(sentNames.size ? ['signal'] : [])];
  const names = [...sentNames];
  for (let i = 0; i < SIM.walk; i++) {
    const kind = kinds[Math.floor(rng() * kinds.length)], a = rng() < 0.5 ? ACTOR_A : ACTOR_B;
    clock.t += Math.floor(rng() * 3000);
    let res;
    if (kind === 'time') res = engine.tick();
    else if (kind === 'user.leave') res = engine.dispatch({ kind, actor: a });
    else if (kind === 'signal') res = engine.dispatch({ kind, entity: entityId, name: names[Math.floor(rng() * names.length)], payload: null, sender: entityId, actor: a });
    else res = engine.dispatch({ kind, entity: entityId, actor: a });
    note(rec, L, seen, `promenade aléatoire (${kind})`, res, { ...base, expect: null });
    const s = engine.stateOf(entityId)?.state;
    if (s) rec.visited.add(s);
  }
  for (const d of engine.diagnostics) { if (d.cause === 'constraint') continue; const k = `diag|${d.msg}`; if (!seen.has(k)) { seen.add(k); L.warn('sim-diagnostic', `machine ${m.id} sur ${entityId} — ${d.where}`, d.msg, 'une garde ou un argument échoue à l’évaluation : corrigez l’expression'); } }
}

function playAgent(domain, m, rec, L, seen) {
  const { clock, world, engine } = freshEngine(domain);
  const first = [...world.objects.keys()][0] ?? null;
  const entity = { id: 'ag-bench', label: 'Agent (banc)', p: [0, 1.6, 0], s: 1, classId: null, exp: { found: false, level: 0, tag: 'none' }, sel: null, selectable: false, blocksRay: false, morph: false, agent: true };
  if (!engine.host(entity, m.id)) { L.warn('sim-agent-host', `machine ${m.id}`, 'la machine d’agent ne peut pas être hébergée par le moteur (machine absente ou inactive)'); return; }
  rec.visited.add(engine.stateOf('ag-bench')?.state);
  const payloads = {
    idle: { mode: 'idle' }, arrived: { x: 1, z: 1 },
    percept: { entity: first, d: 2, seen: 1 }, message: { from: 'sim-a', performative: 'request', action: 'tell' },
  };
  const base = { machine: m.id, entity: '(agent)' };
  for (const name of [...AGENT_SIGNALS, ...AGENT_SIGNALS]) {
    clock.t += 500;
    note(rec, L, seen, `signal d’agent « ${name} »`, engine.dispatch({ kind: 'signal', entity: 'ag-bench', name, payload: payloads[name], sender: 'ag-bench' }), { ...base, expect: null });
    const s = engine.stateOf('ag-bench')?.state; if (s) rec.visited.add(s);
  }
  if (engine.usesTime) for (const dt of [1000, 5000, 30000]) { clock.t += dt; note(rec, L, seen, `minuterie : +${dt / 1000} s`, engine.tick(), { ...base, expect: null }); }
  for (const d of engine.diagnostics) { if (d.cause === 'constraint') continue; const k = `diag|${d.msg}`; if (!seen.has(k)) { seen.add(k); L.warn('sim-diagnostic', `machine ${m.id} (agent) — ${d.where}`, d.msg, 'corrigez l’expression'); } }
}

/* ================================================================================================ PROCÉDURES */
/** Ce que l’action d’une étape exige du rôle : l’action de joueur qui produit l’événement. */
const STEP_NEEDS = { 'user.select': 'select', 'user.deselect': 'deselect', 'user.param': 'setParam' };

/** Lot M2 : constats qui rendent une étape infaisable pour tout participant (dans une procédure imposée, ils deviennent une erreur « enforced-dead-end »). */
const DEAD_END_CODES = new Set(['step-role-unknown', 'step-role-unassigned', 'step-role-forbidden', 'step-class-unknown', 'step-action-unobservable', 'step-property-missing', 'step-property-not-writable']);

export function checkProcedures(ctx, L, h) {
  const procs = h.rawProcedures(ctx.modelDoc);
  if (!procs.length) { L.info('no-procedure', 'organisation.procedures', 'aucune procédure déclarée : rien à exécuter ni à mesurer'); L.summary = 'aucune procédure'; return L; }
  const roles = h.rawRoles(ctx.modelDoc);
  const obtainable = h.obtainableRoles(roles, ctx.sceneDoc);
  const classIds = new Set(h.rawClasses(ctx.modelDoc).map((k) => k.id));
  const data = { procedures: [] };
  for (const w of ctx.structureWarnings ?? []) if (/^organisation\.procedures\[\d+\]\.(steps\[\d+\]\.(pre|post)|preconditions|postconditions)/.test(w.path ?? '')) L.warn('reference', `procédure ${w.path.replace(/^organisation\./, '')}`, w.msg, 'coquille probable : vérifiez la propriété citée (aussi signalée par la structure)');
  for (const p of procs) {
    const steps = arr(p.steps).filter((s) => isObj(s) && typeof s.id === 'string');
    if (!steps.length) { L.warn('no-step', `procédure ${p.id}`, 'aucune étape : la procédure est ignorée par le moteur'); continue; }
    const byId = new Map(steps.map((s) => [s.id, s]));
    const entry = typeof p.entry === 'string' && byId.has(p.entry) ? p.entry : steps[0].id;
    const nextOf = (id) => arr(byId.get(id)?.next).filter((n) => byId.has(n));
    const reach = new Set([entry]);
    for (const stack = [entry]; stack.length;) for (const n of nextOf(stack.pop())) if (!reach.has(n)) { reach.add(n); stack.push(n); }
    for (const s of steps) if (!reach.has(s.id)) L.warn('step-unreachable', `procédure ${p.id} étape ${s.id}`, `étape inatteignable : aucune suite de « next » n’y mène depuis l’entrée « ${entry} »`, 'ajoutez-la au « next » d’une étape, ou retirez-la');
    // une étape qui ne peut atteindre aucune étape finale (sans « next ») tourne en boucle
    const canEnd = new Set(steps.filter((s) => !nextOf(s.id).length).map((s) => s.id));
    for (let changed = true; changed;) { changed = false; for (const s of steps) if (!canEnd.has(s.id) && nextOf(s.id).some((n) => canEnd.has(n))) { canEnd.add(s.id); changed = true; } }
    const loops = [...reach].filter((id) => !canEnd.has(id));
    const hasPost = arr(p.postconditions).length > 0, hasLimit = typeof p.timeLimitSec === 'number';
    if (loops.length) {
      if (!hasPost && !hasLimit) L.error('loop-no-exit', `procédure ${p.id}`, `boucle sans condition de fin : les étapes ${loops.join(', ')} ne mènent jamais à une étape finale, et la procédure n’a ni postcondition ni délai (timeLimitSec) : elle ne se termine jamais`, 'ajoutez une étape finale (sans « next »), une postcondition ou un délai');
      else L.warn('loop-conditional-exit', `procédure ${p.id}`, `les étapes ${loops.join(', ')} bouclent ; la procédure ne se termine que par ${hasPost ? 'ses postconditions' : ''}${hasPost && hasLimit ? ' ou ' : ''}${hasLimit ? 'son délai' : ''}`, 'ajoutez une étape finale pour une fin normale');
    }
    const enforced = p.enforceSteps === true;   // lot M2 : procédure IMPOSÉE
    const deadEnds = [];
    for (const s of steps) {
      const where = `procédure ${p.id} étape ${s.id}`;
      const role = typeof s.role === 'string' ? s.role : null;
      const before = L.findings.length;
      if (!role || !roles.some((r) => r.id === role)) L.error('step-role-unknown', where, `rôle inconnu : « ${role ?? ''} »`, `rôles définis : ${roles.map((r) => r.id).join(', ') || '(aucun)'}`);
      else {
        const got = obtainable.find((o) => o.id === role);
        if (!got) L.warn('step-role-unassigned', where, `le rôle « ${role} » n’est jamais affecté (aucune affectation de la scène, aucun agent) : personne ne peut faire cette étape`, 'ajoutez une affectation { role, who } à la scène');
        const act = parseStepAction(s.action);
        const needs = act?.kind === 'event' ? STEP_NEEDS[act.event] : act?.kind === 'property' ? 'setParam' : null;
        if (needs && !h.roleCan(roles, role, needs)) L.error('step-role-forbidden', where, `le rôle « ${role} » n’a pas le droit « ${needs} », nécessaire à l’action « ${s.action} » : l’étape est infaisable`, `ajoutez « ${needs} » à allowedActions du rôle`);
      }
      if (typeof s.on === 'string' && !classIds.has(s.on)) L.error('step-class-unknown', where, `classe « on » inconnue : « ${s.on} »`, `classes : ${[...classIds].join(', ')}`);
      if (!parseStepAction(s.action)) L.warn('step-action-unobservable', where, `l’action « ${s.action} » n’est pas observable par le moteur (attendu : user.select, user.deselect, user.param:<prop>, user.leave, user.enter, setProperty:<prop>)`, 'l’étape ne se terminera jamais');
      else if (ctx.model && typeof s.on === 'string') {
        const act = parseStepAction(s.action);
        if (act.kind === 'property' && classIds.has(s.on)) {
          const prop = resolveClass(ctx.model, s.on)?.properties.find((q) => q.name === act.name);
          if (!prop) L.warn('step-property-missing', where, `la classe « ${s.on} » n’a pas la propriété « ${act.name} » de l’action « ${s.action} » : l’étape ne se terminera jamais`, 'corrigez le nom de la propriété');
          else if (!prop.writableBy.includes(role)) L.warn('step-property-not-writable', where, `la propriété « ${act.name} » n’est pas modifiable par le rôle « ${role} » (writableBy : ${prop.writableBy.join(', ') || 'personne'}) : seul le modèle (une machine) pourrait la changer`, `ajoutez « ${role} » à writableBy de la propriété`);
        }
      }
      if (enforced) {
        // lot M2 : dans une procédure imposée, une étape qu'aucun participant ne peut accomplir n'est plus un simple blocage mesuré : tant qu'elle est active,
        // TOUTE sélection, désélection ou tout réglage des participants de l'exécution est refusé (jusqu'au délai, à l'arrêt ou au départ)
        const why = L.findings.slice(before).filter((f) => DEAD_END_CODES.has(f.code)).map((f) => f.message.split(' : ')[0]);
        const act = parseStepAction(s.action);
        const controllable = !!act && (act.kind === 'property' || ['user.select', 'user.deselect', 'user.param'].includes(act.event));
        if (act && !controllable) L.warn('enforced-step-uncontrollable', where, `procédure imposée : l’action « ${s.action} » n’est ni une sélection, ni une désélection, ni un réglage ; tant que cette étape est la seule active, tout est refusé aux participants`, 'utilisez user.select, user.deselect ou setProperty:<propriété>, ou retirez enforceSteps');
        if (why.length && reach.has(s.id)) { deadEnds.push(s.id); L.error('enforced-dead-end', where, `procédure imposée : cette étape ne peut être accomplie par aucun participant (${why.join(' ; ')}) ; quand elle devient active, toute sélection, désélection ou tout réglage des participants de l’exécution est refusé${typeof p.timeLimitSec === 'number' ? ` jusqu’au délai (${p.timeLimitSec} s)` : ', sans fin (aucun délai)'}`, 'corrigez l’étape (rôle affecté, droit, propriété modifiable), ou retirez enforceSteps'); }
      }
    }
    if (enforced && typeof p.timeLimitSec !== 'number') L.warn('enforced-no-time-limit', `procédure ${p.id}`, 'procédure imposée sans délai (timeLimitSec) : un participant bloqué à une étape reste bloqué jusqu’à l’arrêt de la procédure par l’administration ou son départ', 'ajoutez timeLimitSec');
    data.procedures.push({ id: p.id, mode: p.mode ?? 'individual', entry, steps: steps.length, reachable: reach.size, loops, roles: [...new Set(steps.map((s) => s.role))], ...(enforced ? { enforceSteps: true, deadEnds } : {}) });
  }
  L.data = data;
  const nEnf = data.procedures.filter((p) => p.enforceSteps).length;
  L.summary = `${plural(procs.length, 'procédure')}, ${plural(data.procedures.reduce((n, p) => n + p.steps, 0), 'étape')} analysée(s)${nEnf ? ` dont ${plural(nEnf, 'imposée', 'imposées')}` : ''}`;
  return L;
}

/* ===================================================================================================== AGENTS */
export function checkAgents(ctx, L, h) {
  const agents = h.rawAgents(ctx.modelDoc);
  if (!agents.length) { L.info('no-agent', 'agents', 'aucune classe d’agent déclarée'); L.summary = 'aucun agent'; return L; }
  const roles = h.rawRoles(ctx.modelDoc);
  const procs = h.rawProcedures(ctx.modelDoc);
  const machines = new Map(arr(ctx.modelDoc?.machines).filter(isObj).map((m) => [m.id, m]));
  const declared = arr(ctx.sceneDoc?.agents).filter(isObj);
  const data = { classes: [] };
  for (const a of agents) {
    const where = `agent ${a.id}`;
    const mode = a.mode ?? (procs.length ? 'procedure' : arr(a.goals).length ? 'goal' : 'wander');
    if (mode === 'procedure' && !procs.length) L.warn('agent-no-procedure', where, 'mode « procedure » mais le domaine ne déclare aucune procédure : l’agent ne fera rien', 'déclarez une procédure, ou changez le mode (goal, wander)');
    if (mode === 'goal' && !arr(a.goals).length) L.warn('agent-no-goal', where, 'mode « goal » mais aucun but (goals) : l’agent ne fera rien', 'ajoutez des buts (expressions sur self), ou changez le mode');
    if (a.behavior && machines.get(a.behavior)?.status !== 'active') L.warn('agent-behavior-inactive', where, `sa machine « ${a.behavior} » n’est pas active (status: "active" requis) : l’agent n’aura pas de comportement réactif`, 'passez la machine en « active »');
    if (mode === 'idle' && !a.behavior) L.info('agent-idle', where, 'mode « idle » sans machine : cet agent reste immobile par construction');
    const here = declared.filter((d) => d.class === a.id);
    if (!here.length) L.info('agent-unused', where, 'aucun agent de cette classe dans la scène : il ne sera lancé que depuis l’administration (a:agent)');
    // droits et rôles de l’agent : Participant + rôle de la scène ; affectations « any-agent » / « agent:<id> »
    for (const d of here.length ? here : [null]) {
      const mine = new Set([ROLE.PARTICIPANT]);
      if (d?.role) mine.add(d.role);
      for (const s of arr(ctx.sceneDoc?.assignments)) if (isObj(s) && (s.who === 'any-agent' || (d && s.who === `agent:ag-${d.id}`))) mine.add(s.role);
      if (mode === 'procedure') {
        for (const p of procs) {
          const entry = arr(p.steps).find((s) => s?.id === p.entry) ?? arr(p.steps)[0];
          if (entry && !mine.has(entry.role)) L.warn('agent-entry-role', `${where}${d ? ` (« ${d.id} »)` : ''} procédure ${p.id}`, `l’agent ne tient pas le rôle « ${entry.role} » de l’étape d’entrée (il tient ${[...mine].join(', ')}) : il ne participera pas`, 'donnez-lui ce rôle (champ role de l’agent de la scène, ou affectation « any-agent »)');
        }
      }
      const can = (act) => [...mine].some((r) => roleCan2(roles, r, act));
      if (mode === 'procedure' && procs.length && !can('select') && !can('setParam')) L.error('agent-no-rights', `${where}${d ? ` (« ${d.id} »)` : ''}`, 'ses rôles n’ont ni select ni setParam : l’agent ne peut agir sur rien', 'ajoutez ces actions à un de ses rôles');
    }
    data.classes.push({ id: a.id, mode, declared: here.map((d) => d.id) });
  }
  for (const w of ctx.structureWarnings ?? []) if (/^agents\[/.test(w.path ?? '')) L.warn('reference', `agents ${w.path}`, w.msg, 'coquille probable (aussi signalée par la structure)');
  L.data = data;
  L.summary = `${plural(agents.length, 'classe')} d’agent, ${plural(declared.length, 'agent')} dans la scène`;
  return L;
}
function roleCan2(roles, id, action) { const d = roles.find((r) => r.id === id); return !d || !d.allowedActions.length || d.allowedActions.includes(action); }

/* ================================================================================================== APPAREILS */
/** Lecture de l'appareil dans une expression : la forme d'AVANT le lot B (« actor.device » seul : une chaîne desktop / xr) et les formes du lot B (kind, mode, caps, hasCap, event.device). */
const LEGACY_DEVICE_RE = /\b(actor|holder|event\.(user|actor|sender))\.device\b(?!\s*\.)/;
const AWARE_DEVICE_RE = /\b(actor|holder|event\.(user|actor|sender))\.device\s*\.|\bevent\.device\b|\bhasCap\s*\(/;

export function checkDevices(ctx, L) {
  L.info('device-is-declared', 'appareils', 'l’appareil DÉCLARÉ par le client peut RESTREINDRE qui tient un rôle (Role.deviceKinds, lot B), exiger des capacités pour écrire une propriété (Property.editableOn, lot C), ADAPTER l’interface (interaction.byDevice, lot C) et être lu par les expressions (actor.device, event.device, hasCap) ; il ne donne JAMAIS de privilège. Réalisé par l’étape 4 (lot D) : une étape de procédure peut EXIGER un appareil (observé, jamais imposé), un agent peut en SIMULER un (AgentClass.simulates), et le banc permet de jouer en tant qu’un appareil forcé (billet de test)');
  const sources = [];
  const doc = ctx.modelDoc;
  if (isObj(doc)) {
    arr(doc.classes).forEach((k, i) => arr(k?.constraints).forEach((c, j) => sources.push([`classes[${i}].constraints[${j}]`, c])));
    arr(doc.machines).forEach((m, i) => arr(m?.transitions).forEach((t, j) => { if (t?.guard) sources.push([`machines[${i}].transitions[${j}].guard`, t.guard]); }));
    arr(doc.organisation?.procedures).forEach((p, i) => {
      arr(p?.preconditions).forEach((c, j) => sources.push([`organisation.procedures[${i}].preconditions[${j}]`, c]));
      arr(p?.postconditions).forEach((c, j) => sources.push([`organisation.procedures[${i}].postconditions[${j}]`, c]));
      arr(p?.steps).forEach((s, k) => { arr(s?.pre).forEach((c, j) => sources.push([`organisation.procedures[${i}].steps[${k}].pre[${j}]`, c])); arr(s?.post).forEach((c, j) => sources.push([`organisation.procedures[${i}].steps[${k}].post[${j}]`, c])); });
    });
    arr(doc.agents).forEach((a, i) => arr(a?.goals).forEach((g, j) => sources.push([`agents[${i}].goals[${j}]`, g])));
  }
  // classes d'appareil et rôles par appareil : lus dans le modèle VALIDÉ (ctx.model : la couche « structure » a déjà signalé les erreurs précises de devices[] et deviceKinds)
  const model = ctx.model ?? null;
  const devices = model ? resolvedDevices(model) : [];
  const deviceRoles = model ? model.organisation.roles.filter((r) => r.deviceKinds?.length) : [];
  if (devices.length) L.info('devices-declared', 'devices', `${plural(devices.length, 'classe')} d’appareil déclarée(s) : ${devices.map((d) => `${d.id} (${d.kind}${d.capabilities.length ? `, ${d.capabilities.length} capacité(s)` : ''})`).join(' ; ')}`);
  for (const r of deviceRoles) L.info('role-device-only', `organisation.roles « ${r.id} »`, `le rôle n’est tenu que depuis : ${r.deviceKinds.join(', ')} (depuis un autre appareil, ou un appareil non déclaré, il n’est pas tenu : refus « forbidden » expliqué ; jamais de droit en plus)`);
  for (const u of model ? unreachableRoles(model) : []) L.warn('role-no-device', `organisation.roles « ${u.role} »`, `aucun appareil déclaré (devices) n’est de classe ${u.deviceKinds.join(' ou ')} : ce rôle ne peut plus être tenu de façon cohérente avec le domaine (appareils déclarés : ${u.offered.join(', ')})`, 'ajoutez une classe d’appareil de ce type dans devices[], ou changez deviceKinds du rôle');
  if (devices.length) {
    const offered = new Set(devices.map((d) => d.kind));
    for (const r of deviceRoles) { const miss = r.deviceKinds.filter((k) => !offered.has(k)); if (miss.length && miss.length < r.deviceKinds.length) L.info('role-kind-not-declared', `organisation.roles « ${r.id} »`, `deviceKinds cite ${miss.join(', ')}, que aucune classe d’appareil déclarée ne porte`); }
  }
  /* lot E : représentation par appareil (representation.byDevice) : mêmes contrôles que l'interaction (réglage inconnu, entrée vide, classe non déclarée, appareil sans classe de base) */
  {
    const repr = model?.representation?.byDevice ?? {};
    for (const w of ctx.structureWarnings ?? []) if (/^representation\.byDevice/.test(w.path ?? '') && /réglage inconnu/.test(w.msg)) L.warn('unknown-representation-setting', `representation ${w.path}`, w.msg, `réglages connus : ${REPRESENTATION_KEYS_BY_DEVICE.join(', ')}`);
    const offered = new Set(devices.map((d) => d.kind));
    for (const [key, entry] of Object.entries(repr)) {
      const names = Object.keys(entry);
      L.info('representation-by-device', `representation.byDevice « ${key} »`, names.length ? `qualité du rendu pour ${DEVICE_KINDS.includes(key) ? 'la classe' : 'la classe d’appareil'} « ${key} » : ${names.map((k) => `${k} = ${JSON.stringify(entry[k])}`).join(', ')} (rendu local : aucun effet sur l'état partagé, les droits ni l'enregistrement)` : `entrée « ${key} » vide`);
      if (!names.length) L.warn('representation-empty', `representation.byDevice « ${key} »`, 'entrée sans aucun réglage connu : elle ne change rien', 'donnez-lui au moins un réglage, ou retirez-la');
      if (DEVICE_KINDS.includes(key) && devices.length && !offered.has(key)) L.warn('representation-kind-undeclared', `representation.byDevice « ${key} »`, `des réglages sont prévus pour la classe « ${key} », mais aucun appareil déclaré (devices) n'en est : le domaine ne prévoit pas cet appareil`, 'ajoutez une classe d’appareil de ce type dans devices[], ou retirez l’entrée');
    }
    for (const d of devices) if (Object.hasOwn(repr, d.id) && !DEVICE_KINDS.includes(d.id) && !d.kind) L.warn('representation-device-kind', `representation.byDevice « ${d.id} »`, `la classe d'appareil « ${d.id} » n'a pas de classe de base : ses réglages ne s'appliqueront jamais`, 'donnez-lui un kind (ou un parent qui en a un)');
  }
  /* lot C : interaction par appareil (interaction.byDevice) et propriétés à capacité (Property.editableOn) */
  const byDevice = model?.interaction?.byDevice ?? {};
  for (const w of ctx.structureWarnings ?? []) if (/^interaction\.byDevice/.test(w.path ?? '') && /réglage inconnu/.test(w.msg)) L.warn('unknown-interaction-setting', `interaction ${w.path}`, w.msg, `réglages connus : ${INTERACTION_KEYS_BY_DEVICE.join(', ')}`);
  const offeredKinds = new Set(devices.map((d) => d.kind));
  for (const [key, entry] of Object.entries(byDevice)) {
    const names = Object.keys(entry);
    L.info('interaction-by-device', `interaction.byDevice « ${key} »`, names.length ? `réglages d'interface pour ${DEVICE_KINDS.includes(key) ? 'la classe' : 'la classe d’appareil'} « ${key} » : ${names.map((k) => `${k} = ${JSON.stringify(entry[k])}`).join(', ')} (jamais un droit : l'appareil est déclaré par le client)` : 'entrée vide : aucun réglage');
    if (!names.length) L.warn('interaction-empty', `interaction.byDevice « ${key} »`, 'entrée sans aucun réglage connu : elle ne change rien', 'donnez-lui au moins un réglage, ou retirez-la');
    if (DEVICE_KINDS.includes(key) && devices.length && !offeredKinds.has(key)) L.warn('interaction-kind-undeclared', `interaction.byDevice « ${key} »`, `des réglages sont prévus pour la classe « ${key} », mais aucun appareil déclaré (devices) n'en est : le domaine ne prévoit pas cet appareil (un client qui le déclare les recevra quand même)`, 'ajoutez une classe d’appareil de ce type dans devices[], ou retirez l’entrée');
  }
  const interactionDevices = devices.filter((d) => Object.hasOwn(byDevice, d.id) && !DEVICE_KINDS.includes(d.id));
  for (const d of interactionDevices) if (!d.kind) L.warn('interaction-device-kind', `interaction.byDevice « ${d.id} »`, `la classe d'appareil « ${d.id} » n'a pas de classe de base : ses réglages ne s'appliqueront jamais`, 'donnez-lui un kind (ou un parent qui en a un)');
  let editableOnCount = 0;
  if (model) {
    const caps = devices.map((d) => ({ id: d.id, caps: new Set(d.capabilities) }));
    for (const kc of model.classes) {
      if (kc.abstract) continue;
      const cls = resolveClass(model, kc.id);
      for (const p of cls?.properties ?? []) {
        if (p.editableOn?.length) {
          editableOnCount++;
          L.info('property-device-only', `classe ${kc.id} propriété ${p.name}`, `modifiable seulement depuis un appareil qui a : ${p.editableOn.join(' + ')} (sinon refus « forbidden » expliqué par la capacité manquante ; jamais un droit de plus)`);
          if (caps.length && !caps.some((c) => p.editableOn.every((x) => c.caps.has(x)))) L.warn('property-no-device', `classe ${kc.id} propriété ${p.name}`, `aucun appareil déclaré (devices) n'a toutes les capacités exigées (${p.editableOn.join(' + ')}) : cette propriété ne peut plus être modifiée de façon cohérente avec le domaine`, 'ajoutez ces capacités à une classe d’appareil de devices[], ou changez editableOn');
          if (!p.writableBy.length) L.info('property-readonly', `classe ${kc.id} propriété ${p.name}`, 'editableOn sur une propriété que personne ne peut écrire (writableBy vide) : sans effet');
        } else if (p.type === 'string' && p.writableBy.length) {
          L.info('string-not-editable-default', `classe ${kc.id} propriété ${p.name}`, 'texte inscriptible par un rôle mais sans editableOn : il reste en LECTURE SEULE dans l’info-bulle (règle d’avant : pas de clavier en VR) ; déclarez editableOn: ["text-input"] pour le rendre modifiable depuis un appareil qui a un clavier');
        }
      }
    }
  }
  /* lot D : procédures qui EXIGENT un appareil, agents qui en SIMULENT un */
  const needSteps = [];
  if (model) {
    const offer = devices.length ? devices.map((d) => ({ kind: d.kind, caps: d.capabilities })) : [['computer', 'desktop'], ['smartphone', 'desktop'], ['smartphone', 'ar'], ['tablet', 'desktop'], ['tablet', 'ar'], ['xr-headset', 'desktop'], ['xr-headset', 'vr'], ['xr-headset', 'ar'], ['other', 'desktop']].map(([k, m]) => ({ kind: k, caps: capsFor(k, m) }));   // sans devices[] : les estimations du vocabulaire fermé, pour les couples (classe, mode) qui existent (un ordinateur n’entre pas en VR : il devient un casque)
    const roleDefs = model.organisation.roles;
    for (const pr of model.organisation.procedures) for (const st of pr.steps) {
      const needs = stepNeeds(pr, st);
      if (!needs.length) continue;
      const where = `procédure ${pr.id} étape ${st.id}`, merged = mergeNeeds(needs);
      const txt = [merged.kinds ? `appareil : ${merged.kinds.length ? merged.kinds.map(kindLabel).join(' ou ') : '(aucun)'}` : '', merged.caps.length ? `capacités : ${merged.caps.join(' + ')}` : ''].filter(Boolean).join(' ; ');
      needSteps.push({ procedure: pr.id, step: st.id, kinds: merged.kinds, caps: merged.caps });
      L.info('step-device-needs', where, `exige ${txt} ${pr.enforceSteps ? '(procédure imposée, lot M2 : depuis un appareil qui ne convient pas, l’action de l’étape est REFUSÉE ; un agent ne la tente pas)' : '(observé : le moteur n’impose rien, il marque l’étape faite depuis un appareil qui ne convient pas ; un agent ne la tente pas)'}`);
      if (merged.kinds && !merged.kinds.length) { L.warn('step-device-incompatible', where, 'les exigences d’appareil de la procédure et de l’étape sont incompatibles (aucune classe commune) : aucun appareil ne peut accomplir cette étape', 'alignez deviceKinds de la procédure et de l’étape'); continue; }
      if (!offer.some((o) => (!merged.kinds || merged.kinds.includes(o.kind)) && merged.caps.every((c) => o.caps.includes(c)))) L.warn('step-device-unsatisfiable', where, `aucun appareil ${devices.length ? 'déclaré (devices)' : 'connu du vocabulaire'} ne peut accomplir cette étape (${txt})${devices.length ? ` ; appareils déclarés : ${devices.map((d) => `${d.id} (${d.kind})`).join(', ')}` : ''}`, devices.length ? 'ajoutez une classe d’appareil qui convient à devices[] (ou relâchez l’exigence)' : 'relâchez l’exigence : aucune classe d’appareil n’a ces capacités');
      const rd = roleDefs.find((x) => x.id === st.role);
      if (rd?.deviceKinds?.length && merged.kinds && !merged.kinds.some((k) => rd.deviceKinds.includes(k))) L.warn('step-device-role-conflict', where, `le rôle « ${rd.id} » n’est tenu que depuis ${rd.deviceKinds.map(kindLabel).join(', ')}, alors que l’étape exige ${merged.kinds.map(kindLabel).join(' ou ')} : personne ne peut tenir le rôle depuis un appareil qui convient`, 'alignez Role.deviceKinds et l’exigence de l’étape');
    }
    const sceneAgents = (ctx.model && ctx.scene?.agents) || [];
    for (const ag of model.agents) {
      const here = sceneAgents.filter((d) => d.class === ag.id);
      if (!ag.simulates) {
        if (needSteps.length && (ag.mode ?? 'procedure') === 'procedure') L.warn('agent-no-device-for-needs', `agent ${ag.id}`, 'cet agent ne simule aucun appareil (pas de simulates) : il n’a pas d’appareil, donc il ne tentera pas les étapes qui en exigent un', 'ajoutez simulates à la classe d’agent pour qu’il joue ces étapes depuis un appareil qui convient');
        continue;
      }
      const dev = simulatedDevice(ag.simulates);
      L.info('agent-simulates', `agent ${ag.id}`, `simule un appareil : ${kindLabel(ag.simulates)} (mode ${dev.mode}) ; se déplace en « ${simulatedLocomotion(dev.caps, ag.locomotion)} »${ag.locomotion && simulatedLocomotion(dev.caps, ag.locomotion) !== ag.locomotion ? ` (la locomotion « ${ag.locomotion}» demandée est impossible pour cet appareil : il la restreint)` : ''} ; ses rôles à deviceKinds suivent cette classe ; aucun droit en plus`);
      if (ag.locomotion && simulatedLocomotion(dev.caps, ag.locomotion) !== ag.locomotion) L.warn('agent-locomotion-restricted', `agent ${ag.id}`, `la locomotion « ${ag.locomotion} » n’est pas possible depuis ${kindLabel(ag.simulates)} : l’agent se déplacera en « ${simulatedLocomotion(dev.caps, ag.locomotion)} »`, 'retirez locomotion (elle se déduit de l’appareil) ou changez simulates');
      if (devices.length && !devices.some((d) => d.kind === ag.simulates)) L.warn('agent-simulates-undeclared', `agent ${ag.id}`, `simule ${kindLabel(ag.simulates)}, mais aucune classe d’appareil déclarée (devices) n’est de cette classe : l’agent simule un appareil que le domaine ne prévoit pas`, 'ajoutez une classe d’appareil de ce type à devices[], ou changez simulates');
      const mine = new Set([ROLE.PARTICIPANT, ...here.map((d) => d.role).filter(Boolean)]);
      for (const s of ctx.scene?.assignments ?? []) if (s.who === 'any-agent' || here.some((d) => s.who === `agent:ag-${d.id}`)) mine.add(s.role);
      for (const id of mine) {
        const rd = roleDefs.find((x) => x.id === id);
        if (rd && rd.deviceKinds?.length && !heldFromDevice(rd, { device: dev })) L.warn('agent-simulates-role-inactive', `agent ${ag.id}`, `le rôle « ${id} » n’est tenu que depuis ${rd.deviceKinds.map(kindLabel).join(', ')} : l’agent, qui simule ${kindLabel(ag.simulates)}, ne le tient pas`, 'changez simulates, ou Role.deviceKinds');
      }
      for (const pr of model.organisation.procedures) for (const st of pr.steps) {
        const needs = stepNeeds(pr, st);
        if (needs.length && !deviceFitness(needs, dev).ok && (ag.mode ?? 'procedure') === 'procedure') L.warn('agent-simulates-step-unfit', `agent ${ag.id}`, `ne pourra pas faire l’étape « ${pr.id}.${st.id} » : son appareil simulé (${kindLabel(ag.simulates)}) ne convient pas à ce qu’elle exige`, 'un agent ne tente que les étapes faisables depuis son appareil : c’est voulu s’il sert de point de comparaison');
      }
    }
  }
  const base = deviceRoles.find((r) => r.id === ROLE.PARTICIPANT);
  if (base) L.warn('participant-device-limited', `organisation.roles « ${ROLE.PARTICIPANT} »`, `le rôle de base « ${ROLE.PARTICIPANT} » n’est tenu que depuis ${base.deviceKinds.join(', ')} : un joueur venant d’un autre appareil (ou qui n’en déclare pas : client ancien) n’aura AUCUN droit`, 'réservez plutôt un rôle supplémentaire à l’appareil voulu, et laissez Participant sans restriction d’appareil');
  let legacy = 0, aware = 0;
  for (const [where, src] of sources) {
    if (typeof src !== 'string') continue;
    if (LEGACY_DEVICE_RE.test(src)) {
      legacy++;
      L.warn('device-dependent-expression', where, `« ${src} » lit « device » sans le détailler : depuis le lot B c’est un objet { kind, mode, caps } (ou null sans déclaration), plus la chaîne desktop / xr ; cette comparaison n’est jamais vraie`, 'écrivez actor.device.kind = \'xr-headset\' ou hasCap(actor, \'text-input\')');
    }
    if (AWARE_DEVICE_RE.test(src)) {
      aware++;
      L.info('device-aware-expression', where, `« ${src} » lit l’appareil DÉCLARÉ par le client (falsifiable) : à utiliser pour ADAPTER ou RESTREINDRE, jamais pour accorder un droit sur sa seule foi`);
    }
  }
  const n = legacy + aware;
  L.data = { expressionsScanned: sources.length, deviceDependent: n, legacyForm: legacy, deviceAware: aware, devices: devices.map((d) => ({ id: d.id, kind: d.kind, capabilities: d.capabilities })), deviceRoles: deviceRoles.map((r) => ({ id: r.id, deviceKinds: r.deviceKinds })), usesDevice: deviceRoles.length > 0 || aware > 0 || editableOnCount > 0 || needSteps.length > 0 || (model?.agents ?? []).some((a) => a.simulates), procedureNeeds: needSteps, simulatingAgents: (model?.agents ?? []).filter((a) => a.simulates).map((a) => ({ id: a.id, simulates: a.simulates })), interaction: hasDeviceInteraction(model) ? Object.fromEntries(Object.entries(byDevice).map(([k, v]) => [k, Object.keys(v)])) : null, editableOn: editableOnCount, combos: [] };
  const nInter = Object.keys(byDevice).length;
  const nSim = (model?.agents ?? []).filter((a) => a.simulates).length;
  L.summary = !devices.length && !deviceRoles.length && !n && !nInter && !editableOnCount && !needSteps.length && !nSim ? 'aucune classe d’appareil, aucun rôle par appareil, aucune expression ne lit l’appareil, aucun réglage par appareil (statique)'
    : `${plural(devices.length, 'classe')} d’appareil, ${plural(deviceRoles.length, 'rôle')} par appareil, ${plural(n, 'expression')} lisant l’appareil, ${plural(nInter, 'entrée')} d’interaction par appareil, ${plural(editableOnCount, 'propriété')} à capacité${needSteps.length || nSim ? `, ${plural(needSteps.length, 'étape')} exigeant un appareil, ${plural(nSim, 'agent')} simulant un appareil` : ''}`;
  return L;
}
