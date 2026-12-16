// Banc d’essai de domaine (lot 3) : vérification COUCHE PAR COUCHE d’un domaine (modèle M1 + scène M0) avant de le charger pour de bon.
// Voir docs/17-banc-d-essai-metaadmin.md.
//
// Ce module contient la part STATIQUE (aucun serveur, aucun réseau, aucune écriture) et le format du rapport, partagés par l’interface
// d’administration, la ligne de commande (`npm run bench`) et les tests :
//   - structure       : validateDomain / validateScene (erreurs et avertissements existants, chemins JSON) + références croisées ;
//   - instanciation   : générateurs exécutés et monde construit comme le chargeur le fait ; classes jamais instanciées ; contraintes de classe
//                       ÉVALUÉES sur chaque instance (le moteur, lui, ne les évalue toujours pas) ;
//   - roles           : matrice rôle × action (roleMatrix), rôles jamais affectés, actions que personne ne peut faire, propriétés modifiables par personne ;
//   - comportements   : graphe de chaque machine + SIMULATION d’événements scriptés contre le vrai BehaviorEngine (domaincheck-model.js) ;
//   - procedures      : analyse statique des graphes d’étapes (la part dynamique est jouée dans le serveur éphémère : bench.js) ;
//   - agents          : cohérence des classes d’agents (la part dynamique : bench.js) ;
//   - interfaces      : ce que chaque rôle voit et peut modifier, par classe ;
//   - appareils       : rien ne doit dépendre de l’appareil déclaré (règle de sécurité du lot A) ; la part dynamique est jouée par bench.js.
//
// Chaque couche rend { id, title, status: ok | avertissement | échec | non exécutée, summary, findings[], data }. Un constat :
// { level: info | warn | error, code, where (chemin JSON ou identifiant), message, advice? }. Une couche est en « échec » dès qu’un constat est une
// erreur, en « avertissement » dès qu’il y a un avertissement. Le rapport global prend le pire statut des couches exécutées.
import {
  validateDomain, validateScene, roleMatrix, CONTROLLED_ACTIONS, PLAYER_ACTIONS, ADMIN_ACTIONS, MONITOR_ACTIONS, META_ACTIONS, NEVER_REFUSED, ROLE,
  standardRoles, resolveClass, describeClass,
} from '../public/js/metamodel.js';
import { evalExpr, formatError } from '../public/js/expr.js';
import { loadDomainDocs, DomainError } from './domain.js';
import { World } from './world.js';
import { BehaviorEngine } from './behavior.js';
import { ActivityEngine } from './activity.js';
import { LEGACY_CLASS } from '../public/js/shared.js';
import { checkBehaviors, checkProcedures, checkAgents, checkDevices } from './domaincheck-model.js';

export const REPORT_FORMAT = 'xr-multi-bench';
export const LAYERS = [
  { id: 'structure', title: 'Structure', dynamic: false },
  { id: 'instanciation', title: 'Instanciation', dynamic: false },
  { id: 'roles', title: 'Rôles et droits', dynamic: false },
  { id: 'comportements', title: 'Comportements', dynamic: false },
  { id: 'procedures', title: 'Procédures', dynamic: true },
  { id: 'agents', title: 'Agents', dynamic: true },
  { id: 'interfaces', title: 'Interfaces', dynamic: false },
  { id: 'appareils', title: 'Appareils', dynamic: true },
];
export const LAYER_IDS = LAYERS.map((l) => l.id);
/** Couches dont une part est jouée dans le serveur éphémère (bench.js). */
export const DYNAMIC_LAYERS = LAYERS.filter((l) => l.dynamic).map((l) => l.id);
/** Les rôles que les interfaces du serveur donnent d’office (sans affectation de scène) : joueur, droit d’éditeur (a:grant), administration, monitoring, niveau modèle. */
export const INTERFACE_ROLES = [ROLE.PARTICIPANT, ROLE.EDITOR, ROLE.ADMIN, ROLE.MONITOR, ROLE.METAADMIN];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
export const STATUS_RANK = { ok: 0, avertissement: 1, échec: 2 };

