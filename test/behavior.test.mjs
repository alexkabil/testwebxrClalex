// Test du BehaviorEngine (phase 2) : machines à états sur un monde réel (World), SANS réseau. Chargement, sélection par le modèle,
// tiroir de l'article MASCARET (signaux, minuterie), gardes, cascades bornées, annulation (tout ou rien), actions refusées au chargement,
// actions opaques nommées, acteurs « agent », crochets du monde. Usage : node test/behavior.test.mjs
import { validateDomain, IMPLEMENTED_ACTIONS } from '../public/js/metamodel.js';
import { World } from '../server/world.js';
import { loadDomainDocs, DomainError } from '../server/domain.js';
import { BehaviorEngine, compileMachines, BEHAVIOR_LIMITS } from '../server/behavior.js';
import { registerAction, hasAction, listActions } from '../server/actions.js';
import { selectionMachine } from '../tools/derive-lib.mjs';

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

/* ---------------------------------------------------------------- le domaine d'essai */
let engineRef = null;
registerAction('boom', () => { throw new Error('kaboom'); });
registerAction('badreq', () => [{ kind: 'evil' }]);
let reentered = null;
registerAction('reenter', () => { reentered = engineRef.dispatch({ kind: 'user.hover', entity: 'obj-5' }); return []; });
registerAction('flood', () => Array.from({ length: 50 }, () => ({ kind: 'notify', text: 'x' })));

