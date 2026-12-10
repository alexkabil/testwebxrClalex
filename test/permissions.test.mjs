// Test du lot 2 : application de `Role.allowedActions` — la SÉMANTIQUE (absente / vide = tout ; non vide = seulement ces actions ; union entre les rôles d'un
// acteur ; rôle sans restriction ; sans domaine = tout ; noms inconnus ; anti-verrouillage de `a:domain`), le vocabulaire fermé, la matrice des droits
// (`roleMatrix`), l'aller-retour XMI, la rétro-modélisation et la commande `npm run roles`. Fonctions pures : aucun serveur (voir permissions-e2e.test.mjs).
// Usage : node test/permissions.test.mjs  (ou npm run test:permissions)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDomain, effectiveRoles, allowedActionsOf, actionsOf, mayDo, canDo, roleMatrix, standardRoles, ROLE,
  PLAYER_ACTIONS, ADMIN_ACTIONS, MONITOR_ACTIONS, META_ACTIONS, CONTROLLED_ACTIONS, UNCONTROLLED_MESSAGES, NEVER_REFUSED,
} from '../public/js/metamodel.js';
import { Domain, loadDomainDocs } from '../server/domain.js';
import { World, ADMIN_ACTOR, MONITOR_ACTOR, HTTP_MONITOR_ACTOR } from '../server/world.js';
import { organisationTemplate } from '../tools/derive-lib.mjs';
import { convertXmi, domainToXmi, STANDARD_ROLES } from '../tools/xmi-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-perm-'));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const readJson = (f) => JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));

const human = (roles, id = 'u1') => ({ kind: 'human', id, roles });
const agent = (roles, id = 'a1') => ({ kind: 'agent', id, roles });
/** Le modèle d'exemple avec d'autres rôles (les classes restent celles de monde-initial). */
/** Le modèle d'exemple avec ces rôles EN TÊTE ; les rôles standard que la liste ne redéfinit pas restent déclarés, sans restriction (le modèle les référence : writableBy, procédure). */
const withRoles = (roles) => {
  const m = readJson('domains/monde-initial.xrm.json'), have = new Set(roles.map((r) => r.id));
  m.organisation.roles = [...roles, ...standardRoles().filter((r) => !have.has(r.id)).map((r) => ({ ...r, allowedActions: [] }))];
  return m;
};
/** Un modèle SANS aucun rôle (rien ne les référence : pas de writableBy ni de procédure). */
const withoutRoles = () => {
  const m = readJson('domains/monde-initial.xrm.json');
  m.organisation = { roles: [], procedures: [] };
  for (const k of m.classes) for (const p of k.properties ?? []) p.writableBy = [];
  return m;
};
const sceneOf = () => readJson('domains/monde-initial.xrs.json');
const sceneWithout = () => ({ ...sceneOf(), assignments: [] });