/* ------------------------------------------------------------------------------------------ couche */
/** Une couche en cours de remplissage : `add(level, code, where, message, advice)`. */
export class Layer {
  constructor(id) {
    const def = LAYERS.find((l) => l.id === id);
    this.id = id; this.title = def?.title ?? id;
    this.findings = []; this.data = {}; this.summary = ''; this.skipped = null; this.ms = 0;
  }
  add(level, code, where, message, advice) { this.findings.push({ level, code, where: where ?? '', message, ...(advice ? { advice } : {}) }); return this; }
  info(code, where, message, advice) { return this.add('info', code, where, message, advice); }
  warn(code, where, message, advice) { return this.add('warn', code, where, message, advice); }
  error(code, where, message, advice) { return this.add('error', code, where, message, advice); }
  skip(reason) { this.skipped = reason; return this; }
  get status() {
    if (this.skipped) return 'non exécutée';
    if (this.findings.some((f) => f.level === 'error')) return 'échec';
    if (this.findings.some((f) => f.level === 'warn')) return 'avertissement';
    return 'ok';
  }
  result() {
    const n = (l) => this.findings.filter((f) => f.level === l).length;
    const counts = { error: n('error'), warn: n('warn'), info: n('info') };
    return { id: this.id, title: this.title, status: this.status, summary: this.skipped ? this.skipped : this.summary || defaultSummary(this.status, counts), counts, findings: this.skipped ? [] : this.findings, data: this.skipped ? {} : this.data, ms: this.ms };
  }
}
function defaultSummary(status, c) {
  if (status === 'ok') return c.info ? `aucun défaut (${plural(c.info, 'remarque')})` : 'aucun défaut';
  return [c.error ? plural(c.error, 'erreur') : null, c.warn ? plural(c.warn, 'avertissement') : null].filter(Boolean).join(', ');
}

/** Statut global d’un rapport : le pire des couches exécutées. */
export function overallStatus(layers) {
  let worst = 'ok';
  for (const l of layers) if (l.status in STATUS_RANK && STATUS_RANK[l.status] > STATUS_RANK[worst]) worst = l.status;
  return worst;
}

/* --------------------------------------------------------------------------------- accès tolérants au brut */
/** Les rôles d’un modèle, relus DANS LE DOCUMENT BRUT (la couche des droits doit parler même si la structure est invalide). */
export function rawRoles(modelDoc) {
  return arr(modelDoc?.organisation?.roles).filter((r) => isObj(r) && typeof r.id === 'string').map((r) => ({
    id: r.id,
    actorKind: ['human', 'agent', 'any'].includes(r.actorKind) ? r.actorKind : 'any',
    allowedActions: arr(r.allowedActions).filter((a) => typeof a === 'string'),
  }));
}
const rawClasses = (modelDoc) => arr(modelDoc?.classes).filter((k) => isObj(k) && typeof k.id === 'string');
const rawProcedures = (modelDoc) => arr(modelDoc?.organisation?.procedures).filter((p) => isObj(p) && typeof p.id === 'string');
const rawMachines = (modelDoc) => arr(modelDoc?.machines).filter((m) => isObj(m) && typeof m.id === 'string');
const rawAgents = (modelDoc) => arr(modelDoc?.agents).filter((a) => isObj(a) && typeof a.id === 'string');

/**
 * Les rôles qu’un acteur peut tenir DANS CE DOMAINE : ceux des interfaces (Participant, Editeur par a:grant, Admin, Moniteur, MetaAdmin), ceux que
 * la scène affecte (`assignments`) et ceux qu’elle donne à un agent (`agents[].role`). @returns {{ id, via: string[] }[]}
 */
export function obtainableRoles(roles, sceneDoc) {
  const via = new Map();
  const add = (id, how) => { if (!via.has(id)) via.set(id, []); via.get(id).push(how); };
  for (const id of INTERFACE_ROLES) add(id, 'interface');
  for (const a of arr(sceneDoc?.assignments)) if (isObj(a) && typeof a.role === 'string') add(a.role, `affectation « ${String(a.who)} »`);
  for (const a of arr(sceneDoc?.agents)) if (isObj(a) && typeof a.role === 'string') add(a.role, `agent « ${a.id} »`);
  return [...via].map(([id, v]) => ({ id, via: v, defined: roles.some((r) => r.id === id) }));
}

/** Les actions que le rôle `id` permet (selon sa liste) ; un rôle non défini par le modèle n’est pas restreint. */
function roleCan(roles, id, action) {
  const d = roles.find((r) => r.id === id);
  if (!d || !d.allowedActions.length) return true;
  return d.allowedActions.includes(action) || !!NEVER_REFUSED[action]?.includes(id);
}

/** Les rôles qui peuvent tenir l’action : familles d’interface (joueur → Participant, Editeur, rôles affectés ; administration → Admin ; monitoring → Moniteur ou Admin ; modèle → MetaAdmin). */
function holdersOf(action, obtainable) {
  const ids = obtainable.map((o) => o.id);
  if (META_ACTIONS.includes(action)) return [ROLE.METAADMIN];
  if (action === 'a:domain') return [ROLE.ADMIN, ROLE.METAADMIN];
  if (ADMIN_ACTIONS.includes(action)) return [ROLE.ADMIN];
  if (MONITOR_ACTIONS.includes(action)) return [ROLE.MONITOR, ROLE.ADMIN];
  if (action === 'addObject' || action === 'removeObject') return ids.filter((i) => i !== ROLE.ADMIN && i !== ROLE.MONITOR && i !== ROLE.METAADMIN);
  return ids.filter((i) => i !== ROLE.ADMIN && i !== ROLE.MONITOR && i !== ROLE.METAADMIN);
}