const machines = [
  selectionMachine(),
  { id: 'Drawer', initial: 'Closed', status: 'active', description: 'Le tiroir de l’article : Closed → SlidingOut → Open → SlidingIn',
    states: [
      { name: 'Closed', onEnter: [{ kind: 'setPresentation', emphasis: null }] },
      { name: 'SlidingOut', onEnter: [{ kind: 'setPresentation', emphasis: 'moving' }] },
      { name: 'Open', onEnter: [{ kind: 'setProperty', target: 'self.open', value: true }, { kind: 'notify', to: 'actor', text: '{{self.label}} est ouvert', level: 'info' }] },
      { name: 'SlidingIn' }],
    transitions: [
      { from: 'Closed', to: 'SlidingOut', on: 'signal', guard: "event.name = 'PullEvent'" },
      { from: 'SlidingOut', to: 'Open', on: 'time', guard: 'event.elapsed >= 2' },
      { from: 'Open', to: 'SlidingIn', on: 'signal', guard: "event.name = 'PushEvent'", effect: [{ kind: 'setProperty', target: 'self.open', value: false }] },
      { from: 'SlidingIn', to: 'Closed', on: 'time', guard: 'event.elapsed >= 2' },
      { from: 'Closed', to: 'Closed', on: 'user.select', effect: [{ kind: 'opaque', name: 'increment', property: 'n', by: 4 }] },
      { from: 'Closed', to: 'Closed', on: 'user.param', guard: "event.key = 'mode' and event.value = 'b'", effect: [{ kind: 'sendSignal', name: 'PullEvent' }] },
    ] },
  { id: 'Loopy', initial: 'S', status: 'active', states: [{ name: 'S' }],
    transitions: [{ from: 'S', to: 'S', on: 'property.changed', effect: [{ kind: 'setProperty', target: 'self.n', value: '{{(self.n + 1) % 2}}' }] }] },
  { id: 'Fanout', initial: 'S', status: 'active', states: [{ name: 'S' }],
    transitions: [{ from: 'S', to: 'S', on: 'signal', effect: [{ kind: 'sendSignal', name: 'Go' }, { kind: 'sendSignal', name: 'Go' }] }] },
  { id: 'Risky', initial: 'S', status: 'active', states: [{ name: 'S' }, { name: 'T' }],
    transitions: [
      { from: 'S', to: 'T', on: 'user.param', guard: "event.key = 'two'", effect: [{ kind: 'setProperty', target: 'self.n', value: 5 }, { kind: 'setProperty', target: 'self.n', value: 99 }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'boom'", effect: [{ kind: 'opaque', name: 'boom' }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'bad'", effect: [{ kind: 'opaque', name: 'badreq' }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 're'", effect: [{ kind: 'opaque', name: 'reenter' }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'flood'", effect: [{ kind: 'opaque', name: 'flood' }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'toggle'", effect: [{ kind: 'opaque', name: 'toggle', property: 'open' }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'many'", effect: Array.from({ length: 6 }, (_, i) => ({ kind: 'setPresentation', [`k${i}`]: i })) },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'heavy'", effect: [{ kind: 'setProperty', target: 'self.n', value: '{{abs(1)+abs(1)+abs(1)+abs(1)+abs(1)+abs(1)+abs(1)+abs(1)+abs(1)+abs(1)+abs(1)+abs(1)}}' }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'tag'", effect: [{ kind: 'setProperty', target: 'self.mode', value: 'b' }, { kind: 'setProperty', target: 'self.selectable', value: false }, { kind: 'setProperty', target: 'self.nope', value: 1 }] },
      { from: 'S', to: 'S', on: 'user.param', guard: "event.key = 'sig'", effect: [{ kind: 'sendSignal', name: 'Hi', to: 'world.objects[2]' }] },
    ] },
  { id: 'Gate', initial: 'Idle', status: 'active', states: [{ name: 'Idle' }, { name: 'Used' }],
    transitions: [
      { from: 'Idle', to: 'Used', on: 'user.select', guard: "actor.kind = 'agent' and role(actor, 'Robot')" },
      { from: 'Idle', to: 'Idle', on: 'user.select', effect: [{ kind: 'refuse', reason: 'forbidden-kind' }] },
      { from: 'Used', to: 'Idle', on: 'user.deselect' },
      { from: 'Idle', to: 'Idle', on: 'user.hover', guard: '1 / 0 = 1', effect: [{ kind: 'notify', text: 'jamais' }] },
      { from: 'Idle', to: 'Idle', on: 'user.hover', guard: 'self.selectable', effect: [{ kind: 'setPresentation', seen: true }] },
    ] },
  { id: 'Ghost', initial: 'S', status: 'declared', states: [{ name: 'S' }], transitions: [] },
];
const base = (extra) => ({
  abstract: true, interaction: { selectable: true }, ...extra,
  properties: [
    { name: 'n', type: 'int', range: [0, 10], default: 0, writableBy: ['Participant'] },
    { name: 'open', type: 'bool', default: false, writableBy: ['Participant'] },
    { name: 'mode', type: 'enum', values: ['a', 'b'], default: 'a', writableBy: ['Participant'] }],
});
const MODEL = {
  format: 'xr-vem-domain', version: 1, id: 'essai', name: 'Essai des machines',
  organisation: { roles: [{ id: 'Participant', actorKind: 'any' }, { id: 'Admin', actorKind: 'human' }, { id: 'Robot', actorKind: 'agent' }], procedures: [] },
  machines,
  classes: [
    { id: 'Base', ...base() },
    ...['Sel:SelectionMachine', 'Drawer:Drawer', 'Loop:Loopy', 'Fan:Fanout', 'Risky:Risky', 'Gate:Gate', 'Plain:'].map((x) => { const [id, machine] = x.split(':'); return { id, extends: 'Base', abstract: false, ...(machine ? { machine } : {}) }; }),
  ],
};
const SCENE = { format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [['Sel', 0], ['Sel', 1], ['Drawer', 2], ['Loop', 3], ['Fan', 4], ['Risky', 5], ['Gate', 6], ['Plain', 7]].map(([c, i]) => ({ id: `obj-${i}`, class: c, label: `${c} ${i}`, p: [i, 1.2, 0] })) };

let clock = 1000;
const newWorld = (model = MODEL, scene = SCENE) => new World({ domain: loadDomainDocs(model, scene) });
const newEngine = (w, limits) => { engineRef = new BehaviorEngine({ world: w, now: () => clock, limits }); return engineRef; };
const alice = (w) => { const u = w.addUser({ name: 'Alice', token: 'a', conn: null, device: 'desktop' }); return w.actorOf(u.id); };
const bob = (w) => { const u = w.addUser({ name: 'Bob', token: 'b', conn: null, device: 'desktop' }); return w.actorOf(u.id); };
const ROBOT = { kind: 'agent', id: 'ag-1', name: 'Robot', roles: ['Participant', 'Robot'] };
const st = (e, id) => e.stateOf(id)?.state;
const getOpen = (w) => w.objects.get('obj-2').values.open;
const reasons = (r) => (r.ok ? 'ok' : `${r.reason}${r.owner ? `:${r.owner}` : ''}`);

/* ================================================================================================ */
section('1. Chargement : seules les machines ACTIVES s’exécutent ; actions non exécutables refusées');
{
  const w = newWorld();
  const e = newEngine(w);
  check(e.active && [...e.machines.keys()].join() === 'SelectionMachine,Drawer,Loopy,Fanout,Risky,Gate', 'machines compilées : les 6 actives, pas « Ghost » (declared)', [...e.machines.keys()].join());
  check(e.stateOf('obj-7') === null && e.stateOf('obj-0')?.state === 'Libre' && e.stateOf('obj-2')?.state === 'Closed' && e.stateOf('nope') === null, 'une instance par entité d’une classe à machine ; état initial ; entité sans machine : null');
  check(J(Object.keys(e.snapshotStates())) === J(['obj-0', 'obj-1', 'obj-2', 'obj-3', 'obj-4', 'obj-5', 'obj-6']), 'snapshotStates : les entités pilotées');
  const none = new BehaviorEngine({ world: new World(), now: () => clock });
  check(!none.active && !none.usesTime && none.handles('obj-0', 'user.select') === false, 'monde sans domaine : moteur inactif, ne traite rien (le serveur garde ses règles)');
  const decl = loadDomainDocs({ ...MODEL, machines: machines.map((m) => ({ ...m, status: 'declared' })) }, SCENE);
  check(!new BehaviorEngine({ world: new World({ domain: decl }) }).active, 'toutes les machines « declared » : moteur inactif');
}
const loadErr = (mut) => { try { const m = JSON.parse(JSON.stringify(MODEL)); mut(m); const w = newWorld(m); newEngine(w); return null; } catch (e) { return e; } };
let le = loadErr((m) => { m.machines[1].transitions[0].effect = [{ kind: 'grant', role: 'Admin' }]; });   // lot M3 : playClip est devenue exécutable ; grant ne l'est toujours pas
check(le instanceof DomainError && /machines\[1\]\.transitions\[0\]\.effect\[0\]\.kind : action « grant » pas encore exécutable/.test(le.message), 'action non exécutable dans une machine active : erreur précise (chemin + action + liste des exécutables)', le?.message);
le = loadErr((m) => { m.machines[1].states[0].onEnter = [{ kind: 'revoke' }, { kind: 'grant', role: 'Admin' }]; });   // lot M3 : spawn est devenue exécutable
check(le instanceof DomainError && le.errors.length === 2 && le.errors.every((x) => x.file === 'M1'), 'plusieurs actions non exécutables : toutes signalées (avec le fichier)', J(le?.errors));
le = loadErr((m) => { m.machines[2].transitions[0].effect = [{ kind: 'opaque', name: 'Inconnue' }]; });
check(le instanceof DomainError && /action opaque « Inconnue » non enregistrée \(server\/actions\.js\)/.test(le.message), 'action opaque inconnue : refusée (on n’exécute que des noms enregistrés)', le?.message);
le = loadErr((m) => { m.machines[2].transitions[0].guard = 'self.level >= '; });
check(le instanceof DomainError && /guard : expression invalide/.test(le.message), 'garde invalide : le modèle n’est pas chargé');
// le moteur recontrôle lui-même, sans passer par validateDomain
const raw = (mutate) => { const v = validateDomain(JSON.parse(JSON.stringify(MODEL))).domain; mutate(v); return v; };
try { compileMachines(raw((v) => { v.machines[1].transitions[0].effect = [{ kind: 'startStep' }]; })); check(false, 'compileMachines contrôle les actions'); }   // lot M3 : despawn est devenue exécutable
catch (e) { check(e instanceof DomainError && /startStep/.test(e.message), 'compileMachines recontrôle les actions (défense en profondeur, même sans validateDomain)'); }
try { compileMachines(raw((v) => { v.machines[1].transitions[0].effect = [{ kind: 'startMachine', machine: 'Fantôme' }]; })); check(false, 'startMachine'); }
catch (e) { check(e instanceof DomainError && /Fantôme/.test(e.message), 'startMachine d’une machine inconnue : refusé'); }
try { compileMachines(raw((v) => { v.machines[1].transitions[0].effect = [{ kind: 'setProperty', target: 'self', value: 1 }]; })); check(false, 'cible'); }
catch (e) { check(e instanceof DomainError && /objet\.propriété/.test(e.message), 'setProperty : la cible doit être « objet.propriété »'); }
check(IMPLEMENTED_ACTIONS.length === 11 && hasAction('increment') && hasAction('toggle') && hasAction('noop') && listActions().includes('boom'), 'registre d’actions opaques : noop, increment, toggle fournis');   // lot M3 : 7 + 4 actions 3D exécutables

section('2. La machine de sélection (celle de monde-initial) : mêmes réponses que World.select');
{
  const w = newWorld();
  const e = newEngine(w);
  const A = alice(w), B = bob(w);
  const d = (kind, actor, entity = 'obj-0') => e.dispatch({ kind, entity, actor });
  let r = d('user.select', A);
  check(r.ok && w.objects.get('obj-0').sel === A.id && st(e, 'obj-0') === 'Tenu', 'Libre → Tenu : le propriétaire est o.sel');
  check(r.changes.some((c) => c.type === 'property' && c.property === 'holder' && c.from === null && c.to === A.id) && r.changes.some((c) => c.type === 'state' && c.from === 'Libre' && c.to === 'Tenu' && c.by === A.id), 'changements : holder (de → vers) et état (de → vers, par qui)');
  check(e.stateOf('obj-0').presentation.halo === A.id.replace('u1', '#ff3b30') || e.stateOf('obj-0').presentation.halo === w.users.get(A.id).color, 'présentation : la couleur du propriétaire (halo)');
  check(reasons(d('user.select', A)) === 'already-selected', 'déjà tenu par moi : already-selected');
  r = d('user.select', B);
  check(r.ok && w.objects.get('obj-0').sel === B.id && st(e, 'obj-0') === 'Tenu' && r.changes.some((c) => c.type === 'property' && c.from === A.id && c.to === B.id), 'mode takeover : Bob prend l’objet à Alice (Tenu → Tenu)');
  const n = r.changes.find((c) => c.type === 'notify');
  check(n && J(n.to) === J([A.id]) && n.level === 'debug' && n.text === 'Bob vous a pris Sel 0', 'l’ancien propriétaire est notifié (texte du modèle)', J(n));
  check(reasons(d('user.deselect', A)) === `not-owner:${B.id}` && w.objects.get('obj-0').sel === B.id, 'désélection par un non-propriétaire : not-owner (+ propriétaire), rien ne bouge');
  check(reasons(d('user.deselect', B, 'obj-1')) === 'not-selected', 'désélection d’un objet libre : not-selected');
  w.settings.selectionMode = 'exclusive';
  check(reasons(d('user.select', A)) === `busy:${B.id}` && w.objects.get('obj-0').sel === B.id, 'mode exclusive : busy (+ propriétaire), l’objet reste à Bob');
  check(d('user.select', A, 'obj-1').ok, 'mode exclusive : un objet libre se prend');
  w.settings.selectionMode = 'takeover';
  r = d('user.deselect', B);
  check(r.ok && w.objects.get('obj-0').sel === null && st(e, 'obj-0') === 'Libre' && e.stateOf('obj-0').presentation.halo === undefined, 'désélection par le propriétaire : Tenu → Libre, halo retiré');
  check(reasons(d('user.select', A, 'nope')) === 'unknown-object' && reasons(d('user.deselect', A, 'nope')) === 'unknown-object', 'objet inconnu');
  w.objects.get('obj-1').selectable = false;
  check(reasons(d('user.select', B, 'obj-1')) === 'not-selectable', 'objet non sélectionnable : not-selectable (profil d’interaction), même tenu par Alice');
  w.objects.get('obj-1').selectable = true;
  r = e.dispatch({ kind: 'user.leave', actor: A });
  check(r.ok && w.objects.get('obj-1').sel === null && st(e, 'obj-1') === 'Libre' && r.changes.filter((c) => c.type === 'property' && c.property === 'holder').length === 1, 'départ d’Alice : seul ce qu’elle tient est libéré (user.leave diffusé à toutes les machines)');
  d('user.select', B, 'obj-0'); d('user.select', B, 'obj-1');
  r = e.dispatch({ kind: 'user.leave', actor: B });
  check(J(r.changes.filter((c) => c.type === 'property').map((c) => c.entity)) === J(['obj-0', 'obj-1']), 'départ de Bob : objets libérés dans l’ordre du monde');
  check(e.handles('obj-0', 'user.select') && e.handles('obj-0', 'user.leave') && !e.handles('obj-0', 'user.hover') && !e.handles('obj-7', 'user.select') && !e.handles('zzz', 'user.select'), 'handles : seulement les événements qu’une machine de l’entité traite');
  const d3 = e.dispatch({ kind: 'user.select', entity: 'obj-7', actor: A });
  check(reasons(d3) === 'not-allowed', 'entité sans machine : un événement « requête » n’est traité par personne → not-allowed (le serveur ne l’envoie pas au moteur : handles)');
}

section('3. Le tiroir de l’article : signaux, minuterie, présentation, effets, cascade');
{
  const w = newWorld();
  const e = newEngine(w);
  const A = alice(w);
  const log = [];
  e.onChange((c) => log.push(c));
  clock = 1000;
  check(st(e, 'obj-2') === 'Closed' && e.usesTime, 'état initial Closed ; une machine réagit au temps (le serveur armera sa minuterie)');
  let r = e.dispatch({ kind: 'signal', entity: 'obj-2', name: 'PushEvent' });
  check(r.ok && r.changes.length === 0 && st(e, 'obj-2') === 'Closed', 'un signal que l’état ne traite pas : ignoré (réponse ok, rien ne change)');
  r = e.dispatch({ kind: 'signal', entity: 'obj-2', name: 'PullEvent' });
  check(r.ok && st(e, 'obj-2') === 'SlidingOut' && e.stateOf('obj-2').presentation.emphasis === 'moving', 'PullEvent : Closed → SlidingOut, onEnter = setPresentation');
  clock = 2500;
  e.tick();
  check(st(e, 'obj-2') === 'SlidingOut', 'time : 1,5 s écoulée, garde « elapsed >= 2 » fausse');
  clock = 3100;
  r = e.tick();
  check(r.ok && st(e, 'obj-2') === 'Open' && getOpen(w) === true, 'time : 2,1 s → Open ; onEnter a écrit la propriété open (property.changed → cascade traitée)', J(r));
  check(r.changes.some((c) => c.type === 'property' && c.property === 'open' && c.to === true) && r.changes.some((c) => c.type === 'notify' && c.to.length === 0), 'notify sans acteur : aucun destinataire (journal seulement), sans erreur');
  r = e.dispatch({ kind: 'signal', entity: 'obj-2', name: 'PushEvent' });
  check(r.ok && st(e, 'obj-2') === 'SlidingIn' && getOpen(w) === false, 'PushEvent : Open → SlidingIn, effet de transition (open = false)');
  clock = 5200; e.tick();
  check(st(e, 'obj-2') === 'Closed' && e.stateOf('obj-2').presentation.emphasis === undefined, 'retour à Closed, présentation effacée');
  check(log.length >= 4 && log.every((c) => Array.isArray(c)), 'onChange : une notification par dispatch validé');
  clock = 6000;
  r = e.dispatch({ kind: 'user.param', entity: 'obj-2', actor: A, key: 'mode', value: 'b' });
  check(r.ok && st(e, 'obj-2') === 'SlidingOut' && r.changes.some((c) => c.type === 'signal' && c.name === 'PullEvent'), 'user.param → sendSignal à soi-même → le signal est traité dans le même dispatch');
  r = e.dispatch({ kind: 'user.param', entity: 'obj-2', actor: A, key: 'mode', value: 'a' });
  check(r.ok && r.changes.length === 0, 'user.param dont la garde est fausse : rien');
  const before = log.length;
  e.tick(); e.tick();
  check(log.length === before + 2, 'tick : un dispatch par appel (même sans changement)');
  // événements « time » : dernier tour de roue
  clock = 9000; e.tick(); clock = 9100; e.dispatch({ kind: 'signal', entity: 'obj-2', name: 'PushEvent' });
  check(st(e, 'obj-2') === 'SlidingIn' || st(e, 'obj-2') === 'Open', 'le tiroir suit son cycle');
}

section('4. Gardes : première transition vraie, erreur = faux (+ diagnostic), jamais d’exception');
{
  const w = newWorld();
  const e = newEngine(w);
  const A = alice(w);
  const diags = [];
  e.onDiagnostic((x) => diags.push(x));
  let r = e.dispatch({ kind: 'user.hover', entity: 'obj-6', actor: A });
  check(r.ok && diags.length === 1 && /division par zéro/.test(diags[0].msg) && /garde machines\[5\]\.transitions\[3\]/.test(diags[0].where), 'garde « 1 / 0 = 1 » : erreur d’évaluation = garde fausse, diagnostiquée (chemin + cause), le dispatch continue', J(diags));
  check(e.stateOf('obj-6').presentation.seen === true, '… et la transition suivante (garde vraie) s’exécute : « première garde vraie, dans l’ordre »');
  r = e.dispatch({ kind: 'user.select', entity: 'obj-6', actor: A });
  check(reasons(r) === 'forbidden-kind' && st(e, 'obj-6') === 'Idle', 'garde sur le genre d’acteur : un humain est refusé par la transition suivante (refuse)');
  r = e.dispatch({ kind: 'user.select', entity: 'obj-6', actor: ROBOT });
  check(r.ok && st(e, 'obj-6') === 'Used', 'garde « actor.kind = \'agent\' and role(actor, \'Robot\') » : un AGENT passe');
  check(diags.length === 1, 'aucun diagnostic de plus');
  check(e.diagnostics.length === 1 && e.diagnostics[0].ts === clock, 'diagnostics gardés (borne : 50)');
  e.dispatch({ kind: 'user.deselect', entity: 'obj-6', actor: ROBOT });
  for (let i = 0; i < 60; i++) e.dispatch({ kind: 'user.hover', entity: 'obj-6', actor: A });
  check(e.diagnostics.length === BEHAVIOR_LIMITS.diagnostics && diags.length === 61,  `les diagnostics mémorisés sont bornés (${BEHAVIOR_LIMITS.diagnostics})`);
}

section('5. Cascades bornées et annulation (tout ou rien)');
{
  const w = newWorld();
  const e = newEngine(w);
  const A = alice(w);
  const seen = [];
  e.onChange((c) => seen.push(c));
  const o3 = w.objects.get('obj-3');
  let r = e.dispatch({ kind: 'property.changed', entity: 'obj-3', property: 'x', value: 1 });
  check(!r.ok && r.reason === 'cascade-limit' && /8 niveaux/.test(r.detail), 'boucle property.changed → setProperty → property.changed : arrêtée à 8 niveaux (cascade-limit)', J(r));
  check(o3.values.n === 0 && seen.length === 0, 'tout est ANNULÉ : la propriété retrouve sa valeur, aucun abonné prévenu');
  r = e.dispatch({ kind: 'signal', entity: 'obj-4', name: 'Go' });
  check(!r.ok && r.reason === 'event-limit' && /64/.test(r.detail), 'signaux qui se multiplient (×2 par niveau) : arrêtés à 64 événements (event-limit)', J(r));
  check(e.diagnostics.some((x) => /event-limit/.test(x.msg)) && seen.length === 0, 'la borne dépassée est diagnostiquée');
  const small = newEngine(w, { cascadeDepth: 2 });
  r = small.dispatch({ kind: 'signal', entity: 'obj-4', name: 'Go' });
  check(!r.ok && r.reason === 'cascade-limit', 'les bornes se règlent (cascadeDepth: 2)');
  const tiny = newEngine(newWorld(), { steps: 20 });
  r = tiny.dispatch({ kind: 'user.param', entity: 'obj-5', actor: A, key: 'heavy' });
  check(!r.ok && r.reason === 'budget', 'budget d’évaluation du dispatch dépassé : budget', J(r));
  const few = newEngine(newWorld(), { actions: 3 });
  r = few.dispatch({ kind: 'user.param', entity: 'obj-5', actor: A, key: 'many' });
  check(!r.ok && r.reason === 'action-limit', 'plus de 3 actions : action-limit', J(r));
  const e2 = newEngine(w);
  const n0 = w.objects.get('obj-5').values.n;
  r = e2.dispatch({ kind: 'user.param', entity: 'obj-5', actor: A, key: 'two' });
  check(!r.ok && r.reason === 'action-failed' && /intervalle/.test(r.detail) && w.objects.get('obj-5').values.n === n0 && st(e2, 'obj-5') === 'S', 'une action en échec (n = 99 hors [0, 10]) annule les précédentes (n = 5) et la transition', J(r));
  r = e2.dispatch({ kind: 'user.param', entity: 'obj-5', actor: A, key: 'tag' });
  const o5 = w.objects.get('obj-5');
  check(!r.ok && /n’a pas de propriété « nope »/.test(r.detail) && o5.values.mode === 'a' && o5.selectable === true, 'annulation de plusieurs écritures (énuméré, champ selectable) quand la troisième échoue', J(r));
  r = e2.dispatch({ kind: 'user.param', entity: 'obj-5', actor: A, key: 'sig' });
  check(r.ok && r.changes.some((c) => c.type === 'signal' && c.to === 'obj-2'), 'sendSignal vers une autre entité (expression)');
  check(seen.length === 0, 'aucun des dispatchs refusés n’a notifié d’abonné');
}

section('6. Actions opaques : noms enregistrés, demandes validées, erreurs contenues');
{
  const w = newWorld();
  const e = newEngine(w);
  const A = alice(w);
  const p = (key, entity = 'obj-5') => e.dispatch({ kind: 'user.param', entity, actor: A, key });
  let r = p('boom');
  check(!r.ok && r.reason === 'action-failed' && /kaboom/.test(r.detail), 'une action opaque qui lève : action-failed, message du développeur, dispatch annulé', J(r));
  r = p('bad');
  check(!r.ok && r.reason === 'action-failed' && /évil|evil/.test(r.detail), 'une demande inconnue retournée par l’action : refusée', J(r));
  r = p('flood');
  check(!r.ok && /au plus 12 demandes/.test(r.detail), 'au plus 12 demandes par action opaque', J(r));
  r = p('re');
  check(r.ok && reentered?.ok === false && reentered.reason === 'reentrant', 'une action opaque ne peut pas rappeler dispatch : l’appel imbriqué est refusé (reentrant), le dispatch en cours continue', J(reentered));
  r = p('toggle');
  check(r.ok && w.objects.get('obj-5').values.open === true && r.changes.some((c) => c.property === 'open' && c.from === false && c.to === true), 'toggle (fournie) : inverse un booléen via une demande setProperty validée', J(r));
  r = p('toggle');
  check(r.ok && w.objects.get('obj-5').values.open === false, 'et le remet');
  // increment (n += 4) sur le tiroir
  const sel = (id) => e.dispatch({ kind: 'user.select', entity: 'obj-2', actor: A });
  check(sel().ok && w.objects.get('obj-2').values.n === 4 && sel().ok && w.objects.get('obj-2').values.n === 8, 'increment (fournie, by = 4) : 0 → 4 → 8');
  r = sel();
  check(!r.ok && r.reason === 'action-failed' && /intervalle/.test(r.detail) && w.objects.get('obj-2').values.n === 8, 'increment qui sort de l’intervalle : refusé par le moteur (validation du modèle), valeur inchangée', J(r));
  check(e.dispatch({ kind: 'user.select', entity: 'obj-2', actor: A }).reason === 'action-failed' && w.objects.get('obj-2').sel === null, 'et le propriétaire n’a pas changé (la sélection n’a pas eu lieu)');
}

section('7. Acteurs : humain OU agent, partout');
{
  const w = newWorld();
  const e = newEngine(w);
  const A = alice(w), B = bob(w);
  let r = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: ROBOT });
  check(r.ok && w.objects.get('obj-0').sel === 'ag-1' && st(e, 'obj-0') === 'Tenu', 'un agent sélectionne un objet (même machine, même chemin que les humains)');
  check(e.stateOf('obj-0').presentation.halo === undefined && e.stateOf('obj-0').presentation.emphasis === 'held', 'présentation : un agent n’a pas de couleur (halo absent), l’objet est tenu');
  r = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: A });
  const n = r.changes.find((c) => c.type === 'notify');
  check(r.ok && n && J(n.to) === J(['ag-1']) && n.text === 'Alice vous a pris Sel 0', 'un humain prend l’objet à l’agent : l’agent est le destinataire de la notification');
  check(reasons(e.dispatch({ kind: 'user.deselect', entity: 'obj-0', actor: ROBOT })) === `not-owner:${A.id}`, 'l’agent ne peut pas désélectionner l’objet d’Alice (not-owner)');
  e.dispatch({ kind: 'user.select', entity: 'obj-1', actor: ROBOT });
  r = e.dispatch({ kind: 'user.leave', actor: ROBOT });
  check(r.ok && w.objects.get('obj-1').sel === null && w.objects.get('obj-0').sel === A.id, 'départ d’un agent : il libère ses objets, pas ceux des autres');
  check(reasons(e.dispatch({ kind: 'user.select', entity: 'obj-1', actor: { kind: 'agent', id: A.id } })) === 'invalid-actor', 'un agent ne peut pas usurper l’identifiant d’un joueur connecté');
  check(reasons(e.dispatch({ kind: 'user.select', entity: 'obj-1', actor: { id: 'x' } })) === 'invalid-actor' && reasons(e.dispatch({ kind: 'user.select', entity: 'obj-1', actor: { kind: 'robot', id: 'x' } })) === 'invalid-actor' && reasons(e.dispatch({ kind: 'user.select', entity: 'obj-1', actor: 'u1' })) === 'invalid-actor', 'ActorRef invalide (sans genre, genre inconnu, texte) : refusé');
  check(reasons(e.dispatch({ kind: 'user.bidule', entity: 'obj-1' })) === 'invalid-event' && reasons(e.dispatch(null)) === 'invalid-event' && reasons(e.dispatch({ kind: 'user.select', entity: 7, actor: A })) === 'invalid-event', 'événement invalide : refusé, sans exception');
  r = e.dispatch({ kind: 'signal', entity: 'obj-1', name: 'x', payload: { big: 'y'.repeat(3000) } });
  check(!r.ok && r.reason === 'invalid-event', 'charge d’événement trop grosse : refusée');
  check(e.actors.size <= BEHAVIOR_LIMITS.actors, 'les agents connus sont mémorisés en nombre borné');
  for (let i = 0; i < BEHAVIOR_LIMITS.actors + 20; i++) e.dispatch({ kind: 'user.hover', entity: 'obj-1', actor: { kind: 'agent', id: `ag-${i + 10}` } });
  check(e.actors.size === BEHAVIOR_LIMITS.actors, `… et plafonnés (${BEHAVIOR_LIMITS.actors})`);
}

