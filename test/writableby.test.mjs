// Test du LOT E, partie 1 (correctif « writableBy et rôles de scène »). Sans réseau ni serveur.
//   `Property.writableBy` doit se lire sur les rôles EFFECTIFS de l'acteur, ceux que lit `Role.allowedActions` : rôles de session + affectations de la scène (M0, `assignments`),
//   après le filtre du genre (humain / agent) et de l'appareil (`Role.deviceKinds`, lot B). Avant le lot, `World.setParam` ne lisait que les rôles de session.
//   1. une affectation de scène donne le droit d'écrire (setParam et patch d'administration) ; sans l'affectation : refus ;
//   2. un rôle non tenu depuis l'appareil ne compte pas (autre appareil, appareil non déclaré) ; jamais de droit en plus ;
//   3. l'ordre des contrôles : propriétaire → rôle → capacité (`editableOn`) ; la cause « capability » n'est donnée que si le rôle l'aurait permis ;
//   4. agents : mêmes règles que `allowedActions` (affectation « any-agent », genre du rôle) ;
//   5. ÉQUIVALENCE : sans affectation de scène (ou sans domaine), `World.mayWrite` = `Domain.mayWrite` d'avant, sur toute une grille d'acteurs ;
//   6. aucun élargissement : l'affectation d'un autre joueur, d'un autre rôle ou d'un rôle de genre contraire n'ouvre rien ;
//   7. le serveur sert `effectiveRoles` seulement quand il diffère de `roles` ; l'info-bulle le lit (analyse statique) ;
//   8. exemples versionnés : `labo-interaction` et `labo-casque` n'ont plus besoin du contournement (`Participant` dans writableBy).
// Usage : node test/writableby.test.mjs  (ou npm run test:writableby)
import { World, ADMIN_ACTOR } from '../server/world.js';
import { loadDomainDocs, loadDomainFiles } from '../server/domain.js';
import { capsFor } from '../public/js/system.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

const model = () => ({
  format: 'xr-vem-domain', version: 1, id: 'essai', name: 'Essai',
  devices: [
    { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'text-input', 'display:2d'] },
    { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'hands:controllers'] },
    { id: 'mobile', kind: 'smartphone', capabilities: ['pointer:touch', 'text-input', 'display:2d'] },
  ],
  organisation: { roles: [
    { id: 'Participant', actorKind: 'any', allowedActions: ['hover', 'point'] },
    { id: 'Operateur', actorKind: 'any', deviceKinds: ['computer', 'xr-headset'], allowedActions: ['select', 'deselect', 'setParam'] },
    { id: 'Chef', actorKind: 'human', allowedActions: ['select', 'deselect', 'setParam'] },
    { id: 'Robot', actorKind: 'agent', allowedActions: ['select', 'deselect', 'setParam'] },
    { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' },
  ], procedures: [] },
  classes: [{ id: 'Chose', interaction: { selectable: true }, properties: [
    { name: 'a', type: 'int', range: [0, 9], default: 0, writableBy: ['Operateur'] },            // rôle donné par la scène, lié à l'appareil
    { name: 'b', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant'] },          // rôle de session
    { name: 'c', type: 'int', range: [0, 9], default: 0, writableBy: ['Chef'] },                 // rôle donné à UN joueur (name:Zoe)
    { name: 'd', type: 'int', range: [0, 9], default: 0, writableBy: [] },                       // personne
    { name: 'e', type: 'int', range: [0, 9], default: 0, writableBy: ['Robot'] },                // rôle d'agent
    { name: 'note', type: 'string', default: '', writableBy: ['Operateur'], editableOn: ['text-input'] },   // rôle PUIS capacité
    { name: 'f', type: 'int', range: [0, 9], default: 0, writableBy: ['Admin'] },                // rôle de l'interface d'administration
  ] }],
});
const scene = (assignments) => ({ format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [{ id: 'obj-0', class: 'Chose', label: 'Chose', p: [0, 1, 0] }], assignments });
const FULL = [
  { role: 'Participant', who: 'any-player' }, { role: 'Operateur', who: 'any-player' }, { role: 'Chef', who: 'name:Zoe' },
  { role: 'Robot', who: 'any-agent' }, { role: 'Admin', who: 'admin' },
];
const NO_OP = FULL.filter((a) => a.role !== 'Operateur');   // la même scène SANS l'affectation de l'opérateur
const worldOf = (m, assignments) => new World({ domain: loadDomainDocs(m, scene(assignments)) });
const sysOf = (kind, mode = 'desktop') => ({ kind, mode, caps: capsFor(kind, mode), declared: true });
const join = (w, name, system) => w.addUser({ name, token: name, conn: null, device: 'desktop', ...(system ? { system } : {}) });
const set = (w, u, key, value) => { w.objects.get('obj-0').sel = typeof u === 'string' ? u : u.id; w.objects.get('obj-0').values = {}; return w.setParam(typeof u === 'string' ? w.actorOf(u) : w.actorOf(u.id), 'obj-0', key, value); };