/* ================================================================================================ 1. STRUCTURE */
/** @returns {{layer: Layer, model: object|null, scene: object|null}} */
function layerStructure(ctx) {
  const L = new Layer('structure');
  const { modelDoc, sceneDoc } = ctx;
  for (const e of ctx.readErrors ?? []) L.error('read-failed', e.where, e.msg, 'vérifiez que le fichier existe, qu’il pèse moins de 2 Mo et qu’il contient du JSON valide');
  if (!isObj(modelDoc)) { L.error('model-missing', 'modèle', 'le modèle (M1) est absent ou n’est pas un objet JSON', 'fournissez un fichier .xrm.json valide'); return { layer: L, model: null, scene: null }; }
  const v = validateDomain(modelDoc);
  for (const e of v.errors) L.error('model-invalid', `modèle ${e.path || '(racine)'}`, e.msg, 'corrigez le champ désigné par le chemin JSON');
  for (const w of v.warnings) L.warn('model-warning', `modèle ${w.path || '(racine)'}`, w.msg);
  let scene = null;
  if (!isObj(sceneDoc)) L.error('scene-missing', 'scène', 'la scène (M0) est absente ou n’est pas un objet JSON', 'créez le .xrs.json du même nom (format « xr-vem-scene », champ « domain » = identifiant du modèle)');
  else {
    const s = validateScene(sceneDoc, v.ok ? v.domain : null);
    for (const e of s.errors) L.error('scene-invalid', `scène ${e.path || '(racine)'}`, e.msg, 'corrigez le champ désigné par le chemin JSON');
    for (const w of s.warnings) L.warn('scene-warning', `scène ${w.path || '(racine)'}`, w.msg);
    scene = s.ok ? s.scene : null;
    // références croisées que le validateur ne contrôle pas : la forme d’une affectation, la place d’un agent
    arr(sceneDoc.assignments).forEach((a, i) => {
      if (isObj(a) && typeof a.who === 'string' && !ActivityEngine.knownWho(a.who)) L.warn('assignment-who', `scène assignments[${i}].who`, `« ${a.who} » n’est pas une forme reconnue (any-player, any-agent, editor, admin, monitor, user:<id>, agent:<id>, name:<pseudo>) : l’affectation ne s’appliquera à personne`, 'utilisez une des formes reconnues');
    });
    if (v.ok && s.ok) {
      const r = scene.settings.floorRadius;
      arr(scene.agents).forEach((a, i) => { if (a.at && Math.hypot(a.at[0], a.at[1]) > r) L.error('agent-out-of-zone', `scène agents[${i}].at`, `le départ de l’agent « ${a.id} » est hors de la zone navigable (rayon ${r} m) : le serveur refusera son entrée`, 'rapprochez le départ du centre ou agrandissez la zone (settings.floorRadius)'); });
    }
  }
  if (v.ok) L.data = { classes: v.domain.classes.length, machines: v.domain.machines.length, roles: v.domain.organisation.roles.length, procedures: v.domain.organisation.procedures.length, agents: v.domain.agents.length, generators: v.domain.generators.length, instances: scene?.instances.length ?? null };
  L.summary = v.ok && scene ? `${plural(L.data.classes, 'classe')}, ${plural(L.data.machines, 'machine')}, ${plural(L.data.roles, 'rôle')}, ${plural(L.data.procedures, 'procédure')}, ${plural(L.data.agents, 'classe d’agent', 'classes d’agent')}, ${plural(L.data.generators, 'générateur')}${L.findings.length ? ` — ${L.findings.filter((f) => f.level === 'error').length} erreur(s), ${L.findings.filter((f) => f.level === 'warn').length} avertissement(s)` : ''}` : '';
  return { layer: L, model: v.ok ? v.domain : null, scene, warnings: v.warnings };
}

/* ============================================================================================ 2. INSTANCIATION */
/** Évalue les contraintes de classe sur chaque instance, avec le budget d’expr.js. Un moteur de vues sans machine fournit `self` / `world` comme le moteur les fournit. */
function viewEngine(world, domain) {
  const bare = Object.create(domain, { model: { value: { ...domain.model, machines: [] } } });   // vues du monde sans compiler de machine (une machine invalide est signalée ailleurs)
  return new BehaviorEngine({ world, domain: bare });
}

