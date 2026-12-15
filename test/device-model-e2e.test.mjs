// Test de BOUT EN BOUT du LOT B (l'appareil dans le modèle) : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire, bibliothèque de
// domaines temporaire), des clients simulés par WebSocket qui DÉCLARENT chacun un appareil.
//   1. domaine « appareils-a » : le rôle Pilote n'est tenu que depuis un casque XR (xr-headset) ; un ordinateur, un smartphone, un client ancien ne l'ont pas ;
//      le refus est lisible (deny « forbidden » + cause « device »), journalisé, enregistré ; l'appareil ne donne AUCUN rôle ni droit de plus ;
//   2. un ordinateur qui entre en VR (déclare xr-headset) gagne le rôle, puis le perd en revenant à la page 2D ; le client en est informé (perm) ;
//   3. un client qui MENT (rôles, droit d'éditeur, administration dans sa déclaration) ne gagne rien ; une charge utile qui prétend donner un appareil est ignorée ;
//   4. le piège : un rôle « liste vide = tout permis » réservé aux ordinateurs n'est PAS « tout » depuis un téléphone ;
//   5. un agent (sans appareil) garde le comportement d'avant : son rôle réservé aux casques est tenu ; event.device est rempli par le serveur (garde de machine) ;
//   6. l'exemple versionné docs/guide/exemples/labo-appareils se charge et donne les bons droits selon l'appareil ;
//   7. sans domaine, ou avec un domaine qui ne déclare aucun appareil : rien ne change (pas de champ en plus, pas de « perm » au changement de mode).
// Usage : node test/device-model-e2e.test.mjs  (ou npm run test:device-model)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { declarationFields } from '../public/js/system.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 33000 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-device-e2e-'));
const DOMS = path.join(TMP, 'domains');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ jeu d'essai */
mkdirSync(DOMS, { recursive: true });
for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'domains', `monde-initial.${ext}.json`), path.join(DOMS, `monde-initial.${ext}.json`));
const rd = (f) => JSON.parse(readFileSync(path.join(ROOT, 'domains', f), 'utf8'));
function writeDomain(id, mutate) {
  const m = rd('monde-initial.xrm.json'), s = rd('monde-initial.xrs.json');
  m.id = id; m.name = id; s.domain = id;
  mutate(m, s);
  writeFileSync(path.join(DOMS, `${id}.xrm.json`), JSON.stringify(m, null, 2));
  writeFileSync(path.join(DOMS, `${id}.xrs.json`), JSON.stringify(s, null, 2));
}
const setRole = (m, id, def) => { const r = m.organisation.roles.find((x) => x.id === id); if (r) Object.assign(r, def); else m.organisation.roles.push({ id, actorKind: 'any', ...def }); };
// « appareils-a » : Participant ne fait que regarder / pointer / se renommer ; Pilote (select, setParam) seulement depuis un casque ; Observateur (liste VIDE = tout)
// seulement depuis un ordinateur, affecté à « Olga » ; Recon (select) réservé aux casques, affecté aux agents ; en AR, la machine de sélection refuse (adaptation).
writeDomain('appareils-a', (m, s) => {
  m.devices = [
    { id: 'poste', kind: 'computer', capabilities: ['pointer:mouse', 'locomotion:keyboard', 'text-input'] },
    { id: 'casque', kind: 'xr-headset', capabilities: ['pointer:ray6dof', 'locomotion:teleport'] },
    { id: 'mobile', kind: 'smartphone', capabilities: ['pointer:touch'] },
  ];
  setRole(m, 'Participant', { allowedActions: ['hover', 'point', 'setColor', 'rename', 'agent'] });
  setRole(m, 'Pilote', { actorKind: 'human', deviceKinds: ['xr-headset'], allowedActions: ['select', 'deselect', 'setParam'] });
  setRole(m, 'Observateur', { actorKind: 'human', deviceKinds: ['computer'], allowedActions: [] });
  setRole(m, 'Recon', { actorKind: 'any', deviceKinds: ['xr-headset'], allowedActions: ['select', 'deselect', 'hover'] });
  const sel = m.machines.find((x) => x.id === 'SelectionMachine');
  sel.transitions.unshift(
    { from: 'Libre', to: 'Libre', on: 'user.select', guard: "event.device.mode = 'ar'", effect: [{ kind: 'refuse', reason: 'no-ar' }] },
    { from: 'Tenu', to: 'Tenu', on: 'user.select', guard: "event.device.mode = 'ar'", effect: [{ kind: 'refuse', reason: 'no-ar' }] });
  s.assignments.push({ role: 'Pilote', who: 'any-player' }, { role: 'Observateur', who: 'name:Olga' }, { role: 'Recon', who: 'any-agent' });
});