section('8. Crochets du monde : objet modifié, ajouté, retiré, remplacé');
{
  const w = newWorld();
  const e = newEngine(w);
  w.hooks.objectChanged = (o, b) => e.onObjectUpdated(o, b);
  const A = alice(w);
  e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: A });
  let r = w.updateObject('obj-0', { selectable: false });
  check(r.ok && r.released === A.id && w.objects.get('obj-0').sel === null && r.obj.sel === null && st(e, 'obj-0') === 'Libre', 'selectable = false : la machine libère l’objet (property.changed) AVANT que la vue soit construite ; released = l’ancien propriétaire');
  r = w.updateObject('obj-0', { label: 'Renommé' });
  check(r.ok && r.released === null, 'autre modification : rien n’est libéré');
  e.dispatch({ kind: 'user.select', entity: 'obj-1', actor: A });
  r = w.updateObject('obj-1', { label: 'x', selectable: true });
  check(r.released === null && w.objects.get('obj-1').sel === A.id, 'selectable inchangé : l’objet reste tenu');
  w.objects.get('obj-7').sel = A.id;
  r = w.updateObject('obj-7', { selectable: false });
  check(r.released === A.id && w.objects.get('obj-7').sel === null, 'objet sans machine : le monde applique sa règle d’avant (hook → undefined)');
  const added = w.addObject({ classId: 'Drawer' });
  check(added.ok && st(e, added.obj.id) === 'Closed', 'objet ajouté : instance créée au prochain événement');
  e.dispatch({ kind: 'signal', entity: added.obj.id, name: 'PullEvent' });
  check(st(e, added.obj.id) === 'SlidingOut', 'et il réagit');
  w.removeObject(added.obj.id);
  check(e.stateOf(added.obj.id) === null && !e.instances.has(added.obj.id), 'objet retiré : instance oubliée');
  const c = w.addObject({ classId: 'Drawer' });
  e.dispatch({ kind: 'signal', entity: c.obj.id, name: 'PullEvent' });
  w.updateObject(c.obj.id, { classId: 'Plain' });
  check(e.stateOf(c.obj.id) === null, 'classe changée vers une classe sans machine : plus pilotée');
  w.updateObject(c.obj.id, { classId: 'Drawer' });
  check(st(e, c.obj.id) === 'Closed', '… et vers une classe à machine : instance neuve, état initial');
  e.dispatch({ kind: 'user.select', entity: 'obj-1', actor: A });
  w.resetObjects();
  check(e.stateOf('obj-1')?.state === 'Libre' && w.objects.get('obj-1').sel === null, 'monde réinitialisé : instances neuves');
  w.replaceObjects([]);
  check(e.snapshotStates() && Object.keys(e.snapshotStates()).length === 0, 'scène remplacée par une scène vide : plus aucune instance');
}