function layerInstanciation(ctx) {
  const L = new Layer('instanciation');
  if (!ctx.model || !ctx.scene) return { layer: L.skip('non exécutée : la structure est invalide'), domain: null, world: null };
  let domain;
  try { domain = loadDomainDocs(ctx.modelDoc, ctx.sceneDoc, ctx.source ?? { model: 'M1', scene: 'M0' }); }
  catch (e) {
    if (!(e instanceof DomainError)) throw e;
    for (const er of e.errors) {
      const gen = /^generat/.test(er.path ?? '');
      L.error(gen ? 'generator-failed' : 'build-failed', `${er.file ? `${String(er.file).split(/[\\/]/).pop()} ` : ''}${er.path ?? ''}`.trim(), er.msg,
        gen ? 'ajustez le générateur : nombre d’objets, rayon, distance minimale, contraintes de placement, ou agrandissez la zone navigable' : 'corrigez le champ désigné');
    }
    return { layer: L, domain: null, world: null };
  }
  const world = World.candidate(domain, { checkConstraints: false });   // lot M1 : les contraintes imposées violées sont RAPPORTÉES ci-dessous (le serveur, lui, refuserait de charger)
  const objs = [...world.objects.values()];
  const byClass = {};
  for (const o of objs) byClass[o.classId ?? LEGACY_CLASS] = (byClass[o.classId ?? LEGACY_CLASS] ?? 0) + 1;
  const generated = domain.generated?.reports ?? [];
  L.data = { objects: objs.length, byClass, generators: generated.map((r) => ({ id: r.generator ?? r.id ?? null, seed: r.seed ?? null, placed: r.count ?? r.placed ?? null })), settings: { floorRadius: world.settings.floorRadius } };
  for (const n of world.notes) L.warn('world-note', 'monde', n, 'corrigez la classe de l’objet dans la scène');
  if (objs.length === 0) L.warn('empty-world', 'scène', 'le monde construit ne contient aucun objet', 'ajoutez des instances (instances[]) ou un générateur (generate[]) à la scène');

  // classes : jamais instanciées, abstraites sans enfant concret
  const concrete = [...domain.classes.values()].filter((k) => !k.abstract);
  const generatorTargets = new Set(domain.model.generators.map((g) => g.produces).filter(Boolean));
  for (const k of concrete) {
    const used = objs.some((o) => (domain.classOf(o.classId).chain ?? []).includes(k.id));
    if (used) continue;
    const playable = k.interaction.selectable !== false;
    if (generatorTargets.has(k.id)) L.info('class-generated-only', `classe ${k.id}`, `jamais instanciée par la scène elle-même (un générateur la produit : « produces »)`);
    else if (playable) L.info('class-unused', `classe ${k.id}`, 'jamais instanciée dans la scène (un éditeur peut l’ajouter avec le pupitre 3D, un administrateur depuis l’inspecteur)');
    else L.warn('class-dead', `classe ${k.id}`, 'jamais instanciée et non sélectionnable : personne ne peut la créer avec le pupitre', 'ajoutez une instance, ou retirez la classe si elle est inutile');
  }
  for (const k of domain.classes.values()) {
    if (!k.abstract) continue;
    const kids = [...domain.classes.values()].filter((c) => c.id !== k.id && c.chain.includes(k.id));
    if (!kids.some((c) => !c.abstract)) L.warn('abstract-no-child', `classe ${k.id}`, 'abstraite sans classe enfant concrète : elle ne peut jamais avoir d’instance', 'déclarez une classe concrète qui l’étend, ou retirez-la');
  }

  // instances hors zone navigable
  const R = world.settings.floorRadius;
  const out = objs.filter((o) => o.selectable !== false && Math.hypot(o.p[0], o.p[2]) > R);
  if (out.length) L.warn('outside-zone', 'scène instances', `${plural(out.length, 'objet sélectionnable')} hors de la zone navigable (rayon ${R} m) : ${out.slice(0, 5).map((o) => `${o.id} (${Math.round(Math.hypot(o.p[0], o.p[2]) * 10) / 10} m)`).join(', ')}${out.length > 5 ? '…' : ''}`, 'rapprochez-les du centre ou agrandissez la zone (settings.floorRadius) : sinon on ne peut pas les atteindre en marchant');

  // contraintes de classe : évaluées sur chaque instance (docs/17 § 4). Lot M1 : une contrainte IMPOSÉE (classe déclarante à enforceConstraints) violée
  // ou non évaluable est une ERREUR « constraint-enforced » (le serveur refuserait de charger la scène) ; une contrainte OBSERVÉE garde ses messages d'avant.
  const engine = viewEngine(world, domain);
  const worldView = engine.worldView();
  const imposed = new Set([...domain.enforced.values()].flat().map((c) => c.id));
  const groups = new Map();
  let evaluated = 0, violated = 0, unevaluable = 0, enforcedViolated = 0;
  for (const o of objs) {
    const cls = domain.classOf(o.classId);
    // la contrainte n°ci de la classe résolue : son identifiant est celui de la classe qui la DÉCLARE (même ordre que resolveClass : de la racine vers la classe)
    const owners = (cls.chain ?? []).flatMap((id) => (domain.model?.classes.find((k) => k.id === id)?.constraints ?? []).map((_, j) => `${id}.constraints[${j}]`));
    (cls.constraints ?? []).forEach((src, ci) => {
      const r = evalExpr(src, { self: engine.viewOf(o), actor: null, event: null, world: worldView, holder: null }, { maxSteps: 2000 });
      evaluated++;
      const cid = owners[ci] ?? null, enf = cid !== null && imposed.has(cid);
      const key = `${cls.id}|${ci}|${r.ok ? (r.value === true ? 'ok' : 'ko') : `err:${r.error.code}`}`;
      if (r.ok && r.value === true) return;
      if (!groups.has(key)) groups.set(key, { cls: cls.id, ci, cid, enf, src, ok: r.ok, value: r.ok ? r.value : null, error: r.ok ? null : formatError(r.error), ids: [] });
      groups.get(key).ids.push(o.id);
      if (r.ok) violated++; else unevaluable++;
      if (enf) enforcedViolated++;
    });
  }
  for (const g of groups.values()) {
    const ids = `${g.ids.slice(0, 5).join(', ')}${g.ids.length > 5 ? `… (${g.ids.length})` : ''}`;
    const where = `classe ${g.cls} constraints[${g.ci}]`;
    if (g.enf) L.error('constraint-enforced', `${where} (imposée : ${g.cid})`, `contrainte IMPOSÉE « ${g.src} » ${g.ok ? 'fausse' : `non évaluable (${g.error})`} pour ${plural(g.ids.length, 'instance')} : ${ids} — le serveur refusera de charger cette scène`, 'corrigez la scène (valeurs des instances, générateurs) ou la contrainte');
    else if (g.ok) L.error('constraint-violated', where, `contrainte « ${g.src} » fausse pour ${plural(g.ids.length, 'instance')} : ${ids}`, 'corrigez la scène ou la contrainte ; le moteur ne l’impose pas (il ne fait que la déclarer)');
    else L.warn('constraint-unevaluable', where, `contrainte « ${g.src} » non évaluable (${g.error}) pour ${plural(g.ids.length, 'instance')} : ${ids}`, 'vérifiez les propriétés citées par l’expression');
  }
  L.data.constraints = { evaluated, violated, unevaluable, ...(imposed.size ? { enforced: imposed.size, enforcedViolated } : {}) };
  L.summary = `${plural(objs.length, 'objet')} construits (${Object.entries(byClass).map(([k, n]) => `${k} ${n}`).join(', ') || 'aucun'}) ; ${plural(evaluated, 'contrainte')} évaluée(s), ${violated} violée(s)${imposed.size ? ` (${plural(imposed.size, 'contrainte imposée', 'contraintes imposées')} : ${enforcedViolated} violation(s))` : ''}`;
  return { layer: L, domain, world };
}

