// Test du LOT B (étape 2 du stéréotype « utilisateur-système ») : l'appareil DANS LE MODÈLE. Sans réseau ni serveur.
//   1. M1 : `devices[]` (DeviceClass) et `Role.deviceKinds` : validation, erreurs précises (chemin JSON + cause), normalisation, héritage `extends`, cycles ;
//   2. expressions : `hasCap(acteur, 'capacité')`, `actor.device`, `event.device` — sûreté et budget d'expr.js inchangés ;
//   3. droits : `Role.deviceKinds` RESTREINT qui tient un rôle, sans JAMAIS élargir les droits (le piège de la liste vide = « tout permis ») ;
//   4. l'appareil lu par les droits ne vient que de `deviceOf` (copie normalisée de ce que le serveur a mémorisé) ;
//   5. moteurs : `actor.device` / `event.device` dans les gardes d'une machine, filtre d'appareil sur `role(actor, …)`, agents sans appareil ;
//   6. import / export XMI du stéréotype «systemUser» (voir aussi test/xmi.test.mjs) ;
//   7. banc d'essai statique : couche « appareils ».
// Usage : node test/device-model.test.mjs  (ou npm run test:device-model)
import {
  validateDomain, validateScene, resolveDevice, resolvedDevices, deviceChain, unreachableRoles, effectiveRoles, heldFromDevice, roleFilterByDevice, inactiveRolesOf,
  mayDo, actionsOf, allowedActionsOf, roleMatrix, DEVICE_KINDS, DEVICE_CAPS, DEVICE_FIELDS, EVENT_FIELDS, CONTROLLED_ACTIONS, ROLE,
} from '../public/js/metamodel.js';
import { parseExpr, evalExpr, FUNCTIONS, HASCAP_NAMES, EXPR_LIMITS } from '../public/js/expr.js';
import { KINDS, CAPS, deviceOf, capsFor } from '../public/js/system.js';
import { World } from '../server/world.js';
import { loadDomainDocs } from '../server/domain.js';
import { BehaviorEngine } from '../server/behavior.js';
import { convertXmi, domainToXmi } from '../tools/xmi-lib.mjs';
import { checkStatic } from '../server/domaincheck.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

