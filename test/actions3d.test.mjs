// Test du LOT M3 (actions 3D des machines : move, spawn, despawn, playClip), sans réseau ni serveur.
//   1. validation : arguments permis, obligatoires, types ; classe du spawn concrète ; machine seulement DÉCLARÉE : rien ne change ;
//      les actions toujours non exécutables (grant, revoke, startStep, completeStep) restent refusées ; défense en profondeur (compileMachines) ;
//   2. move : absolu, relatif, hors du monde (échec + annulation du dispatch entier), coordonnée non numérique, cible non-objet, entité hébergée ;
//   3. spawn : objet de la classe, position décalée, libellé à gabarit, machine démarrée, bornes par dispatch et du monde, contrainte imposée (M1) ;
//   4. despawn : retrait, ordre et instance rétablis sur annulation, propriétaire (heldBy), retrait en réponse à la sélection, bornes ;
//   5. playClip : modèle animé seulement, en boucle, une fois (once + clipAt), arrêt ; format d'anim inchangé sans « once » ;
//   6. analyse : modelActions seulement quand l'enregistrement en contient ; banc d'essai statique (constats M3, rien sans action 3D).
// Usage : node test/actions3d.test.mjs  (ou npm run test:actions3d)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDomain, ACTIONS_3D, IMPLEMENTED_ACTIONS } from '../public/js/metamodel.js';
import { sanitizeAnim, defaultAnim } from '../public/js/shared.js';
import { loadDomainDocs, DomainError } from '../server/domain.js';
import { World, MAX_OBJECTS } from '../server/world.js';
import { BehaviorEngine, compileMachines } from '../server/behavior.js';
import { analyze, modelActionStats } from '../server/analysis.js';
import { checkStatic } from '../server/domaincheck.js';
import { domainToXmi, convertXmi } from '../tools/xmi-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = (v) => JSON.stringify(v);
const clone = (v) => JSON.parse(J(v));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const readEx = (n) => JSON.parse(readFileSync(path.join(ROOT, 'docs', 'guide', 'exemples', n), 'utf8'));