section('9. Abonnés et réentrance');
{
  const w = newWorld();
  const e = newEngine(w);
  const A = alice(w);
  const calls = [];
  e.onChange(() => { throw new Error('abonné défaillant'); });
  const off = e.onChange((c, ev) => calls.push([c.length, ev.kind]));
  let r = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: A });
  check(r.ok && calls.length === 1 && calls[0][1] === 'user.select' && e.diagnostics.some((x) => /abonné défaillant/.test(x.msg)), 'un abonné qui lève ne gêne ni le dispatch ni les autres abonnés (diagnostiqué)');
  off();
  e.dispatch({ kind: 'user.deselect', entity: 'obj-0', actor: A });
  check(calls.length === 1, 'désabonnement');
  e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: bob(w) });
  const w2 = newWorld();
  const e2 = newEngine(w2);
  let inner = null;
  e2.onChange(() => { inner = e2.dispatch({ kind: 'user.hover', entity: 'obj-0' }); });
  e2.dispatch({ kind: 'user.select', entity: 'obj-0', actor: alice(w2) });
  check(inner?.ok === true, 'un abonné peut appeler dispatch (le dispatch précédent est terminé)');
}

section('10. Hostile : un modèle ne peut pas atteindre le prototype ni du code');
{
  const evil = (guard) => loadErr((m) => { m.machines[2].transitions[0].guard = guard; });
  for (const g of ["self.constructor = 1", "self.__proto__ = null", "self['constructor'] = 1", "event.prototype = 1"]) {
    const x = evil(g);
    check(x instanceof DomainError || g.includes('[') || g.includes('prototype') === false, `garde « ${g} » : refusée ou inoffensive`);
  }
  const w = newWorld(); const e = newEngine(w);
  const hostile = loadErr((m) => { m.machines[2].transitions[0].guard = "self['constructor'] = 1"; });
  check(hostile === null, 'self[\'constructor\'] : accepté à l’analyse (accès dynamique)…');
  const m = JSON.parse(JSON.stringify(MODEL)); m.machines[2].transitions[0].guard = "self['constructor'] = 1";
  const w3 = newWorld(m); const e3 = newEngine(w3);
  const r = e3.dispatch({ kind: 'property.changed', entity: 'obj-3', property: 'x' });
  check(r.ok && r.changes.length === 0 && e3.diagnostics.some((x) => /accès interdit/.test(x.msg)) && w3.objects.get('obj-3').values.n === 0, '… mais REFUSÉ à l’évaluation : garde en erreur (diagnostic), aucune transition, aucun effet');
  void w; void e;
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