/* ================================================================================================ 1 */
section('1. Une affectation de scène donne le droit d’écrire (writableBy), comme elle donne celui d’agir (allowedActions)');
{
  const w = worldOf(model(), FULL);
  const poste = join(w, 'Poste', sysOf('computer'));
  let r = set(w, poste, 'a', 4);
  check(r.ok && r.value === 4, 'ordinateur : écrit « a » (writableBy: Operateur), rôle donné par la scène à tous les joueurs', J(r));
  check(J(w.actorOf(poste.id).roles) === J(['Participant']), 'le rôle de SESSION reste Participant seul (la scène donne le reste)');
  check(J(w.effectiveRolesOf(w.actorOf(poste.id))) === J(['Participant', 'Operateur']), 'rôles effectifs = session + scène', J(w.effectiveRolesOf(w.actorOf(poste.id))));
  check(w.mayDo(w.actorOf(poste.id), 'setParam') && w.mayWrite(w.actorOf(poste.id), w.classOf(w.objects.get('obj-0')).properties.find((p) => p.name === 'a')), 'le même acteur peut agir (setParam) ET écrire : une seule résolution');
  r = set(w, poste, 'b', 3);
  check(r.ok, 'rôle de session : « b » (Participant) toujours écrivable', J(r));
  r = set(w, poste, 'd', 3);
  check(!r.ok && r.reason === 'forbidden' && /réservée aux rôles \(aucun\)/.test(r.detail), 'writableBy vide : personne', J(r));
  const zoe = join(w, 'Zoe', sysOf('computer')), max = join(w, 'Max', sysOf('computer'));
  r = set(w, zoe, 'c', 5);
  check(r.ok, 'affectation à UN joueur (name:Zoe) : Zoe écrit « c »', J(r));
  r = set(w, max, 'c', 5);
  check(!r.ok && r.reason === 'forbidden', 'un autre joueur n’y gagne rien', J(r));
  // patch d'administration (a:set) : même résolution, `Admin` affecté à « admin »
  const up = w.updateObject('obj-0', { values: { f: 7 } }, ADMIN_ACTOR);
  check(up.ok, 'administration : « f » (Admin, rôle donné par la scène à « admin ») : patch accepté', J(up));
  const noAdmin = worldOf(model(), FULL.filter((a) => a.role !== 'Admin'));
  const up2 = noAdmin.updateObject('obj-0', { values: { f: 7 } }, ADMIN_ACTOR);
  check(up2.ok, 'administration : « f » (Admin) reste écrivable par le rôle de session de l’interface, sans affectation (comme avant)', J(up2));
  const upOp = worldOf(model(), NO_OP).updateObject('obj-0', { values: { a: 7 } }, ADMIN_ACTOR);
  check(!upOp.ok && upOp.reason === 'forbidden', 'administration : « a » (Operateur) refusée sans affectation à « admin » (inchangé)', J(upOp));
  const upOp2 = worldOf(model(), [...NO_OP, { role: 'Operateur', who: 'admin' }]).updateObject('obj-0', { values: { a: 7 } }, ADMIN_ACTOR);
  check(upOp2.ok, 'administration : « a » acceptée si la scène affecte Operateur à « admin » (même résolution que allowedActions)', J(upOp2));
}