/* ================================================================================================ 3. RÔLES */
function layerRoles(ctx) {
  const L = new Layer('roles');
  const { modelDoc, sceneDoc } = ctx;
  if (!isObj(modelDoc)) return L.skip('non exécutée : modèle absent');
  const roles = rawRoles(modelDoc);
  const matrix = roleMatrix({ organisation: { roles } });
  L.data = { matrix: { actions: matrix.actions, groups: matrix.groups, roles: matrix.roles.map((r) => ({ id: r.id, actorKind: r.actorKind, restricted: r.restricted, allowed: r.allowed, unknown: r.unknown })), neverRefused: matrix.neverRefused } };
  if (!roles.length) { L.info('no-roles', 'organisation.roles', 'aucun rôle déclaré : tout est permis à tous (comportement d’avant le lot 2)'); L.summary = 'aucun rôle déclaré (tout est permis)'; return L; }
  const obtainable = obtainableRoles(roles, sceneDoc);
  L.data.obtainable = obtainable;
  for (const r of matrix.roles) {
    if (r.unknown.length) L.warn('unknown-action', `rôle ${r.id}`, `action(s) hors du vocabulaire, ignorée(s) par le serveur : ${r.unknown.join(', ')}`, `vocabulaire : ${CONTROLLED_ACTIONS.join(', ')}`);
    if (r.restricted && r.allowed.length === 0) L.error('role-empty', `rôle ${r.id}`, 'liste d’actions non vide mais sans aucune action connue : ce rôle ne peut RIEN faire', 'videz la liste pour ne rien restreindre, ou nommez des actions du vocabulaire');
  }
  // rôles jamais affectés : définis par le modèle, tenus par personne
  const defOf = (id) => roles.find((r) => r.id === id);
  for (const r of roles) {
    if (INTERFACE_ROLES.includes(r.id)) continue;
    const got = obtainable.find((o) => o.id === r.id);
    if (!got) L.warn('role-never-assigned', `rôle ${r.id}`, 'défini par le modèle mais jamais affecté : aucune affectation de la scène (assignments), aucun agent ne le tient', 'ajoutez une affectation { role, who } à la scène, ou retirez le rôle');
  }
  // affectations incohérentes avec le genre du rôle
  arr(sceneDoc?.assignments).forEach((a, i) => {
    if (!isObj(a)) return;
    const d = defOf(a.role);
    if (!d) return;
    if (d.actorKind === 'agent' && (a.who === 'any-player' || a.who === 'editor' || a.who === 'admin' || a.who === 'monitor')) L.warn('assignment-kind', `scène assignments[${i}]`, `le rôle « ${a.role} » est réservé aux agents (actorKind: "agent") mais « ${a.who} » désigne des humains : l’affectation n’a aucun effet`, 'affectez-le à « any-agent » ou à un agent précis');
    if (d.actorKind === 'human' && (a.who === 'any-agent' || String(a.who).startsWith('agent:'))) L.warn('assignment-kind', `scène assignments[${i}]`, `le rôle « ${a.role} » est réservé aux humains (actorKind: "human") mais « ${a.who} » désigne des agents : l’affectation n’a aucun effet`, 'affectez-le à des joueurs');
  });
  // listes plus courtes que celles d’origine (domaine dérivé avant le lot 2)
  const std = standardRoles();
  for (const s of std) {
    const d = defOf(s.id);
    if (!d || !d.allowedActions.length) continue;
    const missing = s.allowedActions.filter((a) => !d.allowedActions.includes(a));
    if (missing.length && s.id === ROLE.PARTICIPANT) L.warn('legacy-list', `rôle ${s.id}`, `liste restreinte à ${d.allowedActions.length} action(s) ; la liste d’origine en avait ${s.allowedActions.length} : manque ${missing.join(', ')}`, 'domaine dérivé avant le lot 2 ? régénérez-le (npm run derive / npm run xmi) ou complétez la liste ; sinon ces joueurs perdent ces actions');
    else if (missing.length && (s.id === ROLE.ADMIN || s.id === ROLE.MONITOR)) L.info('role-narrow', `rôle ${s.id}`, `liste plus courte que celle d’origine : ${missing.join(', ')} refusé(s)${missing.includes('a:domain') ? ' (a:domain n’est jamais refusé à Admin)' : ''}`);
  }
  // actions que personne ne peut faire
  const nobody = [];
  for (const action of CONTROLLED_ACTIONS) {
    const holders = holdersOf(action, obtainable).filter((id) => obtainable.some((o) => o.id === id));
    const can = holders.filter((id) => roleCan(roles, id, action));
    if (!can.length) nobody.push(action);
  }
  L.data.nobody = nobody;
  for (const a of nobody) L.warn('action-nobody', `action ${a}`, `personne ne peut faire « ${a} » : tous les rôles qui pourraient la tenir ne la permettent pas`, 'ajoutez-la à la liste d’un rôle (allowedActions) si elle doit être possible');
  // propriétés : writableBy
  const rolesById = new Set(roles.map((r) => r.id));
  const machineWrites = machinesWrite(modelDoc);
  const unwritable = [];
  for (const k of rawClasses(modelDoc)) {
    arr(k.properties).forEach((p, j) => {
      if (!isObj(p) || typeof p.name !== 'string') return;
      const where = `classe ${k.id} properties[${j}] « ${p.name} »`;
      const by = arr(p.writableBy).filter((x) => typeof x === 'string');
      for (const id of by) if (!rolesById.has(id)) L.error('writableby-unknown-role', `${where}.writableBy`, `référence le rôle « ${id} », que le modèle ne définit pas : personne ne le tiendra`, `déclarez le rôle dans organisation.roles, ou corrigez le nom (rôles : ${[...rolesById].join(', ')})`);
      const playerCan = by.some((id) => obtainable.some((o) => o.id === id && ![ROLE.ADMIN, ROLE.MONITOR, ROLE.METAADMIN].includes(id)) && defOf(id) && roleCan(roles, id, 'setParam'));
      const adminCan = by.includes(ROLE.ADMIN) && roleCan(roles, ROLE.ADMIN, 'a:set');
      const machineCan = machineWrites.has(p.name);
      if (!by.length) { if (!machineCan) { L.warn('property-readonly', where, 'propriété modifiable par personne : writableBy est vide et aucune machine ne l’écrit', 'listez des rôles dans writableBy, ou ajoutez une action setProperty qui l’écrit'); unwritable.push(`${k.id}.${p.name}`); } else L.info('property-model-only', where, 'écrite seulement par les machines (writableBy vide)'); }
      else if (!playerCan && !adminCan && !machineCan && by.every((id) => rolesById.has(id))) { L.warn('property-unreachable', where, `modifiable par ${by.join(', ')} mais aucun de ces rôles n’a le droit de régler (setParam) ni de modifier (a:set) : personne ne peut l’écrire`, 'ajoutez setParam à ce rôle, ou changez writableBy'); unwritable.push(`${k.id}.${p.name}`); }
    });
  }
  L.data.unwritable = unwritable;
  const restricted = matrix.roles.filter((r) => r.restricted).length;
  L.summary = `${plural(roles.length, 'rôle')} (${restricted} restreint(s), ${roles.length - restricted} sans restriction « tout »), ${plural(nobody.length, 'action')} sans titulaire`;
  return L;
}

