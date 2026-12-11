// Test de BOUT EN BOUT du lot « correctifs » (défauts relevés en écrivant le guide, docs/guide/10-limites-et-suite.md § 4) :
//   1. port occupé : le second serveur écrit un message clair (quel port, quel conseil) et SORT avec le code 1, en HTTP comme en HTTPS ;
//   2. étape `Evaluer` sur un objet déjà « trouvé » : un réglage accepté mais sans changement accomplit quand même l’étape active
//      (sans être enregistré comme modification ni diffusé) ; hors procédure, rien ne change ;
//   7. restauration d’une sauvegarde du monde (a:domain op restore) : sauvegarde préalable, tout ou rien, anti-verrouillage inchangé.
// Les autres correctifs (3 à 6) ont leurs tests dans test/correctifs.test.mjs (sans serveur).
// Usage : node test/correctifs-e2e.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 33000 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3100;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-corr-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

let server = null;
function spawnServer({ data, domain, http = HTTP, https = HTTPS }) {
  const env = { ...process.env, HTTP_PORT: String(http), HTTPS_PORT: String(https), DATA_DIR: data };
  delete env.DOMAIN; delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET; delete env.BIND_HOST;
  if (domain) env.DOMAIN = domain;
  let out = '';
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.output = () => out;
  return child;
}
async function startServer(o) {
  server = spawnServer(o);
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/api/state`)).ok) return; } catch { /* pas encore prêt */ }
    if (server.exitCode !== null) throw new Error(`le serveur s’est arrêté : ${server.output()}`);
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
const exited = (child, ms) => new Promise((resolve) => {
  if (child.exitCode !== null) return resolve({ code: child.exitCode });
  const t = setTimeout(() => resolve({ code: null }), ms);
  child.once('exit', (code) => { clearTimeout(t); resolve({ code }); });
});

let pingSeq = 0;
class Client {
  constructor(role, name) {
    this.name = name; this.msgs = [];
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
  steps() { return this.msgs.filter((m) => m.t === 'step'); }
  close() { this.ws.close(); }
}
const api = async (method, p, body, headers = {}) => {
  const r = await fetch(`${BASE}${p}`, { method, headers: { 'x-requested-with': 'xr-monitor', ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? J(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* pas du JSON */ }
  return { status: r.status, json, text };
};
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
const readRec = (dir, id) => readFileSync(path.join(dir, 'recordings', `${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

try {
  /* ============================================================================================ 1. port occupé */
  section('1. Port occupé : message clair et sortie avec le code 1 (HTTP et HTTPS)');
  const data0 = path.join(TMP, 'data0');
  await startServer({ data: data0 });
  check(true, 'serveur de référence démarré');
  // 1a. les deux ports sont pris
  const d1 = spawnServer({ data: path.join(TMP, 'data0b') });
  const r1 = await exited(d1, 15000);
  check(r1.code === 1, 'les deux ports pris : le second serveur sort avec le code 1', `code ${r1.code} ; ${d1.output().slice(-300)}`);
  check(/déjà utilisé/.test(d1.output()) && /\b(8080|HTTP_PORT)\b|HTTP/.test(d1.output()) && new RegExp(String(HTTP)).test(d1.output()) || new RegExp(String(HTTPS)).test(d1.output()), 'le message dit quel port est occupé', d1.output().slice(-300));
  check(/HTTP_PORT|HTTPS_PORT/.test(d1.output()) && !/uncaughtException/.test(d1.output()), 'le message donne le conseil (variable de port) et ne parle plus d’uncaughtException', d1.output().slice(-300));
  if (r1.code === null) d1.kill();
  // 1b. seul le port HTTPS est pris
  const d2 = spawnServer({ data: path.join(TMP, 'data0c'), http: HTTP + 1, https: HTTPS });
  const r2 = await exited(d2, 15000);
  check(r2.code === 1 && new RegExp(`HTTPS ${HTTPS}`).test(d2.output()), 'seul le port HTTPS pris : sortie 1 et message qui nomme HTTPS et son numéro', `code ${r2.code} ; ${d2.output().slice(-300)}`);
  if (r2.code === null) d2.kill();
  // 1c. seul le port HTTP est pris
  const d3 = spawnServer({ data: path.join(TMP, 'data0d'), http: HTTP, https: HTTPS + 1 });
  const r3 = await exited(d3, 15000);
  check(r3.code === 1 && new RegExp(`HTTP ${HTTP}`).test(d3.output()), 'seul le port HTTP pris : sortie 1 et message qui nomme HTTP et son numéro', `code ${r3.code} ; ${d3.output().slice(-300)}`);
  if (r3.code === null) d3.kill();
  check((await fetch(`${BASE}/api/state`)).ok, 'le serveur de référence n’est pas dérangé');
  await stopServer();

  /* ============================================================================================ 2. Evaluer sur un objet déjà « trouvé » */
  section('2. Etape « Evaluer » sur un objet déjà « trouvé » : le réglage identique accomplit l’étape');
  const data2 = path.join(TMP, 'data2');
  await startServer({ data: data2, domain: 'domains/monde-initial.xrm.json' });
  const rs = await api('POST', '/api/rec/start', { name: 'Evaluer deja trouve' });
  const recId = rs.json?.id;
  const alice = new Client('player', 'Alice'); await alice.ready;
  const bob = new Client('player', 'Bob'); await bob.ready;
  await Promise.all([alice.barrier(), bob.barrier()]);
  // Bob (sans procédure démarrée) marque obj-0 « trouvé », puis le lâche : l’objet est « déjà trouvé » quand Alice le prend
  bob.send({ t: 'select', id: 'obj-0' }); await bob.barrier();
  bob.send({ t: 'setParam', id: 'obj-0', key: 'found', value: true }); await bob.barrier();
  bob.send({ t: 'deselect', id: 'obj-0' }); await bob.barrier();
  const stA = await api('POST', '/api/proc/start', { procedure: 'TrouverLesCibles' });
  check(stA.status === 200 && stA.json.ok, 'procédure démarrée pour Alice et Bob', J(stA.json));
  await alice.barrier();
  alice.send({ t: 'select', id: 'obj-0' }); await alice.barrier();
  const nBefore = alice.msgs.length;
  alice.send({ t: 'setParam', id: 'obj-0', key: 'found', value: true }); await alice.barrier();
  const sa = alice.steps().map((m) => `${m.status}:${m.step ?? ''}`);
  check(J(sa) === J(['start:Chercher', 'done:Chercher', 'start:Evaluer', 'done:Evaluer', 'start:Etiqueter']), 'Alice : Evaluer est accomplie alors que l’objet était déjà « trouvé »', J(sa));
  const objUpdates = alice.msgs.slice(nBefore).filter((m) => m.t === 'objUpdate' && m.obj?.id === 'obj-0');
  check(objUpdates.length === 0, 'rien n’est diffusé : aucun objUpdate pour un réglage sans changement', J(objUpdates));
  alice.send({ t: 'setParam', id: 'obj-0', key: 'tag', value: 'target' }); await alice.barrier();
  await waitFor(() => alice.steps().at(-1)?.status === 'end');
  check(alice.steps().at(-1)?.status === 'end' && alice.steps().at(-1)?.result === 'success', 'Alice termine la procédure en succès (plus « abandonnée »)', J(alice.steps().at(-1)));
  // un réglage sans changement HORS étape active : ni détour ni événement (le comportement d’avant est conservé)
  const bobSteps0 = bob.steps().length;
  bob.send({ t: 'select', id: 'obj-1' }); await bob.barrier();   // Chercher faite
  bob.send({ t: 'setParam', id: 'obj-1', key: 'found', value: false }); await bob.barrier();   // déjà faux : sans changement, Evaluer est active mais la valeur attendue (postcondition) est fausse → tentative, pas succès
  const bobEnd1 = bob.steps().slice(bobSteps0).map((m) => `${m.status}:${m.step ?? ''}`);
  check(!bobEnd1.includes('done:Evaluer'), 'Bob : un réglage sans changement dont la postcondition est fausse n’accomplit pas l’étape', J(bobEnd1));
  alice.close(); bob.close();
  await sleep(300);
  const stop = await api('POST', '/api/rec/stop');
  const ev = readRec(data2, stop.json?.id ?? recId);
  const endEval = ev.filter((e) => e.e === 'step.end' && e.step === 'Evaluer');
  check(endEval.length === 1 && endEval[0].actor.id === alice.welcome.id && endEval[0].unchanged === true && endEval[0].post?.ok === true, 'enregistrement : un step.end « Evaluer » pour Alice, marqué unchanged:true', J(endEval));
  const params = ev.filter((e) => e.e === 'param' && e.uid === alice.welcome.id && e.key === 'found');
  check(params.length === 0, 'enregistrement : le réglage identique n’est PAS enregistré comme une modification (aucun « param » found d’Alice)', J(params));
  const detoursAlice = ev.filter((e) => e.e === 'step.detour' && e.actor?.id === alice.welcome.id);
  check(detoursAlice.length === 0, 'enregistrement : aucun détour pour Alice', J(detoursAlice));
  await stopServer();

  section('2b. Sans domaine ni procédure : un réglage sans changement reste sans effet');
  const data3 = path.join(TMP, 'data3');
  await startServer({ data: data3 });
  const rs3 = await api('POST', '/api/rec/start', { name: 'Sans procedure' });
  const c = new Client('player', 'Carl'); await c.ready;
  c.send({ t: 'select', id: 'obj-0' }); await c.barrier();
  c.send({ t: 'setParam', id: 'obj-0', key: 'level', value: 3 }); await c.barrier();
  const n0 = c.msgs.length;
  c.send({ t: 'setParam', id: 'obj-0', key: 'level', value: 3 }); await c.barrier();
  const extra = c.msgs.slice(n0).filter((m) => !['pong'].includes(m.t));
  check(extra.length === 0, 'sans procédure : second réglage identique → aucun message (ni objUpdate ni deny)', J(extra));
  c.close(); await sleep(200);
  const stop3 = await api('POST', '/api/rec/stop');
  const ev3 = readRec(data3, stop3.json?.id ?? rs3.json?.id);
  check(ev3.filter((e) => e.e === 'param' && e.key === 'level').length <= 1 && !ev3.some((e) => e.e?.startsWith('step.')), 'sans procédure : au plus un enregistrement « param », aucun événement de procédure', J(ev3.filter((e) => e.e === 'param' || e.e?.startsWith('step.'))));
  await stopServer();

  /* ============================================================================================ 7. restaurer une sauvegarde */
  section('7. Restaurer une sauvegarde du monde (a:domain op restore)');
  const data7 = path.join(TMP, 'data7');
  await startServer({ data: data7, domain: 'domains/monde-initial.xrm.json' });
  const admin = new Client('admin', 'Admin'); await admin.ready;
  const domainCall = async (msg) => {
    const from = admin.msgs.length;
    admin.send({ t: 'a:domain', ...msg });
    const r = await waitFor(() => admin.msgs.slice(from).find((m) => m.t === 'admin:domain' && m.op === msg.op.slice(0, 12)), 8000);
    if (!r) throw new Error(`pas de réponse à a:domain ${msg.op}`);
    return r;
  };
  const nObjects = async () => (await api('GET', '/api/state')).json.objects.length;
  const backupsOf = () => existsSync(path.join(data7, 'backups')) ? readdirSync(path.join(data7, 'backups')).filter((n) => /^[0-9]{8}-/.test(n)).sort() : [];
  const worldId = async () => (await api('GET', '/api/state')).json.domain?.id ?? null;
  check(await nObjects() === 24, 'monde de départ : 24 objets');
  admin.send({ t: 'a:remove', id: 'obj-3' }); admin.send({ t: 'a:remove', id: 'obj-4' });
  await waitFor(async () => (await nObjects()) === 22);
  check(await nObjects() === 22, 'l’administrateur retire 2 objets : 22 objets');
  const sw = await domainCall({ op: 'load', id: 'domains/monde-agents', state: 'scene' });
  check(sw.ok && sw.backup, 'changement vers monde-agents : sauvegarde du monde à 22 objets', J(sw));
  const idAfterSwitch = await worldId();
  check(idAfterSwitch === 'monde-agents' && await nObjects() !== 22, 'monde-agents en service, monde remplacé', `${idAfterSwitch} ${await nObjects()}`);
  const listed = await domainCall({ op: 'list' });
  check(listed.backups.some((b) => b.id === sw.backup && b.objects === 22 && b.from === 'monde-initial'), 'la liste des sauvegardes décrit la sauvegarde (22 objets, domaine monde-initial)', J(listed.backups.slice(0, 2)));
  const before = backupsOf();

  // refus : tout ou rien (rien n’est modifié, aucune sauvegarde n’est créée)
  const fp = async () => J([await worldId(), await nObjects(), backupsOf()]);
  const fp0 = await fp();
  const bad1 = await domainCall({ op: 'restore', id: '../../etc' });
  check(!bad1.ok && bad1.reason === 'invalid-request' && await fp() === fp0, 'identifiant qui est un chemin : refusé, rien modifié', J(bad1));
  const bad2 = await domainCall({ op: 'restore', id: '20200101-000000-000' });
  check(!bad2.ok && bad2.reason === 'unknown-backup' && await fp() === fp0, 'sauvegarde inconnue : refusée, rien modifié', J(bad2));
  mkdirSync(path.join(data7, 'backups', '20200101-000000-001'), { recursive: true });
  writeFileSync(path.join(data7, 'backups', '20200101-000000-001', 'world.json'), 'pas du json');
  const fp1 = await fp();
  const bad3 = await domainCall({ op: 'restore', id: '20200101-000000-001' });
  check(!bad3.ok && bad3.reason === 'invalid-backup' && await fp() === fp1, 'sauvegarde illisible : refusée, rien modifié', J(bad3));
  mkdirSync(path.join(data7, 'backups', '20200101-000000-002'), { recursive: true });
  writeFileSync(path.join(data7, 'backups', '20200101-000000-002', 'world.json'), J({ version: 1, domain: 'domaine-fantome', nextObj: 1, objects: [{ id: 'obj-0', label: 'x' }] }));
  const fp2 = await fp();
  const bad4 = await domainCall({ op: 'restore', id: '20200101-000000-002' });
  check(!bad4.ok && bad4.reason === 'unknown-domain' && /domaine-fantome/.test(bad4.message) && await fp() === fp2, 'domaine de la sauvegarde absent de la bibliothèque : refusée, rien modifié', J(bad4));
  rmSync(path.join(data7, 'backups', '20200101-000000-001'), { recursive: true, force: true });
  rmSync(path.join(data7, 'backups', '20200101-000000-002'), { recursive: true, force: true });
  const http1 = await fetch(`${BASE}/api/admin/domain`, { method: 'POST', headers: { 'x-requested-with': 'xr-admin', 'content-type': 'application/json' }, body: J({ op: 'restore', id: '20200101-000000-000' }) });
  check(http1.status === 404 && (await http1.json()).reason === 'unknown-backup' && await fp() === fp0, 'HTTP POST /api/admin/domain : sauvegarde inconnue → 404, rien modifié');
  // enregistrement en cours : refusé sans « force »
  await api('POST', '/api/rec/start', { name: 'Restauration' });
  const bad5 = await domainCall({ op: 'restore', id: sw.backup });
  check(!bad5.ok && bad5.reason === 'recording-active' && await worldId() === 'monde-agents', 'enregistrement en cours : refusé sans l’option « même pendant un enregistrement »', J(bad5));
  await api('POST', '/api/rec/stop');

  // la restauration elle-même
  const ok = await domainCall({ op: 'restore', id: sw.backup });
  check(ok.ok && ok.changed && ok.to.id === 'monde-initial' && ok.objects === 22, 'restauration : monde-initial remis en service avec ses 22 objets', J(ok));
  check(await worldId() === 'monde-initial' && await nObjects() === 22, 'le serveur sert bien le monde restauré (22 objets, pas 24)');
  const after = backupsOf();
  check(after.length === before.length + 1 && after.includes(ok.backup) && !before.includes(ok.backup), 'une sauvegarde de l’état courant a été faite AVANT la restauration', J({ before, after, new: ok.backup }));
  const meta = JSON.parse(readFileSync(path.join(data7, 'backups', ok.backup, 'meta.json'), 'utf8'));
  check(meta.op === 'restore' && meta.restoredFrom === sw.backup && meta.from?.id === 'monde-agents', 'meta.json de cette sauvegarde : op restore, restoredFrom, domaine d’origine', J(meta));
  const wj = JSON.parse(readFileSync(path.join(data7, 'world.json'), 'utf8'));
  check(wj.domain === 'monde-initial' && wj.objects.length === 22, 'world.json est écrit pour le monde restauré');
  // la restauration est réversible : on restaure la sauvegarde préalable → monde-agents
  const back = await domainCall({ op: 'restore', id: ok.backup });
  check(back.ok && back.to.id === 'monde-agents' && await worldId() === 'monde-agents', 'restaurer la sauvegarde préalable ramène le monde d’avant (restauration réversible)', J(back));
  await stopServer();

  section('7b. Une sauvegarde qu’on restaure n’est pas supprimée par la sauvegarde préalable (DOMAIN_BACKUPS=1)');
  const data8 = path.join(TMP, 'data8');
  process.env.DOMAIN_BACKUPS = '1';
  await startServer({ data: data8, domain: 'domains/monde-initial.xrm.json' });
  delete process.env.DOMAIN_BACKUPS;
  const admin8 = new Client('admin', 'Admin8'); await admin8.ready;
  const call8 = async (msg) => { const from = admin8.msgs.length; admin8.send({ t: 'a:domain', ...msg }); const r = await waitFor(() => admin8.msgs.slice(from).find((m) => m.t === 'admin:domain' && m.op === msg.op.slice(0, 12)), 8000); if (!r) throw new Error('pas de réponse'); return r; };
  const l1 = await call8({ op: 'load', id: 'domains/monde-agents', state: 'scene' });
  const r8 = await call8({ op: 'restore', id: l1.backup });
  const left = readdirSync(path.join(data8, 'backups')).filter((n) => /^[0-9]{8}-/.test(n));
  check(r8.ok && left.includes(l1.backup) && left.includes(r8.backup), 'la sauvegarde restaurée et la sauvegarde préalable existent toutes deux', J({ left, l1: l1.backup, r8: r8.backup }));
  await stopServer();
} catch (e) {
  failures++; console.log(` FAIL  exception : ${e?.stack || e}`);
  console.log((server?.output?.() ?? '').slice(-1500));
} finally {
  await stopServer();
  rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${failures ? 'ÉCHEC' : 'OK'} — ${total - failures}/${total} vérifications réussies`);
process.exit(failures ? 1 : 0);