/* ================================================================================================ 1b */
section('1b. Sans l’affectation : refus (le rôle de session seul ne suffit pas pour une propriété d’un autre rôle)');
{
  const w = worldOf(model(), NO_OP);
  const poste = join(w, 'Poste', sysOf('computer'));
  const r = set(w, poste, 'a', 4);
  check(!r.ok && r.reason === 'forbidden' && /réservée aux rôles Operateur/.test(r.detail), 'ordinateur sans l’affectation : « a » refusée, avec la liste des rôles autorisés', J(r));
  check(w.objects.get('obj-0').values.a === undefined, 'rien n’est écrit');
  check(set(w, poste, 'b', 2).ok, 'mais « b » (Participant) reste permise');
}

/* ================================================================================================ 2 */
section('2. Un rôle non tenu depuis l’appareil ne compte pas (jamais de droit en plus)');
{
  const w = worldOf(model(), FULL);
  const poste = join(w, 'Poste', sysOf('computer')), casque = join(w, 'Casque', sysOf('xr-headset', 'vr')), tel = join(w, 'Tel', sysOf('smartphone')), ancien = join(w, 'Ancien', null);
  check(set(w, poste, 'a', 1).ok, 'ordinateur : tient Operateur → écrit « a »');
  check(set(w, casque, 'a', 2).ok, 'casque XR : tient Operateur → écrit « a »');
  let r = set(w, tel, 'a', 3);
  check(!r.ok && r.reason === 'forbidden' && !('cause' in r), 'smartphone : Operateur n’est PAS tenu → « a » refusée (refus de rôle, sans cause de capacité)', J(r));
  r = set(w, ancien, 'a', 3);
  check(!r.ok && r.reason === 'forbidden', 'client ancien (appareil non déclaré) : Operateur non tenu → refusée (échec fermé)', J(r));
  check(J(w.effectiveRolesOf(w.actorOf(tel.id))) === J(['Participant']) && J(w.inactiveRoles(w.actorOf(tel.id)).map((x) => x.role)) === J(['Operateur']), 'rôles effectifs du smartphone : Participant seul ; Operateur est « inactif » (même source que les droits d’agir)');
  check(set(w, tel, 'b', 2).ok, 'le smartphone écrit toujours ce que Participant permet');
  // l'appareil ne donne JAMAIS de droit : un rôle sans deviceKinds n'est pas affecté, une propriété d'Admin reste fermée à un casque
  r = set(w, casque, 'f', 1);
  check(!r.ok && r.reason === 'forbidden', 'un casque n’obtient pas « f » (Admin) : l’appareil ne donne aucun rôle', J(r));
}

/* ================================================================================================ 3 */
section('3. Ordre des contrôles : propriétaire → rôle → capacité (editableOn)');
{
  const w = worldOf(model(), FULL);
  const poste = join(w, 'Poste', sysOf('computer')), casque = join(w, 'Casque', sysOf('xr-headset', 'vr')), tel = join(w, 'Tel', sysOf('smartphone'));
  let r = set(w, poste, 'note', 'bonjour');
  check(r.ok, 'ordinateur : rôle (scène) puis capacité text-input : écrit la note', J(r));
  r = set(w, casque, 'note', 'x');
  check(!r.ok && r.reason === 'forbidden' && r.cause === 'capability' && r.property === 'note', 'casque : tient le rôle (scène) mais pas text-input → refus « capability »', J(r));
  r = set(w, tel, 'note', 'x');
  check(!r.ok && r.reason === 'forbidden' && !('cause' in r), 'smartphone : a text-input mais NE tient PAS le rôle → refus de RÔLE (la cause « capability » n’est donnée que si le rôle l’aurait permis)', J(r));
  w.objects.get('obj-0').sel = null;
  r = w.setParam(w.actorOf(poste.id), 'obj-0', 'a', 4);
  check(!r.ok && r.reason === 'not-owner', 'objet non tenu : « not-owner » avant tout, même avec le rôle de la scène', J(r));
  w.objects.get('obj-0').sel = poste.id;
  r = w.setParam(w.actorOf(poste.id), 'obj-0', 'inconnue', 1);
  check(!r.ok && r.reason === 'invalid', 'propriété inconnue : « invalid » comme avant');
  r = set(w, poste, 'a', 99);
  check(!r.ok && r.reason === 'invalid', 'valeur hors intervalle : « invalid » (le droit ne dispense pas de la validation)', J(r));
}