/* ---------------------------------------------------------------- un domaine d'essai */
const base = () => ({
  format: 'xr-vem-domain', version: 1, id: 'essai', name: 'Essai',
  devices: [
    { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'text-input'], tags: ['bureau'] },
    { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'locomotion:teleport'] },
    { id: 'casque-mains', extends: 'casque', capabilities: ['hands:tracking', 'pointer:ray6dof'], description: 'avec suivi des mains' },
  ],
  organisation: {
    roles: [
      { id: 'Participant', actorKind: 'any', allowedActions: ['select', 'deselect', 'hover'] },
      { id: 'Pilote', actorKind: 'human', deviceKinds: ['xr-headset'], allowedActions: ['setParam', 'addObject'] },
      { id: 'Libre', actorKind: 'human', deviceKinds: ['computer'], allowedActions: [] },           // liste vide = TOUT permis, mais seulement depuis un ordinateur
      { id: 'Admin', actorKind: 'human', allowedActions: ['a:add', 'a:domain'] },
      { id: 'Moniteur', actorKind: 'human' },
    ],
    procedures: [],
  },
  classes: [{ id: 'Chose', properties: [{ name: 'n', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant', 'Pilote'] }], interaction: { selectable: true } }],
});
const errs = (mut) => { const d = base(); mut(d); return validateDomain(d); };
const hasErr = (r, path_, rx) => r.errors.some((e) => e.path === path_ && rx.test(e.msg));
const hasWarn = (r, path_, rx) => r.warnings.some((e) => e.path === path_ && rx.test(e.msg));

/* ================================================================================================ 1 */
section('1. M1 : devices[] et Role.deviceKinds');
{
  const ok = validateDomain(base());
  check(ok.ok && ok.errors.length === 0, 'le domaine d’essai (4 appareils, 2 rôles par appareil) est valide', J(ok.errors));
  check(J(DEVICE_KINDS) === J(KINDS) && J(DEVICE_CAPS) === J(CAPS), 'le métamodèle réutilise le vocabulaire fermé de system.js (classes et capacités)');
  check(ok.domain.devices.length === 3 && ok.domain.devices[2].extends === 'casque' && J(ok.domain.devices[0].tags) === J(['bureau']) && ok.domain.devices[2].description === 'avec suivi des mains', 'devices normalisés : id, kind, extends, capabilities, tags, description');
  check(J(ok.domain.organisation.roles[1].deviceKinds) === J(['xr-headset']) && !('deviceKinds' in ok.domain.organisation.roles[0]), 'Role.deviceKinds normalisé ; absent du rôle qui n’en déclare pas (un domaine d’avant se relit à l’identique)');
  const old = validateDomain({ format: 'xr-vem-domain', version: 1, id: 'vieux', name: 'Vieux' });
  check(old.ok && !('devices' in old.domain), 'sans devices[] : aucune clé « devices » dans le domaine normalisé (rien ne change pour un domaine d’avant)');
  check(validateDomain({ ...base(), devices: [] }).ok && J(validateDomain({ ...base(), devices: [] }).domain.devices) === '[]', 'devices: [] est accepté (liste vide)');

  // erreurs précises : chemin JSON + cause
  let r = errs((d) => { d.devices[1].kind = 'casque-vr'; });
  check(hasErr(r, 'devices[1].kind', /classe d'appareil inconnue.*« ?casque-vr|casque-vr.*attendu : computer, smartphone, tablet, xr-headset, other/), 'kind inconnu : devices[1].kind + vocabulaire', J(r.errors));
  r = errs((d) => { delete d.devices[0].kind; });
  check(hasErr(r, 'devices[0].kind', /obligatoire/), 'une classe d’appareil sans kind ni extends : devices[0].kind obligatoire', J(r.errors));
  r = errs((d) => { d.devices[0].capabilities = ['pointer:mouse', 'telepathie']; });
  check(hasErr(r, 'devices[0].capabilities[1]', /capacité inconnue.*telepathie/), 'capacité hors liste blanche : devices[0].capabilities[1]', J(r.errors));
  r = errs((d) => { d.devices[0].capabilities = ['audio', 'audio']; });
  check(r.ok && hasWarn(r, 'devices[0].capabilities[1]', /en double/) && J(r.domain.devices[0].capabilities) === J(['audio']), 'capacité en double : avertissement, dédoublonnée');
  r = errs((d) => { d.devices.push({ id: 'poste', kind: 'computer' }); });
  check(hasErr(r, 'devices[3].id', /en double/), 'identifiant d’appareil en double', J(r.errors));
  r = errs((d) => { d.devices[2].extends = 'fantome'; });
  check(hasErr(r, 'devices[2].extends', /parente inconnue.*fantome/), 'extends vers une classe inconnue : devices[2].extends', J(r.errors));
  r = errs((d) => { d.devices = [{ id: 'a', kind: 'computer', extends: 'b' }, { id: 'b', kind: 'computer', extends: 'a' }]; });
  check(r.errors.some((e) => /^devices\[\d\]\.extends$/.test(e.path) && /cycle d'héritage : [ab] → [ab] → [ab]/.test(e.msg)), 'cycle d’héritage entre appareils refusé (a → b → a)', J(r.errors));
  r = errs((d) => { d.devices = [{ id: 'a', kind: 'computer', extends: 'a' }]; });
  check(r.errors.some((e) => /cycle d'héritage : a → a/.test(e.msg)), 'une classe d’appareil qui s’étend elle-même : cycle');
  r = errs((d) => { d.devices[2].kind = 'computer'; });
  check(hasErr(r, 'devices[2].kind', /incompatible avec le parent.*xr-headset/), 'une classe ne change pas la classe de son parent (casque-mains ne peut pas être « computer »)', J(r.errors));
  r = errs((d) => { d.devices[2].kind = 'xr-headset'; });
  check(r.ok, 'kind redéclaré identique à celui du parent : accepté');
  r = errs((d) => { d.devices = [{ id: 'orphelin', extends: 'sansKind' }, { id: 'sansKind', capabilities: ['audio'] }]; });
  check(r.errors.some((e) => e.path === 'devices[1].kind') , 'racine sans kind : erreur sur la racine (et le fils est signalé)', J(r.errors));
  r = errs((d) => { d.devices = 'poste'; });
  check(hasErr(r, 'devices', /liste/), 'devices doit être une liste');
  r = errs((d) => { d.devices[0] = 'poste'; });
  check(hasErr(r, 'devices[0]', /objet/), 'un appareil doit être un objet');
  r = errs((d) => { d.devices = Array.from({ length: 21 }, (_, i) => ({ id: `d${i}`, kind: 'other' })); });
  check(hasErr(r, 'devices', /trop d'éléments/), 'plus de 20 classes d’appareil : refusé');
  r = errs((d) => { d.devices[0].tags = ['ok', '1mauvais']; d.devices[0].machin = 1; });
  check(hasErr(r, 'devices[0].tags[1]', /identifiant invalide/) && hasWarn(r, 'devices[0].machin', /clé inconnue/), 'tags : identifiants ; clé inconnue : avertissement');
  r = errs((d) => { d.devices[0].id = '../x'; });
  check(hasErr(r, 'devices[0].id', /identifiant invalide/), 'identifiant d’appareil invalide');

  // Role.deviceKinds
  r = errs((d) => { d.organisation.roles[1].deviceKinds = ['xr-headset', 'cerveau']; });
  check(hasErr(r, 'organisation.roles[1].deviceKinds[1]', /classe d'appareil inconnue.*cerveau/), 'Role.deviceKinds : classe inconnue, chemin précis', J(r.errors));
  r = errs((d) => { d.organisation.roles[1].deviceKinds = 'xr-headset'; });
  check(hasErr(r, 'organisation.roles[1].deviceKinds', /liste/), 'Role.deviceKinds doit être une liste');
  r = errs((d) => { d.organisation.roles[1].deviceKinds = ['tablet', 'tablet']; });
  check(r.ok && hasWarn(r, 'organisation.roles[1].deviceKinds[1]', /en double/) && J(r.domain.organisation.roles[1].deviceKinds) === J(['tablet']), 'Role.deviceKinds en double : avertissement, dédoublonné');
  r = errs((d) => { d.organisation.roles[1].deviceKinds = []; });
  check(r.ok && J(r.domain.organisation.roles[1].deviceKinds) === '[]', 'Role.deviceKinds vide : accepté (aucune restriction)');
  r = errs((d) => { d.organisation.roles[3].deviceKinds = ['computer']; });
  check(r.ok && hasWarn(r, 'organisation.roles[3].deviceKinds', /interface.*n'a pas d'appareil/), 'deviceKinds sur Admin : avertissement « sans effet » (une interface n’a pas d’appareil)');
  r = errs((d) => { d.organisation.roles[1].deviceKinds = { 0: 'computer' }; });
  check(!r.ok, 'deviceKinds : un objet n’est pas une liste');
}

/* ================================================================================================ 2 */
section('2. Héritage des classes d’appareil (extends) et cohérence avec les rôles');
{
  const d = validateDomain(base()).domain;
  const r = resolveDevice(d, 'casque-mains');
  check(r.kind === 'xr-headset' && J(r.chain) === J(['casque', 'casque-mains']) && J(r.capabilities) === J(['pointer:ray6dof', 'locomotion:teleport', 'hands:tracking']) && r.description === 'avec suivi des mains', 'casque-mains : kind hérité, capacités CUMULÉES (parent d’abord, sans doublon), description la plus proche', J(r));
  check(resolveDevice(d, 'poste').kind === 'computer' && resolveDevice(d, 'inconnu') === null, 'classe simple ; classe inconnue : null');
  check(J(resolvedDevices(d).map((x) => x.id)) === J(['poste', 'casque', 'casque-mains']), 'resolvedDevices : toutes les classes, résolues');
  check(resolvedDevices({}).length === 0 && resolvedDevices(null).length === 0 && unreachableRoles({}).length === 0, 'domaine sans appareils : rien');
  const cyc = { devices: [{ id: 'a', extends: 'b' }, { id: 'b', extends: 'a' }] };
  check(deviceChain(cyc, 'a').length <= 50 && resolveDevice(cyc, 'a') !== undefined, 'un domaine NON validé avec un cycle ne fait pas boucler la résolution (borné)');
  check(unreachableRoles(d).length === 0, 'aucun rôle inatteignable : chaque deviceKinds est porté par une classe déclarée');
  const d2 = JSON.parse(J(d)); d2.organisation.roles[1].deviceKinds = ['smartphone'];
  const u = unreachableRoles(d2);
  check(u.length === 1 && u[0].role === 'Pilote' && J(u[0].deviceKinds) === J(['smartphone']) && J(u[0].offered) === J(['computer', 'xr-headset']), 'un rôle que plus aucun appareil déclaré ne peut tenir est détecté', J(u));
  const d3 = JSON.parse(J(d2)); delete d3.devices;
  check(unreachableRoles(d3).length === 0, 'sans devices[], rien n’est comparé (tout client peut déclarer n’importe quelle classe)');
  check(roleMatrix(d).roles.find((x) => x.id === 'Pilote').deviceKinds.join() === 'xr-headset' && !('deviceKinds' in roleMatrix(d).roles[0]), 'roleMatrix expose deviceKinds (seulement quand il y en a)');
}

/* ================================================================================================ 3 */
section('3. Expressions : hasCap, actor.device, event.device');
{
  const dev = (kind, mode, caps) => ({ kind, mode, caps });
  const ctx = (device) => ({ actor: { kind: 'human', id: 'u1', device }, event: { device }, self: { n: 1 } });
  const ev = (src, c) => evalExpr(src, c);
  const A = ctx(dev('computer', 'desktop', ['pointer:mouse', 'text-input']));
  check(ev("hasCap(actor, 'text-input')", A).value === true && ev("hasCap(actor, 'pointer:ray6dof')", A).value === false, 'hasCap(actor, c) : vrai / faux selon les capacités déclarées');
  check(ev("actor->hasCap('pointer:mouse')", A).value === true, 'écriture OCL : actor->hasCap(c)');
  check(ev("hasCap(event.device, 'text-input')", A).value === true && ev("hasCap(event.device, 'audio')", A).value === false, 'hasCap accepte directement un appareil (event.device)');
  check(ev("actor.device.kind = 'computer' and actor.device.mode = 'desktop'", A).value === true, 'actor.device.kind / actor.device.mode');
  check(ev('size(actor.device.caps)', A).value === 2 && ev("event.device.kind", A).value === 'computer', 'actor.device.caps est une liste ; event.device.kind');
  const N = ctx(null);
  check(ev("hasCap(actor, 'audio')", N).value === false && ev("actor.device.kind = 'computer'", N).value === false && ev('actor.device.kind', N).value === null && ev("hasCap(null, 'audio')", N).value === false, 'sans appareil déclaré : hasCap faux, actor.device.kind null (le null se propage), jamais d’erreur');
  const AG = { actor: { kind: 'agent', id: 'ag-1' }, event: { device: null } };
  check(ev("hasCap(actor, 'audio')", AG).value === false && ev('actor.device', AG).value === null, 'un agent (pas de clé device) : hasCap faux, actor.device null');
  check(ev("hasCap(actor, 3)", A).ok === false && ev("hasCap('x', 'audio')", A).ok === false && ev("hasCap(actor)", A).ok === false, 'hasCap : un nom de capacité en texte, un acteur ou un appareil : sinon erreur de type / d’arité (jamais d’exception)');
  const p = parseExpr("hasCap(actor, 'telepathie')");
  check(!p.ok && p.error.code === 'unknown-capability' && p.error.pos === 14 && /telepathie/.test(p.error.msg) && /text-input/.test(p.error.msg), 'une capacité inconnue écrite en toutes lettres est une erreur d’analyse (position + vocabulaire)', J(p));
  check(parseExpr("hasCap(actor, self.x)").ok, 'une capacité calculée (non littérale) est acceptée à l’analyse (vérifiée à l’évaluation)');
  check(ev('hasCap(actor, event.device.kind)', A).value === false, '… et fausse si ce n’est pas une capacité connue');
  check(J(HASCAP_NAMES) === J(CAPS), 'la copie des capacités d’expr.js est identique à system.js (expr.js n’importe rien)');
  check(Object.isFrozen(FUNCTIONS) && FUNCTIONS.hasCap.min === 2 && FUNCTIONS.hasCap.max === 2 && /hasCap/.test(FUNCTIONS.hasCap.doc), 'hasCap est dans la liste blanche gelée, arité 2');
  // sûreté et budget inchangés
  check(!parseExpr('actor.device.__proto__').ok && !parseExpr('actor.device.constructor').ok, 'noms interdits toujours refusés (__proto__, constructor) sous actor.device');
  const hostile = { actor: { device: JSON.parse('{"kind":"computer","caps":["audio"],"__proto__":{"caps":["pointer:mouse"]}}') } };
  check(ev("hasCap(actor, 'pointer:mouse')", hostile).value === false, 'un appareil piégé (clé __proto__ propre) ne donne pas de capacité par héritage');
  const big = { actor: { device: { kind: 'x', caps: Array.from({ length: 5000 }, () => 'audio') } } };
  const bigR = evalExpr("hasCap(actor, 'audio')", big, { maxSteps: 50 });
  check(!bigR.ok && bigR.error.code === 'budget', 'hasCap coûte du budget selon la taille de la liste (5000 capacités ⇒ « budget », pas de boucle gratuite)');
  const small = evalExpr("hasCap(actor, 'text-input')", A);
  check(small.ok && small.steps <= 5 && EXPR_LIMITS.steps === 2000 && EXPR_LIMITS.length === 300, 'une évaluation normale reste à quelques nœuds ; limites d’expr.js inchangées (2000 nœuds, 300 caractères)');
  check(EVENT_FIELDS.includes('device') && J(DEVICE_FIELDS) === J(['kind', 'mode', 'caps']), 'event.device fait partie des champs d’événement connus ; l’appareil a kind, mode, caps');

  // validation d'un domaine : les expressions qui lisent l'appareil
  const withGuard = (g) => errs((d) => {
    d.classes[0].machine = 'M';
    d.machines = [{ id: 'M', initial: 'A', status: 'declared', states: [{ name: 'A' }], transitions: [{ from: 'A', to: 'A', on: 'user.select', guard: g }] }];
  });
  let r = withGuard("actor.device.kind = 'xr-headset' and hasCap(actor, 'pointer:ray6dof') and event.device.mode = 'vr'");
  check(r.ok && r.warnings.every((w) => !/device/.test(w.msg)), 'gardes avec actor.device, hasCap, event.device : valides, aucun avertissement');
  r = withGuard("hasCap(actor, 'telepathie')");
  check(!r.ok && r.errors.some((e) => e.path === 'machines[0].transitions[0].guard' && /capacité inconnue.*telepathie/.test(e.msg)), 'capacité inconnue dans une garde : erreur de domaine avec le chemin', J(r.errors));
  r = withGuard("actor.device.modele = 'x'");
  check(r.ok && r.warnings.some((w) => /champ inconnu pour un appareil/.test(w.msg)), 'actor.device.modele : avertissement « champ inconnu pour un appareil » (kind, mode, caps)', J(r.warnings));
  r = withGuard("event.device.modele = 'x'");
  check(r.ok && r.warnings.some((w) => /champ inconnu pour un appareil/.test(w.msg)), 'event.device.modele : même avertissement');
  r = withGuard("event.user.device.caps = null");
  check(r.ok && !r.warnings.some((w) => /appareil/.test(w.msg)), 'event.user.device.caps : connu');
  r = errs((d) => { d.classes[0].constraints = ["hasCap(self, 'audio')"]; });
  check(r.ok, 'hasCap dans une contrainte de classe : valide');
  r = errs((d) => { d.organisation.procedures = [{ id: 'P', steps: [{ id: 'S', role: 'Participant', action: 'user.select', pre: ["hasCap(actor, 'pointer:mouse')"], post: ["actor.device.kind != 'other'"] }] }]; });
  check(r.ok, 'hasCap / actor.device dans les pré et post-conditions d’une étape : valides');
  r = errs((d) => { d.organisation.procedures = [{ id: 'P', preconditions: ["hasCap(actor, 'audio')"], postconditions: ["hasCap(actor, 'audioo')"], steps: [] }]; });
  check(!r.ok && r.errors.some((e) => e.path === 'organisation.procedures[0].postconditions[0]'), 'capacité inconnue dans une postcondition : erreur de chemin précis', J(r.errors));
}

/* ================================================================================================ 4 */
section('4. Droits : Role.deviceKinds restreint qui TIENT un rôle ; il n’élargit jamais les droits');
{
  const defs = validateDomain(base()).domain.organisation.roles;
  const human = (device, roles = ['Participant', 'Pilote', 'Libre']) => ({ kind: 'human', id: 'u1', roles, ...(device === undefined ? {} : { device }) });
  const D = (kind) => ({ kind, mode: 'desktop', caps: [] });
  const rolesOn = (device, roles) => effectiveRoles(human(device, roles), defs);
  const acts = (a) => { const v = actionsOf(a, defs); return v === null ? null : v; };
  check(J(rolesOn(D('xr-headset'))) === J(['Participant', 'Pilote']), 'depuis un casque : Participant et Pilote tenus ; Libre (réservé aux ordinateurs) non tenu');
  check(J(rolesOn(D('computer'))) === J(['Participant', 'Libre']), 'depuis un ordinateur : Participant et Libre ; Pilote non tenu');
  check(J(rolesOn(D('smartphone'))) === J(['Participant']) && J(rolesOn(D('other'))) === J(['Participant']) && J(rolesOn(D('tablet'))) === J(['Participant']), 'depuis un smartphone, une tablette, « other » : seulement Participant');
  check(J(rolesOn(null)) === J(['Participant']), 'appareil NON déclaré (client ancien) : les rôles par appareil ne sont pas tenus (échec fermé)');
  check(J(rolesOn(undefined)) === J(['Participant', 'Pilote', 'Libre']), 'acteur sans clé device (agent, interface) : tous ses rôles, comme avant le lot B');
  check(J(effectiveRoles({ kind: 'agent', id: 'ag-1', roles: ['Participant', 'Pilote', 'Libre'] }, defs)) === J(['Participant']), 'un agent ne tient jamais un rôle réservé aux humains (règle d’avant, inchangée) ; sans appareil il n’est pas filtré par deviceKinds');
  check(effectiveRoles(human(D('smartphone')), null).length === 3, 'sans définitions de rôles (monde d’origine) : aucun filtrage');

  // droits effectifs
  check(mayDo(human(D('xr-headset')), 'setParam', defs) && !mayDo(human(D('computer'), ['Participant', 'Pilote']), 'setParam', defs), 'setParam (rôle Pilote) : permis depuis un casque, refusé depuis un ordinateur');
  check(J(acts(human(D('xr-headset')))) === J(['addObject', 'deselect', 'hover', 'select', 'setParam']), 'actions d’un casque : union Participant + Pilote', J(acts(human(D('xr-headset')))));
  check(acts(human(D('computer'))) === null, 'Libre (liste vide = tout) tenu depuis un ordinateur : tout est permis (règle du lot 2 inchangée)');
  check(J(acts(human(D('smartphone')))) === J(['deselect', 'hover', 'select']), 'depuis un smartphone : seulement Participant');

  // LE PIÈGE : « liste vide = tout permis ». Un rôle non tenu ne doit pas devenir « sans restriction ».
  const only = human(D('computer'), ['Pilote']);                       // son SEUL rôle est Pilote (casque) et il est sur un ordinateur
  check(effectiveRoles(only, defs).length === 0 && J(acts(only)) === '[]' && !mayDo(only, 'select', defs) && !mayDo(only, 'setParam', defs) && !mayDo(only, 'hover', defs), 'acteur dont le seul rôle n’est pas tenu : AUCUN droit ([], pas « tout ») — échec fermé', J(acts(only)));
  check(mayDo(only, 'ping', defs) && mayDo(only, 'hello', defs) && mayDo(only, 'pose', defs), '… sauf les messages d’infrastructure (hello, pose, ping…) : jamais contrôlés');
  const onlyFree = human(D('smartphone'), ['Libre']);                  // Libre = tout, mais réservé aux ordinateurs
  check(J(acts(onlyFree)) === '[]' && !mayDo(onlyFree, 'select', defs), 'rôle « liste vide » non tenu depuis ce téléphone : il n’y a pas « tout », il n’y a RIEN');
  const undeclared = human(null, ['Libre']);
  check(J(acts(undeclared)) === '[]', 'idem pour un appareil non déclaré');

  // propriété exhaustive : retirer un rôle ne peut JAMAIS ajouter une action (union monotone)
  const kinds = [...KINDS, null, undefined, 'nimporte', 42];
  const roleSets = [['Participant'], ['Pilote'], ['Libre'], ['Participant', 'Pilote'], ['Participant', 'Libre'], ['Pilote', 'Libre'], ['Participant', 'Pilote', 'Libre'], ['Inconnu'], ['Participant', 'Inconnu'], ['Pilote', 'Inconnu'], []];
  const defsVariants = [defs,
    defs.map((r) => (r.id === 'Participant' ? { ...r, allowedActions: [] } : r)),                         // Participant sans restriction
    defs.map((r) => ({ ...r, deviceKinds: r.id === 'Participant' ? ['xr-headset'] : r.deviceKinds })),     // même le rôle de base par appareil
    defs.map((r) => ({ ...r, allowedActions: r.id === 'Pilote' ? [] : r.allowedActions }))];             // Pilote sans restriction d’actions
  let checked = 0, violations = [];
  const subset = (mine, ceiling) => ceiling === null || (mine !== null && mine.every((a) => ceiling.includes(a)));
  for (const dv of defsVariants) for (const roles of roleSets) for (const k of kinds) for (const actorKind of ['human', 'agent']) {
    const device = k === undefined ? undefined : k === null ? null : { kind: k, mode: 'desktop', caps: [] };
    const actor = { kind: actorKind, id: 'x', roles, ...(device === undefined ? {} : { device }) };
    const ceiling = actionsOf({ kind: actorKind, id: 'x', roles }, dv);                                // même acteur, filtre d'appareil LEVÉ (pas de clé device)
    const got = actionsOf(actor, dv);
    checked++;
    if (!subset(got, ceiling)) violations.push({ roles, k, actorKind, got, ceiling });
    for (const a of CONTROLLED_ACTIONS) if (mayDo(actor, a, dv) && !mayDo({ kind: actorKind, id: 'x', roles }, a, dv)) violations.push({ roles, k, a, why: 'mayDo' });
  }
  check(checked > 700 && violations.length === 0, `monotonie : sur ${checked} combinaisons (rôles × appareils × genres × variantes de modèle), l’appareil ne donne JAMAIS une action de plus qu’un acteur sans filtre d’appareil`, J(violations.slice(0, 2)));
  check(J(inactiveRolesOf(human(D('computer')), defs)) === J([{ role: 'Pilote', deviceKinds: ['xr-headset'] }]) && inactiveRolesOf(human(D('xr-headset')), defs).map((x) => x.role).join() === 'Libre', 'inactiveRolesOf : les rôles portés mais non tenus à cause de l’appareil (pour EXPLIQUER un refus)');
  check(inactiveRolesOf(human(undefined), defs).length === 0 && inactiveRolesOf(human(D('computer')), null).length === 0, 'aucune explication pour un acteur sans appareil, ni sans domaine');
  check(inactiveRolesOf({ kind: 'agent', id: 'a', roles: ['Pilote'], device: D('computer') }, defs).length === 0, 'un rôle réservé aux humains n’est pas « inactif à cause de l’appareil » pour un agent (il n’est pas tenu pour une autre raison)');
  check(heldFromDevice(defs[0], human(D('other'))) && heldFromDevice(undefined, human(null)) && !heldFromDevice(defs[1], human(null)) && heldFromDevice(defs[1], null), 'heldFromDevice : sans deviceKinds, rôle inconnu, ou pas d’acteur : tenu');
  check(J(roleFilterByDevice(['Participant', 'Pilote', 'Fantome'], human(D('computer')), defs)) === J(['Participant', 'Fantome']) && roleFilterByDevice(['Pilote'], human(D('computer')), null).length === 1, 'roleFilterByDevice : seulement le filtre d’appareil (les rôles inconnus restent)');
  // règle de sécurité : le périphérique déclaré ne crée aucun rôle
  check(J(rolesOn(D('xr-headset'), ['Participant'])) === J(['Participant']), 'un casque dont la session ne porte que Participant n’obtient ni Pilote ni rien d’autre : l’appareil ne donne aucun rôle');
  check(allowedActionsOf(rolesOn(D('xr-headset'), ['Participant']), defs).has('select') && !allowedActionsOf(rolesOn(D('xr-headset'), ['Participant']), defs).has('setParam'), '… ni droit : Participant seul ne permet pas setParam, même sur un casque');
}

/* ================================================================================================ 5 */
section('5. deviceOf : la seule lecture de l’appareil par les droits');
{
  check(deviceOf(null) === null && deviceOf({}) === null && deviceOf({ system: null }) === null && deviceOf({ system: 'casque' }) === null && deviceOf({ system: [] }) === null, 'pas de déclaration (ou déclaration sans forme) : null');
  const u = { system: { kind: 'xr-headset', mode: 'vr', caps: ['audio', 'pointer:ray6dof', 'telepathie'], declared: true, extra: 'x' } };
  const d = deviceOf(u);
  check(J(d) === J({ kind: 'xr-headset', mode: 'vr', caps: ['pointer:ray6dof', 'audio'] }), 'copie normalisée : classe, mode, capacités de la liste blanche en ordre canonique, rien d’autre', J(d));
  d.caps.push('x'); d.kind = 'computer';
  check(u.system.kind === 'xr-headset' && u.system.caps.length === 3, 'c’est une COPIE : la fiche mémorisée n’est pas modifiable par ses lecteurs');
  check(deviceOf({ system: { kind: 'Quest 3', mode: 'vr', caps: [] } }).kind === 'other' && deviceOf({ system: { kind: 'computer', mode: 'cave', caps: null } }).mode === 'desktop' && deviceOf({ system: { kind: 'computer', mode: 'desktop', caps: null } }).caps.length === 0, 'classe inconnue → other ; mode inconnu → desktop ; capacités absentes → []');
  check(deviceOf({ system: { kind: 'computer', mode: 'desktop', caps: Array.from({ length: 100000 }, () => 'audio') } }).caps.length === 1, 'une fiche gigantesque est bornée (32 lues) et dédoublonnée');
  check(J(deviceOf({ system: { kind: 'smartphone', mode: 'ar', caps: capsFor('smartphone', 'ar') } }).caps) === J(capsFor('smartphone', 'ar')), 'les capacités estimées par capsFor passent telles quelles');
}

/* ================================================================================================ 6 */
section('6. Moteurs : actor.device et event.device dans une machine, filtre d’appareil sur role(actor, …), agents sans appareil');
{
  const model = base();
  model.classes = [{ id: 'Chose', interaction: { selectable: true }, machine: 'Dev', properties: [
    { name: 'n', type: 'int', range: [0, 99], default: 0, writableBy: ['Participant', 'Pilote'] }] }];
  model.machines = [{ id: 'Dev', initial: 'S', status: 'active', states: [{ name: 'S' }, { name: 'T' }], transitions: [
    { from: 'S', to: 'S', on: 'user.select', guard: "actor.device.kind = 'xr-headset' and event.device.mode = 'vr'", effect: [{ kind: 'setProperty', target: 'self.n', value: 5 }] },
    { from: 'S', to: 'S', on: 'user.select', guard: "hasCap(actor, 'text-input')", effect: [{ kind: 'setProperty', target: 'self.n', value: 3 }] },
    { from: 'S', to: 'S', on: 'user.select', guard: "role(actor, 'Pilote')", effect: [{ kind: 'setProperty', target: 'self.n', value: 7 }] },
    { from: 'S', to: 'S', on: 'user.select', guard: "event.device = null and actor.kind = 'human'", effect: [{ kind: 'setProperty', target: 'self.n', value: 9 }] },
  ] }];
  const scene = { format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [{ id: 'obj-0', class: 'Chose', label: 'Chose', p: [0, 1, 0] }], assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Pilote', who: 'any-player' }] };
  const v = validateDomain(model);
  check(v.ok, 'domaine d’essai des moteurs valide', J(v.errors));
  const w = new World({ domain: loadDomainDocs(model, scene) });
  const e = new BehaviorEngine({ world: w, now: () => 1000 });
  const join = (name, system, extra = {}) => { const u = w.addUser({ name, token: name, conn: null, device: 'desktop', ...(system ? { system } : {}), ...extra }); return w.actorOf(u.id); };
  const sel = (actor, over = {}) => { w.objects.get('obj-0').sel = null; const r = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor, ...over }); return { r, n: w.objects.get('obj-0').values?.n ?? w.objects.get('obj-0').n }; };
  const val = () => { const o = w.objects.get('obj-0'); return o.values ? o.values.n : o.n; };
  const casque = join('Casque', { kind: 'xr-headset', mode: 'vr', caps: ['pointer:ray6dof'], declared: true });
  const poste = join('Poste', { kind: 'computer', mode: 'desktop', caps: ['text-input', 'pointer:mouse'], declared: true });
  const ancien = join('Ancien', null);
  check(casque.device?.kind === 'xr-headset' && poste.device?.kind === 'computer' && ancien.device === null, 'World.actorOf : un joueur humain porte son appareil déclaré (null s’il n’en a pas déclaré)');
  check(J(casque.roles) === J(['Participant']) && 'device' in casque, 'les rôles de session (actorOf) ne changent pas ; le filtre d’appareil s’applique à l’évaluation des droits');
  const rc = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: casque });
  check(rc.ok && val() === 5, 'garde « actor.device.kind = xr-headset et event.device.mode = vr » : vraie pour le casque', `n=${val()} ${J(rc.reason)}`);
  w.objects.get('obj-0').sel = null;
  const rp = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: poste });
  check(rp.ok && val() === 3, 'garde hasCap(actor, text-input) : vraie pour l’ordinateur (la première garde est fausse)', `n=${val()}`);
  w.objects.get('obj-0').sel = null;
  const ra = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: ancien });
  check(ra.ok && val() === 9, 'client ancien : actor.device vaut null, event.device = null est vrai (aucune garde « appareil » ne passe)', `n=${val()}`);
  // une charge utile qui prétend fournir un appareil ne change rien : event.device vient de l'acteur côté serveur
  w.objects.get('obj-0').sel = null;
  const forged = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: ancien, device: { kind: 'xr-headset', mode: 'vr', caps: ['text-input'] }, payload: { device: { kind: 'xr-headset' } } });
  check(forged.ok && val() === 9, 'un appareil glissé dans l’événement ou sa charge utile est ignoré : event.device est rempli par le serveur', `n=${val()}`);
  w.objects.get('obj-0').sel = null;
  const forgedActor = e.dispatch({ kind: 'user.select', entity: 'obj-0', actor: { ...ancien, device: { kind: 'xr-headset', mode: 'vr', caps: ['text-input'] } } });
  check(forgedActor.ok && val() === 9, 'même une référence d’acteur portant un faux appareil est ignorée : la vue relit la fiche du serveur', `n=${val()}`);
  // role(actor, 'Pilote') : le rôle est affecté par la scène à tous, mais n'est lu comme tenu que depuis un casque
  const view = (actor) => e.actorView({ ...actor, roles: [...actor.roles, 'Pilote'] });
  check(J(view(casque).roles) === J(['Participant', 'Pilote']) && J(view(poste).roles) === J(['Participant']) && J(view(ancien).roles) === J(['Participant']), 'actor.roles / role(actor, …) dans les expressions : un rôle non tenu depuis l’appareil n’est pas lu comme tenu');
  const robot = { kind: 'agent', id: 'ag-1', name: 'Robot', roles: ['Participant', 'Pilote'] };
  check(e.actorView(robot).device === null && J(e.actorView(robot).roles) === J(['Participant', 'Pilote']), 'un agent : actor.device null, ses rôles ne sont pas filtrés par appareil (comme avant le lot B)');
  const admin = { kind: 'human', id: 'admin', roles: ['Admin'] };
  check(e.actorView(admin).device === null && e.actorView(admin).roles[0] === 'Admin', 'une interface (administration) : pas d’appareil, rôle conservé');
  // droits du monde : mayDo passe par withAssignments + effectiveRoles
  check(w.mayDo(casque, 'setParam') && !w.mayDo(poste, 'setParam') && !w.mayDo(ancien, 'setParam'), 'World.mayDo : setParam (rôle Pilote affecté à tous par la scène) seulement depuis un casque');
  check(J(w.inactiveRoles(poste).map((x) => x.role)) === J(['Pilote']) && w.inactiveRoles(casque).length === 0, 'World.inactiveRoles : explique ce qui manque à l’ordinateur');
  check(w.mayDo({ ...poste, device: undefined }, 'setParam'), 'sans la clé device (filtre levé) le droit existerait : c’est bien le filtre d’appareil qui le retire');
  // un joueur change de mode : son appareil change, ses droits suivent
  const u = w.users.get(poste.id); u.system = { kind: 'xr-headset', mode: 'vr', caps: ['pointer:ray6dof'], declared: true };
  check(w.mayDo(w.actorOf(poste.id), 'setParam'), 'même joueur entré en VR (déclare xr-headset) : il tient maintenant le rôle Pilote');
  u.system = { kind: 'computer', mode: 'desktop', caps: [], declared: true };
  check(!w.mayDo(w.actorOf(poste.id), 'setParam'), '… et le perd en redevenant ordinateur');
}

/* ================================================================================================ 7 */
section('7. XMI : stéréotype «systemUser» et Role.deviceKinds');
{
  const d = validateDomain(base()).domain;
  const xmi = domainToXmi(d);
  check(/<xrvem:systemUser [^>]*deviceKind="computer"/.test(xmi) && /capabilities="pointer:mouse,text-input"/.test(xmi) && /tags="bureau"/.test(xmi), 'export : un stéréotype «systemUser» par classe d’appareil, avec deviceKind, capabilities, tags');
  check(/<xrvem:roleClass [^>]*deviceKinds="xr-headset"/.test(xmi) && /deviceKinds="computer"/.test(xmi), 'export : les rôles par appareil portent l’étiquette deviceKinds');
  const back = convertXmi(xmi, { name: 'essai' });
  check(back.ok && J(back.domain.devices) === J(d.devices) && J(back.domain.organisation.roles.find((r) => r.id === 'Pilote').deviceKinds) === J(['xr-headset']) && J(back.domain.organisation.roles.find((r) => r.id === 'Libre').deviceKinds) === J(['computer']), 'aller-retour : classes d’appareil (héritage, capacités, tags, description) et deviceKinds identiques', J(back.report.errors) + J(back.domain?.devices));
  check(back.report.profile.stereotypes.systemUser === 3 && back.report.summary.devices === 3, 'le rapport compte les stéréotypes «systemUser» et les appareils');
  check(!/devices/.test(J(convertXmi(domainToXmi(validateDomain({ format: 'xr-vem-domain', version: 1, id: 'vide', name: 'Vide' }).domain), { name: 'vide' }).domain)), 'un domaine sans appareil : aucune clé « devices » après l’import');
  // import tolérant
  const hand = `<?xml version="1.0"?><xmi:XMI xmi:version="2.5" xmlns:xmi="http://www.omg.org/spec/XMI/20131001" xmlns:uml="http://www.eclipse.org/uml2/5.0.0/UML" xmlns:xrvem="http://xr-multi.local/profile/xr-vem/1.0">
<uml:Model xmi:id="m" name="M">
 <packagedElement xmi:type="uml:Actor" xmi:id="a1" name="Visiteur casque"/>
 <packagedElement xmi:type="uml:Actor" xmi:id="a2" name="Acteur sans stéréotype"/>
 <packagedElement xmi:type="uml:Class" xmi:id="c1" name="Poste"/>
 <packagedElement xmi:type="uml:Class" xmi:id="c2" name="Fils"><generalization xmi:type="uml:Generalization" xmi:id="g" general="a1"/></packagedElement>
 <packagedElement xmi:type="uml:Class" xmi:id="c3" name="Chose"/>
 <packagedElement xmi:type="uml:Class" xmi:id="r1" name="Role"/>
</uml:Model>
<xrvem:systemUser xmi:id="s1" base_Actor="a1" deviceKind="xr-headset" capabilities="audio, pointer:ray6dof; telepathie, audio"/>
<xrvem:systemUser xmi:id="s2" base_Class="c1" deviceKind="casque-magique" capabilities=""/>
<xrvem:systemUser xmi:id="s3" base_Class="c2"/>
<xrvem:entityClass xmi:id="e3" base_Class="c3"/>
<xrvem:roleClass xmi:id="ro1" base_Class="r1" actorKind="human" deviceKinds="computer, cerveau, computer"/>
</xmi:XMI>`;
  const h = convertXmi(hand, { name: 'main' });
  check(h.ok, 'XMI écrit à la main : converti', J(h.report.errors));
  const dv = h.domain.devices ?? [];
  const byId = Object.fromEntries(dv.map((x) => [x.id, x]));
  check(byId.Visiteur_casque?.kind === 'xr-headset' && J(byId.Visiteur_casque.capabilities) === J(['audio', 'pointer:ray6dof']), 'un uml:Actor stéréotypé «systemUser» devient une classe d’appareil ; capacité inconnue retirée, doublon écarté', J(dv));
  check(byId.Poste?.kind === 'other' && h.report.warnings.some((x) => x.code === 'device-kind' && /casque-magique/.test(x.message)), 'deviceKind inconnu : signalé, « other » retenu (jamais d’invention)');
  check(byId.Fils?.extends === 'Visiteur_casque' && !byId.Fils.kind, 'generalization vers un autre «systemUser» : extends ; le kind est hérité');
  check(h.report.warnings.some((x) => x.code === 'device-capability' && /telepathie/.test(x.message)), 'capacité inconnue : avertissement avec le nom');
  check(h.report.toJSON().ignored.some((x) => x.type === 'Actor' && x.count === 1), 'un acteur UML SANS «systemUser» reste ignoré (liste « ignored »)');
  check(!h.domain.classes.some((k) => ['Visiteur_casque', 'Poste', 'Fils'].includes(k.id)) && h.domain.classes.some((k) => k.id === 'Chose'), 'une classe «systemUser» n’est jamais convertie en classe d’entité');
  const ro = h.domain.organisation.roles.find((r) => r.id === 'Role');
  check(ro && J(ro.deviceKinds) === J(['computer']) && h.report.warnings.some((x) => x.code === 'device-kind' && /cerveau/.test(x.message)), 'étiquette deviceKinds d’un rôle : classes connues gardées, inconnues signalées, doublons écartés');
  const cyc = hand.replace('<xrvem:systemUser xmi:id="s3" base_Class="c2"/>', '<xrvem:systemUser xmi:id="s3" base_Class="c2" deviceKind="xr-headset"/>')
    .replace('name="Visiteur casque"/>', 'name="Visiteur casque"><generalization xmi:type="uml:Generalization" xmi:id="g2" general="c2"/></packagedElement>');   // a1 → c2 → a1 : cycle
  const hc = convertXmi(cyc, { name: 'cyc' });
  check(hc.ok && validateDomain(hc.domain).ok, 'cycle d’héritage entre appareils dans le XMI : coupé, domaine toujours valide', J(hc.report.errors));
}

/* ================================================================================================ 8 */
section('8. Banc d’essai statique : couche « appareils »');
{
  const docs = (mutate) => { const m = base(); m.classes = [{ id: 'Chose', interaction: { selectable: true }, properties: [{ name: 'n', type: 'int', range: [0, 9], default: 0, writableBy: ['Participant', 'Pilote'] }] }]; mutate?.(m); return { model: m, scene: { format: 'xr-vem-scene', version: 1, domain: 'essai', instances: [{ id: 'obj-0', class: 'Chose', label: 'C', p: [0, 1, 0] }], assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Pilote', who: 'any-player' }, { role: 'Admin', who: 'admin' }, { role: 'Moniteur', who: 'monitor' }] } }; };
  const lay = (docsIn) => checkStatic(docsIn, { layers: ['structure', 'roles', 'appareils'] }).layers.find((l) => l.id === 'appareils');
  const find = (l, code) => l.findings.find((f) => f.code === code);
  let l = lay(docs());
  check(l.status === 'ok' && find(l, 'devices-declared') && find(l, 'role-device-only') && !find(l, 'role-no-device'), 'domaine cohérent : classes d’appareil décrites, rôles par appareil décrits, aucun avertissement', J(l.findings.map((f) => f.code)));
  check(l.data.devices.length === 3 && l.data.deviceRoles.length === 2 && l.data.usesDevice === true, 'les données du rapport portent appareils et rôles par appareil');
  l = lay(docs((m) => { m.organisation.roles[1].deviceKinds = ['smartphone']; }));
  check(l.status === 'avertissement' && find(l, 'role-no-device') && /smartphone/.test(find(l, 'role-no-device').message), 'un rôle que plus aucun appareil déclaré ne peut tenir : avertissement', J(l.findings.map((f) => f.code)));
  l = lay(docs((m) => { m.organisation.roles[0].deviceKinds = ['computer']; }));
  check(find(l, 'participant-device-limited') && l.status === 'avertissement', 'le rôle de base Participant limité à un appareil : avertissement (les autres appareils n’auraient aucun droit)');
  l = lay(docs((m) => { m.organisation.roles[1].deviceKinds = ['xr-headset', 'smartphone']; }));
  check(find(l, 'role-kind-not-declared') && !find(l, 'role-no-device'), 'un deviceKinds dont une partie n’est portée par aucune classe déclarée : information seulement');
  l = lay(docs((m) => { delete m.devices; }));
  check(!find(l, 'role-no-device') && !find(l, 'devices-declared'), 'sans devices[] : pas de comparaison de cohérence');
  l = lay(docs((m) => { m.devices[1].kind = 'casque'; }));
  const st = checkStatic(docs((m) => { m.devices[1].kind = 'casque'; }), { layers: ['structure', 'appareils'] });
  check(st.layers.find((x) => x.id === 'structure').status === 'échec' && st.layers.find((x) => x.id === 'structure').findings.some((f) => /devices\[1\]\.kind/.test(f.where ?? '') || /devices\[1\]\.kind/.test(f.message)), 'devices[] invalide : la couche « structure » donne l’erreur précise (chemin JSON)');
  l = lay(docs((m) => { m.machines = [{ id: 'M', initial: 'A', status: 'declared', states: [{ name: 'A' }], transitions: [{ from: 'A', to: 'A', on: 'user.select', guard: "actor.device.kind = 'computer' or hasCap(actor, 'audio')" }] }]; m.classes[0].machine = 'M'; }));
  check(find(l, 'device-aware-expression') && l.data.deviceAware === 1 && !find(l, 'device-dependent-expression'), 'une garde qui lit actor.device.kind / hasCap : information (falsifiable : adapter, jamais accorder)');
  l = lay(docs((m) => { m.machines = [{ id: 'M', initial: 'A', status: 'declared', states: [{ name: 'A' }], transitions: [{ from: 'A', to: 'A', on: 'user.select', guard: "actor.device = 'xr'" }] }]; m.classes[0].machine = 'M'; }));
  check(find(l, 'device-dependent-expression') && l.status === 'avertissement' && /plus la chaîne desktop \/ xr/.test(find(l, 'device-dependent-expression').message), 'la forme d’avant (actor.device = \'xr\') : avertissement, elle n’est plus jamais vraie');
  const before = JSON.stringify(docs());
  lay(docs());
  check(before === JSON.stringify(docs()), 'la vérification ne modifie pas les documents');
}

/* ================================================================================================ 9 */
section('9. Exemple versionné : docs/guide/exemples/labo-appareils');
{
  const read = (f) => JSON.parse(readFileSync(path.join(ROOT, 'docs/guide/exemples', f), 'utf8'));
  const d = validateDomain(read('labo-appareils.xrm.json'));
  check(d.ok && d.errors.length === 0, 'le domaine d’exemple est valide', J(d.errors));
  const s = validateScene(read('labo-appareils.xrs.json'), d.domain);
  check(s.ok && s.errors.length === 0, 'sa scène est valide', J(s.errors));
  check(d.domain.devices.length === 4 && resolveDevice(d.domain, 'casque-mains').capabilities.includes('hands:tracking') && J(d.domain.organisation.roles.find((r) => r.id === 'Operateur').deviceKinds) === J(['computer', 'xr-headset']), 'il déclare 4 appareils (dont un qui en étend un autre) et un rôle limité à deux classes');
  check(d.domain.organisation.roles.find((r) => r.id === ROLE.PARTICIPANT).deviceKinds === undefined, 'Participant n’est limité à aucun appareil');
  const l = checkStatic({ model: read('labo-appareils.xrm.json'), scene: read('labo-appareils.xrs.json') }, { layers: ['structure', 'roles', 'appareils'] }).layers.find((x) => x.id === 'appareils');
  check(l.status === 'ok' && l.data.devices.length === 4, 'couche « appareils » du banc d’essai : ok', J(l.findings.map((f) => f.code)));
}

console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