try {
  section('1. Vocabulaire fermé');
  const all = [...PLAYER_ACTIONS, ...ADMIN_ACTIONS, ...MONITOR_ACTIONS, ...META_ACTIONS];   // lot 3 : META_ACTIONS (a:bench, a:testsession) s'ajoutent au vocabulaire
  check(J(all) === J(CONTROLLED_ACTIONS) && new Set(all).size === all.length, 'CONTROLLED_ACTIONS = joueurs + administration + monitoring + niveau modèle, sans doublon', J(all));
  check(['select', 'deselect', 'hover', 'point', 'setParam', 'setColor', 'rename', 'addObject', 'removeObject', 'agent', 'a:set', 'a:add', 'a:remove', 'a:settings', 'a:grant', 'a:procedure', 'a:agent', 'a:generate', 'a:domain', 'observe', 'record'].every((a) => CONTROLLED_ACTIONS.includes(a)), 'toutes les actions demandées existent');
  check(PLAYER_ACTIONS.every((a) => !a.startsWith('a:')) && [...ADMIN_ACTIONS, ...META_ACTIONS].every((a) => a.startsWith('a:')), 'convention : les actions d’administration sont préfixées « a: »');
  check(UNCONTROLLED_MESSAGES.every((m) => !CONTROLLED_ACTIONS.includes(m)) && ['hello', 'pose', 'log', 'ping', 'stats', 'mode'].every((m) => UNCONTROLLED_MESSAGES.includes(m)), 'les messages d’infrastructure (hello, pose, log, ping, stats, mode) ne sont pas dans le vocabulaire');
  const tpl = organisationTemplate().roles;
  check(tpl.every((r) => r.allowedActions.every((a) => CONTROLLED_ACTIONS.includes(a))), 'les listes de organisationTemplate() n’ont que des actions du vocabulaire', J(tpl.map((r) => r.allowedActions.filter((a) => !CONTROLLED_ACTIONS.includes(a)))));
  check(J(tpl) === J(standardRoles()) && J(STANDARD_ROLES) === J(standardRoles()), 'dérivation et import XMI partagent les mêmes rôles standard (standardRoles)');
  const part = tpl.find((r) => r.id === ROLE.PARTICIPANT).allowedActions, edit = tpl.find((r) => r.id === ROLE.EDITOR).allowedActions;
  check(PLAYER_ACTIONS.every((a) => part.includes(a) || edit.includes(a)), 'Participant + Editeur couvrent TOUTES les actions de joueur (rien ne change pour les domaines d’origine)');
  check(!part.includes('addObject') && !part.includes('removeObject'), 'Participant n’a ni addObject ni removeObject (réservés au rôle Editeur)');
  check(ADMIN_ACTIONS.every((a) => tpl.find((r) => r.id === ROLE.ADMIN).allowedActions.includes(a)) && J(tpl.find((r) => r.id === ROLE.MONITOR).allowedActions) === J(['observe', 'record']), 'Admin : toutes les familles d’administration ; Moniteur : observe + record');
  check(J(NEVER_REFUSED) === J({ 'a:domain': [ROLE.ADMIN] }), 'seul a:domain est « jamais refusé » (au rôle Admin)');

  section('2. Sémantique : absente ou vide = tout ; non vide = seulement ces actions');
  const defsAbsent = [{ id: 'R', actorKind: 'any' }], defsEmpty = [{ id: 'R', actorKind: 'any', allowedActions: [] }], defsList = [{ id: 'R', actorKind: 'any', allowedActions: ['select'] }];
  check(allowedActionsOf(['R'], defsAbsent) === null && allowedActionsOf(['R'], defsEmpty) === null, 'liste absente ou vide : aucune restriction (null = tout)');
  check(J([...allowedActionsOf(['R'], defsList)]) === J(['select']), 'liste non vide : exactement ces actions');
  check(mayDo(human(['R']), 'setParam', defsAbsent) && mayDo(human(['R']), 'a:reset', defsEmpty) && mayDo(human(['R']), 'select', defsList) && !mayDo(human(['R']), 'deselect', defsList) && !mayDo(human(['R']), 'setParam', defsList), 'mayDo : absent / vide = tout permis ; liste = seulement la liste');
  check(UNCONTROLLED_MESSAGES.every((m) => mayDo(human(['R']), m, defsList)), 'les messages d’infrastructure sont toujours permis, même à un rôle très restreint');
  check(mayDo(human(['R']), 'select', null) && mayDo(human([]), 'a:reset', null) && actionsOf(human(['R']), null) === null, 'sans définitions de rôles (domaine absent, classe Legacy) : tout est permis, actions = null');
  check(mayDo(human(['Inconnu']), 'a:reset', defsList), 'un rôle que le modèle ne définit pas n’est pas restreint (même règle que effectiveRoles)');

  section('3. Plusieurs rôles : union ; un rôle sans restriction suffit');
  const defs3 = [{ id: 'A', actorKind: 'any', allowedActions: ['select'] }, { id: 'B', actorKind: 'any', allowedActions: ['setParam', 'hover'] }, { id: 'Libre', actorKind: 'any', allowedActions: [] }];
  check(J(actionsOf(human(['A', 'B']), defs3)) === J(['hover', 'select', 'setParam']), 'A + B : union des deux listes (triée)');
  check(mayDo(human(['A', 'B']), 'hover', defs3) && !mayDo(human(['A', 'B']), 'rename', defs3), 'A + B : permis si AU MOINS UN rôle le permet ; sinon refusé');
  check(actionsOf(human(['A', 'Libre']), defs3) === null && mayDo(human(['A', 'Libre']), 'a:reset', defs3), 'A + un rôle sans restriction : tout est permis');
  check(J(actionsOf(human([]), defs3)) === '[]' && !mayDo(human([]), 'select', defs3), 'aucun rôle effectif : rien n’est permis (« [] » ≠ « null »)');
  check(canDo(null, 'x') && canDo(undefined, 'x') && !canDo([], 'select') && canDo(['select'], 'select') && !canDo(['select'], 'hover') && canDo([], 'ping') && canDo(new Set(['a']), 'a'), 'canDo (client) : null = tout, [] = rien, infrastructure toujours permise');
  const dk = [{ id: 'Ed', actorKind: 'human', allowedActions: ['addObject'] }, { id: 'Pa', actorKind: 'any', allowedActions: ['select'] }];
  check(!mayDo(agent(['Ed', 'Pa']), 'addObject', dk) && mayDo(human(['Ed', 'Pa']), 'addObject', dk), 'un rôle « humain » n’est jamais tenu par un agent : ses actions ne comptent pas pour lui');
  check(J(effectiveRoles(agent(['Ed', 'Pa']), dk)) === J(['Pa']) && !mayDo(agent(['Ed']), 'select', dk), 'agent sans aucun rôle effectif : rien n’est permis (échec fermé, comme canWriteProp)');

  section('4. Anti-verrouillage : a:domain n’est jamais refusé à l’administrateur');
  const lockDefs = [{ id: 'Admin', actorKind: 'human', allowedActions: ['a:add'] }, { id: 'Moniteur', actorKind: 'human', allowedActions: ['observe'] }, { id: 'Participant', actorKind: 'any', allowedActions: ['select'] }];
  check(mayDo(ADMIN_ACTOR, 'a:domain', lockDefs) && !mayDo(ADMIN_ACTOR, 'a:set', lockDefs) && mayDo(ADMIN_ACTOR, 'a:add', lockDefs), 'Admin restreint à [a:add] : a:domain reste permis, a:set est refusé');
  check(J(actionsOf(ADMIN_ACTOR, lockDefs)) === J(['a:add', 'a:domain']), 'les actions effectives de l’administrateur incluent a:domain', J(actionsOf(ADMIN_ACTOR, lockDefs)));
  const emptyAdmin = [{ id: 'Admin', actorKind: 'human', allowedActions: ['select'] }];   // liste sans aucune action d’administration
  check(mayDo(ADMIN_ACTOR, 'a:domain', emptyAdmin) && !mayDo(ADMIN_ACTOR, 'a:reset', emptyAdmin), 'un rôle Admin qui ne liste AUCUNE action d’administration garde a:domain (de quoi recharger un domaine corrigé)');
  check(!mayDo(human(['Participant']), 'a:domain', lockDefs) && !mayDo(MONITOR_ACTOR, 'a:domain', lockDefs), 'a:domain n’est jamais permis aux autres rôles par cette règle');
  check(mayDo(HTTP_MONITOR_ACTOR, 'observe', lockDefs) && !mayDo(HTTP_MONITOR_ACTOR, 'record', lockDefs), 'HTTP du monitoring : union Moniteur + Admin (observe permis, record refusé ici)');
  check(J(ADMIN_ACTOR.roles) === J(['Admin']) && J(MONITOR_ACTOR.roles) === J(['Moniteur']) && J(HTTP_MONITOR_ACTOR.roles) === J(['Moniteur', 'Admin']), 'rôles des interfaces : Admin ; Moniteur ; Moniteur + Admin (HTTP)');

  section('5. Validation : noms inconnus = AVERTISSEMENT (pas une erreur)');
  const vFree = validateDomain(withRoles([{ id: 'Eleve', actorKind: 'human', allowedActions: ['observer', 'select', 'setProperty:note'] }]));
  check(vFree.ok && vFree.warnings.filter((w) => /allowedActions\[\d\]/.test(w.path)).length === 2, 'noms libres (« observer », « setProperty:note ») : le domaine reste valide, un avertissement par nom', J(vFree.warnings.map((w) => w.path)));
  const w0 = vFree.warnings.find((w) => w.path === 'organisation.roles[0].allowedActions[0]');
  check(!!w0 && /action inconnue : « observer »/.test(w0.msg) && /select/.test(w0.msg), 'l’avertissement porte le chemin JSON, le nom et le vocabulaire', J(w0));
  const vNone = validateDomain(withRoles([{ id: 'Muet', actorKind: 'any', allowedActions: ['Chercher', 'Evaluer'] }]));
  check(vNone.ok && vNone.warnings.some((w) => w.path === 'organisation.roles[0].allowedActions' && /ne pourra rien faire/.test(w.msg)), 'une liste SANS aucune action connue : avertissement explicite « ne pourra rien faire »', J(vNone.warnings.map((w) => w.msg)));
  const vOk = validateDomain(withRoles(standardRoles()));
  check(vOk.ok && !vOk.warnings.some((w) => /allowedActions/.test(w.path)), 'les rôles standard n’émettent aucun avertissement');
  const vBad = validateDomain(withRoles([{ id: 'X', allowedActions: 'select' }]));
  check(!vBad.ok && vBad.errors.some((e) => /allowedActions/.test(e.path)), 'une liste mal formée reste une ERREUR (chemin JSON précis)', J(vBad.errors));
  check(validateDomain(withRoles([{ id: 'Libre' }])).domain.organisation.roles[0].allowedActions.length === 0, 'rôle sans allowedActions : normalisé en liste vide (sans restriction)');

  section('6. Domain : mayDo / actionsOf / restrictedRoles (même fonction que le serveur)');
  const full = loadDomainDocs(readJson('domains/monde-initial.xrm.json'), sceneOf());
  const player = human([ROLE.PARTICIPANT]), editor = human([ROLE.PARTICIPANT, ROLE.EDITOR]);
  check(PLAYER_ACTIONS.filter((a) => a !== 'addObject' && a !== 'removeObject').every((a) => full.mayDo(player, a)) && !full.mayDo(player, 'addObject') && !full.mayDo(player, 'removeObject'), 'monde-initial : un joueur peut tout sauf addObject / removeObject (réservés aux éditeurs)');
  check(PLAYER_ACTIONS.every((a) => full.mayDo(editor, a)), 'monde-initial : un éditeur peut tout ce qu’un joueur peut faire');
  check(ADMIN_ACTIONS.every((a) => full.mayDo(ADMIN_ACTOR, a)) && !full.mayDo(ADMIN_ACTOR, 'select') && full.mayDo(MONITOR_ACTOR, 'observe') && full.mayDo(HTTP_MONITOR_ACTOR, 'record') && full.mayDo(HTTP_MONITOR_ACTOR, 'a:procedure'), 'monde-initial : administration complète ; monitoring observe + record ; HTTP : a:procedure par l’union');
  check(Domain.legacy().mayDo(player, 'a:reset') && Domain.legacy().actionsOf(player) === null && new World().domain.mayDo(player, 'addObject'), 'sans domaine : tout est permis (comportement d’avant)');
  check(J(full.restrictedRoles().map((r) => r.id)) === J(['Participant', 'Editeur', 'Admin', 'Moniteur']) && full.restrictedRoles().every((r) => r.known === r.count), 'restrictedRoles : les 4 rôles, toutes les actions connues');
  const noRoles = loadDomainDocs(withoutRoles(), sceneWithout());
  check(noRoles.mayDo(player, 'a:reset') && noRoles.actionsOf(player) === null && noRoles.restrictedRoles().length === 0, 'domaine sans aucun rôle : tout est permis (roleDefs vide : rien n’est restreint)');
  const noSelect = loadDomainDocs(withRoles([
    { id: 'Participant', actorKind: 'any', allowedActions: ['hover', 'setParam', 'deselect'] },
    { id: 'Editeur', actorKind: 'human', allowedActions: ['addObject'] }]), sceneOf());
  check(!noSelect.mayDo(player, 'select') && noSelect.mayDo(player, 'deselect') && !noSelect.mayDo(player, 'rename') && J(noSelect.actionsOf(player)) === J(['deselect', 'hover', 'setParam']), 'Participant sans select : select refusé, deselect permis, actions effectives triées');
  check(noSelect.mayDo(editor, 'addObject') && !noSelect.mayDo(editor, 'removeObject') && noSelect.mayDo(editor, 'hover'), 'Editeur avec seulement addObject : union avec Participant (addObject + hover permis, removeObject refusé)');
  check(noSelect.mayDo(ADMIN_ACTOR, 'a:domain') && noSelect.mayDo(ADMIN_ACTOR, 'a:reset'), 'Admin non défini par ce modèle : sans restriction (et a:domain jamais refusé)');
  const w = new World({ domain: noSelect });
  check(w.rolesOf({ hash: null, actorKind: 'human' }).join() === 'Participant', 'World.rolesOf inchangé : le serveur filtre, le monde ne le sait pas (la règle est dans Domain)');

  section('6b. Affectations de la scène (scene.assignments) : elles comptent comme des rôles de l’acteur');
  const roleModel = withRoles([
    { id: 'Participant', actorKind: 'any', allowedActions: ['select'] },
    { id: 'Chercheur', actorKind: 'any', allowedActions: ['setParam', 'hover'] },
    { id: 'Robot', actorKind: 'agent', allowedActions: ['point'] }]);
  const roleScene = { ...sceneOf(), assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Chercheur', who: 'user:u9' }, { role: 'Robot', who: 'any-agent' }, { role: 'Chercheur', who: 'agent:a7' }] };
  const wA = new World({ domain: loadDomainDocs(roleModel, roleScene) });
  const u9 = { kind: 'human', id: 'u9', roles: ['Participant'] }, u8 = { kind: 'human', id: 'u8', roles: ['Participant'] }, a7 = { kind: 'agent', id: 'a7', roles: ['Participant'] }, a6 = { kind: 'agent', id: 'a6', roles: ['Participant'] };
  check(wA.mayDo(u9, 'setParam') && wA.mayDo(u9, 'hover') && wA.mayDo(u9, 'select') && !wA.mayDo(u9, 'rename'), 'user:u9 reçoit le rôle Chercheur par la scène : ses actions s’ajoutent (union) à celles de Participant');
  check(!wA.mayDo(u8, 'setParam') && wA.mayDo(u8, 'select'), 'un autre joueur ne reçoit pas cette affectation');
  check(wA.mayDo(a7, 'point') && wA.mayDo(a7, 'setParam') && !wA.mayDo(a6, 'setParam') && wA.mayDo(a6, 'point'), 'agents : any-agent (Robot, rôle d’agent) et agent:a7 (Chercheur) ; a6 n’a que Robot + Participant');
  check(J(wA.actionsOf(u9)) === J(['hover', 'select', 'setParam']) && wA.actionsOf(a7).includes('point'), 'actionsOf (envoyées aux clients) incluent les affectations');
  check(!wA.mayDo({ kind: 'agent', id: 'a5', roles: ['Participant'] }, 'hover') && wA.mayDo(ADMIN_ACTOR, 'a:reset'), 'sans affectation, la liste de Participant seule s’applique ; l’administration reste sans restriction (rôle non défini restreint)');
  const wL = new World();
  check(wL.mayDo(u9, 'a:reset') && wL.actionsOf(u9) === null, 'World sans domaine : tout est permis, actions = null');
  const wFull = new World({ domain: loadDomainDocs(readJson('domains/monde-initial.xrm.json'), sceneOf()) });
  check(wFull.mayDo({ kind: 'human', id: 'x', roles: ['Participant'] }, 'hover') && wFull.whoMatches('any-agent', a7) && !wFull.whoMatches('inconnu', a7), 'World.whoMatches : la règle partagée avec le moteur d’activités');

  section('7. roleMatrix(domain) : rôle × action');
  const mx = roleMatrix(full.model);
  check(J(mx.actions) === J(CONTROLLED_ACTIONS) && mx.roles.length === 4 && J(mx.roles.map((r) => r.id)) === J(['Participant', 'Editeur', 'Admin', 'Moniteur']), 'une ligne par rôle, une colonne par action du vocabulaire');
  const mP = mx.roles[0], mA = mx.roles[2];
  check(mP.restricted && mP.can.select && !mP.can.addObject && mP.allowed.includes('hover') && !mP.allowed.includes('a:set') && mP.unknown.length === 0, 'Participant : restreint, select oui, addObject non');
  check(mA.can['a:domain'] && mA.can['a:reset'] && !mA.can.select, 'Admin : a:domain et a:reset oui, select non');
  const mFree = roleMatrix(loadDomainDocs(withRoles([{ id: 'Libre', actorKind: 'any', allowedActions: [] }, { id: 'Eleve', actorKind: 'human', allowedActions: ['select', 'observer'] }]), sceneOf()).model);
  const rF = mFree.roles[0], rE = mFree.roles[1];
  check(!rF.restricted && rF.allowed === 'all' && CONTROLLED_ACTIONS.every((a) => rF.can[a]), 'rôle sans restriction : allowed = « all », toutes les cases vraies');
  check(rE.restricted && J(rE.allowed) === J(['select']) && J(rE.unknown) === J(['observer']), 'noms inconnus listés à part (unknown), jamais dans « allowed »');
  check(roleMatrix({ organisation: { roles: [] } }).roles.length === 0 && roleMatrix(null).roles.length === 0, 'roleMatrix tolère un domaine sans rôles ou absent');
  check(J(roleMatrix(full.model)) === J(roleMatrix({ organisation: full.model.organisation })), 'roleMatrix accepte un domaine ou son organisation, et reste pure (même résultat)');

  section('8. Aller-retour XMI et rétro-modélisation');
  const dom = validateDomain(withRoles([
    { id: 'Participant', actorKind: 'any', allowedActions: ['select', 'hover'] },
    { id: 'Editeur', actorKind: 'human', allowedActions: ['addObject'] },
    { id: 'Libre', actorKind: 'any', allowedActions: [] },
    { id: 'Admin', actorKind: 'human', allowedActions: ['a:set', 'a:domain'] },
    { id: 'Moniteur', actorKind: 'human', allowedActions: ['observe'] }])).domain;
  const back = convertXmi(domainToXmi(dom), { standardRoles: false });
  const rolesBack = back.domain.organisation.roles;
  check(J(rolesBack.map((r) => [r.id, r.actorKind, r.allowedActions])) === J(dom.organisation.roles.map((r) => [r.id, r.actorKind, r.allowedActions])), 'domaine → XMI → domaine : rôles et allowedActions identiques (ordre compris, liste vide comprise)', J(rolesBack));
  const noRolesXmi = convertXmi(domainToXmi(validateDomain(withoutRoles()).domain));   // XMI sans rôle : les 4 rôles standard sont ajoutés, complets
  check(J(noRolesXmi.domain.organisation.roles.find((r) => r.id === ROLE.PARTICIPANT).allowedActions) === J(standardRoles()[0].allowedActions), 'import XMI sans rôle : les rôles standard ajoutés ont les listes COMPLÈTES (rien n’est perdu)');
  const freeXmi = convertXmi(domainToXmi(validateDomain(withRoles([{ id: 'Eleve', actorKind: 'human', allowedActions: ['observer', 'select'] }])).domain), { standardRoles: false });
  check(J(freeXmi.domain.organisation.roles[0].allowedActions) === J(['observer', 'select']), 'XMI : les noms libres sont conservés tels quels (l’avertissement vient de la validation du domaine)');
  check(freeXmi.report.warnings.some((w) => /action inconnue : « observer »/.test(w.message)), 'XMI : le rapport d’import AVERTIT d’un nom d’action hors vocabulaire (le rôle serait restreint à « select »)', J(freeXmi.report.warnings.map((w) => w.message.slice(0, 60))));
  const files = ['monde-initial', 'monde-agents', 'anneaux-genere'].map((n) => readJson(`domains/${n}.xrm.json`));
  check(files.every((m) => J(m.organisation.roles) === J(JSON.parse(J(standardRoles())))), 'domains/*.xrm.json : rôles = rôles standard complets (régénérés)');
  check(files.every((m) => validateDomain(m).warnings.every((x) => !/allowedActions/.test(x.path))), 'domains/*.xrm.json : aucun avertissement sur allowedActions');

  section('9. Commande « npm run roles »');
  const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'roles.mjs'), ...a], { cwd: ROOT, encoding: 'utf8' });
  const c1 = cli('domains/monde-initial.xrm.json');
  check(c1.status === 0 && /Participant/.test(c1.stdout) && /a:domain/.test(c1.stdout) && /Jamais refusé : a:domain/.test(c1.stdout), 'matrice affichée (rôles, actions, règle anti-verrouillage)', c1.stdout.slice(0, 200) + c1.stderr);
  const free = path.join(TMP, 'libre.xrm.json');
  writeFileSync(free, J(withRoles([{ id: 'Libre', actorKind: 'any', allowedActions: [] }, { id: 'Eleve', actorKind: 'human', allowedActions: ['Chercher'] }])));
  const c2 = cli(free);
  check(c2.status === 0 && /tout/.test(c2.stdout) && /Chercher/.test(c2.stdout) && /RIEN faire/.test(c2.stdout), 'rôle sans restriction : « tout » ; rôle à nom inconnu : signalé « ne peut RIEN faire »', c2.stdout);
  const c3 = cli('domains/monde-initial.xrm.json', '--json');
  const j3 = (() => { try { return JSON.parse(c3.stdout); } catch { return null; } })();
  check(c3.status === 0 && j3?.domain === 'monde-initial' && j3.roles.length === 4 && j3.roles[0].can.select === true, '--json : la matrice sérialisée (pour l’outil de test)');
  writeFileSync(path.join(TMP, 'casse.xrm.json'), J({ format: 'xr-vem-domain', version: 1, id: 'x', organisation: { roles: [{ id: 'R', allowedActions: 3 }] } }));
  const c4 = cli(path.join(TMP, 'casse.xrm.json'));
  check(c4.status === 1 && /allowedActions/.test(c4.stderr), 'domaine invalide : code 1 et chemin JSON', c4.stderr);
  const c5 = cli(path.join(TMP, 'absent.xrm.json')), c6 = cli();
  check(c5.status === 2 && c6.status === 2 && /usage/.test(c6.stderr), 'fichier absent ou sans argument : code 2');
} catch (e) {
  failures++; total++;
  console.log(` FAIL  exception : ${e.stack || e}`);
} finally {
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