/* ------------------------------------------------------------------ domaine d'essai */
const ROLES = [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' }];
const sig = (name, effect, extra = {}) => ({ from: 'S', to: 'S', on: 'signal', guard: `event.name = '${name}'`, effect, ...extra });
const MODEL = {
  format: 'xr-vem-domain', version: 1, id: 'm3', name: 'm3',
  organisation: { roles: ROLES, procedures: [] },
  classes: [
    { id: 'Bloc', machine: 'M', properties: [{ name: 'temperature', type: 'float', range: [-10, 40], default: 20 }] },
    { id: 'Fiole', machine: 'Jet', representation: { shape: 'sphere', s: 0.1 } },
    { id: 'Bulle', machine: 'Pop' },
    { id: 'Abstraite', abstract: true },
    { id: 'Chaude', properties: [{ name: 'temperature', type: 'float', range: [-10, 40], default: 30 }], constraints: ['self.temperature <= 25'], enforceConstraints: true },
    { id: 'Anim', machine: 'Clip', representation: { kind: 'model', model: 'm-0123abcd', category: 'animated' } },
  ],
  machines: [
    { id: 'M', initial: 'S', status: 'active', states: [{ name: 'S' }], transitions: [
      sig('mvAbs', [{ kind: 'move', x: 2, y: 1.5, z: -3 }]),
      sig('mvRel', [{ kind: 'move', z: 0.5, relative: true }]),
      sig('mvExpr', [{ kind: 'move', x: '{{self.temperature / 10}}' }]),
      sig('mvOut', [{ kind: 'setProperty', target: 'self.temperature', value: 22 }, { kind: 'move', x: 999 }]),
      sig('mvBad', [{ kind: 'move', x: 'self.label' }]),
      sig('mvActor', [{ kind: 'move', target: 'event.user', x: 1 }]),
      sig('spawn1', [{ kind: 'spawn', class: 'Fiole', y: 0.5, x: '{{1 + 1}}', label: 'Fiole de {{self.label}}' }]),
      sig('spawn3', [{ kind: 'spawn', class: 'Fiole' }, { kind: 'spawn', class: 'Fiole' }, { kind: 'spawn', class: 'Fiole' }]),
      sig('spawnFail', [{ kind: 'spawn', class: 'Fiole' }, { kind: 'move', x: 999 }]),
      sig('spawnHot', [{ kind: 'spawn', class: 'Chaude' }]),
      sig('spawnHigh', [{ kind: 'spawn', class: 'Fiole', y: 500 }]),
      sig('gone', [{ kind: 'despawn' }]),
      sig('goneThenSet', [{ kind: 'despawn' }, { kind: 'setProperty', target: 'self.temperature', value: 5 }]),
      sig('clipBloc', [{ kind: 'playClip', clip: 'x' }]),
    ] },
    { id: 'Jet', initial: 'Libre', status: 'active', states: [{ name: 'Libre' }, { name: 'Tenu' }], transitions: [
      { from: 'Libre', to: 'Tenu', on: 'user.select', effect: [{ kind: 'setProperty', target: 'self.holder', value: 'event.user' }] },
      { from: 'Tenu', to: 'Libre', on: 'signal', guard: "event.name = 'expire'", effect: [{ kind: 'despawn' }] },
      { from: 'Tenu', to: 'Libre', on: 'user.deselect', effect: [{ kind: 'setProperty', target: 'self.holder', value: null }, { kind: 'despawn' }] },
    ] },
    { id: 'Pop', initial: 'S', status: 'active', states: [{ name: 'S' }], transitions: [{ from: 'S', to: 'S', on: 'user.select', effect: [{ kind: 'despawn' }] }] },
    { id: 'Clip', initial: 'S', status: 'active', states: [{ name: 'S' }], transitions: [
      sig('play', [{ kind: 'playClip', clip: 'Ouvrir' }]),
      sig('once', [{ kind: 'playClip', clip: 'Ouvrir', once: true }]),
      sig('stop', [{ kind: 'playClip', clip: '' }]),
    ] },
  ],
};
const SCENE = {
  format: 'xr-vem-scene', version: 1, domain: 'm3',
  instances: [
    { id: 'obj-0', class: 'Bloc', label: 'Bloc A', p: [0, 1, 0] },
    { id: 'obj-1', class: 'Bloc', label: 'Bloc B', p: [1, 1, 0] },
    { id: 'obj-2', class: 'Bulle', label: 'Bulle', p: [2, 1, 0] },
    { id: 'obj-3', class: 'Anim', label: 'Hotte', p: [3, 1, 0] },
  ],
  assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Admin', who: 'admin' }],
};
const U = { kind: 'human', id: 'u1', name: 'Alice', roles: ['Participant'] };
let clock = 1_000_000;
const setup = (m = MODEL, s = SCENE, limits = {}) => {
  const d = loadDomainDocs(clone(m), clone(s));
  const w = new World({ domain: d });
  const e = new BehaviorEngine({ world: w, now: () => clock, limits });
  return { d, w, e };
};
const sendSig = (e, entity, name) => e.dispatch({ kind: 'signal', entity, name, actor: U });
const vd = (mut) => { const m = clone(MODEL); mut(m); return validateDomain(m); };
const errAt = (r, p, re) => r.errors.some((x) => x.path === p && (!re || re.test(x.msg)));

/* ============================================================================================ 1. validation */
section('1. Validation : actions 3D exécutables, arguments contrôlés');
check(['move', 'spawn', 'despawn', 'playClip'].every((k) => IMPLEMENTED_ACTIONS.includes(k)) && J(Object.keys(ACTIONS_3D)) === J(['move', 'spawn', 'despawn', 'playClip']), 'move, spawn, despawn, playClip sont exécutables (ACTIONS_3D)');
let r = validateDomain(clone(MODEL));
check(r.ok, 'domaine d’essai valide (les quatre actions dans des machines ACTIVES)', J(r.errors));
const ex = validateDomain(readEx('labo-actions3d.xrm.json'));
check(ex.ok && ex.warnings.length === 0, 'exemple labo-actions3d : valide, sans avertissement', J(ex.errors.concat(ex.warnings)));
r = vd((m) => { m.machines[0].transitions[0].effect[0].vitesse = 2; });
check(!r.ok && errAt(r, 'machines[0].transitions[0].effect[0].vitesse', /argument inconnu.*permis : target, x, y, z, relative/), 'argument inconnu (coquille) : erreur sur son chemin, avec la liste des permis', J(r.errors));
r = vd((m) => { m.machines[0].transitions[0].effect = [{ kind: 'move', relative: true }]; });
check(!r.ok && errAt(r, 'machines[0].transitions[0].effect[0]', /au moins une coordonnée/), 'move sans coordonnée : erreur');
r = vd((m) => { m.machines[0].transitions[1].effect[0].relative = 'oui'; });
check(!r.ok && errAt(r, 'machines[0].transitions[1].effect[0].relative', /vrai ou faux/), 'relative non booléen : erreur');
r = vd((m) => { m.machines[0].transitions[6].effect = [{ kind: 'spawn' }]; });
check(!r.ok && errAt(r, 'machines[0].transitions[6].effect[0].class', /obligatoire/), 'spawn sans classe : erreur');
r = vd((m) => { m.machines[0].transitions[6].effect[0].class = 'Fantome'; });
check(!r.ok && errAt(r, 'machines[0].transitions[6].effect[0].class', /classe inconnue/), 'spawn d’une classe inconnue : erreur');
r = vd((m) => { m.machines[0].transitions[6].effect[0].class = 'Abstraite'; });
check(!r.ok && errAt(r, 'machines[0].transitions[6].effect[0].class', /abstraite/), 'spawn d’une classe abstraite : erreur');
r = vd((m) => { m.machines[3].transitions[0].effect = [{ kind: 'playClip' }]; });
check(!r.ok && errAt(r, 'machines[3].transitions[0].effect[0].clip', /obligatoire/), 'playClip sans clip : erreur');
r = vd((m) => { m.machines[3].transitions[1].effect[0].once = 1; });
check(!r.ok && errAt(r, 'machines[3].transitions[1].effect[0].once', /vrai ou faux/), 'once non booléen : erreur');
r = vd((m) => { m.machines[0].status = 'declared'; m.machines[0].transitions[0].effect = [{ kind: 'spawn', vitesse: 3 }, { kind: 'move' }]; });
check(r.ok, 'machine seulement DÉCLARÉE : arguments libres, comme avant (on décrit, on n’exécute pas)', J(r.errors));
r = vd((m) => { m.machines[0].transitions[0].effect = [{ kind: 'grant', role: 'Admin' }, { kind: 'completeStep' }]; });
check(!r.ok && errAt(r, 'machines[0].transitions[0].effect[0].kind', /pas encore exécutable/) && errAt(r, 'machines[0].transitions[0].effect[1].kind', /pas encore exécutable/), 'grant, completeStep : toujours refusées dans une machine active');
const rawOk = validateDomain(clone(MODEL)).domain;
const compileErr = (mut) => { const v = clone(rawOk); mut(v); try { compileMachines(v); return null; } catch (e) { return e; } };
let ce = compileErr((v) => { v.machines[0].transitions[0].effect[0].vitesse = 2; });
check(ce instanceof DomainError && /vitesse.*argument inconnu/.test(ce.message), 'compileMachines recontrôle les arguments (défense en profondeur)', ce?.message);
ce = compileErr((v) => { v.machines[0].transitions[6].effect[0].class = 'Abstraite'; });
check(ce instanceof DomainError && /n’est pas une classe concrète/.test(ce.message), 'compileMachines recontrôle la classe du spawn', ce?.message);

/* ============================================================================================ 2. move */
section('2. move');
{
  const { w, e } = setup();
  const o = w.objects.get('obj-0');
  let res = sendSig(e, 'obj-0', 'mvAbs');
  check(res.ok && J(o.p) === J([2, 1.5, -3]) && res.changes.some((c) => c.type === 'move' && c.entity === 'obj-0' && J(c.from) === J([0, 1, 0]) && J(c.to) === J([2, 1.5, -3]) && c.by === 'u1'), 'absolu : position changée ; changement « move » (de, vers, par)', J(res));
  res = sendSig(e, 'obj-0', 'mvRel');
  check(res.ok && J(o.p) === J([2, 1.5, -2.5]), 'relatif : décalage de 0,5 m en z', J(o.p));
  res = sendSig(e, 'obj-0', 'mvAbs');
  res = sendSig(e, 'obj-0', 'mvAbs');
  check(res.ok && !res.changes.some((c) => c.type === 'move'), 'même position : aucun changement');
  res = sendSig(e, 'obj-1', 'mvExpr');
  check(res.ok && J(w.objects.get('obj-1').p) === J([2, 1, 0]), 'coordonnée calculée par une expression ({{self.temperature / 10}} : 1 → 2)', J(w.objects.get('obj-1').p));
  const before = J(o);
  res = sendSig(e, 'obj-0', 'mvOut');
  check(!res.ok && res.reason === 'action-failed' && /position hors du monde/.test(res.detail) && J(o) === before, 'hors du monde : l’action échoue et le dispatch ENTIER est annulé (température comprise)', J(res));
  res = sendSig(e, 'obj-0', 'mvBad');
  check(!res.ok && /nombre attendu/.test(res.detail), 'coordonnée non numérique : échec', J(res));
  res = sendSig(e, 'obj-0', 'mvActor');
  check(!res.ok && /un objet de la scène est attendu/.test(res.detail), 'cible qui n’est pas un objet (un acteur) : échec', J(res));
  check(e.host({ id: 'ag-1', label: 'Agent', p: [0, 0, 0], sel: null }, 'M') && !sendSig(e, 'ag-1', 'mvAbs').ok, 'entité hébergée (personne d’un agent) : move échoue (ce n’est pas un objet de la scène)');
}

/* ============================================================================================ 3. spawn */
section('3. spawn');
{
  const { w, e } = setup();
  const n0 = w.objects.size, next0 = w.nextObj;
  let res = sendSig(e, 'obj-0', 'spawn1');
  const sp = res.changes?.find((c) => c.type === 'spawn');
  const o = sp && w.objects.get(sp.entity);
  check(res.ok && o && o.classId === 'Fiole' && w.objects.size === n0 + 1 && sp.by === 'u1', 'un objet neuf de la classe Fiole', J(res));
  check(o && J(o.p) === J([2, 1.5, 0]) && o.label === 'Fiole de Bloc A' && o.s === 0.1, 'position = celle de self décalée (x {{1 + 1}}, y 0,5) ; libellé à gabarit ; représentation de la classe', J(o));
  check(e.stateOf(o?.id)?.state === 'Libre', 'sa machine (Jet) démarre aussitôt dans son état initial', J(e.stateOf(o?.id)));
  res = sendSig(e, 'obj-0', 'spawnFail');
  check(!res.ok && w.objects.size === n0 + 1 && w.nextObj === next0 + 1 && !e.stateOf(`obj-${next0 + 1}`), 'spawn puis action en échec : l’objet n’est PAS créé, le compteur d’identifiants est rendu', J({ res, n: w.objects.size, next: w.nextObj }));
  res = sendSig(e, 'obj-0', 'spawnHigh');
  check(!res.ok && /position hors du monde/.test(res.detail), 'spawn hors du monde : échec');
  const lim = setup(MODEL, SCENE, { spawns: 2 });
  res = sendSig(lim.e, 'obj-0', 'spawn3');
  check(!res.ok && res.reason === 'action-limit' && lim.w.objects.size === 4, `plus de spawns que la borne par dispatch : action-limit, rien de créé (borne par défaut : 8)`, J(res));
  const full = setup();
  for (let i = full.w.objects.size; i < MAX_OBJECTS; i++) full.w.addObject({ classId: 'Bloc', p: [0, 1, 0] });
  res = sendSig(full.e, 'obj-0', 'spawn1');
  check(!res.ok && /nombre maximal d’objets/.test(res.detail) && full.w.objects.size === MAX_OBJECTS, `monde plein (${MAX_OBJECTS} objets) : spawn échoue`, J(res));
  res = sendSig(e, 'obj-0', 'spawnHot');
  check(!res.ok && res.cause === 'constraint' && w.objects.size === n0 + 1 && ![...w.objects.values()].some((x) => x.classId === 'Chaude'), 'lot M1 : l’objet créé violerait une contrainte imposée : dispatch annulé, rien de créé (cause « constraint »)', J(res));
}

/* ============================================================================================ 4. despawn */
section('4. despawn');
{
  const { w, e } = setup();
  const order = [...w.objects.keys()];
  let res = sendSig(e, 'obj-1', 'goneThenSet');
  check(!res.ok && /n’est pas une entité|objet de la cible/.test(res.detail) && J([...w.objects.keys()]) === J(order) && e.stateOf('obj-1')?.state === 'S', 'despawn puis action sur l’objet retiré : échec ; objet, ordre de la scène et machine RÉTABLIS', J({ res, keys: [...w.objects.keys()] }));
  res = sendSig(e, 'obj-1', 'gone');
  check(res.ok && !w.objects.has('obj-1') && e.stateOf('obj-1') === null && res.changes.some((c) => c.type === 'despawn' && c.entity === 'obj-1' && c.label === 'Bloc B' && !c.heldBy) && !res.changes.some((c) => c.type === 'state' && c.entity === 'obj-1'), 'despawn de self : objet et machine retirés ; pas d’état diffusé pour lui', J(res));
  // tenu AVANT le dispatch : heldBy
  sendSig(e, 'obj-0', 'spawn1');
  const fid = [...w.objects.values()].find((o) => o.classId === 'Fiole').id;
  e.dispatch({ kind: 'user.select', entity: fid, actor: U });
  res = sendSig(e, fid, 'expire');
  check(res.ok && !w.objects.has(fid) && res.changes.find((c) => c.type === 'despawn')?.heldBy === 'u1', 'objet TENU retiré par la minuterie / un signal : heldBy = qui le tenait (l’analyse clôt sa sélection)', J(res));
  // lâché puis retiré dans le même dispatch : pas de heldBy (la désélection est déjà un changement)
  sendSig(e, 'obj-0', 'spawn1');
  const f2 = [...w.objects.values()].find((o) => o.classId === 'Fiole').id;
  e.dispatch({ kind: 'user.select', entity: f2, actor: U });
  res = e.dispatch({ kind: 'user.deselect', entity: f2, actor: U });
  check(res.ok && !w.objects.has(f2) && !res.changes.find((c) => c.type === 'despawn').heldBy, 'lâché puis jeté dans le même dispatch : pas de heldBy', J(res));
  // retiré en réponse à la sélection
  res = e.dispatch({ kind: 'user.select', entity: 'obj-2', actor: U });
  check(res.ok && !w.objects.has('obj-2') && !res.changes.find((c) => c.type === 'despawn').heldBy, 'sélection → despawn (bulle qui éclate) : requête acceptée, objet retiré', J(res));
  const lim = setup(MODEL, SCENE, { despawns: 0 });
  res = sendSig(lim.e, 'obj-1', 'gone');
  check(!res.ok && res.reason === 'action-limit' && lim.w.objects.has('obj-1'), 'borne de retraits par dispatch : action-limit (par défaut : 8)', J(res));
}

/* ============================================================================================ 5. playClip */
section('5. playClip');
{
  const { w, e } = setup();
  const o = w.objects.get('obj-3');
  check(o.kind === 'model' && o.category === 'animated' && o.anim.clip === '', 'objet de classe Anim : modèle animé, sans clip');
  let res = sendSig(e, 'obj-3', 'play');
  check(res.ok && o.anim.clip === 'Ouvrir' && !('once' in o.anim) && res.changes.some((c) => c.type === 'clip' && c.clip === 'Ouvrir' && !c.once), 'en boucle : anim.clip = « Ouvrir », sans champ de plus', J(o.anim));
  res = sendSig(e, 'obj-3', 'play');
  check(res.ok && !res.changes.some((c) => c.type === 'clip'), 'même clip en boucle : aucun changement');
  clock = 2_000_000;
  res = sendSig(e, 'obj-3', 'once');
  check(res.ok && o.anim.once === true && o.anim.clipAt === 2_000_000 && res.changes.some((c) => c.type === 'clip' && c.once), 'une fois : once + clipAt = horloge du serveur', J(o.anim));
  clock = 2_000_500;
  res = sendSig(e, 'obj-3', 'once');
  check(res.ok && o.anim.clipAt === 2_000_500, 'rejoué : nouvel instant de départ (le clip repart du début chez tous)');
  res = sendSig(e, 'obj-3', 'stop');
  check(res.ok && o.anim.clip === '' && !('once' in o.anim) && !('clipAt' in o.anim), '« » : arrête le clip (once et clipAt retirés)', J(o.anim));
  res = sendSig(e, 'obj-0', 'clipBloc');
  check(!res.ok && /n’est pas un modèle animé/.test(res.detail), 'playClip sur une primitive : échec (et annulation)', J(res));
  const kept = sanitizeAnim({ ...defaultAnim(), clip: 'Ouvrir', once: true, clipAt: 2_000_000 });
  check(kept.once === true && kept.clipAt === 2_000_000, 'sanitizeAnim garde once et clipAt valides (relecture de world.json, diffusion)');
  check(J(sanitizeAnim({ ...defaultAnim(), clip: 'x' })) === J(sanitizeAnim({ ...defaultAnim(), clip: 'x', once: 'oui', clipAt: -1 })) && !('once' in sanitizeAnim(defaultAnim())), 'sanitizeAnim : sans once valide, le format d’avant exactement');
}

/* ============================================================================================ 6. analyse, banc d'essai */
section('6. Analyse et banc d’essai statique');
{
  const ev = [
    { ts: 1000, e: 'join', uid: 'u1', name: 'Alice' },
    { ts: 1100, e: 'scene', op: 'move', id: 'obj-0', p: [0, 1, 0.4], cause: 'model', by: 'u1' },
    { ts: 1200, e: 'scene', op: 'add', id: 'obj-5', label: 'Échantillon', classId: 'Echantillon', p: [1, 1.4, -2], cause: 'model', by: 'u1' },
    { ts: 1300, e: 'scene', op: 'add', id: 'obj-6', label: 'Admin', p: [0, 1, 0], by: 'admin' },
    { ts: 3700, e: 'scene', op: 'remove', id: 'obj-5', cause: 'model', by: 'u1' },
    { ts: 3800, e: 'scene', op: 'clip', id: 'obj-3', clip: 'Ouvrir', once: true, cause: 'model' },
  ];
  const st = modelActionStats(ev, (id) => (id === 'obj-5' ? 'Échantillon' : id));
  check(st && st.spawn === 1 && st.despawn === 1 && st.move === 1 && st.clip === 1 && J(st.byClass) === J({ Echantillon: 1 }), 'modelActions : spawn, despawn, move, clip comptés (l’ajout par l’administration ne compte pas)', J(st));
  const o5 = st?.byObject.find((o) => o.id === 'obj-5');
  check(o5 && o5.lifeSec === 2.5 && o5.classId === 'Echantillon' && o5.label === 'Échantillon', 'par objet : durée de vie d’un objet apparu puis retiré (2,5 s)', J(o5));
  const a = analyze({ meta: { startedAt: 1000 }, events: ev });
  const a0 = analyze({ meta: { startedAt: 1000 }, events: ev.filter((x) => x.cause !== 'model') });
  check(a.modelActions?.spawn === 1 && !('modelActions' in a0) && modelActionStats([]) === null, 'analyze : « modelActions » présent seulement quand l’enregistrement contient des actions 3D');

  const layer = (m, s) => checkStatic({ model: clone(m), scene: clone(s) }).layers.find((l) => l.id === 'comportements');
  const L = layer(readEx('labo-actions3d.xrm.json'), readEx('labo-actions3d.xrs.json'));
  check(L.findings.every((f) => f.level !== 'error' && f.level !== 'warn') && L.findings.some((f) => f.code === 'actions-3d' && /Glisse \(move ×3\)/.test(f.message)), 'exemple : aucune erreur ni avertissement ; constat « actions-3d » par machine', J(L.findings));
  check(L.findings.some((f) => f.code === 'sim-no-instance' && /n’apparaissent que par spawn/.test(f.message)), 'classe qui n’apparaît que par spawn : dit comme tel (jouée sur le serveur éphémère)');
  const m2 = clone(MODEL);
  m2.machines[1].transitions = m2.machines[1].transitions.filter((t) => !t.effect.some((x) => x.kind === 'despawn'));
  m2.machines[2].transitions[0].effect = [{ kind: 'setProperty', target: 'self.holder', value: 'event.user' }];
  m2.machines[0].transitions = m2.machines[0].transitions.filter((t) => !t.effect.some((x) => x.kind === 'despawn'));
  m2.machines[0].transitions.push({ from: 'S', to: 'S', on: 'time', effect: [{ kind: 'spawn', class: 'Fiole' }] });
  const L2 = layer(m2, SCENE);
  const has = (code, level) => L2.findings.some((f) => f.code === code && f.level === level);
  check(has('move-out-of-world', 'error') && has('spawn-never-removed', 'warn') && has('spawn-on-time', 'warn') && has('clip-not-animated', 'warn'), 'constats : move hors du monde (erreur), objets jamais retirés, spawn sur le temps sans garde, clip sur une primitive (avertissements)', J(L2.findings.filter((f) => f.level !== 'info')));
  const xm = clone(MODEL);
  const back = convertXmi(domainToXmi(xm));
  const effects = (m) => J(m.machines.map((mm) => [mm.states.map((s) => [s.onEnter, s.onExit]), mm.transitions.map((t) => t.effect)]));
  check(back.ok && effects(back.domain) === effects(validateDomain(xm).domain), 'XMI : aller-retour des quatre actions 3D à l’identique (lignes « kind clé=valeur » de l’effet)', J(back.report?.errors ?? back.errors));
  const lc = layer(readEx('labo-contraintes.xrm.json'), readEx('labo-contraintes.xrs.json'));
  check(!lc.findings.some((f) => /3d|spawn|clip|move-out/.test(f.code)), 'domaine sans action 3D : aucun constat de plus (équivalence)');
}

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