/** Les noms de propriétés qu’une machine écrit (setProperty cible `….nom`) ; une action opaque est supposée ne rien écrire de précis. */
function machinesWrite(modelDoc) {
  const names = new Set();
  const scan = (a) => { if (isObj(a) && a.kind === 'setProperty' && typeof a.target === 'string') { const m = /\.([A-Za-z][A-Za-z0-9_-]*)\s*$/.exec(a.target); if (m) names.add(m[1]); } };
  for (const m of rawMachines(modelDoc)) {
    for (const s of arr(m.states)) { arr(s?.onEnter).forEach(scan); arr(s?.onExit).forEach(scan); }
    for (const t of arr(m.transitions)) arr(t?.effect).forEach(scan);
  }
  return names;
}

/* =============================================================================================== 7. INTERFACES */
function layerInterfaces(ctx) {
  const L = new Layer('interfaces');
  if (!ctx.model) return L.skip('non exécutée : la structure est invalide');
  const model = ctx.model;
  const roles = model.organisation.roles;
  const obtainable = obtainableRoles(roles, ctx.sceneDoc);
  const classes = model.classes.filter((k) => !k.abstract).map((k) => resolveClass(model, k.id));
  const view = [];
  const playerRoles = obtainable.filter((o) => ![ROLE.ADMIN, ROLE.MONITOR, ROLE.METAADMIN].includes(o.id));
  // Un joueur cumule ses rôles : Participant (toujours, par sa session) + Editeur (a:grant) + les rôles que la scène lui affecte (`assignments`). Le droit de
  // régler (setParam) peut donc venir du Participant alors que la propriété n’est écrivable que par un rôle affecté (« Etudiant ») : on le tient pour modifiable.
  const participantSets = roleCan(roles, ROLE.PARTICIPANT, 'setParam');
  for (const o of playerRoles) {
    const def = roles.find((r) => r.id === o.id);
    const can = (a) => roleCan(roles, o.id, a);
    const canSet = can('setParam') || (o.id !== ROLE.PARTICIPANT && participantSets);
    const row = { role: o.id, defined: !!def, via: o.via, can: { select: can('select'), setParam: can('setParam'), addObject: can('addObject'), removeObject: can('removeObject'), setColor: can('setColor'), rename: can('rename') }, classes: [] };
    for (const k of classes) {
      const selectable = k.interaction.selectable !== false;
      const tooltip = k.properties.filter((p) => p.type !== 'ref');
      const editable = k.properties.filter((p) => p.writableBy.includes(o.id) && canSet);
      row.classes.push({ class: k.id, selectable, canSelect: selectable && can('select'), tooltip: tooltip.map((p) => p.name), editable: editable.map((p) => p.name), panel: o.id === ROLE.EDITOR && can('addObject') && selectable });
    }
    view.push(row);
  }
  // Les constats se jugent APRÈS avoir construit tous les rôles (l’ordre des rôles ne doit pas changer le verdict : un rôle affecté vient après Participant)
  const anyEditable = view.some((r) => r.classes.some((c) => c.editable.length));
  for (const row of view) {
    const o = row.role;
    if (o === ROLE.PARTICIPANT || !row.defined || !['Editeur'].includes(o)) {
      // un joueur cumule ses rôles (Participant + Editeur…) : on juge chaque rôle qui n'est pas un simple « complément » (Editeur)
      if (row.can.setParam && classes.length && !row.classes.some((c) => c.editable.length) && !anyEditable) L.warn('no-editable', `rôle ${o}`, 'peut régler (setParam) mais aucune propriété d’aucune classe ne lui est modifiable (writableBy) : l’info-bulle est toujours en lecture seule', 'ajoutez ce rôle à writableBy des propriétés à régler');
      if (row.can.select && !row.classes.some((c) => c.canSelect)) L.warn('nothing-selectable', `rôle ${o}`, 'peut sélectionner mais aucune classe concrète n’est sélectionnable', 'vérifiez interaction.selectable des classes');
    }
    if (o === ROLE.EDITOR && row.can.addObject && !row.classes.some((c) => c.panel)) L.warn('empty-panel', 'rôle Editeur', 'le pupitre 3D n’offrirait aucune classe (aucune classe concrète sélectionnable)', 'déclarez au moins une classe concrète sélectionnable');
  }
  const panel = classes.filter((k) => k.interaction.selectable !== false).map((k) => k.id);
  L.data = { rows: view, panelClasses: panel };
  const sel = classes.filter((k) => k.interaction.selectable !== false).length;
  L.summary = `${plural(view.length, 'rôle')} joueur(s) × ${plural(classes.length, 'classe')} concrète(s) ; le pupitre offre ${plural(panel.length, 'classe')}`;
  void sel; void describeClass; void PLAYER_ACTIONS;
  return L;
}

