// Test du moteur d'agents (phase 4) : schéma (classes d'agent, agents de la scène), messages ≈ FIPA-ACL (dont les messages HOSTILES), perception bornée,
// choix d'une étape faisable, droits et zone, déterminisme avec graine, budget par tick, machine à états réactive, poursuite de but, comparaison
// humains / agents dans l'analyse — SANS réseau, avec une horloge simulée. Le bout en bout (serveur réel) est dans agents-e2e.test.mjs.
// Usage : node test/agents.test.mjs
import {
  validateDomain, validateScene, validateAclMessage, ACL_LIMITS,
} from '../public/js/metamodel.js';
import { World } from '../server/world.js';
import { loadDomainDocs } from '../server/domain.js';
import { BehaviorEngine } from '../server/behavior.js';
import { ActivityEngine } from '../server/activity.js';
import { AgentRuntime, AGENT_LIMITS, perceive, candidateValues, hash32, mulberry32, yawTo, headQuat } from '../server/agents.js';
import { analyze, usersCsv } from '../server/analysis.js';
import { loadDomainFiles } from '../server/domain.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const hasErr = (r, path) => r.errors.some((e) => e.path === path);

/* ---------------------------------------------------------------- le domaine d'essai */
const props = [
  { name: 'found', type: 'bool', default: false, writableBy: ['Participant', 'Robot'] },
  { name: 'level', type: 'int', range: [0, 5], default: 0, writableBy: ['Participant', 'Robot'] },
  { name: 'tag', type: 'enum', values: ['none', 'target', 'decoy', 'neutral'], default: 'none', writableBy: ['Participant', 'Robot'] },
];
const MODEL = {
  format: 'xr-vem-domain', version: 1, id: 'essai-agents', name: 'Essai des agents',
  organisation: {
    roles: [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Robot', actorKind: 'agent' }],
    procedures: [
      { id: 'Trouver', description: 'Trouver une cible', autoStart: false, steps: [
        { id: 'Chercher', role: 'Participant', action: 'user.select', on: 'Base', post: ['self.holder = actor'], next: ['Evaluer'] },
        { id: 'Evaluer', role: 'Participant', action: 'setProperty:found', on: 'Base', pre: ['self.holder = actor'], post: ['self.found'], next: ['Etiqueter'] },
        { id: 'Etiqueter', role: 'Participant', action: 'setProperty:tag', on: 'Base', pre: ['self.holder = actor', 'self.found'], post: ["self.tag != 'none'"], next: [] }] },
      { id: 'Choix', autoStart: false, steps: [
        { id: 'Entree', role: 'Participant', action: 'user.select', on: 'Base', next: ['A', 'B'] },
        { id: 'A', role: 'Participant', action: 'setProperty:level', on: 'Base', pre: ['self.found'], preText: ['objet trouvé'], post: ['self.level = 3'], next: [] },
        { id: 'B', role: 'Participant', action: 'setProperty:found', on: 'Base', pre: ['self.holder = actor'], post: ['self.found'], next: [] }] },
      { id: 'Coffre', autoStart: false, steps: [
        { id: 'Prendre', role: 'Participant', action: 'user.select', on: 'Coffre', post: ['self.holder = actor'], next: ['Coder'] },
        { id: 'Coder', role: 'Participant', action: 'setProperty:code', on: 'Coffre', pre: ['self.holder = actor'], post: ['self.code > 0'], next: [] }] },
    ],
  },
  machines: [
    { id: 'Garde', status: 'active', initial: 'Calme', states: [{ name: 'Calme' }, { name: 'Alerte' }, { name: 'Parle' }],
      transitions: [
        { from: 'Calme', to: 'Alerte', on: 'signal', guard: "event.name = 'percept'", effect: [{ kind: 'opaque', name: 'agentGoto', entity: 'event.payload.entity' }] },
        { from: 'Alerte', to: 'Calme', on: 'signal', guard: "event.name = 'arrived'", effect: [{ kind: 'opaque', name: 'agentMode', mode: 'idle' }] },
        { from: 'Calme', to: 'Parle', on: 'signal', guard: "event.name = 'message'", effect: [{ kind: 'opaque', name: 'agentSay', to: 'event.payload.from', text: 'bonjour' }] },
        { from: 'Parle', to: 'Calme', on: 'signal', guard: "event.name = 'idle'", effect: [] }] },
  ],
  agents: [
    { id: 'Robot', perception: { radius: 8, fov: 140 }, goals: [], languages: ['fipa-acl'], mode: 'procedure', speed: 3 },
    { id: 'Muet', perception: { radius: 8, fov: 140 }, goals: [], languages: [], mode: 'idle' },
    { id: 'Saute', perception: { radius: 8, fov: 140 }, goals: [], languages: ['fipa-acl'], mode: 'procedure', locomotion: 'teleport' },
    { id: 'Verif', extends: 'Base', perception: { radius: 20, fov: 360 }, goals: ['self.found'], languages: ['fipa-acl'], mode: 'goal', speed: 3 },
    { id: 'Reactif', perception: { radius: 20, fov: 360 }, goals: [], behavior: 'Garde', languages: ['fipa-acl'], mode: 'idle' },
    { id: 'Errant', perception: { radius: 8, fov: 140 }, goals: [], languages: ['fipa-acl'], mode: 'wander' },
  ],
  classes: [
    { id: 'Base', abstract: true, interaction: { selectable: true }, properties: props },
    { id: 'Cible', extends: 'Base' }, { id: 'Leurre', extends: 'Base' },
    { id: 'Coffre', interaction: { selectable: true }, properties: [{ name: 'code', type: 'int', range: [0, 9], default: 0, writableBy: ['Admin'] }] },
    { id: 'Mur', interaction: { selectable: false, blocksRay: true } },
  ],
};
const inst = (id, c, p, extra = {}) => ({ id: `obj-${id}`, class: c, label: `${c} ${id}`, p, ...extra });
const SCENE = {
  format: 'xr-vem-scene', version: 1, domain: 'essai-agents', seed: 7,
  instances: [inst(0, 'Cible', [0, 1.2, -3]), inst(1, 'Cible', [2, 1.2, -4]), inst(2, 'Leurre', [-3, 1.2, -3]), inst(3, 'Cible', [12, 1.2, 12])],
  assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Participant', who: 'any-agent' }],
};

/* --------------------------------------------------------- un environnement sans réseau */
const build = ({ model = MODEL, scene = SCENE, only = null, limits = {}, seedOverride = null, clockMs = null, domainObj = null } = {}) => {
  const m = JSON.parse(JSON.stringify(model));
  if (only) m.organisation.procedures = m.organisation.procedures.filter((p) => only.includes(p.id));
  const sc = JSON.parse(JSON.stringify(scene));
  if (seedOverride !== null) sc.seed = seedOverride;
  const t = { clock: 1_000_000, recs: [], sent: [], logs: [] };
  const now = () => t.clock;
  const world = new World({ domain: domainObj ?? loadDomainDocs(m, sc) });
  const views = new BehaviorEngine({ world, now });
  const behavior = views.active ? views : null;
  const activity = new ActivityEngine({ domain: world.domain, world, views, now, listActors: () => [...world.users.keys()].map((id) => world.actorOf(id)) });
  activity.onEmit(({ rec }) => { if (rec) t.recs.push(rec); });
  // « le serveur », en miniature : les mêmes règles que handleClientMessage (index.js) pour les messages dont les agents se servent
  const handle = (a, msg) => {
    const u = a.user, actor = world.actorOf(u.id);
    const deny = (reason, id = null) => a.conn.onMessage?.({ t: 'deny', id, reason, owner: null });
    switch (msg.t) {
      case 'pose': if (!world.inZone(msg.h[0], msg.h[2])) return deny('out-of-zone'); u.pose = { h: msg.h, c: msg.c }; u.poseDirty = true; t.recs.push({ e: 'pose', uid: u.id }); break;
      case 'hover': world.setHover(u.id, msg.ids); break;
      case 'select': { const r = world.select(u.id, msg.id); if (!r.ok) return deny(r.reason, msg.id); t.recs.push({ e: 'select', uid: u.id, obj: msg.id }); activity.notify({ kind: 'user.select', entity: msg.id, actor }); break; }
      case 'deselect': { const r = world.deselect(u.id, msg.id); if (!r.ok) return deny(r.reason, msg.id); t.recs.push({ e: 'deselect', uid: u.id, obj: msg.id }); activity.notify({ kind: 'user.deselect', entity: msg.id, actor }); break; }
      case 'setParam': { const r = world.setParam(actor, msg.id, msg.key, msg.value); if (!r.ok) return deny(r.reason, msg.id); t.recs.push({ e: 'param', uid: u.id, obj: msg.id, key: msg.key, value: msg.value }); activity.notify({ kind: 'user.param', entity: msg.id, actor, property: msg.key, key: msg.key, value: msg.value }); break; }
      case 'log': t.recs.push({ e: 'teleport', uid: u.id }); break;
      default: break;
    }
  };
  const host = {
    join(user) { const u = world.addAgent(user); if (u) { t.recs.push({ e: 'join', uid: u.id, kind: 'agent' }); activity.actorJoined(world.actorOf(u.id)); } return u; },
    act: handle,
    leave(a) { world.removeUser(a.id); activity.actorLeft({ kind: 'agent', id: a.id }); },
    send(id, msg) { t.sent.push({ to: id, msg }); },
    record(ev) { t.recs.push(ev); },
    log(level, msg) { t.logs.push({ level, msg }); },
  };
  const rt = new AgentRuntime({ world, domain: world.domain, views, behavior, activity, host, now, clock: clockMs ?? (() => 0), limits: { budgetMs: Infinity, ...limits } });
  const human = (name) => { const u = world.addUser({ name, token: name, conn: null, device: 'desktop' }); return u; };
  const run = (seconds, stepMs = 100) => { for (let i = 0; i < (seconds * 1000) / stepMs; i++) { t.clock += stepMs; rt.tick(); activity.tick(); behavior?.tick(); } };
  return { ...t, get clock() { return t.clock; }, t, world, views, behavior, activity, rt, host, human, run, handle };
};

/* ================================================================================================ */
section('1. Schéma : classes d’agent et agents de la scène');
{
  let r = validateDomain(JSON.parse(JSON.stringify(MODEL)));
  check(r.ok, 'le domaine d’essai (6 classes d’agent) est valide', J(r.errors));
  const ag = r.domain.agents;
  check(ag[0].mode === 'procedure' && ag[0].speed === 3 && ag[2].locomotion === 'teleport' && ag[3].extends === 'Base' && ag[4].behavior === 'Garde', 'champs de phase 4 conservés (mode, vitesse, locomotion)', J(ag[0]));
  const old = validateDomain({ format: 'xr-vem-domain', version: 1, id: 'x', classes: [{ id: 'C' }], agents: [{ id: 'A', extends: 'C' }] });
  check(old.ok && !('mode' in old.domain.agents[0]) && !('speed' in old.domain.agents[0]) && !('locomotion' in old.domain.agents[0]) && !('description' in old.domain.agents[0]), 'un agent sans les champs de phase 4 se relit à l’identique (rien d’ajouté)', J(old.domain.agents[0]));
  r = validateDomain({ ...MODEL, agents: [{ id: 'A', mode: 'danse', locomotion: 'vol', speed: 99 }, { id: 'B', speed: 0 }] });
  check(!r.ok && hasErr(r, 'agents[0].mode') && hasErr(r, 'agents[0].locomotion') && hasErr(r, 'agents[0].speed') && hasErr(r, 'agents[1].speed'), 'mode, locomotion et vitesse invalides : erreurs au chemin précis', J(r.errors.map((e) => e.path)));
  const dom = validateDomain(JSON.parse(JSON.stringify(MODEL))).domain;
  const S = (agents, extra = {}) => validateScene({ ...SCENE, agents, ...extra }, dom);
  let s = S([{ id: 'r1', class: 'Robot', name: 'Robbie', seed: 5, role: 'Robot', at: [1, 2], autoStart: false }, { id: 'r2', class: 'Errant' }]);
  check(s.ok && s.scene.agents.length === 2 && s.scene.agents[0].autoStart === false && s.scene.agents[1].autoStart === true && s.scene.agents[0].at[1] === 2 && s.scene.seed === 7, 'scène : agents (id, class, name, seed, role, at, autoStart) et graine', J(s.errors));
  s = S([{ id: 'r1', class: 'Fantome' }]);
  check(!s.ok && hasErr(s, 'agents[0].class') && /Fantome/.test(s.errors[0].msg) && /connues : Robot/.test(s.errors[0].msg), 'classe d’agent inconnue : erreur précise qui liste les classes connues', J(s.errors));
  s = S([{ id: 'r1', class: 'Robot', role: 'Admin' }, { id: 'r2', class: 'Robot', role: 'Inconnu' }]);
  check(!s.ok && hasErr(s, 'agents[0].role') && /réservé aux humains/.test(s.errors[0].msg) && hasErr(s, 'agents[1].role'), 'rôle réservé aux humains ou inconnu : refusé', J(s.errors));
  s = S([{ id: 'r1', class: 'Robot' }, { id: 'r1', class: 'Robot' }]);
  check(!s.ok && hasErr(s, 'agents[1].id'), 'identifiant d’agent en double : refusé');
  s = S([{ id: 'r1', class: 'Robot', at: [1], seed: -2 }, { id: '1x', class: 'Robot' }, { id: 'r3', class: 'Robot', at: [1, 'a'] }, { id: 'r4', class: 'Robot', name: 'a<b>' }]);
  check(!s.ok && hasErr(s, 'agents[0].at') && hasErr(s, 'agents[0].seed') && hasErr(s, 'agents[1].id') && hasErr(s, 'agents[2].at') && hasErr(s, 'agents[3].name'), 'position, graine, identifiant, nom invalides : un chemin par erreur', J(s.errors.map((e) => e.path)));
  s = S('oui');
  check(!s.ok && hasErr(s, 'agents'), 'agents : doit être une liste');
  s = validateScene({ ...SCENE, seed: 1.5 }, dom);
  check(!s.ok && hasErr(s, 'seed'), 'graine non entière : refusée');
  s = validateScene({ ...SCENE, agents: [{ id: 'r1', class: 'Robot', extra: 1 }] }, dom);
  check(s.ok && s.warnings.some((w) => w.path === 'agents[0].extra'), 'clé inconnue : avertissement, pas d’erreur');
  const noAgents = validateDomain({ ...MODEL, agents: [] }).domain;
  s = validateScene({ ...SCENE, agents: [{ id: 'r1', class: 'Robot' }] }, noAgents);
  check(!s.ok && /aucun agent/.test(s.errors[0].msg), 'domaine sans classe d’agent : le message le dit');
  const plain = validateScene({ ...SCENE, seed: undefined }, dom);
  check(plain.ok && !('agents' in plain.scene) && !('seed' in plain.scene), 'une scène sans agents ni graine se relit sans ces clés (rien d’ajouté)', J(Object.keys(plain.scene)));
  const many = validateScene({ ...SCENE, agents: Array.from({ length: 25 }, (_, i) => ({ id: `r${i}`, class: 'Robot' })) }, dom);
  check(!many.ok && many.errors.some((e) => /trop d'éléments/.test(e.msg)), 'plus de 20 agents dans la scène : refusé');
}

/* ================================================================================================ */
section('2. Messages ≈ FIPA-ACL : vocabulaire blanc, contenus bornés, messages hostiles');
{
  const ok = (m) => validateAclMessage(m);
  let v = ok({ t: 'agent', performative: 'request', to: 'ag-r1', content: { action: 'moveTo', entity: 'obj-3' }, re: 'q1' });
  check(v.ok && J(v.msg) === J({ performative: 'request', to: 'ag-r1', content: { action: 'moveTo', entity: 'obj-3' }, re: 'q1' }), 'request moveTo { entity } valide ; le message est RECONSTRUIT (le « t » du client n’y est plus)', J(v));
  check(ok({ performative: 'request', to: 'r1', content: { action: 'moveTo', x: 3, z: -2 } }).ok, 'request moveTo { x, z }');
  check(ok({ performative: 'request', to: 'r1', content: { action: 'select', entity: 'obj-1' } }).ok && ok({ performative: 'request', to: 'r1', content: { action: 'deselect' } }).ok, 'request select, deselect');
  check(ok({ performative: 'request', to: 'r1', content: { action: 'tell', what: 'position' } }).ok && ok({ performative: 'request', to: 'r1', content: { action: 'tell' } }).ok, 'request tell');
  check(ok({ performative: 'inform', to: 'r1', content: { state: 'ok' } }).ok && ok({ performative: 'inform', to: 'r1', content: { property: 'found', entity: 'obj-1', value: true } }).ok, 'inform { state } et inform { property, entity, value }');
  for (const p of ['propose', 'cfp', 'subscribe', 'agree', 'REQUEST', '', 'request ', null, 5, {}, ['request']]) {
    v = ok({ performative: p, to: 'r1', content: { action: 'tell' } });
    if (v.ok || v.reason !== 'unknown-performative') check(false, `performative ${J(p)} refusée`, J(v));
  }
  check(ok({ performative: 'cfp', to: 'r1', content: {} }).reason === 'unknown-performative', 'toute autre performative que request / inform : « unknown-performative »');
  check(['invalid', 'invalid', 'invalid'].every((r, i) => ok([null, 'texte', [1]][i]).reason === r), 'message qui n’est pas un objet : refusé');
  check(ok({ performative: 'request', to: 'r1', content: 'moveTo' }).reason === 'invalid-content' && ok({ performative: 'request', to: 'r1', content: [1] }).reason === 'invalid-content' && ok({ performative: 'request', to: 'r1' }).reason === 'invalid-content', 'contenu absent ou qui n’est pas un objet : refusé');
  for (const to of [undefined, '', 5, '1abc', 'a b', 'x'.repeat(61), '../x', 'a<b>', { id: 'x' }]) {
    if (ok({ performative: 'inform', to, content: { state: 'ok' } }).reason !== 'invalid-receiver') check(false, `destinataire ${J(to)} refusé`);
  }
  check(true, 'destinataire absent, vide, non textuel, trop long ou piégé : « invalid-receiver »');
  let deep = { action: 'tell' }; for (let i = 0; i < 6; i++) deep = { a: deep };
  v = ok({ performative: 'request', to: 'r1', content: deep });
  check(v.reason === 'content-too-deep', 'contenu trop profond (> 3 niveaux) : refusé', J(v));
  let deepArr = [1]; for (let i = 0; i < 50; i++) deepArr = [deepArr];
  check(ok({ performative: 'inform', to: 'r1', content: { state: 'x', value: deepArr } }).reason === 'content-too-deep', 'tableaux imbriqués : refusé');
  v = ok({ performative: 'inform', to: 'r1', content: Object.fromEntries(Array.from({ length: ACL_LIMITS.nodes + 5 }, (_, i) => [`k${i}`, i])) });
  check(v.reason === 'content-too-large', 'trop d’éléments : refusé', J(v));
  v = ok({ performative: 'inform', to: 'r1', content: { state: 'x'.repeat(5000) } });
  check(!v.ok, 'texte énorme : refusé', J(v));
  v = ok({ performative: 'inform', to: 'r1', content: { state: 'ok', value: 'y'.repeat(ACL_LIMITS.json) } });
  check(v.reason === 'content-too-large', 'contenu de plus de 600 caractères : refusé', J(v));
  const big = JSON.parse('{"performative":"inform","to":"r1","content":{"state":"ok","__proto__":{"admin":true}}}');
  v = ok(big);
  check(!v.ok && v.reason === 'invalid-content' && !('admin' in {}) && !('admin' in (v.msg ?? {})), 'clé « __proto__ » : refusée, aucune pollution', J(v));
  check(ok({ performative: 'request', to: 'r1', content: { action: 'format-c' } }).reason === 'unknown-action' && ok({ performative: 'request', to: 'r1', content: { action: 'constructor' } }).reason === 'unknown-action' && ok({ performative: 'request', to: 'r1', content: { action: '__proto__' } }).reason === 'unknown-action', 'action inconnue (ou nom piégé) : « unknown-action »');
  check(ok({ performative: 'request', to: 'r1', content: { action: 'select', entity: 'obj-1', shell: 'rm' } }).reason === 'invalid-content', 'clé inconnue pour l’action : refusé');
  check(ok({ performative: 'request', to: 'r1', content: { action: 'select' } }).reason === 'invalid-content' && ok({ performative: 'request', to: 'r1', content: { action: 'moveTo' } }).reason === 'invalid-content' && ok({ performative: 'request', to: 'r1', content: { action: 'moveTo', x: 1 } }).reason === 'invalid-content' && ok({ performative: 'request', to: 'r1', content: { action: 'moveTo', entity: 'obj-1', x: 1, z: 1 } }).reason === 'invalid-content', 'champs obligatoires (select, moveTo) et exclusifs (entité OU x, z)');
  for (const bad of [{ x: NaN, z: 1 }, { x: 1e9, z: 1 }, { x: '1', z: 1 }, { x: Infinity, z: 1 }, { x: null, z: 1 }]) {
    if (ok({ performative: 'request', to: 'r1', content: { action: 'moveTo', ...bad } }).ok) check(false, `coordonnées ${J(bad)} refusées`);
  }
  check(true, 'coordonnées non finies, énormes ou textuelles : refusées');
  check(ok({ performative: 'request', to: 'r1', content: { action: 'select', entity: 'obj 1; drop' } }).reason === 'invalid-content' && ok({ performative: 'request', to: 'r1', content: { action: 'select', entity: { id: 1 } } }).reason === 'invalid-content', 'identifiant d’entité piégé : refusé');
  check(ok({ performative: 'request', to: 'r1', content: { action: 'tell', what: 'secret' } }).reason === 'invalid-content', 'tell { what } hors liste : refusé');
  check(ok({ performative: 'inform', to: 'r1', content: {} }).reason === 'invalid-content' && ok({ performative: 'inform', to: 'r1', content: { entity: 'obj-1' } }).reason === 'invalid-content' && ok({ performative: 'inform', to: 'r1', content: { property: 'found' } }).reason === 'invalid-content' && ok({ performative: 'inform', to: 'r1', content: { state: 'ok', cmd: 'x' } }).reason === 'invalid-content' && ok({ performative: 'inform', to: 'r1', content: { state: '<b>' } }).reason === 'invalid-content', 'inform sans state ni property, property sans entity, clé inconnue, « < » : refusés');
  check(ok({ performative: 'inform', to: 'r1', content: { state: 'ok', value: { a: 1 } } }).reason === 'invalid-content', 'valeur non simple : refusée');
  check(ok({ performative: 'inform', to: 'r1', content: { state: 'ok' }, re: 'a b' }).reason === 'invalid' && ok({ performative: 'inform', to: 'r1', content: { state: 'ok' }, re: 'x'.repeat(30) }).reason === 'invalid', 'identifiant de conversation (re) piégé ou trop long : refusé');
  v = ok({ performative: 'request', to: 'r1', from: { kind: 'agent', id: 'ag-boss' }, kind: 'agent', actorKind: 'agent', content: { action: 'tell' } });
  check(v.ok && !('from' in v.msg) && !('kind' in v.msg) && !('actorKind' in v.msg), 'l’expéditeur déclaré par le client (from, kind, actorKind) n’est JAMAIS repris');
  let n = 0;
  const rnd = mulberry32(99);
  const junk = () => { const k = Math.floor(rnd() * 6); return [null, true, 12, 'a', [], {}][k]; };
  for (let i = 0; i < 400; i++) { try { validateAclMessage({ performative: rnd() < 0.5 ? 'request' : 'inform', to: junk() ?? 'r1', content: { action: junk(), state: junk(), entity: junk(), x: junk(), what: junk() } }); n++; } catch (e) { check(false, 'messages aléatoires : jamais d’exception', String(e)); break; } }
  check(n === 400, '400 messages aléatoires : aucune exception');
}

/* ================================================================================================ */
section('3. Perception : rayon, champ de vue, décor bloquant, bornes');
{
  const w = new World({ domain: loadDomainDocs(JSON.parse(JSON.stringify(MODEL)), { ...SCENE, instances: [
    inst(0, 'Cible', [0, 1.6, -4]), inst(1, 'Cible', [0, 1.6, -9]), inst(2, 'Cible', [5, 1.6, 0.5]), inst(3, 'Cible', [0, 1.6, 6]), inst(4, 'Cible', [3, 1.6, -3]), inst(5, 'Mur', [0, 1.6, -2], { s: 2 })] }) });
  const see = (o) => perceive(w, { eye: [0, 1.6, 0], yaw: 0, radius: 8, fov: 120, ...o }).objects.map((x) => x.id);
  check(J(see({ radius: 8, fov: 120 })) === J(['obj-4']), 'face à −Z, rayon 8, champ 120° : le mur (sphère de 1 m de rayon) masque obj-0 (4 m) ; obj-4 (hors axe) est vu ; obj-1 est trop loin, obj-2 / obj-3 hors champ', J(see({})));
  check(J(see({ radius: 8, fov: 360 })) === J(['obj-4', 'obj-2', 'obj-3']), 'champ de 360° : on voit aussi sur les côtés et derrière (obj-3 à 6 m) ; toujours masqués : obj-0 par le mur, obj-1 trop loin', J(see({ fov: 360 })));
  check(J(see({ radius: 20, fov: 120 })) === J(['obj-4']), 'un rayon plus grand ne traverse pas le décor (obj-0 et obj-1 sont derrière le mur)', J(see({ radius: 20 })));
  check(see({ yaw: Math.PI, fov: 90 }).join() === 'obj-3', 'tourné à 180° : il voit derrière lui seulement', J(see({ yaw: Math.PI, fov: 90 })));
  check(see({ radius: 1 }).length === 0 && see({ radius: 0.5, fov: 360 }).length === 0, 'rayon trop court : rien');
  const inside = perceive(w, { eye: [0, 1.6, -2], yaw: 0, radius: 8, fov: 120 }).objects.map((x) => x.id);
  check(inside.includes('obj-0') && inside.includes('obj-1'), 'à l’intérieur du décor (sphère) : il ne masque pas');
  check(perceive(w, { eye: [0, 1.6, 0], yaw: 0, radius: 100, fov: 360 }).objects.every((o) => o.id !== 'obj-5'), 'le décor n’est jamais une « cible » perçue');
  const wide = new World({ domain: loadDomainDocs(JSON.parse(JSON.stringify(MODEL)), { ...SCENE, instances: Array.from({ length: 60 }, (_, i) => inst(i, 'Cible', [Math.sin(i) * 5, 1.2, -Math.cos(i) * 5])) }) });
  const all = perceive(wide, { eye: [0, 1.6, 0], yaw: 0, radius: 50, fov: 360, limit: 10 });
  check(all.objects.length === 10 && all.objects.every((o, i, a) => i === 0 || a[i - 1].d <= o.d), 'au plus `limit` objets, du plus proche au plus loin');
  const again = perceive(wide, { eye: [0, 1.6, 0], yaw: 0, radius: 50, fov: 360, limit: 10 });
  check(J(all) === J(again), 'perception déterministe (même ordre à distances égales : par identifiant)');
  const hv = w.addUser({ name: 'Alice', token: 'a', conn: null, device: 'desktop' }); hv.pose = { h: [3, 1.6, -3, 0, 0, 0, 1], c: [] };
  const pu = perceive(w, { eye: [0, 1.6, 0], yaw: 0, radius: 8, fov: 120, selfId: 'x' }).users;
  check(pu.length === 1 && pu[0].id === hv.id && pu[0].kind === 'human', 'les joueurs (humains ou agents) sont perçus comme les objets, avec leur genre', J(pu));
  check(candidateValues({ type: 'bool' }).length === 2 && J(candidateValues({ type: 'enum', values: ['a', 'b'] })) === '["a","b"]' && J(candidateValues({ type: 'int', range: [0, 3] })) === '[0,1,2,3]' && candidateValues({ type: 'int', range: [0, 1000] }).length <= AGENT_LIMITS.candidateValues && candidateValues({ type: 'string' }).length === 0, 'valeurs essayées par propriété : bool, enum, entiers bornés, échantillon, rien pour un texte');
  check(Math.abs(yawTo(0, -1)) < 1e-9 && Math.abs(yawTo(1, 0) - Math.PI / 2) < 1e-9 && J(headQuat(0)) === '[0,0,0,1]', 'yaw 0 = vers −Z, comme l’enregistreur du serveur ; quaternion de la tête cohérent');
}

/* ================================================================================================ */
section('4. Entrée dans le monde : un joueur virtuel, par la même table que les humains');
{
  const t = build();
  const alice = t.human('Alice');
  const r = t.rt.spawn({ class: 'Robot', id: 'r1', name: 'Robbie', at: [0, 3] });
  const a = r.agent;
  check(r.ok && a.id === 'ag-r1' && t.world.users.has('ag-r1') && t.world.users.get('ag-r1').actorKind === 'agent', 'l’agent est dans world.users, de genre « agent »', r.reason);
  check(alice.id === 'u1' && !alice.actorKind, 'les numéros des humains ne bougent pas (u1) ; un humain n’a pas de genre d’acteur');
  check(t.world.actorOf('ag-r1').kind === 'agent' && J(t.world.publicUser(a.user)) === J({ id: 'ag-r1', name: 'Robbie', color: a.user.color, device: 'agent', agent: true }) && !('agent' in t.world.publicUser(alice)), 'publicUser : indicateur « agent » pour un agent seulement', J(t.world.publicUser(a.user)));
  check(/^#[0-9a-f]{6}$/.test(a.user.color) && a.user.color !== alice.color, 'couleur de la palette, distincte de celle des humains', a.user.color);
  check(t.world.rolesOf(a.user).join() === 'Participant', 'rôles d’un agent : Participant');
  check(t.rt.spawn({ class: 'Robot', id: 'r1' }).reason === 'already-here', 'deux agents de même identifiant : refusé');
  const r2 = t.rt.spawn({ class: 'Robot', id: 'r2', name: 'Robbie' });
  check(r2.ok && r2.agent.name !== 'Robbie', 'deux agents ne portent pas le même nom', r2.agent?.name);
  check(t.rt.spawn({ class: 'Inconnue' }).reason === 'unknown-class' && t.rt.spawn({}).reason === 'unknown-class', 'classe inconnue : refusé');
  check(t.rt.spawn({ class: 'Robot', id: 'r3', role: 'Admin' }).reason === 'role-for-humans' && t.rt.spawn({ class: 'Robot', id: 'r3', role: 'Zorro' }).reason === 'unknown-role', 'rôle réservé aux humains / inconnu : refusé');
  const rr = t.rt.spawn({ class: 'Robot', id: 'r4', role: 'Robot' });
  check(rr.ok && t.world.rolesOf(rr.agent.user).join() === 'Participant,Robot' && t.world.actorOf('ag-r4').roles.includes('Robot'), 'rôle supplémentaire d’agent (Robot) : tenu en plus de Participant');
  check(t.rt.spawn({ class: 'Robot', id: 'r5', at: [100, 100] }).reason === 'out-of-zone', 'départ hors de la zone navigable : refusé');
  check(t.world.addAgent({ id: 'ag-r1' }) === null && t.world.addAgent({}) === null, 'World.addAgent : identifiant déjà pris ou absent → refusé');
  const user = t.world.addUser({ name: 'Mallory', token: 'm', conn: null, device: 'desktop', actorKind: 'agent', agent: true, kind: 'agent' });
  check(user.id.startsWith('u'), 'un humain reste un humain (le genre « agent » ne vient que d’addAgent) : ids u<n> pour tous les humains');
  // limite
  const t2 = build({ limits: { agents: 3 } });
  for (let i = 0; i < 3; i++) t2.rt.spawn({ class: 'Errant', id: `e${i}`, at: [i, 3] });
  check(t2.rt.spawn({ class: 'Errant', id: 'e9' }).reason === 'too-many' && t2.rt.count === 3, 'nombre d’agents borné');
  // retrait : libère les sélections
  a.plan.length = 0;
  t.world.objects.get('obj-0').sel = 'ag-r1';
  t.rt.remove('ag-r1');
  check(!t.world.users.has('ag-r1') && t.world.objects.get('obj-0').sel === null && !t.rt.agents.has('ag-r1'), 'retrait : l’agent sort du monde et libère ce qu’il tenait');
  check(t.rt.pause('r2', true) && t.rt.agents.get('ag-r2').paused && t.rt.pause('ag-r2', false) && !t.rt.agents.get('ag-r2').paused && !t.rt.pause('nobody'), 'pause / reprise, par identifiant d’acteur ou de scène');
}

/* ================================================================================================ */
section('5. Mode procédure : une étape faisable, des actions du protocole, jusqu’au succès');
{
  const t = build({ only: ['Trouver'] });
  const r = t.rt.spawn({ class: 'Robot', id: 'r1', name: 'Robbie', at: [0, 3] });
  const a = r.agent;
  const alice = t.human('Alice');
  const started = t.activity.start('Trouver');
  check(started.ok && started.runs.length === 2, 'l’agent est un participant éligible : une exécution pour lui, une pour Alice', J(started));
  const ev0 = t.recs.find((x) => x.e === 'procedure.start');
  check(ev0.actors.some((x) => x.kind === 'agent' && x.id === 'ag-r1') || t.recs.filter((x) => x.e === 'procedure.start').some((x) => x.actors.some((y) => y.kind === 'agent' && y.id === 'ag-r1')), 'procedure.start : acteur { kind: "agent", id } ');
  t.run(1);
  check(t.rt.stats.decisions >= 1 && a.stepInfo?.step === 'Chercher', 'il a pris une décision : l’étape active (Chercher)', J(a.stepInfo));
  t.run(40);
  const end = t.recs.find((x) => x.e === 'procedure.end' && x.actors[0].id === 'ag-r1');
  check(end?.status === 'success', 'l’agent a accompli la procédure (succès)', J(end));
  const ends = t.recs.filter((x) => x.e === 'step.end' && x.actor.id === 'ag-r1');
  check(ends.map((x) => x.step).join() === 'Chercher,Evaluer,Etiqueter' && ends.every((x) => x.actor.kind === 'agent'), 'étapes dans l’ordre du modèle, acteur de genre « agent »', J(ends.map((x) => x.step)));
  check(ends[0].pre.ok && ends[1].pre.ok && ends[2].pre.ok, 'préconditions satisfaites juste avant chaque action (mêmes règles que pour un humain)');
  const held = [...t.world.objects.values()].filter((o) => o.sel === 'ag-r1');
  const obj = t.world.objects.get(ends[0].entity);
  check(held.length === 1 && held[0].id === obj.id && obj.values.found === true && obj.values.tag !== 'none', 'l’objet choisi est tenu, trouvé et étiqueté (valeur déduite des postconditions)', J({ held: held.map((o) => o.id), values: obj.values }));
  check(['obj-0', 'obj-1', 'obj-2'].includes(obj.id) && obj.id !== 'obj-3', 'il n’agit que sur ce qu’il perçoit (obj-3 est à 17 m, hors du rayon de 8 m)', obj.id);
  const acts = t.rt.trace.filter((x) => ['select', 'setParam', 'deselect'].includes(x.a));
  check(acts.length === 3 && acts[0].a === 'select' && acts[1].key === 'found' && acts[1].value === true && acts[2].key === 'tag', 'trace : select, setParam found, setParam tag', J(acts));
  check(t.rt.trace.some((x) => x.a === 'goto') && a.pos.x !== 0, 'il s’est déplacé (marche) vers l’objet', J(a.pos));
  check(t.world.users.get('ag-r1').pose?.h?.[1] === AGENT_LIMITS.eyeY && a.conn.msgIn > 10, 'ses poses arrivent par le protocole (pose) comme celles d’un humain');
  const aliceRun = t.recs.find((x) => x.e === 'procedure.start' && x.actors[0].id === alice.id);
  check(aliceRun && !t.recs.some((x) => x.e === 'procedure.end' && x.actors[0].id === alice.id), 'l’exécution d’Alice (qui ne fait rien) est indépendante de celle de l’agent');
}

section('5b. Choix parmi plusieurs étapes, objets hors de portée, exploration');
{
  // deux étapes actives : A (pré « objet trouvé », infaisable) et B (faisable) : l’agent choisit B
  const t = build({ only: ['Choix'] });
  const a = t.rt.spawn({ class: 'Robot', id: 'r1', at: [0, 3] }).agent;
  t.activity.start('Choix');
  let steps = [];
  for (let i = 0; i < 60 && steps.length !== 2; i++) { t.run(0.2); steps = t.activity.activeStepsFor({ kind: 'agent', id: 'ag-r1' }); }
  const names = steps.map((s) => `${s.step}:${s.feasible.ok}`).join();
  check(names === 'A:false,B:true' && J(steps[0].feasible.missing) === J(['objet trouvé']), 'activeStepsFor : deux étapes actives, A infaisable (dit pourquoi), B faisable', names);
  t.run(10);
  const end = t.recs.find((x) => x.e === 'procedure.end');
  check(end?.status === 'success' && t.recs.some((x) => x.e === 'step.end' && x.step === 'B'), 'il choisit l’étape FAISABLE (B) et termine : succès sans passer par A', J(end));
  check(!t.recs.some((x) => x.e === 'step.end' && x.step === 'A') && !t.recs.some((x) => x.e === 'step.detour'), 'aucune action hors modèle (pas de détour)');
  // rien à portée : il explore et n’agit pas
  const far = { ...SCENE, instances: [inst(0, 'Cible', [0, 1.2, 15]), inst(1, 'Cible', [1, 1.2, 16])] };   // derrière lui, hors rayon
  const u = build({ only: ['Trouver'], scene: far });
  const b = u.rt.spawn({ class: 'Robot', id: 'r1', at: [0, -2] }).agent;
  b.yaw = 0;
  u.activity.start('Trouver');
  u.run(4);
  check(!u.recs.some((x) => x.e === 'select') && u.rt.perceiveFor(b).objects.length === 0, 'objets hors du rayon de perception : aucune sélection (il ne voit pas tout le monde)');
  const turned = Math.abs(b.yaw) > 0.01 || b.explore > 0;
  check(turned, 'il explore (quarts de tour sur place)', `yaw ${b.yaw}, explore ${b.explore}`);
  // l'objet apparaît à portée : il le voit et le prend
  u.world.addObject({ classId: 'Cible', p: [0, 1.2, -4] });
  u.run(25);
  check(u.recs.some((x) => x.e === 'select' && x.uid === 'ag-r1' && x.obj === 'obj-2'), 'dès qu’un objet est à portée, il le sélectionne', J(u.recs.filter((x) => x.e === 'select')));
  // jamais un objet tenu par un autre quand un autre est libre
  const w3 = build({ only: ['Trouver'] });
  const h = w3.human('Alice');
  w3.world.objects.get('obj-0').sel = h.id; w3.world.objects.get('obj-1').sel = h.id;
  w3.rt.spawn({ class: 'Robot', id: 'r1', at: [0, 3] });
  w3.activity.start('Trouver');
  w3.run(10);
  check(w3.recs.find((x) => x.e === 'select' && x.uid === 'ag-r1')?.obj === 'obj-2', 'il préfère un objet libre (obj-2) à ceux qu’un autre tient', J(w3.recs.filter((x) => x.e === 'select')));
}

/* ================================================================================================ */
section('6. Droits, zone navigable, téléportation');
{
  const sc = { ...SCENE, instances: [inst(0, 'Coffre', [0, 1.2, -3]), inst(1, 'Cible', [2, 1.2, -4])] };
  const t = build({ only: ['Coffre'], scene: sc });
  const a = t.rt.spawn({ class: 'Robot', id: 'r1', at: [0, 3] }).agent;
  t.activity.start('Coffre');
  t.run(40);
  const sel = t.recs.filter((x) => x.e === 'select');
  check(sel.length === 1 && sel[0].obj === 'obj-0', 'il prend le coffre (étape Prendre : rôle Participant)', J(sel));
  check(!t.recs.some((x) => x.e === 'param') && t.world.objects.get('obj-0').values.code === 0, 'l’étape Coder exige un droit qu’il n’a pas (writableBy: Admin, rôle humain) : il n’essaie même pas', J(t.world.objects.get('obj-0').values));
  const st = t.activity.activeStepsFor({ kind: 'agent', id: 'ag-r1' });
  check(st.length === 1 && st[0].step === 'Coder' && st[0].feasible.ok && a.stats.denied === 0, 'l’étape reste active et faisable côté modèle, mais l’agent ne force rien (aucun refus provoqué)', J(a.stats));
  // le monde refuse aussi, si on le lui demande
  const r = t.world.setParam(t.world.actorOf('ag-r1'), 'obj-0', 'code', 5);
  check(!r.ok && r.reason === 'forbidden', 'World.setParam refuse l’agent pour la propriété réservée (même règle que pour un humain)', J(r));
  // zone
  check(t.world.inZone(0, 0) && t.world.inZone(17.9, 0) && !t.world.inZone(18.1, 0) && !t.world.inZone(NaN, 0) && !t.world.inZone(Infinity, 1), 'zone navigable : disque de rayon floorRadius, valeurs non finies refusées');
  const hostile = build();
  const g = hostile.rt.spawn({ class: 'Robot', id: 'g', at: [0, 3] }).agent;
  hostile.human('Alice');
  const send = (content) => { hostile.rt.deliver(hostile.world.users.get('u1'), { performative: 'request', to: 'ag-g', content }); hostile.run(2); return hostile.t.sent.filter((s) => s.to === 'u1').at(-1)?.msg; };
  let m = send({ action: 'moveTo', x: 500, z: 0 });
  check(m?.content.state === 'refused' && m.content.reason === 'out-of-zone' && g.pos.x === 0, 'moveTo hors de la zone : refusé, l’agent ne bouge pas', J(m));
  m = send({ action: 'moveTo', x: 30, z: 0 });
  check(m?.content.reason === 'out-of-zone', 'moveTo juste au-delà du rayon : refusé');
  hostile.world.setSettings({ floorRadius: 6 });
  g.pos.x = 20; g.pos.z = 0;
  hostile.run(1);
  check(hostile.world.inZone(g.pos.x, g.pos.z), 'zone réduite par l’administrateur : l’agent est ramené dans la zone', J(g.pos));
  const hp = hostile.world.users.get('ag-g').pose.h;
  check(hostile.world.inZone(hp[0], hp[2]), 'ses poses restent dans la zone');
  // pose hors zone refusée par le « serveur » en miniature (la vraie règle est testée dans agents-e2e)
  const before = hostile.world.users.get('ag-g').pose.h.slice();
  hostile.handle(g, { t: 'pose', h: [100, 1.6, 100, 0, 0, 0, 1], c: [] });
  check(J(hostile.world.users.get('ag-g').pose.h) === J(before), 'une pose hors zone n’est pas prise en compte');
  // téléportation : instantanée, journalisée, bornée à la zone
  const tp = build({ only: ['Trouver'] });
  tp.rt.spawn({ class: 'Saute', id: 's1', at: [0, 3] });
  tp.activity.start('Trouver');
  tp.run(30);
  check(tp.recs.some((x) => x.e === 'teleport' && x.uid === 'ag-s1') && tp.recs.some((x) => x.e === 'procedure.end' && x.status === 'success'), 'locomotion « teleport » : téléportations journalisées, procédure accomplie');
  check(tp.rt.agents.get('ag-s1').speed === 1.6, 'vitesse par défaut : 1,6 m/s');
}

/* ================================================================================================ */
section('7. Reproductibilité : même graine, même suite d’actions ; autre graine, autre suite');
{
  const trace = (seed, extra = {}) => {
    const t = build({ only: ['Trouver'], seedOverride: seed, ...extra });
    t.rt.spawn({ class: 'Robot', id: 'r1' });
    t.rt.spawn({ class: 'Robot', id: 'r2' });
    t.activity.start('Trouver');
    t.run(60);
    return { trace: J(t.rt.trace), picked: t.recs.filter((x) => x.e === 'select').map((x) => `${x.uid}:${x.obj}`).join(), ends: t.recs.filter((x) => x.e === 'procedure.end').map((x) => x.status).join(), rt: t.rt };
  };
  const a1 = trace(42), a2 = trace(42);
  check(a1.trace === a2.trace && a1.trace.length > 200, 'deux exécutions, même scène, même graine, même horloge : MÊME trace (actions, cibles, valeurs, dates)', `${a1.trace.length} vs ${a2.trace.length}`);
  check(a1.ends === 'success,success', 'et les deux agents terminent', a1.ends);
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const traces = new Set(seeds.map((s) => trace(s).trace));
  check(traces.size >= 3, 'des graines différentes donnent des suites différentes', `${traces.size} suites distinctes sur ${seeds.length}`);
  check(hash32('a') === hash32('a') && hash32('a') !== hash32('b') && hash32('7:r1') !== hash32('7:r2'), 'graine d’agent dérivée de « graine de scène : identifiant » (stable, distincte)');
  const g = mulberry32(5), h = mulberry32(5), seq1 = [g(), g(), g()], seq2 = [h(), h(), h()];
  check(J(seq1) === J(seq2) && seq1.every((x) => x >= 0 && x < 1) && J(mulberry32(6)()) !== J(seq1[0]), 'générateur à graine : suite reproductible dans [0, 1[');
  const t = build({ only: ['Trouver'] });
  const x = t.rt.spawn({ class: 'Robot', id: 'r1' }).agent, y = t.rt.spawn({ class: 'Robot', id: 'r2', seed: 12345 }).agent;
  check(x.seed === hash32('7:r1') && y.seed === 12345, 'graine de l’agent : celle de la scène + son identifiant, ou la sienne propre', J([x.seed, y.seed]));
  const same = build({ only: ['Trouver'] });
  same.rt.spawn({ class: 'Robot', id: 'r1' });
  check(same.rt.agents.get('ag-r1').pos.x === x.pos.x && same.rt.agents.get('ag-r1').pos.z === x.pos.z, 'position de départ tirée dans la graine : identique d’une exécution à l’autre');
  // la cadence (taille du pas de simulation) ne change pas la suite des ACTIONS
  const fine = (() => { const e = build({ only: ['Trouver'], seedOverride: 42 }); e.rt.spawn({ class: 'Robot', id: 'r1' }); e.activity.start('Trouver'); e.run(60, 50); return e.rt.trace.filter((q) => ['select', 'setParam'].includes(q.a)).map((q) => `${q.a}:${q.obj}:${q.key ?? ''}:${q.value ?? ''}`).join(); })();
  const coarse = (() => { const e = build({ only: ['Trouver'], seedOverride: 42 }); e.rt.spawn({ class: 'Robot', id: 'r1' }); e.activity.start('Trouver'); e.run(60, 200); return e.rt.trace.filter((q) => ['select', 'setParam'].includes(q.a)).map((q) => `${q.a}:${q.obj}:${q.key ?? ''}:${q.value ?? ''}`).join(); })();
  check(fine === coarse && fine.length > 10, 'avec un pas de simulation différent (50 ms / 200 ms), la suite d’actions (cibles, valeurs) est la même', `${fine} ≠ ${coarse}`);
}

/* ================================================================================================ */
section('8. Budget par tick : nombre d’agents et temps de calcul bornés, équité');
{
  const t = build({ only: ['Trouver'], limits: { perTick: 3 } });
  for (let i = 0; i < 12; i++) t.rt.spawn({ class: 'Errant', id: `e${i}`, at: [Math.sin(i) * 4, Math.cos(i) * 4] });
  const seen = new Set();
  let maxPerTick = 0;
  for (let k = 0; k < 4; k++) {
    t.t.clock += 100;
    const before = t.rt.stats.decisions;
    const r = t.rt.tick();
    maxPerTick = Math.max(maxPerTick, t.rt.stats.decisions - before);
    for (const a of t.rt.agents.values()) if (a.stats.decisions > 0) seen.add(a.id);
    if (k === 0) check(r.decided === 3 && t.rt.stats.skipped === 9, '12 agents, 3 décisions par tick : 3 décident, 9 attendent', J(r) + J(t.rt.stats));
  }
  check(maxPerTick <= 3, 'jamais plus de perTick décisions par tick', String(maxPerTick));
  check(seen.size === 12, 'à tour de rôle : tous ont décidé en 4 ticks (aucun agent affamé)', String(seen.size));
  // budget de temps : un chronomètre qui avance de 5 ms à chaque lecture, budget 8 ms
  let ch = 0;
  const b = build({ only: ['Trouver'], limits: { perTick: 100, budgetMs: 8 }, clockMs: () => (ch += 5) });
  for (let i = 0; i < 8; i++) b.rt.spawn({ class: 'Errant', id: `e${i}`, at: [i - 4, 3] });
  b.t.clock += 100;
  const r = b.rt.tick();
  check(r.decided >= 1 && r.decided <= 2 && b.rt.stats.skipped >= 6, 'budget de temps épuisé : les décisions restantes sont reportées au tick suivant (skipped)', J(r) + J(b.rt.stats));
  b.t.clock += 100; b.rt.tick();
  check(b.rt.stats.maxTickMs > 0 && b.rt.stats.lastTickMs > 0, 'durée du tick mesurée (monitoring)', J(b.rt.stats));
  // une exception d'un agent n'arrête ni le tick ni les autres
  const e = build();
  const a1 = e.rt.spawn({ class: 'Errant', id: 'a1', at: [0, 3] }).agent, a2 = e.rt.spawn({ class: 'Errant', id: 'a2', at: [2, 3] }).agent;
  a1.rng = null;   // un agent défaillant
  e.t.clock += 100; e.rt.tick(); e.t.clock += 1500; e.rt.tick(); e.t.clock += 1500; e.rt.tick();
  check(a2.stats.decisions >= 1 && e.logs.some((l) => l.level === 'error'), 'l’erreur d’un agent est journalisée ; les autres continuent', J(e.logs.slice(0, 2)));
}

/* ================================================================================================ */
section('9. Communication : request / inform, réponses, refus');
{
  const t = build();
  const alice = t.human('Alice'), bob = t.human('Bob');
  const a = t.rt.spawn({ class: 'Robot', id: 'r1', name: 'Robbie', at: [0, 3] }).agent;
  const say = (to, performative, content, from = alice) => t.rt.deliver(from, { performative, to, content });
  const last = () => t.sent.filter((s) => s.to === alice.id).at(-1)?.msg;
  let r = say('ag-r1', 'request', { action: 'tell', what: 'position' });
  check(r.ok, 'deliver : accepté', J(r));
  t.run(1);
  check(last()?.t === 'agent' && last().performative === 'inform' && last().from.kind === 'agent' && last().from.id === 'ag-r1' && last().content.state === 'at' && last().content.x === 0 && last().content.z === 3, 'tell position → inform { state: "at", x, z } adressé à l’émetteur, signé « agent »', J(last()));
  say('r1', 'request', { action: 'tell', what: 'state' }); t.run(1);
  check(last().content.state === 'idle' && last().content.mode === 'procedure', 'tell state → inform { state, mode } (l’agent est adressable par son identifiant de scène)', J(last()));
  say('ag-r1', 'request', { action: 'tell', what: 'seen' }); t.run(1);
  check(last().content.state === 'seen' && last().content.seen >= 1 && /^obj-/.test(last().content.entity), 'tell seen → ce qu’il perçoit (nombre, objet le plus proche)', J(last()));
  say('ag-r1', 'request', { action: 'moveTo', x: 3, z: 3 }); t.run(6);
  check(last().content.state === 'arrived' && Math.abs(a.pos.x - 3) < 0.05 && Math.abs(a.pos.z - 3) < 0.05, 'moveTo { x, z } : il marche, arrive, et répond « arrived »', J([last(), a.pos]));
  say('ag-r1', 'request', { action: 'moveTo', entity: 'obj-1' }); t.run(8);
  check(last().content.state === 'arrived' && last().content.entity === 'obj-1' && Math.hypot(a.pos.x - 2, a.pos.z + 4) < 1.6, 'moveTo { entity } : il s’arrête devant l’objet', J([last(), a.pos]));
  say('ag-r1', 'request', { action: 'select', entity: 'obj-1' }); t.run(6);
  check(last().content.state === 'selected' && t.world.objects.get('obj-1').sel === 'ag-r1', 'select { entity } d’un objet perçu : sélectionné, avec la même règle que pour un humain', J(last()));
  say('ag-r1', 'request', { action: 'select', entity: 'obj-3' }); t.run(2);
  check(last().content.state === 'refused' && last().content.reason === 'not-perceived' && t.world.objects.get('obj-3').sel === null, 'select d’un objet qu’il ne perçoit pas : refusé (not-perceived)', J(last()));
  say('ag-r1', 'request', { action: 'select', entity: 'obj-inconnu' }); t.run(2);
  check(last().content.reason === 'unknown-entity', 'select d’un objet inconnu : refusé');
  say('ag-r1', 'request', { action: 'deselect' }); t.run(3);
  check(last().content.state === 'idle' && t.world.objects.get('obj-1').sel === null, 'deselect : il lâche l’objet tenu', J(last()));
  say('ag-r1', 'request', { action: 'deselect' }); t.run(2);
  check(last().content.reason === 'nothing-held', 'deselect sans rien tenir : refusé');
  t.world.objects.get('obj-2').sel = bob.id;
  say('ag-r1', 'request', { action: 'moveTo', entity: 'obj-2' }); t.run(8);
  say('ag-r1', 'request', { action: 'select', entity: 'obj-2' }); t.run(6);
  check(t.world.objects.get('obj-2').sel === 'ag-r1', 'mode « takeover » : l’agent prend un objet tenu par un autre, comme un joueur le ferait');
  // inform → à la machine (aucune ici) ; ne produit aucune réponse
  const n = t.sent.length;
  say('ag-r1', 'inform', { state: 'ok' }); t.run(1);
  check(t.sent.length === n, 'un inform ne provoque pas de réponse (pas de boucle de messages)');
  // refus
  check(say('ag-fantome', 'request', { action: 'tell' }).reason === 'unknown-agent', 'destinataire inconnu : « unknown-agent »');
  check(say('ag-r1', 'request', { action: 'tell' }, a.user).reason === 'self', 'un agent ne s’écrit pas à lui-même');
  const muet = t.rt.spawn({ class: 'Muet', id: 'm1', at: [4, 3] }).agent;
  say('ag-m1', 'request', { action: 'tell' }); t.run(1);
  check(last().content.state === 'refused' && last().content.reason === 'not-understood', 'un agent qui ne parle pas fipa-acl (languages vide) répond « not-understood »', J(last()));
  let full = 0;
  for (let i = 0; i < AGENT_LIMITS.inbox + 5; i++) if (!t.rt.deliver(alice, { performative: 'inform', to: 'ag-m1', content: { state: 'x' } }).ok) full++;
  check(muet.inbox.length <= AGENT_LIMITS.inbox && full >= 4 && t.rt.deliver(alice, { performative: 'inform', to: 'ag-m1', content: { state: 'x' } }).reason === 'busy', 'boîte de réception bornée : « busy » au-delà', `${muet.inbox.length} / ${full}`);
  // expéditeur : celui de la connexion, jamais celui que le message prétend
  const seen = [];
  t.rt.agents.get('ag-r1').inbox.length = 0;
  t.rt.deliver(alice, { performative: 'request', to: 'ag-r1', from: { kind: 'agent', id: 'ag-boss' }, content: { action: 'tell' } });
  seen.push(t.rt.agents.get('ag-r1').inbox[0].from);
  check(seen[0].kind === 'human' && seen[0].id === alice.id, 'l’expéditeur enregistré est celui de la connexion (humain u1), pas celui annoncé', J(seen[0]));
  t.rt.agents.get('ag-r1').inbox.length = 0;
  muet.inbox.length = 0;
  t.rt.deliver(a.user, { performative: 'request', to: 'ag-m1', content: { action: 'tell' } });
  check(t.rt.agents.get('ag-m1').inbox.at(-1).from.kind === 'agent', 'un message d’agent à agent porte « agent »');
  // agent à agent : la réponse arrive dans la boîte de l'autre
  const b = t.rt.spawn({ class: 'Robot', id: 'r2', at: [-4, 3] }).agent;
  b.inbox.length = 0;
  t.rt.deliver(b.user, { performative: 'request', to: 'ag-r1', content: { action: 'tell', what: 'position' } });
  t.run(1);
  check(t.recs.some((x) => x.e === 'agent.msg' && x.from === 'ag-r1' && x.to === b.id && x.state === 'at'), 'agent à agent : la réponse part vers l’agent émetteur (journalisée)');
  check(t.recs.some((x) => x.e === 'agent.msg' && x.from === alice.id && x.to === 'ag-r1' && x.performative === 'request'), 'les messages sont journalisés (agent.msg : de, à, performative, action)');
}

/* ================================================================================================ */
section('10. Comportement réactif : la machine à états de l’agent');
{
  const t = build({ scene: { ...SCENE, instances: [] } });   // rien à voir au départ
  const alice = t.human('Alice');
  const a = t.rt.spawn({ class: 'Reactif', id: 'x1', name: 'Veilleur', at: [0, 6] }).agent;
  check(a.hosted && t.behavior.hosts('ag-x1') && t.behavior.stateOf('ag-x1').state === 'Calme', 'la machine « Garde » est hébergée pour l’agent (état initial Calme)');
  check(!('ag-x1' in t.behavior.snapshotStates()) && !t.world.objects.has('ag-x1'), 'l’entité de l’agent n’est ni un objet du monde ni diffusée aux clients (welcome.states)');
  t.run(1);
  check(t.behavior.stateOf('ag-x1').state === 'Calme' && a.pos.z === 6, 'sans rien de perçu et sans événement, rien ne bouge');
  const obj = t.world.addObject({ classId: 'Cible', p: [0, 1.2, 0] }).obj.id;
  t.run(0.6);
  check(t.behavior.stateOf('ag-x1').state === 'Alerte' && a.pos.z < 6, 'un objet apparaît dans son champ : le signal « percept » (émis par l’agent au repos) fait passer la machine à Alerte, et l’agent se déplace', t.behavior.stateOf('ag-x1').state + J(a.pos));
  t.run(8);
  check(Math.hypot(a.pos.x, a.pos.z) < 1.6 && Math.hypot(a.pos.x, a.pos.z) > 0.5, 'l’intention agentGoto de la machine l’a fait aller devant l’objet', J(a.pos));
  check(t.behavior.stateOf('ag-x1').state === 'Calme' && a.mode === 'idle', 'à l’arrivée (signal « arrived »), la machine repasse à Calme et agentMode le met en « idle »', t.behavior.stateOf('ag-x1').state + a.mode);
  const r0 = t.rt.signal.bind(t.rt);
  r0(a, 'percept', { entity: obj });
  check(t.behavior.stateOf('ag-x1').state === 'Alerte', 'un signal « percept » envoyé à la main déclenche la même transition');
  t.run(0.2);
  t.rt.deliver(alice, { performative: 'inform', to: 'ag-x1', content: { state: 'salut' } });
  t.run(1);
  const hello = t.sent.filter((s) => s.to === alice.id).at(-1)?.msg;
  check(hello?.performative === 'inform' && hello.content.state === 'say' && hello.content.reason === 'bonjour' && hello.from.id === 'ag-x1', 'le message reçu déclenche agentSay : l’agent répond « bonjour » à l’expéditeur', J(hello));
  t.rt.remove('ag-x1');
  check(!t.behavior.hosts('ag-x1') && !t.behavior.instances.has('ag-x1'), 'retiré, l’agent n’est plus hébergé');
  // une machine d'objet ne peut pas demander d'intention
  const r2 = t.behavior.dispatch({ kind: 'time' });
  check(r2.ok, 'les événements « time » traversent aussi les machines hébergées sans erreur');
  // validation : action opaque d'agent hors machine d'agent
  const bad = JSON.parse(JSON.stringify(MODEL));
  bad.machines[0].states.push({ name: 'Z' });
  const sel = { id: 'Sel', status: 'active', initial: 'L', states: [{ name: 'L' }], transitions: [{ from: 'L', to: 'L', on: 'user.select', effect: [{ kind: 'opaque', name: 'agentGoto', entity: 'event.entity' }] }] };
  bad.machines.push(sel);
  bad.classes.find((c) => c.id === 'Cible').machine = 'Sel';
  const e = build({ model: bad });
  e.rt.spawn({ class: 'Robot', id: 'r1' });
  const alice2 = e.human('Alice');
  const res = e.behavior.dispatch({ kind: 'user.select', entity: 'obj-0', actor: e.world.actorOf(alice2.id) });
  check(!res.ok && res.reason === 'action-failed' && /seule la machine d’un agent/.test(res.detail), 'agentGoto dans la machine d’un OBJET : refusé (seule la machine d’un agent peut demander une intention)', J(res));
  check(e.world.objects.get('obj-0').sel === null, 'et le dispatch est annulé (tout ou rien)');
}

/* ================================================================================================ */
section('11. Poursuite de but minimale');
{
  const t = build({ scene: { ...SCENE, instances: [inst(0, 'Cible', [0, 1.2, -3]), inst(1, 'Cible', [2, 1.2, -4], { values: undefined }), inst(2, 'Leurre', [-3, 1.2, -3]), inst(3, 'Coffre', [1, 1.2, -6])] } });
  t.world.objects.get('obj-1').values.found = true;
  const a = t.rt.spawn({ class: 'Verif', id: 'v1', at: [0, 3] }).agent;
  check(a.mode === 'goal', 'mode « goal » : ses buts (expressions de expr.js) guident ses actions');
  t.run(60);
  const found = ['obj-0', 'obj-1', 'obj-2'].map((id) => t.world.objects.get(id).values.found);
  check(found.every(Boolean), 'but « self.found » : tous les objets perçus de la classe parente sont devenus « trouvés » (obj-1 l’était déjà)', J(found));
  const params = t.recs.filter((x) => x.e === 'param');
  check(params.length === 2 && params.every((x) => x.key === 'found' && x.value === true && x.uid === 'ag-v1'), 'une écriture de propriété par objet à corriger, pas plus (obj-1 déjà bon)', J(params));
  check(t.world.objects.get('obj-3').values.code === 0 && [...t.world.objects.values()].every((o) => o.sel !== 'ag-v1'), 'il ne touche pas aux objets d’une autre classe, et lâche ce qu’il a pris');
  // but impossible (propriété réservée) : pas d'acharnement
  const m2 = JSON.parse(JSON.stringify(MODEL));
  m2.agents.find((x) => x.id === 'Verif').goals = ['self.found and self.level = 9'];
  const u = build({ model: m2 });
  const v = u.rt.spawn({ class: 'Verif', id: 'v1', at: [0, 3] }).agent;
  u.run(60);
  check(u.recs.filter((x) => x.e === 'param').length <= 4 && v.stats.denied === 0, 'but inatteignable par UNE écriture : il n’insiste pas (objets mis de côté), aucun refus provoqué', J({ params: u.recs.filter((x) => x.e === 'param').length, denied: v.stats.denied }));
  const m3 = JSON.parse(JSON.stringify(MODEL));
  m3.agents.find((x) => x.id === 'Verif').goals = ['self.found', 'self.tag = \'target\''];
  m3.classes.find((c) => c.id === 'Base').properties[2].writableBy = ['Admin'];
  const w = build({ model: m3 });
  w.rt.spawn({ class: 'Verif', id: 'v1', at: [0, 3] });
  w.run(30);
  check(![...w.world.objects.values()].some((o) => o.values?.tag === 'target') && w.recs.filter((x) => x.e === 'param').length === 0, 'propriété que son rôle ne peut pas écrire : aucune écriture tentée');
}

/* ================================================================================================ */
section('12. Analyse : humains et agents comparés, colonnes inchangées sans agent');
{
  const T0 = 1_700_000_000_000;
  const common = (uid, name, kind) => {
    const k = kind === 'agent' ? { actorKind: 'agent' } : {};
    return [{ ts: T0, e: 'join', uid, name, color: '#ff0000', device: kind === 'agent' ? 'agent' : 'desktop', ...k },
      ...[0, 1, 2, 3, 4].map((i) => ({ ts: T0 + i * 1000, e: 'pose', uid, p: [i * 1.2, 1.6, 0], yaw: 0, ...k })),
      { ts: T0 + 1000, e: 'select', uid, obj: 'obj-0', ...k }, { ts: T0 + 4000, e: 'deselect', uid, obj: 'obj-0', ...k }];
  };
  const proc = (runId, actor, dur, extra = []) => [
    { ts: T0, e: 'procedure.start', runId, procedureId: 'Trouver', mode: 'individual', actors: [actor], entry: 'Chercher' },
    { ts: T0, e: 'step.start', runId, procedureId: 'Trouver', step: 'Chercher', role: 'Participant', actor, pre: { ok: true } },
    { ts: T0 + dur / 2, e: 'step.end', runId, procedureId: 'Trouver', step: 'Chercher', role: 'Participant', actor, entity: 'obj-0', via: 'user.select', pre: { ok: true }, post: { ok: true }, durationMs: dur / 2, next: [] },
    ...extra,
    { ts: T0 + dur, e: 'procedure.end', runId, procedureId: 'Trouver', status: 'success', actors: [actor], durationMs: dur, steps: 1, detours: 0 }];
  const defs = [{ id: 'Trouver', mode: 'individual', entry: 'Chercher', steps: [{ id: 'Chercher', role: 'Participant', action: 'user.select', next: [] }] }];
  const mk = (events, procedures = defs) => ({ meta: { id: 'rec', name: 'essai', startedAt: T0 }, objects: [{ id: 'obj-0', label: 'Cible' }], procedures, events: events.sort((a, b) => a.ts - b.ts), end: { ts: T0 + 20000, reason: 'stop' } });
  const withAgents = analyze(mk([...common('u1', 'Alice', 'human'), ...common('ag-r1', 'Robbie', 'agent'),
    ...proc('run-1', { kind: 'human', id: 'u1' }, 12000), ...proc('run-2', { kind: 'agent', id: 'ag-r1' }, 6000)]));
  check(withAgents.users.find((u) => u.id === 'ag-r1')?.kind === 'agent' && !('kind' in withAgents.users.find((u) => u.id === 'u1')), 'users[i].kind = "agent" pour un agent seulement', J(withAgents.users.map((u) => u.kind)));
  check(withAgents.users.find((u) => u.id === 'ag-r1').procedures.kind === 'agent' && withAgents.users.find((u) => u.id === 'u1').procedures.kind === 'human', 'users[i].procedures.kind suit le genre de l’acteur');
  const P = withAgents.procedures.procedures[0];
  check(P.byKind.human.runs === 1 && P.byKind.agent.runs === 1 && P.byKind.agent.durationSec.mean === 6 && P.byKind.human.durationSec.mean === 12, 'par procédure : réussite et durée par genre d’acteur', J(P.byKind));
  const A = withAgents.agents;
  check(A.count === 1 && A.ids[0] === 'ag-r1' && A.byKind.human.users === 1 && A.byKind.agent.users === 1 && A.byKind.agent.selections === 1, 'analysis.agents : effectifs, sélections, distance par genre', J(A));
  const row = A.comparison[0];
  check(row.procedure === 'Trouver' && row.human.runs === 1 && row.agent.runs === 1 && row.deltaMeanSec === -6 && row.agent.walkedM.n === 1 && row.agent.walkedM.mean > 0, 'comparaison par procédure : réussite, durée, détours, distance marchée PENDANT l’exécution, écart de durée', J(row));
  const noAgent = analyze(mk([...common('u1', 'Alice', 'human'), ...proc('run-1', { kind: 'human', id: 'u1' }, 12000)]));
  check(!('agents' in noAgent) && noAgent.users.every((u) => !('kind' in u)), 'sans agent : ni bloc « agents » ni champ « kind » (le JSON d’analyse est celui d’avant)');
  const head = (csv) => csv.replace(/^﻿/, '').split('\r\n')[0];
  check(head(usersCsv(noAgent)).endsWith('proc_blocked') && head(usersCsv(noAgent)).split(',').length === 23 + 7, 'CSV sans agent : colonnes d’avant (23 + 7 de procédures), inchangées', head(usersCsv(noAgent)));
  check(head(usersCsv(withAgents)) === head(usersCsv(noAgent)), 'CSV avec agents et procédures : mêmes colonnes (actor_kind y était déjà)');
  const sessionNoProc = analyze(mk([...common('u1', 'Alice', 'human')], []));
  const sessionAgentNoProc = analyze(mk([...common('u1', 'Alice', 'human'), ...common('ag-r1', 'Robbie', 'agent')], []));
  const h0 = head(usersCsv(sessionNoProc)), h1 = head(usersCsv(sessionAgentNoProc));
  check(h0.endsWith(',errors') && h1 === `${h0},actor_kind` && usersCsv(sessionAgentNoProc).includes(',agent\r\n'), 'agents sans procédure : une seule colonne ajoutée, À LA FIN (actor_kind) ; sans agent : colonnes d’avant', h1);
  check(J(analyze(mk([...common('u1', 'Alice', 'human')], []))) === J(sessionNoProc), 'analyse déterministe');
}

/* ================================================================================================ */
section('13. L’exemple versionné domains/monde-agents : trois agents, trois comportements');
{
  const dom = loadDomainFiles(path.join(ROOT, 'domains', 'monde-agents.xrm.json'));
  check(dom.warnings.length === 0 && dom.model.agents.map((x) => x.id).join() === 'Chercheur,Verificateur,Veilleur' && dom.scene.agents.length === 3 && dom.scene.seed === 2026, 'le modèle et la scène d’exemple se chargent sans avertissement', J(dom.warnings));
  const t = build({ domainObj: dom });
  const started = t.rt.startScene();
  check(J(started) === J(['ag-chercheur1']) && t.rt.declared.length === 3, 'seul « chercheur1 » (autoStart) démarre ; les deux autres attendent', J(started));
  check(t.rt.start('verif1').ok && t.rt.start('veilleur1').ok && t.rt.start('nobody').reason === 'unknown-agent' && t.rt.start('verif1').reason === 'already-here', 'start : agents déclarés démarrés à la demande, doublon et inconnu refusés');
  const ag = (id) => t.rt.agents.get(`ag-${id}`);
  check(ag('veilleur1').pos.x === 7 && ag('veilleur1').pos.z === 5 && ag('veilleur1').hosted && ag('verif1').mode === 'goal' && ag('chercheur1').mode === 'procedure', 'position de départ (at), machine hébergée, modes d’après la classe', J(ag('veilleur1').pos));
  t.activity.start('TrouverLesCibles');
  t.run(90);
  const ends = t.recs.filter((x) => x.e === 'procedure.end');
  check(ends.some((x) => x.actors[0].id === 'ag-chercheur1' && x.status === 'success'), 'le chercheur termine TrouverLesCibles', J(ends.map((x) => [x.actors[0].id, x.status])));
  const found = [...t.world.objects.values()].filter((o) => o.selectable !== false && o.exp.found).length;
  check(found >= 2 && ![...t.world.objects.values()].some((o) => o.sel === 'ag-verif1'), `le vérificateur a rendu des objets « trouvés » (but self.found) : ${found}, et ne tient plus rien`, String(found));
  check(t.rt.trace.some((x) => x.agent === 'ag-veilleur1' && x.a === 'goto') && ag('veilleur1').mode === 'idle', 'le veilleur (machine « Veille ») est allé voir un objet de lui-même');
  const alice = t.human('Alice');
  t.rt.deliver(alice, { performative: 'request', to: 'veilleur1', content: { action: 'tell', what: 'state' } });
  t.rt.deliver(alice, { performative: 'inform', to: 'veilleur1', content: { state: 'bonjour' } });
  t.run(1);
  const out = t.sent.filter((s) => s.to === alice.id).map((s) => s.msg.content);
  check(out.some((c) => c.state === 'say' && c.reason === 'Je veille.') && out.some((c) => c.mode === 'idle'), 'le veilleur répond (tell state) et dit « Je veille. » à un message', J(out));
}

console.log(`\n${total - failures}/${total} vérifications réussies${failures ? `, ${failures} ÉCHEC(S)` : ''}`);
process.exit(failures ? 1 : 0);