/* ------------------------------------------------------------------ serveur et clients */
let server = null;
async function startServer({ data, domain = null }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, DOMAINS_DIR: DOMS };
  delete env.DOMAIN; delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET;
  if (domain) env.DOMAIN = domain;
  let out = '';
  server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { out += d; }); server.stderr.on('data', (d) => { out += d; });
  server.output = () => out;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/state`)).ok) return; } catch { /* pas encore prêt */ }
    if (server.exitCode !== null) throw new Error(`le serveur s’est arrêté : ${out}`);
    await sleep(250);
  }
  throw new Error('le serveur ne démarre pas');
}
async function stopServer() {
  if (!server) return;
  server.kill();
  await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); });
  server = null;
}

let pingSeq = 0;
class Client {
  /** @param {{system?:object|null, hello?:object}} [opt] `system` : ce que le client DÉCLARE (absent = client ancien) ; `hello` : champs ajoutés au message (menteur) */
  constructor(role, name, { system, hello = {} } = {}) {
    this.name = name; this.msgs = []; this.role = role;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}-${Math.random().toString(36).slice(2, 7)}`, ua: 'test', ...(system ? { system } : {}), ...hello })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  send(o) { this.ws.send(J(o)); }
  async barrier() {
    const ts = ++pingSeq;
    this.send({ t: 'ping', ts });
    const end = Date.now() + 3000;
    while (Date.now() < end) { if (this.msgs.some((m) => m.t === 'pong' && m.ts === ts)) return; await sleep(5); }
    throw new Error(`${this.name} : pas de pong`);
  }
  of(t) { return this.msgs.filter((m) => m.t === t); }
  mark() { return this.msgs.length; }
  since(i, t) { return this.msgs.slice(i).filter((m) => m.t === t); }
  close() { this.ws.close(); }
}
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(25); } return null; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
const obj = async (id) => (await stateOf()).objects.find((o) => o.id === id);
const MON_H = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const http = async (method, p, body, headers = MON_H) => { const r = await fetch(`${BASE}${p}`, { method, headers, ...(body ? { body: J(body) } : {}) }); let j = null; try { j = await r.json(); } catch { /* corps vide */ } return { status: r.status, body: j }; };
const rawOf = async (id) => (await (await fetch(`${BASE}/api/rec/${id}/raw`)).text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const denies = (c, i = 0) => c.since(i, 'deny');
const lastDeny = (c, i = 0) => denies(c, i).at(-1);
const DECL = (kind, mode = 'desktop') => declarationFields(kind, mode).system;
const SET = (xs) => J([...xs].sort());
const PARTICIPANT = ['agent', 'hover', 'point', 'rename', 'setColor'];
const PILOTE = ['deselect', 'select', 'setParam'];

try {
  /* ====================================================================================== 1 */
  section('1. Domaine « appareils-a » : le rôle Pilote n’est tenu que depuis un casque XR');
  const data = path.join(TMP, 'data');
  await startServer({ data, domain: path.join(DOMS, 'appareils-a.xrm.json') });
  const log = () => server.output();
  check(/Droits \(deviceKinds\) : Pilote tenu seulement depuis xr-headset, Observateur tenu seulement depuis computer, Recon tenu seulement depuis xr-headset/.test(log()), 'le journal de démarrage annonce les rôles tenus par appareil', log().split('\n').filter((l) => /Droits/.test(l)).join(' | '));
  const rr = (await http('POST', '/api/rec/start', { name: 'appareils' })).body;
  check(rr?.ok, 'enregistrement démarré');
  const RID = rr.id;
  const admin = new Client('admin', 'Admin'); await admin.ready;
  const alice = new Client('player', 'Alice', { system: DECL('computer') });
  const bob = new Client('player', 'Bob', { system: DECL('xr-headset') });
  const erin = new Client('player', 'Erin');                                   // client ancien : ne déclare rien
  const sam = new Client('player', 'Sam', { system: DECL('smartphone') });
  for (const c of [alice, bob, erin, sam]) await c.ready;
  await sleep(200);
  check(SET(alice.welcome.actions) === SET(PARTICIPANT) && J(alice.welcome.roles) === J(['Participant']), 'Alice (ordinateur) : seulement les actions de Participant', J(alice.welcome.actions));
  check(SET(bob.welcome.actions) === SET([...PARTICIPANT, ...PILOTE]) && J(bob.welcome.roles) === J(['Participant']), 'Bob (casque) : Participant + Pilote (affecté par la scène à tous, tenu depuis un casque)', J(bob.welcome.actions));
  check(SET(sam.welcome.actions) === SET(PARTICIPANT) && SET(erin.welcome.actions) === SET(PARTICIPANT), 'Sam (smartphone) et Erin (aucune déclaration) : seulement Participant (échec fermé)', J([sam.welcome.actions, erin.welcome.actions]));
  check(J(alice.welcome.inactiveRoles) === J([{ role: 'Pilote', deviceKinds: ['xr-headset'] }]) && J(erin.welcome.inactiveRoles) === J([{ role: 'Pilote', deviceKinds: ['xr-headset'] }]) && !('inactiveRoles' in bob.welcome), 'welcome : « inactiveRoles » explique le rôle non tenu (absent chez Bob qui le tient)', J(alice.welcome.inactiveRoles));
  check(bob.welcome.domain.roles.find((r) => r.id === 'Pilote').deviceKinds.join() === 'xr-headset' && !('deviceKinds' in bob.welcome.domain.roles.find((r) => r.id === 'Participant')), 'welcome.domain.roles porte deviceKinds (seulement pour les rôles qui en ont)');
  const AL = alice.welcome.id, BO = bob.welcome.id;

  // refus lisible depuis l'ordinateur
  let i = alice.mark(), ib = bob.mark();
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier(); await bob.barrier();
  const d1 = lastDeny(alice, i);
  check(d1?.reason === 'forbidden' && d1.action === 'select' && d1.cause === 'device' && J(d1.roles) === J([{ role: 'Pilote', deviceKinds: ['xr-headset'] }]), 'Alice : select refusé « forbidden », cause « device » et le rôle manquant (lisible comme les autres refus)', J(d1));
  check((await obj('obj-0')).sel === null && bob.since(ib, 'sel').length === 0, 'l’objet n’est pas pris, personne n’est prévenu');
  check(/Action « select » refusée \(forbidden\).*rôle Pilote non tenu depuis cet appareil \(ordinateur ; réservé à : casque XR\)/.test(log()), 'le journal du serveur dit pourquoi (rôle, appareil, appareils admis)', log().split('\n').filter((l) => /refusée/.test(l)).join(' | '));
  i = alice.mark();
  alice.send({ t: 'hover', ids: ['obj-1'] }); alice.send({ t: 'rename', name: 'Alicia' }); await alice.barrier();
  check(denies(alice, i).length === 0, 'les actions de Participant restent permises sur ordinateur (hover, rename)');
  // refus d'une action qu'AUCUN rôle ne donne (setColor est dans Participant) -> on teste addObject (aucun rôle, éditeur absent) : jamais « cause device »
  i = alice.mark();
  alice.send({ t: 'addObject', classId: 'Cube', p: [1, 1, 1] }); await alice.barrier();
  check(lastDeny(alice, i)?.reason === 'not-editor' && !('cause' in lastDeny(alice, i)), 'addObject : « not-editor » comme avant, sans cause d’appareil (l’appareil n’explique que ce qu’il retire)', J(lastDeny(alice, i)));
  // depuis le casque : permis
  i = bob.mark();
  bob.send({ t: 'select', id: 'obj-0' }); await bob.barrier();
  check(bob.since(i, 'sel').some((m) => m.id === 'obj-0' && m.by === BO) && denies(bob, i).length === 0, 'Bob (casque) : select permis par le rôle Pilote');
  bob.send({ t: 'setParam', id: 'obj-0', key: 'found', value: true }); await bob.barrier(); await sleep(100);
  check(bob.since(i, 'objUpdate').some((m) => m.obj.id === 'obj-0' && m.obj.exp?.found === true) && denies(bob, i).length === 0, 'Bob règle « found » (setParam du rôle Pilote + propriété modifiable)', J(bob.since(i, 'deny')));
  bob.send({ t: 'deselect', id: 'obj-0' }); await bob.barrier();
  // client ancien et smartphone : refus
  i = erin.mark(); const is = sam.mark();
  erin.send({ t: 'select', id: 'obj-1' }); sam.send({ t: 'select', id: 'obj-1' }); await erin.barrier(); await sam.barrier();
  check(lastDeny(erin, i)?.cause === 'device' && lastDeny(sam, is)?.cause === 'device' && (await obj('obj-1')).sel === null, 'Erin (non déclaré) et Sam (smartphone) : select refusé, cause « device »', J([lastDeny(erin, i), lastDeny(sam, is)]));

  /* ====================================================================================== 2 */
  section('2. Un ordinateur qui entre en VR devient xr-headset : il gagne le rôle, puis le perd au retour ; le client est informé (perm)');
  i = alice.mark();
  alice.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await alice.barrier(); await sleep(100);
  const p1 = alice.since(i, 'perm').at(-1);
  check(p1 && SET(p1.actions) === SET([...PARTICIPANT, ...PILOTE]) && !('inactiveRoles' in p1), 'en VR : message « perm » avec select / setParam, plus de rôle inactif', J(p1));
  alice.send({ t: 'select', id: 'obj-2' }); await alice.barrier();
  check(alice.since(i, 'sel').some((m) => m.id === 'obj-2' && m.by === AL), 'Alice sélectionne depuis le casque (même connexion, même joueur)');
  i = alice.mark();
  alice.send({ t: 'mode', mode: 'desktop', system: DECL('computer', 'desktop') }); await alice.barrier(); await sleep(100);
  const p2 = alice.since(i, 'perm').at(-1);
  check(p2 && SET(p2.actions) === SET(PARTICIPANT) && p2.inactiveRoles?.[0]?.role === 'Pilote', 'retour à la page 2D (ordinateur) : « perm » sans select ; Pilote de nouveau inactif', J(p2));
  alice.send({ t: 'deselect', id: 'obj-2' }); await alice.barrier();
  i = alice.mark();
  alice.send({ t: 'select', id: 'obj-3' }); await alice.barrier();
  check(lastDeny(alice, i)?.cause === 'device' && (await obj('obj-3')).sel === null, 'le rôle est bien perdu : select de nouveau refusé');
  i = alice.mark();
  alice.send({ t: 'mode', mode: 'ar', system: DECL('computer', 'ar') }); await alice.barrier(); await sleep(80);
  check(alice.since(i, 'perm').length === 0, 'un changement de mode qui ne change aucun droit n’envoie pas de « perm »');
  alice.send({ t: 'mode', mode: 'desktop', system: DECL('computer', 'desktop') }); await alice.barrier();
  // adaptation par la machine : Bob en AR (garde event.device.mode = 'ar') est refusé par le MODÈLE, pas par ses droits
  i = bob.mark();
  bob.send({ t: 'mode', mode: 'ar', system: DECL('xr-headset', 'ar') }); await bob.barrier();
  bob.send({ t: 'select', id: 'obj-4' }); await bob.barrier(); await sleep(100);
  check(lastDeny(bob, i)?.reason === 'no-ar' && !('cause' in lastDeny(bob, i)) && (await obj('obj-4')).sel === null, 'Bob en AR : refusé « no-ar » par la garde event.device.mode du modèle (adaptation), pas « forbidden »', J(lastDeny(bob, i)));
  i = bob.mark();
  bob.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await bob.barrier();
  bob.send({ t: 'select', id: 'obj-4' }); await bob.barrier(); await sleep(100);
  check(bob.since(i, 'sel').some((m) => m.id === 'obj-4') && denies(bob, i).length === 0, 'Bob en VR : la même sélection réussit');
  bob.send({ t: 'deselect', id: 'obj-4' }); await bob.barrier();
  // event.device vient du serveur : une charge utile qui prétend le contraire ne change rien
  i = bob.mark();
  bob.send({ t: 'mode', mode: 'ar', system: DECL('xr-headset', 'ar') }); await bob.barrier();
  bob.send({ t: 'select', id: 'obj-4', device: { kind: 'xr-headset', mode: 'vr', caps: [] }, system: { kind: 'xr-headset', mode: 'vr' }, mode: 'vr' }); await bob.barrier(); await sleep(100);
  check(lastDeny(bob, i)?.reason === 'no-ar', 'un select qui prétend « mode: vr » (champs device / system / mode dans la charge utile) est quand même vu en AR : event.device est rempli par le serveur', J(lastDeny(bob, i)));
  bob.send({ t: 'mode', mode: 'desktop', system: DECL('xr-headset', 'desktop') }); await bob.barrier();

  /* ====================================================================================== 3 */
  section('3. Un client qui ment ne gagne aucun droit : l’appareil ne donne ni rôle, ni droit d’éditeur, ni administration');
  const mal = new Client('player', 'Mallory', {
    system: { ...DECL('xr-headset'), roles: ['Admin', 'Editeur', 'Observateur'], canEdit: true, isAdmin: true, actions: ['a:add', 'a:domain'], __proto__: { kind: 'computer' } },
    hello: { roles: ['Admin'], canEdit: true, isAdmin: true, actions: ['a:add'] },
  });
  await mal.ready; await mal.barrier();
  check(J(mal.welcome.roles) === J(['Participant']) && mal.welcome.canEdit === false, 'Mallory (se dit casque, éditrice, administratrice) : rôles = Participant seul, pas d’éditeur', J([mal.welcome.roles, mal.welcome.canEdit]));
  check(SET(mal.welcome.actions) === SET([...PARTICIPANT, ...PILOTE]), 'elle a EXACTEMENT les actions que le modèle donne à un casque pour ses rôles assignés (Participant + Pilote) : ni a:*, ni addObject, ni Observateur', J(mal.welcome.actions));
  i = mal.mark();
  mal.send({ t: 'addObject', classId: 'Cube', p: [1, 1, 1] }); mal.send({ t: 'a:add', shape: 'cube' }); mal.send({ t: 'a:domain', op: 'unload' }); await mal.barrier(); await sleep(100);
  check(lastDeny(mal, i)?.reason === 'not-editor' && J((await stateOf()).domain?.id) === J('appareils-a') && (await stateOf()).objects.length === 24, 'addObject : « not-editor » ; les messages d’administration envoyés par un joueur ne font rien (domaine et objets inchangés)', J(lastDeny(mal, i)));
  check(!J((await stateOf()).users.find((u) => u.id === mal.welcome.id)).includes('Admin'), 'le monitoring ne lui attribue aucun rôle supplémentaire');
  // Olga (computer) : Observateur affecté à son nom, liste vide = TOUT ; Mallory ne l'a pas (pas son nom)
  const olga = new Client('player', 'Olga', { system: DECL('computer') }); await olga.ready;
  check(!('actions' in olga.welcome), 'Olga (ordinateur, Observateur à liste vide) : pas de champ « actions » = tout est permis (règle du lot 2 conservée)', J(olga.welcome.actions));
  /* ====================================================================================== 4 */
  section('4. Le piège « liste vide = tout permis » : le rôle Observateur réservé aux ordinateurs n’est PAS « tout » depuis un téléphone');
  const olga2 = new Client('player', 'Olga', { system: DECL('smartphone') }); await olga2.ready;
  check('actions' in olga2.welcome && SET(olga2.welcome.actions) === SET(PARTICIPANT), 'la même Olga depuis un smartphone : seulement Participant (clé « actions » présente, pas « tout »)', J(olga2.welcome.actions));
  check(olga2.welcome.inactiveRoles?.some((r) => r.role === 'Observateur' && r.deviceKinds[0] === 'computer'), 'et le rôle Observateur est expliqué comme non tenu', J(olga2.welcome.inactiveRoles));
  i = olga2.mark();
  olga2.send({ t: 'addObject', classId: 'Cube', p: [1, 1, 1] }); olga2.send({ t: 'select', id: 'obj-5' }); await olga2.barrier();
  check(denies(olga2, i).length === 2 && denies(olga2, i).every((d) => d.reason === 'not-editor' || d.reason === 'forbidden'), 'rien de plus n’est permis depuis ce téléphone', J(denies(olga2, i)));
  const olga3 = new Client('player', 'Olga'); await olga3.ready;
  check(SET(olga3.welcome.actions) === SET(PARTICIPANT), 'et sans déclaration d’appareil : seulement Participant aussi (omettre sa déclaration ne rend aucun rôle)', J(olga3.welcome.actions));
  olga2.send({ t: 'mode', mode: 'desktop', system: DECL('computer') }); await olga2.barrier(); await sleep(100);
  check(!('actions' in olga2.of('perm').at(-1)), 'si ce téléphone se redéclare ordinateur, il retrouve « tout » : c’est l’honnêteté du client qui est en jeu, pas un verrou (voir docs/15)', J(olga2.of('perm').at(-1)));

  /* ====================================================================================== 5 */
  section('5. Un agent n’a pas d’appareil : son rôle réservé aux casques est tenu comme avant');
  admin.send({ t: 'a:agent', op: 'add', class: 'Chercheur', name: 'Robbie', role: 'Recon' });
  const join = await waitFor(() => alice.of('join').find((m) => m.user.agent));
  const AG = join?.user.id;
  check(!!AG, 'l’agent entre avec le rôle Recon (xr-headset seulement, mais un agent n’a pas d’appareil)');
  i = alice.mark();
  alice.send({ t: 'agent', performative: 'request', to: AG, content: { action: 'select', entity: 'obj-6' } });
  const rep = await waitFor(() => alice.since(i, 'agent').find((m) => ['arrived', 'selected', 'refused', 'done'].includes(m.content?.state)), 40000);
  await sleep(300);
  check((await obj('obj-6')).sel === AG && rep?.content?.state !== 'refused', 'l’agent sélectionne l’objet (Recon : select) : il garde le comportement d’avant', J(rep));
  check(!/rôle Recon non tenu/.test(log()), 'aucune explication « non tenu depuis cet appareil » pour l’agent');

  /* ====================================================================================== enregistrement */
  await http('POST', '/api/rec/stop');
  const raw = await rawOf(RID);
  const dn = raw.filter((e) => e.e === 'deny' && e.reason === 'forbidden');
  check(dn.some((e) => e.uid === AL && e.action === 'select' && e.cause === 'device' && J(e.roles) === J(['Pilote'])), 'enregistrement : le refus « forbidden » porte cause « device » et le rôle manquant', J(dn.slice(0, 3)));
  check(raw.some((e) => e.e === 'system' && e.uid === AL && e.kind === 'xr-headset') && raw.some((e) => e.e === 'mode' && e.uid === AL && e.mode === 'vr' && e.kind === 'xr-headset'), 'enregistrement : le changement d’appareil et de mode d’Alice (lot A) est toujours consigné');
  check(raw.filter((e) => e.e === 'deny' && e.reason === 'no-ar').length >= 2, 'les refus de la machine (« no-ar ») sont enregistrés comme avant');
  check(!/\[error\]/.test(log()), 'aucune erreur serveur sur toute la session', log().split('\n').filter((l) => /\[error\]/.test(l)).join(' | '));
  for (const c of [alice, bob, erin, sam, mal, olga, olga2, olga3, admin]) c.close();
  await stopServer();

  /* ====================================================================================== 6 */
  section('6. L’exemple versionné docs/guide/exemples/labo-appareils : chargé par le serveur, droits selon l’appareil');
  await startServer({ data: path.join(TMP, 'data2'), domain: path.join(ROOT, 'docs/guide/exemples/labo-appareils.xrm.json') });
  check(/Domaine en service|domaine « labo-appareils »|labo-appareils/.test(server.output()) && !/\[error\]/.test(server.output()), 'le serveur charge l’exemple sans erreur', server.output().slice(-600));
  const OP = ['deselect', 'select', 'setParam'], VISIT = ['hover', 'point', 'rename', 'setColor'];
  const pc = new Client('player', 'Pia', { system: DECL('computer') }), hs = new Client('player', 'Hugo', { system: DECL('xr-headset', 'vr') }), ph = new Client('player', 'Phil', { system: DECL('smartphone') });
  for (const c of [pc, hs, ph]) await c.ready;
  check(SET(pc.welcome.actions) === SET([...VISIT, ...OP]) && SET(hs.welcome.actions) === SET([...VISIT, ...OP]) && SET(ph.welcome.actions) === SET(VISIT), 'ordinateur et casque : Participant + Operateur ; smartphone : visite seulement', J([pc.welcome.actions, hs.welcome.actions, ph.welcome.actions]));
  check(ph.welcome.inactiveRoles?.[0]?.role === 'Operateur' && ph.welcome.inactiveRoles[0].deviceKinds.join() === 'computer,xr-headset', 'le smartphone se voit expliquer le rôle Operateur manquant', J(ph.welcome.inactiveRoles));
  let ip = pc.mark();
  pc.send({ t: 'select', id: 'obj-0' }); await pc.barrier(); await sleep(80);
  check(pc.since(ip, 'sel').some((m) => m.id === 'obj-0') && (await obj('obj-0')).sel === pc.welcome.id, 'sur ordinateur, la lentille se sélectionne');
  ip = ph.mark();
  ph.send({ t: 'select', id: 'obj-1' }); await ph.barrier();
  check(lastDeny(ph, ip)?.cause === 'device', 'sur smartphone, refus lisible (cause « device »)', J(lastDeny(ph, ip)));
  for (const c of [pc, hs, ph]) c.close();
  await stopServer();

  /* ====================================================================================== 7 */
  section('7. Sans domaine, ou un domaine sans appareil : rien ne change');
  await startServer({ data: path.join(TMP, 'data3') });
  const c0 = new Client('player', 'Zoe', { system: DECL('smartphone') }); await c0.ready;
  check(!('actions' in c0.welcome) && !('inactiveRoles' in c0.welcome) && c0.welcome.domain.active === false, 'sans domaine : ni « actions » ni « inactiveRoles » dans le welcome, même pour un smartphone');
  let i0 = c0.mark();
  c0.send({ t: 'select', id: 'obj-0' }); c0.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await c0.barrier(); await sleep(100);
  check(c0.since(i0, 'sel').length === 1 && c0.since(i0, 'perm').length === 0 && denies(c0, i0).length === 0, 'sans domaine : le smartphone sélectionne, le changement de mode n’envoie aucun « perm »');
  const admin3 = new Client('admin', 'Admin'); await admin3.ready;
  const dom = async (msg) => { const k = admin3.mark(); admin3.send({ t: 'a:domain', ...msg }); return waitFor(() => admin3.since(k, 'admin:domain').find((m) => m.op === msg.op), 8000); };
  const ld = await dom({ op: 'load', id: 'domains/monde-initial', state: 'scene' });
  check(ld?.ok, 'monde-initial chargé à chaud', J(ld));
  const dm = await waitFor(() => c0.of('domainChanged').at(-1));
  check(dm && !('inactiveRoles' in dm) && J(dm.domain.roles.map((r) => Object.keys(r).sort().join())) === J(['actorKind,id', 'actorKind,id', 'actorKind,id', 'actorKind,id']), 'domainChanged (monde-initial, sans appareil déclaré) : rôles décrits comme avant (id, actorKind), aucun inactiveRoles', J(dm?.domain?.roles));
  i0 = c0.mark();
  c0.send({ t: 'mode', mode: 'desktop', system: DECL('computer') }); c0.send({ t: 'mode', mode: 'vr', system: DECL('xr-headset', 'vr') }); await c0.barrier(); await sleep(100);
  check(c0.since(i0, 'perm').length === 0, 'monde-initial : aucun « perm » au changement d’appareil (le domaine ne restreint aucun rôle par appareil)');
  check(!/\[error\]/.test(server.output()), 'aucune erreur serveur');
  c0.close(); admin3.close();
} catch (e) {
  failures++; total++;
  console.log(` FAIL  exception : ${e.stack || e}`);
  if (server) console.log(server.output?.().slice(-2500));
} finally {
  await stopServer();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