/* ================================================================================================= orchestration */
/**
 * La part statique du banc d’essai. @param {{model:object, scene:object, source?:{model:string,scene:string}}} docs  documents JSON bruts
 * @param {{layers?:string[], seed?:number}} [opts]
 * @returns {{ layers: object[], ctx: object }}  `ctx` : ce dont la part dynamique (bench.js) a besoin
 */
export function checkStatic(docs, { layers = LAYER_IDS } = {}) {
  const want = new Set(layers);
  const ctx = { modelDoc: docs.model, sceneDoc: docs.scene, source: docs.source ?? null, readErrors: docs.readErrors ?? [], model: null, scene: null, domain: null, world: null };
  const results = new Map();
  const timed = (id, fn) => { const t0 = performance.now(); const L = fn(); L.ms = Math.round(performance.now() - t0); results.set(id, L); return L; };

  // la structure est toujours calculée (les autres couches en dépendent) ; elle n’est rendue que si demandée
  const t0 = performance.now();
  const st = layerStructure(ctx);
  st.layer.ms = Math.round(performance.now() - t0);
  ctx.model = st.model; ctx.scene = st.scene; ctx.structureWarnings = st.warnings ?? [];
  results.set('structure', st.layer);

  timed('instanciation', () => { const r = layerInstanciation(ctx); ctx.domain = r.domain; ctx.world = r.world; return r.layer; });
  timed('roles', () => layerRoles(ctx));
  timed('comportements', () => checkBehaviors(ctx, new Layer('comportements'), { rawMachines, rawClasses, rawAgents, obtainableRoles, rawRoles, roleCan }));
  timed('procedures', () => checkProcedures(ctx, new Layer('procedures'), { rawProcedures, rawClasses, rawRoles, obtainableRoles, roleCan }));
  timed('agents', () => checkAgents(ctx, new Layer('agents'), { rawAgents, rawRoles, rawProcedures }));
  timed('interfaces', () => layerInterfaces(ctx));
  timed('appareils', () => checkDevices(ctx, new Layer('appareils')));

  for (const id of LAYER_IDS) if (!want.has(id)) results.get(id).skip('non demandée (option --layers)');
  return { layers: LAYER_IDS.map((id) => results.get(id)), ctx };
}

