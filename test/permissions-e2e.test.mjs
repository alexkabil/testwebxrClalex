// Test de BOUT EN BOUT du lot 2 (`Role.allowedActions` appliqué) : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire, bibliothèque
// de domaines temporaire), des joueurs, un agent, une administration et un monitoring simulés par WebSocket / HTTP.
//   1. SANS domaine : tout est permis comme avant (aucun « forbidden », pas de champ `actions`) ;
//   2. domaine « droits-a » : Participant sans `select` / `setColor` / `rename`, Editeur avec seulement `addObject`, un rôle ajouté par la scène (union),
//      un AGENT soumis aux mêmes limites, l'administration restreinte (a:domain jamais refusé), refus journalisés ET enregistrés, limitation du bruit ;
//   3. domaines « droits-c » puis « droits-b » : monitoring (observe / record), administration enfermée par erreur de modèle MAIS qui recharge un domaine ;
//   4. retour à monde-initial (rôles standard complets) : tout refonctionne, mêmes messages qu'avant.
// Usage : node test/permissions-e2e.test.mjs  (ou npm run test:permissions)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 30000 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-perm-e2e-'));
const DOMS = path.join(TMP, 'domains');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ jeu d'essai : trois domaines aux droits différents */
mkdirSync(DOMS, { recursive: true });
for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'domains', `monde-initial.${ext}.json`), path.join(DOMS, `monde-initial.${ext}.json`));
const base = () => ({ m: JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8')), s: JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), 'utf8')) });
function writeDomain(id, roles, assignments = null) {
  const { m, s } = base();
  m.id = id; m.name = id; s.domain = id;
  const byId = new Map(m.organisation.roles.map((r) => [r.id, r]));
  for (const [rid, def] of Object.entries(roles)) { if (byId.has(rid)) byId.get(rid).allowedActions = def; else m.organisation.roles.push({ id: rid, actorKind: 'any', allowedActions: def }); }
  if (assignments) s.assignments.push(...assignments);
  writeFileSync(path.join(DOMS, `${id}.xrm.json`), JSON.stringify(m, null, 2));
  writeFileSync(path.join(DOMS, `${id}.xrs.json`), JSON.stringify(s, null, 2));
}
// A : Participant n'a ni select, ni setColor, ni rename ; Chercheur (affecté par la scène à « Bob ») y ajoute select ; Editeur : seulement addObject
writeDomain('droits-a', {
  Participant: ['deselect', 'hover', 'point', 'setParam', 'agent'],
  Editeur: ['addObject'],
  Chercheur: ['select', 'setParam'],
  Admin: ['a:add', 'a:set', 'a:agent', 'a:grant'],
  Moniteur: ['observe', 'record'],
}, [{ role: 'Chercheur', who: 'name:Bob' }]);
// C : Participant réduit à select / deselect / hover ; le monitoring observe mais n'enregistre pas ; l'administration ne peut qu'ajouter
writeDomain('droits-c', { Participant: ['select', 'deselect', 'hover'], Admin: ['a:add'], Moniteur: ['observe'] });
// B : erreur de modèle : le rôle Admin ne liste aucune action connue (« Chercher ») ; le monitoring enregistre mais n'observe pas ; Participant sans restriction
writeDomain('droits-b', { Participant: [], Admin: ['Chercher'], Moniteur: ['record'] });

/* ------------------------------------------------------------------ serveur et clients */
let server = null;
async function startServer({ data }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, DOMAINS_DIR: DOMS };
  delete env.DOMAIN; delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET;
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
  constructor(role, name) {
    this.name = name; this.msgs = []; this.role = role;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test' })); else resolve(); });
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
const stateOf = async () => { const r = await fetch(`${BASE}/api/state`); return r.ok ? r.json() : null; };
const obj = async (id) => (await stateOf()).objects.find((o) => o.id === id);
const MON_H = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const ADMIN_H = { 'x-requested-with': 'xr-admin', 'content-type': 'application/json' };
const http = async (method, p, body, headers = MON_H) => { const r = await fetch(`${BASE}${p}`, { method, headers, ...(body ? { body: J(body) } : {}) }); let j = null; try { j = await r.json(); } catch { /* corps vide */ } return { status: r.status, body: j }; };
async function dom(admin, msg) {
  const i = admin.mark();
  admin.send({ t: 'a:domain', ...msg });
  return waitFor(() => admin.since(i, 'admin:domain').find((m) => m.op === msg.op), 8000);
}
const rawOf = async (id) => { const r = await fetch(`${BASE}/api/rec/${id}/raw`); return (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)); };
const monitorWs = () => new Promise((resolve) => {   // ouvre la vue de monitoring : { ok } ou { ok:false, status }
  const ws = new WebSocket(`${WS}?role=monitor`);
  ws.on('open', () => { ws.close(); resolve({ ok: true }); });
  ws.on('unexpected-response', (req, res) => { resolve({ ok: false, status: res.statusCode }); });
  ws.on('error', () => resolve({ ok: false, status: null }));
});
const denies = (c, i = 0) => c.since(i, 'deny');
const lastDeny = (c, i = 0) => denies(c, i).at(-1);

try {
  /* ============================================================================================ 1. sans domaine */
  section('1. Sans domaine : tout est permis comme avant (aucun « forbidden », message de bienvenue inchangé)');
  const data = path.join(TMP, 'data');
  await startServer({ data });
  const alice0 = new Client('player', 'Alice'); await alice0.ready;
  const admin = new Client('admin', 'Admin'); await admin.ready;
  await sleep(150);
  check(!('actions' in alice0.welcome) && alice0.welcome.domain.active === false, 'sans domaine : welcome sans champ « actions » (tout est permis), domaine inactif', J(Object.keys(alice0.welcome)));
  let i0 = alice0.mark();
  alice0.send({ t: 'select', id: 'obj-0' }); alice0.send({ t: 'hover', ids: ['obj-1'] }); alice0.send({ t: 'rename', name: 'Alicia' }); alice0.send({ t: 'setParam', id: 'obj-0', key: 'found', value: true });
  alice0.send({ t: 'addObject', shape: 'cube', p: [1, 1, 1] }); alice0.send({ t: 'deselect', id: 'obj-0' });
  await alice0.barrier(); await sleep(100);
  check(alice0.since(i0, 'sel').length >= 2 && alice0.since(i0, 'user').some((m) => m.user.name === 'Alicia') && alice0.since(i0, 'objUpdate').length >= 1, 'sélection, désélection, renommage et réglage fonctionnent');
  check(denies(alice0, i0).length === 1 && lastDeny(alice0, i0).reason === 'not-editor' && !JSON.stringify(denies(alice0, i0)).includes('forbidden'), 'addObject sans droit d’éditeur : « not-editor » comme avant (jamais « forbidden »)', J(denies(alice0, i0)));
  const a1 = await dom(admin, { op: 'list' });
  check(a1?.ok, 'a:domain fonctionne');
  const ra = (await http('POST', '/api/rec/start', { name: 'sans domaine' })).body;
  check(ra?.ok, 'sans domaine : l’enregistrement démarre');
  await http('POST', '/api/rec/stop');
  alice0.close();

  /* ============================================================================================ 2. droits-a */
  section('2. Domaine « droits-a » : Participant sans select / setColor / rename ; l’affectation de scène et le rôle Editeur s’ajoutent (union)');
  const ld = await dom(admin, { op: 'load', id: 'domains/droits-a' });
  check(ld?.ok && ld.to.id === 'droits-a', 'chargement du domaine (aucune erreur de validation)', J(ld));
  check(/Droits \(allowedActions\) : Participant limité à 5 action\(s\), Editeur limité à 1 action\(s\)/.test(server.output()), 'le journal annonce les rôles restreints', server.output().split('\n').filter((l) => /Droits/.test(l)).join(' | '));
  const rr = (await http('POST', '/api/rec/start', { name: 'droits' })).body;
  check(rr?.ok, 'enregistrement démarré (Moniteur a « record »)', J(rr));
  const RID = rr.id;
  const monitor = new Client('monitor', 'Monitor'); await monitor.ready;
  const alice = new Client('player', 'Alice'); await alice.ready;
  const bob = new Client('player', 'Bob'); await bob.ready;
  const carol = new Client('player', 'Carol'); await carol.ready;
  await alice.barrier(); await bob.barrier(); await carol.barrier();
  check(J(alice.welcome.actions) === J(['agent', 'deselect', 'hover', 'point', 'setParam']), 'welcome d’Alice : ses actions effectives, triées (pas de select)', J(alice.welcome.actions));
  check(J(bob.welcome.actions) === J(['agent', 'deselect', 'hover', 'point', 'select', 'setParam']), 'welcome de Bob : + select par le rôle Chercheur affecté par la scène (name:Bob)', J(bob.welcome.actions));
  const AL = alice.welcome.id, BO = bob.welcome.id, CA = carol.welcome.id;

  // select refusé : forbidden + action ; l'objet n'est pas pris ; personne n'est prévenu
  let i = alice.mark(), ib = bob.mark();
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier(); await bob.barrier();
  const d1 = lastDeny(alice, i);
  check(d1?.reason === 'forbidden' && d1.action === 'select' && d1.id === 'obj-0' && d1.owner === null, 'Alice : select refusé « forbidden » avec l’action et l’objet', J(d1));
  check((await obj('obj-0')).sel === null && bob.since(ib, 'sel').length === 0, 'l’objet n’est pas sélectionné, aucune diffusion « sel »');
  // l'union : Bob peut sélectionner et régler
  ib = bob.mark(); i = alice.mark();
  bob.send({ t: 'select', id: 'obj-0' }); await bob.barrier(); await alice.barrier();
  check(bob.since(ib, 'sel').some((m) => m.id === 'obj-0' && m.by === BO) && alice.since(i, 'sel').some((m) => m.by === BO) && denies(bob, ib).length === 0, 'Bob (Participant + Chercheur) sélectionne : permis par l’union des rôles');
  bob.send({ t: 'setParam', id: 'obj-0', key: 'found', value: true }); await bob.barrier(); await alice.barrier();
  check(alice.since(i, 'objUpdate').some((m) => m.obj.id === 'obj-0' && m.obj.exp?.found === true), 'Bob règle « found » sur l’objet qu’il tient : permis (setParam + writableBy + propriétaire)');
  // deselect / hover / point / setParam permis par la liste : le refus éventuel vient d'une AUTRE règle (jamais « forbidden »)
  i = alice.mark(); ib = bob.mark();
  alice.send({ t: 'deselect', id: 'obj-0' }); alice.send({ t: 'setParam', id: 'obj-1', key: 'found', value: true }); alice.send({ t: 'hover', ids: ['obj-2'] }); alice.send({ t: 'point', uid: BO });
  await alice.barrier(); await bob.barrier();
  const dd = denies(alice, i);
  check(dd.length === 2 && dd.every((x) => x.reason !== 'forbidden'), 'deselect et setParam : permis par la liste, refusés ensuite par les règles du jeu (pas à vous / pas le propriétaire)', J(dd));
  check(dd.some((x) => x.reason === 'not-owner' && x.id === 'obj-1'), 'setParam : la règle du propriétaire s’ajoute à la liste (« not-owner »)', J(dd));
  check(bob.since(ib, 'hover').some((m) => m.uid === AL && m.ids[0] === 'obj-2') && bob.since(ib, 'pointed').some((m) => m.by.includes(AL)), 'hover et point (dans la liste) sont diffusés aux autres joueurs');
  // setColor et rename refusés
  i = alice.mark(); ib = bob.mark();
  const colorBefore = (await stateOf()).users.find((u) => u.id === AL).color;
  const free = alice.welcome.palette.find((c) => c !== colorBefore && !(bob.welcome.users.some((u) => u.color === c)));
  alice.send({ t: 'setColor', color: free }); alice.send({ t: 'rename', name: 'Alicia' }); await alice.barrier(); await bob.barrier();
  const dc = denies(alice, i);
  check(dc.length === 2 && dc[0].action === 'setColor' && dc[1].action === 'rename' && dc.every((x) => x.reason === 'forbidden'), 'setColor et rename : refusés « forbidden » avec leur action', J(dc));
  const stAl = (await stateOf()).users.find((u) => u.id === AL);
  check(stAl.color === colorBefore && stAl.name === 'Alice' && bob.since(ib, 'user').length === 0, 'ni la couleur ni le nom n’ont changé, rien n’est diffusé');
  // infrastructure : jamais contrôlée
  i = alice.mark();
  alice.send({ t: 'pose', h: [1, 1.6, 1, 0, 0, 0, 1], c: [] }); alice.send({ t: 'mode', mode: 'vr' }); alice.send({ t: 'log', level: 'info', cat: 'test', msg: 'bonjour' }); alice.send({ t: 'stats', rtt: 10, fps: 60 });
  await alice.barrier(); await sleep(100);
  const stA2 = (await stateOf()).users.find((u) => u.id === AL);
  check(denies(alice, i).length === 0 && stA2.head?.[0] === 1 && stA2.mode !== 'desktop' && stA2.fps === 60, 'pose, mode, log, stats, ping : jamais contrôlés (Alice n’a pourtant aucune de ces « actions »)', J(denies(alice, i)));

  // Editeur avec seulement addObject
  section('2b. Editeur avec seulement addObject ; l’administration agit selon sa liste');
  i = alice.mark();
  alice.send({ t: 'addObject', classId: 'Cube', p: [2, 1, 2] }); await alice.barrier();
  check(lastDeny(alice, i)?.reason === 'not-editor', 'sans droit d’éditeur : « not-editor » (l’ordre des refus d’avant est conservé)', J(denies(alice, i)));
  const ac = admin.mark();
  admin.send({ t: 'a:grant', uid: CA, canEdit: true }); await waitFor(() => carol.of('perm').length);
  const perm = carol.of('perm').at(-1);
  check(perm.canEdit === true && J(perm.actions) === J(['addObject', 'agent', 'deselect', 'hover', 'point', 'setParam']) && perm.roles.includes('Editeur'), 'a:grant : « perm » porte les actions effectives (union Participant + Editeur)', J(perm));
  const nObj = (await stateOf()).objects.length;
  i = carol.mark();
  carol.send({ t: 'addObject', classId: 'Cube', p: [2, 1, 2] }); await carol.barrier();
  check(carol.since(i, 'objAdd').length === 1 && (await stateOf()).objects.length === nObj + 1, 'Carol (éditeur) : addObject permis');
  const newId = carol.since(i, 'objAdd')[0].obj.id;
  i = carol.mark();
  carol.send({ t: 'removeObject', id: newId }); await carol.barrier();
  const dr = lastDeny(carol, i);
  check(dr?.reason === 'forbidden' && dr.action === 'removeObject' && dr.id === newId && !!(await obj(newId)), 'Carol : removeObject refusé « forbidden » (absent de sa liste) ; l’objet reste', J(dr));
  const ad = admin.mark();
  admin.send({ t: 'a:remove', id: newId }); await sleep(250);
  const adDeny = lastDeny(admin, ad);
  check(adDeny?.reason === 'forbidden' && adDeny.action === 'a:remove' && admin.since(ad, 'admin:error').some((m) => /a:remove/.test(m.msg)) && !!(await obj(newId)), 'administration : a:remove refusé (deny « forbidden » + admin:error lisible) ; l’objet reste', J(adDeny));
  const as = admin.mark();
  admin.send({ t: 'a:set', id: newId, patch: { label: 'Renommé' } }); await sleep(250);
  check(carol.msgs.some((m) => m.t === 'objUpdate' && m.obj.id === newId && m.obj.label === 'Renommé') && admin.since(as, 'admin:error').length === 0, 'administration : a:set (dans la liste) fonctionne');
  const ar = admin.mark();
  admin.send({ t: 'a:reset' }); admin.send({ t: 'a:duplicate', id: newId }); await sleep(250);
  check(admin.since(ar, 'deny').map((m) => m.action).join() === 'a:reset,a:duplicate' && (await stateOf()).objects.length === nObj + 1, 'a:reset et a:duplicate refusés (la scène est intacte)', J(admin.since(ar, 'deny')));
  const hs = await http('POST', '/api/admin/scene?mode=merge', { format: 'xr-multi-scene', objects: [] }, ADMIN_H);
  const hm = await http('DELETE', '/api/admin/models/m-00000000', null, ADMIN_H);
  check(hs.status === 403 && hs.body.reason === 'forbidden' && hs.body.action === 'a:scene' && hm.status === 403 && hm.body.action === 'a:model', 'API HTTP d’administration : import de scène (a:scene) et suppression de modèle (a:model) refusés 403', J([hs, hm]));
  const gs = await http('GET', '/api/admin/scene', null, ADMIN_H);
  check(gs.status === 200, 'la lecture (export de la scène) n’est pas une action contrôlée');

  // agent : mêmes limites que les joueurs
  section('2c. Un AGENT passe par le même chemin : mêmes limites (pas de select)');
  admin.send({ t: 'a:agent', op: 'add', class: 'Chercheur', name: 'Robbie' });
  const join = await waitFor(() => alice.of('join').find((m) => m.user.agent));
  const AG = join?.user.id;
  check(!!AG, 'l’agent entre (a:agent est dans la liste de l’administrateur)', J(join));
  i = alice.mark();
  alice.send({ t: 'agent', performative: 'request', to: AG, content: { action: 'select', entity: 'obj-2' } });
  const reply = await waitFor(() => alice.since(i, 'agent').find((m) => m.content?.state === 'refused'), 40000);
  check(reply?.content.reason === 'forbidden' && reply.content.entity === 'obj-2', 'l’agent obéit à la demande, son select est refusé « forbidden » : il le dit à Alice (refused / forbidden)', J(reply));
  check((await obj('obj-2')).sel === null && ((await stateOf()).agents?.stats.denied ?? 0) >= 1, 'l’objet n’est pas pris ; le moteur d’agents compte le refus');
  i = alice.mark();
  alice.send({ t: 'agent', performative: 'request', to: AG, content: { action: 'moveTo', x: 3, z: 3 } });
  const arrived = await waitFor(() => alice.since(i, 'agent').find((m) => m.content?.state === 'arrived'), 40000);
  check(!!arrived, 'une action permise (se déplacer : poses = infrastructure) fonctionne pour l’agent', J(alice.since(i, 'agent')));

  // bruit limité
  section('2d. Un client obstiné n’inonde ni le journal ni l’enregistrement');
  const flo = new Client('player', 'Flo'); await flo.ready;
  i = flo.mark();
  for (let k = 0; k < 15; k++) flo.send({ t: 'select', id: 'obj-4' });
  await flo.barrier(); await sleep(150);
  check(denies(flo, i).length === 15 && denies(flo, i).every((x) => x.reason === 'forbidden'), 'les 15 demandes reçoivent toutes un refus (le refus est toujours appliqué)', String(denies(flo, i).length));
  const warns = server.output().split('\n').filter((l) => /\[warn\].*<Flo>.*Action « select » refusée/.test(l)).length;
  check(warns >= 8 && warns <= 13, 'mais le journal n’en garde qu’une dizaine (seau à jetons)', String(warns));

  // enregistrement
  await http('POST', '/api/rec/stop');
  const raw = await rawOf(RID);
  const dn = raw.filter((e) => e.e === 'deny' && e.reason === 'forbidden');
  const by = (uid, action) => dn.filter((e) => e.uid === uid && e.action === action);
  check(by(AL, 'select').length >= 1 && by(AL, 'setColor').length === 1 && by(AL, 'rename').length === 1 && by(CA, 'removeObject').length === 1, 'enregistrement : les refus « forbidden » des joueurs sont des événements « deny » (uid, action, objet)', J(dn.slice(0, 4)));
  check(by(AG, 'select').length >= 1, 'enregistrement : le refus de l’AGENT aussi', J(dn.filter((e) => e.uid === AG)));
  check(by('admin', 'a:remove').length === 1 && by('admin', 'a:reset').length === 1, 'enregistrement : les refus de l’administration aussi (uid « admin »)');
  const nFlo = dn.filter((e) => e.uid === flo.welcome.id).length;
  check(nFlo >= 8 && nFlo <= 13, 'enregistrement : le flot est limité comme le journal', String(nFlo));
  const an = (await http('GET', `/api/rec/${RID}/analysis`)).body;
  check(an && !an.error && an.users?.some?.((u) => u.id === AL && u.selection?.denied >= 1), 'l’analyse de l’enregistrement compte ces refus dans « denied » du joueur', J(an?.users?.find?.((u) => u.id === AL)?.selection));
  check(/Action « select » refusée \(forbidden\)/.test(server.output()) && /Action « a:remove » refusée \(forbidden\)/.test(server.output()), 'le journal du serveur garde des avertissements lisibles (joueurs et administration)');
  check(!/\[error\]/.test(server.output()), 'aucune erreur serveur (ni plantage ni exception)', server.output().split('\n').filter((l) => /\[error\]/.test(l)).slice(0, 3).join('|'));

  // a:domain jamais refusé + a:domain list (alors que l'admin est restreint)
  const dl = await dom(admin, { op: 'list' });
  check(dl?.ok, 'a:domain n’est dans aucune liste de droits-a mais n’est jamais refusé à l’administrateur');

  /* ============================================================================================ 3. droits-c, droits-b */
  section('3. Domaine « droits-c » : le monitoring observe sans enregistrer ; l’administration n’ajoute que');
  const mkAlice = alice.mark();
  const lc = await dom(admin, { op: 'load', id: 'domains/droits-c', state: 'scene' });
  check(lc?.ok && lc.to.id === 'droits-c', 'a:domain load : accepté (l’administrateur change de domaine malgré sa liste restreinte)', J(lc));
  const dc1 = await waitFor(() => alice.since(mkAlice, 'domainChanged')[0]);
  check(J(dc1?.actions) === J(['deselect', 'hover', 'select']) && dc1.roles.join() === 'Participant', 'domainChanged : les actions effectives du NOUVEAU domaine (select permis ici)', J(dc1?.actions));
  i = alice.mark();
  alice.send({ t: 'select', id: 'obj-0' }); alice.send({ t: 'rename', name: 'Alicia' }); await alice.barrier(); await sleep(100);
  check(alice.since(i, 'sel').length === 1 && lastDeny(alice, i)?.action === 'rename', 'dans droits-c : select permis, rename refusé');
  const rc = await http('POST', '/api/rec/start', { name: 'interdit' });
  check(rc.status === 403 && rc.body.reason === 'forbidden' && rc.body.action === 'record' && !(await stateOf()).recording.active, 'POST /api/rec/start : 403 « forbidden » (ni Moniteur ni Admin n’ont record) ; rien n’est enregistré', J(rc));
  const st = await stateOf();
  check(!!st && st.domain.id === 'droits-c', '/api/state : permis (Moniteur a observe)');
  const ac2 = admin.mark();
  admin.send({ t: 'a:set', id: 'obj-5', patch: { label: 'X' } }); admin.send({ t: 'a:add', obj: { classId: 'Cube', p: [1, 1, 1] } }); await sleep(300);
  check(admin.since(ac2, 'deny').map((m) => m.action).join() === 'a:set' && (await stateOf()).objects.length === 25, 'administration : a:set refusé, a:add (la seule action listée) permis');

  section('3b. Domaine « droits-b » : erreur de modèle (Admin sans aucune action connue) — l’administrateur n’est jamais enfermé dehors');
  const lb = await dom(admin, { op: 'load', id: 'domains/droits-b', state: 'scene' });
  check(lb?.ok && lb.to.id === 'droits-b', 'a:domain load : accepté quand même', J(lb));
  const rightsLog = server.output().split('\n').filter((l) => l.includes('Droits (allowedActions)')).at(-1) ?? '';
  check(rightsLog.includes('Admin limité à 1 action(s) dont 1 inconnue(s)'), 'le journal signale l’action inconnue du rôle Admin', rightsLog);
  const ab = admin.mark();
  admin.send({ t: 'a:add', obj: { classId: 'Cube', p: [1, 1, 1] } }); admin.send({ t: 'a:set', id: 'obj-5', patch: { label: 'Y' } }); admin.send({ t: 'a:settings', settings: {} }); await sleep(300);
  check(admin.since(ab, 'deny').length === 3 && admin.since(ab, 'deny').every((m) => m.reason === 'forbidden'), 'Admin = [« Chercher »] : toute action d’administration est refusée…', J(admin.since(ab, 'deny')));
  const lk = await dom(admin, { op: 'list' });
  check(lk?.ok, '… mais a:domain reste permis : la porte de sortie');
  const mon = await monitorWs();
  const sb = await http('GET', '/api/state');
  check(mon.ok === false && mon.status === 403 && sb.status === 403 && sb.body.action === 'observe', 'monitoring : « observe » absent de Moniteur → WebSocket « monitor » refusée (403) et /api/state 403', J([mon, sb]));
  const rb = await http('POST', '/api/rec/start', { name: 'ok' });
  check(rb.status === 200 && rb.body.ok, 'POST /api/rec/start : permis (Moniteur a record)', J(rb));
  await http('POST', '/api/rec/stop');
  const pb = await http('POST', '/api/proc/start', { procedure: 'TrouverLesCibles' });
  check(pb.status === 403 && pb.body.action === 'a:procedure', 'POST /api/proc/start : 403 (a:procedure n’est ni à Moniteur ni à Admin)', J(pb));
  check(!('actions' in (await waitFor(() => alice.of('domainChanged').at(-1)))) , 'domainChanged vers un domaine sans restriction pour Participant : pas de champ « actions »');
  i = alice.mark();
  alice.send({ t: 'select', id: 'obj-6' }); alice.send({ t: 'setColor', color: free }); await alice.barrier();
  check(alice.since(i, 'sel').length === 1 && denies(alice, i).length === 0, 'droits-b : Participant sans restriction (liste vide) : tout est permis');

  /* ============================================================================================ 4. retour à monde-initial */
  section('4. Retour à monde-initial (rôles standard complets) : comme avant');
  const lm = await dom(admin, { op: 'load', id: 'domains/monde-initial', state: 'scene' });
  check(lm?.ok && lm.to.id === 'monde-initial', 'l’administrateur recharge un domaine sain');
  const dm = await waitFor(() => alice.of('domainChanged').at(-1));
  check(dm.domain.id === 'monde-initial' && J(dm.actions) === J(['agent', 'deselect', 'hover', 'point', 'rename', 'select', 'setColor', 'setParam']), 'domainChanged : les actions standard du Participant', J(dm.actions));
  i = alice.mark();
  alice.send({ t: 'select', id: 'obj-0' }); alice.send({ t: 'hover', ids: ['obj-1'] }); alice.send({ t: 'rename', name: 'Alicia' }); alice.send({ t: 'addObject', classId: 'Cube', p: [1, 1, 1] });
  await alice.barrier(); await sleep(100);
  check(alice.since(i, 'sel').length === 1 && alice.since(i, 'user').some((m) => m.user.name === 'Alicia'), 'select et rename fonctionnent de nouveau');
  check(denies(alice, i).length === 1 && lastDeny(alice, i).reason === 'not-editor', 'addObject sans droit d’éditeur : « not-editor » (jamais « forbidden »)', J(denies(alice, i)));
  const am = admin.mark();
  admin.send({ t: 'a:remove', id: 'obj-9' }); admin.send({ t: 'a:reset' }); await sleep(300);
  check(admin.since(am, 'deny').length === 0 && admin.since(am, 'admin:error').length === 0 && (await stateOf()).objects.length === 24, 'l’administration (liste complète) : a:remove et a:reset fonctionnent');
  check(await monitorWs().then((r) => r.ok), 'le monitoring observe de nouveau');
  check(!/\[error\]/.test(server.output()), 'aucune erreur serveur sur toute la session');
  for (const c of [alice, bob, carol, flo, monitor, admin]) c.close();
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