/* ================================================================================================ 4 */
section('4. Agents : mêmes règles que allowedActions');
{
  const w = worldOf(model(), [...FULL, { role: 'Operateur', who: 'any-agent' }]);
  const agent = (id, roles = ['Participant']) => ({ kind: 'agent', id, roles });
  const take = (id) => { const o = w.objects.get('obj-0'); o.sel = id; o.values = {}; };
  let a = agent('ag-1');
  take('ag-1');
  let r = w.setParam(a, 'obj-0', 'e', 2);
  check(r.ok, 'un agent reçoit « Robot » par « any-agent » : écrit « e » (rôle d’agent)', J(r));
  take('ag-1');
  r = w.setParam(a, 'obj-0', 'a', 2);
  check(r.ok, 'un agent sans appareil (qui ne simule rien) : Operateur par la scène est tenu comme avant → écrit « a »', J(r));
  take('ag-1');
  r = w.setParam(a, 'obj-0', 'c', 2);
  check(!r.ok && r.reason === 'forbidden', 'un agent n’écrit pas « c » : le rôle Chef est réservé aux humains (et affecté à name:Zoe seulement)', J(r));
  const w2 = worldOf(model(), [...FULL, { role: 'Chef', who: 'any-agent' }]);
  w2.objects.get('obj-0').sel = 'ag-1';
  r = w2.setParam(a, 'obj-0', 'c', 2);
  check(!r.ok && r.reason === 'forbidden', 'un rôle d’humain affecté par erreur à « any-agent » n’est pas tenu par l’agent (genre du rôle)', J(r));
  // un agent qui SIMULE un smartphone ne tient pas Operateur (deviceKinds)
  w.objects.get('obj-0').sel = 'ag-2';
  const sim = { kind: 'agent', id: 'ag-2', roles: ['Participant'], device: { kind: 'smartphone', mode: 'desktop', caps: capsFor('smartphone', 'desktop') } };
  r = w.setParam(sim, 'obj-0', 'a', 2);
  check(!r.ok && r.reason === 'forbidden', 'un agent qui simule un smartphone : Operateur non tenu → refusé', J(r));
}