/** Le rapport (JSON) : les couches rendues + le statut global. */
export function buildReport({ layers, domain = null, source = null, startedAt = Date.now(), durationMs = 0, sandbox = null, notes = [] }) {
  const results = layers.map((l) => (l instanceof Layer ? l.result() : l));
  return {
    format: REPORT_FORMAT, version: 1, startedAt, durationMs,
    domain: domain && { id: domain.id ?? null, name: domain.name ?? null, source },
    status: overallStatus(results),
    layers: results,
    ...(sandbox ? { sandbox } : {}),
    ...(notes.length ? { notes } : {}),
  };
}

/* ================================================================================================ rendu texte */
const MARK = { ok: '✔', avertissement: '⚠', échec: '✗', 'non exécutée': '–' };
const LEVEL = { error: 'ERREUR ', warn: 'avert. ', info: 'info   ' };

/** Le rapport lisible (texte brut, 100 colonnes environ). `verbose` : les remarques d’information aussi. */
export function renderText(report, { verbose = true } = {}) {
  const out = [];
  out.push(`BANC D’ESSAI — domaine « ${report.domain?.id ?? '?'} »${report.domain?.name ? ` (${report.domain.name})` : ''}`);
  out.push(`Résultat global : ${MARK[report.status]} ${report.status.toUpperCase()}  —  ${new Date(report.startedAt).toISOString()}, ${(report.durationMs / 1000).toFixed(1)} s`);
  out.push('');
  for (const l of report.layers) {
    out.push(`${MARK[l.status]} ${l.title} — ${l.status}${l.summary ? ` : ${l.summary}` : ''}`);
    for (const f of l.findings) {
      if (f.level === 'info' && !verbose) continue;
      out.push(`    ${LEVEL[f.level]}${f.where ? `[${f.where}] ` : ''}${f.message}`);
      if (f.advice) out.push(`             → ${f.advice}`);
    }
  }
  for (const n of report.notes ?? []) out.push('', `Note : ${n}`);
  return out.join('\n');
}