/* ================================================================================================ 5 */
section('5. ÉQUIVALENCE : sans affectation de scène, World.mayWrite = Domain.mayWrite d’avant (grille d’acteurs × propriétés)');
{
  const grid = (w) => {
    const props = w.classOf(w.objects.get('obj-0')).properties;
    const actors = [];
    for (const dev of [undefined, null, sysOf('computer'), sysOf('smartphone'), sysOf('xr-headset', 'vr')]) for (const kind of ['human', 'agent']) for (const roles of [[], ['Participant'], ['Participant', 'Operateur'], ['Chef'], ['Robot'], ['Admin'], ['Participant', 'Editeur', 'Moniteur'], ['Inconnu']]) {
      actors.push({ kind, id: `x-${actors.length}`, roles, ...(dev === undefined ? {} : { device: dev ? { kind: dev.kind, mode: dev.mode, caps: dev.caps } : null }) });
    }
    return { props, actors };
  };
  for (const [label, assignments] of [['aucune affectation', []], ['affectations sans effet sur ces acteurs (id inconnu)', [{ role: 'Operateur', who: 'user:u999' }, { role: 'Chef', who: 'name:Personne' }]]]) {
    const w = worldOf(model(), assignments);
    const { props, actors } = grid(w);
    let same = true, n = 0, allowed = 0;
    for (const a of actors) for (const p of props) { n++; const was = w.domain.mayWrite(a, p), now = w.mayWrite(a, p); if (was !== now) same = false; if (now) allowed++; }
    check(same && allowed > 0, `${label} : ${n} combinaisons identiques à la règle d’avant (${allowed} permises)`);
  }
  // une affectation ne fait qu'AJOUTER des rôles : tout ce qui était permis le reste
  const w0 = worldOf(model(), []), w1 = worldOf(model(), FULL);
  w0.addUser({ name: 'Zoe', token: 'z', conn: null, device: 'desktop' }); w1.addUser({ name: 'Zoe', token: 'z', conn: null, device: 'desktop' });
  const { props, actors } = grid(w0);
  let grew = true;
  for (const a of actors) for (const p of props) if (w0.mayWrite(a, p) && !w1.mayWrite(a, p)) grew = false;
  check(grew, 'monotonie : ce que permet la scène sans affectation reste permis avec des affectations');
  // sans domaine (classe implicite Legacy) : inchangé
  const legacy = new World({});
  const lp = legacy.classOf({ classId: undefined }).properties;
  let lsame = true;
  for (const a of actors) for (const p of lp) if (legacy.domain.mayWrite(a, p) !== legacy.mayWrite(a, p)) lsame = false;
  check(lp.length > 0 && lsame, 'sans domaine (Legacy) : mayWrite identique à Domain.mayWrite');
  check(J(legacy.effectiveRolesOf({ kind: 'human', id: 'u1', roles: ['Participant', 'Editeur'] })) === J(['Participant', 'Editeur']), 'sans domaine : les rôles effectifs sont ceux de la référence, tels quels');
}

/* ================================================================================================ 6 */
section('6. Aucun élargissement ailleurs');
{
  const w = worldOf(model(), FULL);
  const poste = join(w, 'Poste', sysOf('computer'));
  // une session de test (rôles forcés) = exactement les rôles demandés : l'affectation de scène ne s'y ajoute pas
  const test = join(w, 'Test', sysOf('computer')); test.forcedRoles = ['Participant'];
  let r = set(w, test, 'a', 3);
  check(!r.ok && r.reason === 'forbidden', 'session de test aux rôles forcés [Participant] : « a » refusée (pas d’affectation en plus)', J(r));
  test.forcedRoles = ['Participant', 'Operateur'];
  r = set(w, test, 'a', 3);
  check(r.ok, 'session de test aux rôles forcés [Participant, Operateur] : « a » permise (rôle forcé tenu depuis l’ordinateur)', J(r));
  // une référence d'acteur qui prétend des rôles qu'elle n'a pas, mais que la scène ne lui donne pas
  w.objects.get('obj-0').sel = poste.id;
  r = w.setParam({ kind: 'human', id: poste.id, roles: ['Participant'] }, 'obj-0', 'f', 1);
  check(!r.ok && r.reason === 'forbidden', 'un joueur ne gagne pas « f » (Admin) : l’affectation Admin vise « admin », pas lui', J(r));
  // les affectations n'ouvrent jamais une action refusée (setParam n'est pas dans Participant) : seul l'écrit change, mayDo est inchangé
  const wNo = worldOf(model(), NO_OP);
  const p2 = join(wNo, 'Poste', sysOf('computer'));
  check(!wNo.mayDo(wNo.actorOf(p2.id), 'setParam'), 'sans l’affectation, le joueur ne peut même pas agir (setParam) : inchangé');
}

/* ================================================================================================ 7 */
section('7. Info-bulle et serveur : effectiveRoles servi seulement quand il diffère de roles ; lu par le client');
{
  const idx = read('server/index.js'), main = read('public/js/main.js'), bench = read('server/bench.js'), wsrc = read('server/world.js');
  check(/function effectiveRolesField\(u\)[\s\S]{0,400}\{ effectiveRoles: eff \}/.test(idx) && /\.\.\.effectiveRolesField\(u\)/.test(idx), 'index.js : le champ effectiveRoles est ajouté aux droits (welcome, domainChanged, perm)');
  check(/if \(!world\.domain\.active\) return \{\};/.test(idx) && /eff\.every\(\(r, i\) => r === base\[i\]\) \? \{\}/.test(idx), 'index.js : absent sans domaine, et absent quand il est identique à `roles` (messages d’avant)');
  check(/canWriteProp\(p, me\.effectiveRoles \?\? me\.roles\)/.test(main), 'main.js : l’info-bulle propose les propriétés selon les rôles EFFECTIFS (repli : roles, comme avant)');
  check((main.match(/effectiveRoles: m\.effectiveRoles \?\? null/g) ?? []).length === 2 && /me\.effectiveRoles = m\.effectiveRoles \?\? null/.test(main), 'main.js : lu dans welcome, domainChanged ET perm (remis à zéro quand absent)');
  check(/c\.welcome\.effectiveRoles \?\? c\.welcome\.roles/.test(bench), 'bench.js : le banc d’essai choisit ses propriétés d’après les rôles effectifs');
  check(!/this\.domain\.mayWrite\(/.test(wsrc.replace(/mayWrite\(actor, prop\) \{ return this\.domain\.mayWrite\(this\.withAssignments\(actor\), prop\); \}/, '')), 'world.js : plus aucun contrôle writableBy ne contourne mayWrite (rôles effectifs)');
  check(!/\beval\b|new Function/.test(main.replace(/\/\/.*$/gm, '')), 'aucun eval ni new Function dans main.js');
}

/* ================================================================================================ 8 */
section('8. Exemples versionnés : plus de contournement');
{
  for (const f of ['labo-interaction', 'labo-casque']) {
    const m = JSON.parse(read(`docs/guide/exemples/${f}.xrm.json`));
    const withOp = m.classes.flatMap((k) => k.properties ?? []).filter((p) => p.writableBy?.includes('Operateur'));
    check(withOp.length > 0 && withOp.every((p) => !p.writableBy.includes('Participant')), `${f} : les propriétés d’Operateur ne listent plus Participant (${withOp.map((p) => p.name).join(', ')})`);
  }
  const d = loadDomainFiles(path.join(ROOT, 'docs/guide/exemples/labo-interaction.xrm.json'));
  const w = new World({ domain: d });
  const obj = [...w.objects.values()].find((o) => o.classId);
  const poste = join(w, 'Poste', sysOf('computer')), tel = join(w, 'Tel', sysOf('smartphone')), casque = join(w, 'Casque', sysOf('xr-headset', 'vr'));
  const put = (u, key, value) => { obj.sel = u.id; return w.setParam(w.actorOf(u.id), obj.id, key, value); };
  check(put(poste, 'note', 'bonjour').ok, 'labo-interaction : un joueur sur ordinateur écrit « note » avec le seul rôle donné par la scène');
  const tr = put(tel, 'note', 'depuis le téléphone');
  check(tr.ok, 'labo-interaction : smartphone (Operateur tenu depuis un smartphone, text-input estimé) : écrit « note »', J(tr));
  const cr = put(casque, 'note', 'depuis le casque');
  check(!cr.ok && cr.reason === 'forbidden' && cr.cause === 'capability', 'labo-interaction : casque en VR — refus par capacité (text-input), comme dans le guide', J(cr));
  check(put(casque, 'regle', true).ok, 'labo-interaction : le casque règle « regle » (Operateur par la scène, tenu depuis un casque)');
}

console.log(`\n${failures ? `${failures} ÉCHEC(S) sur ${total}` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
