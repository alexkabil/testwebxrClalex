// Test de BOUT EN BOUT du LOT M3 (actions 3D des machines) : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire, bibliothèque de
// domaines temporaire), des clients simulés par WebSocket.
//   1. l'exemple versionné docs/guide/exemples/labo-actions3d : le tiroir GLISSE (move : objUpdate reçu par l'autre joueur, état du serveur), le distributeur
//      fait APPARAÎTRE un échantillon (spawn : objAdd), un échantillon lâché est JETÉ (despawn : objRemove) ; enregistrement (scene / cause « model ») et
//      analyse (modelActions) ; sauvegarde du monde ;
//   2. un domaine d'essai : bulle qui éclate à la sélection (ni sel ni refus, rien d'enregistré comme sélection), objet TENU retiré par la minuterie
//      (désélection enregistrée avec la cause « despawn »), clip joué une fois par un modèle animé (once + clipAt diffusés), puis arrêté ;
//   3. le banc d'essai complet (serveur éphémère) : actions 3D vues par un joueur, échantillon apparu joué à son tour.
// Usage : node test/actions3d-e2e.test.mjs  (ou npm run test:actions3d)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { runBench } from '../server/bench.js';
import { parseRecording, analyze } from '../server/analysis.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 40100 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-m3-e2e-'));
const DOMS = path.join(TMP, 'domains');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ jeu d'essai */
mkdirSync(DOMS, { recursive: true });
const EX = (ext) => path.join(ROOT, 'docs', 'guide', 'exemples', `labo-actions3d.${ext}.json`);
for (const ext of ['xrm', 'xrs']) copyFileSync(EX(ext), path.join(DOMS, `labo-actions3d.${ext}.json`));
const ROLES = [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' }];
const hold = { from: 'Libre', to: 'Tenu', on: 'user.select', effect: [{ kind: 'setProperty', target: 'self.holder', value: 'event.user' }] };
const leave = { from: 'Tenu', to: 'Libre', on: 'user.leave', guard: 'self.holder = event.user', effect: [{ kind: 'setProperty', target: 'self.holder', value: null }] };
const ESSAI = {
  format: 'xr-vem-domain', version: 1, id: 'm3-essai', name: 'm3-essai',
  organisation: { roles: ROLES, procedures: [] },
  classes: [
    { id: 'Bulle', machine: 'Eclate', representation: { shape: 'sphere', s: 0.2 } },
    { id: 'Ephemere', machine: 'Fond', representation: { shape: 'box', s: 0.2 } },
    { id: 'Hotte', machine: 'Anime', representation: { kind: 'model', model: 'm-0123abcd', category: 'animated' } },
  ],
  machines: [
    { id: 'Eclate', initial: 'S', status: 'active', states: [{ name: 'S' }], transitions: [{ from: 'S', to: 'S', on: 'user.select', effect: [{ kind: 'despawn' }] }] },
    { id: 'Fond', initial: 'Libre', status: 'active', states: [{ name: 'Libre' }, { name: 'Tenu' }], transitions: [
      hold, leave, { from: 'Tenu', to: 'Libre', on: 'time', guard: 'event.elapsed >= 1', effect: [{ kind: 'despawn' }] }] },
    { id: 'Anime', initial: 'Libre', status: 'active', states: [{ name: 'Libre' }, { name: 'Tenu' }], transitions: [
      { ...hold, effect: [...hold.effect, { kind: 'playClip', clip: 'Ouvrir', once: true }] },
      { from: 'Tenu', to: 'Libre', on: 'user.deselect', guard: 'self.holder = event.user', effect: [{ kind: 'setProperty', target: 'self.holder', value: null }, { kind: 'playClip', clip: '' }] },
      leave] },
  ],
};
const ESSAI_SCENE = {
  format: 'xr-vem-scene', version: 1, domain: 'm3-essai',
  instances: [
    { id: 'obj-0', class: 'Bulle', label: 'Bulle', p: [0, 1.2, -2] },
    { id: 'obj-1', class: 'Ephemere', label: 'Glaçon', p: [1, 1.2, -2] },
    { id: 'obj-2', class: 'Hotte', label: 'Hotte', p: [2, 1.2, -2] },
  ],
  assignments: [{ role: 'Participant', who: 'any-player' }, { role: 'Admin', who: 'admin' }],
};
writeFileSync(path.join(DOMS, 'm3-essai.xrm.json'), J(ESSAI)); writeFileSync(path.join(DOMS, 'm3-essai.xrs.json'), J(ESSAI_SCENE));

/* ------------------------------------------------------------------ serveur et clients */
let server = null;
function spawnServer({ data, domain = null }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, DOMAINS_DIR: DOMS };
  delete env.DOMAIN; delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET;
  if (domain) env.DOMAIN = domain;
  let out = '';
  const child = spawn(process.execPath, ['--import', './test/no-network.mjs', 'server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.output = () => out;
  return child;
}
async function startServer(opts) {
  server = spawnServer(opts);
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

let pingSeq = 0;
class Client {
  constructor(role, name) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}-${Math.random().toString(36).slice(2, 7)}`, ua: 'test' })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; this.id = m.id; resolve(); } });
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
  mark() { return this.msgs.length; }
  since(i, t) { return this.msgs.slice(i).filter((m) => m.t === t); }
  async close() { this.ws.close(); await sleep(50); }
}
const api = async (method, p, body) => {
  const r = await fetch(`${BASE}${p}`, { method, headers: { 'x-requested-with': 'xr-monitor', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? J(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* pas du JSON */ }
  return { status: r.status, json };
};
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
const objOf = async (id) => (await stateOf()).objects.find((o) => o.id === id);
const readRecText = (dir, id) => readFileSync(path.join(dir, 'recordings', `${id}.jsonl`), 'utf8');
const act = async (c, msg, ...others) => { const i = c.mark(); const js = others.map((o) => o.mark()); c.send(msg); await c.barrier(); for (const o of others) await o.barrier(); return { i, js }; };

try {
  /* ============================================================================================ 1. exemple versionné */
  section('1. Exemple labo-actions3d : move (tiroir), spawn (distributeur), despawn (échantillon jeté)');
  const data1 = path.join(TMP, 'data1');
  await startServer({ data: data1, domain: 'docs/guide/exemples/labo-actions3d.xrm.json' });
  const rs = await api('POST', '/api/rec/start', { name: 'M3 actions 3D' });
  const alice = new Client('player', 'Alice'); await alice.ready;
  const bob = new Client('player', 'Bob'); await bob.ready;
  let { i, js } = await act(alice, { t: 'select', id: 'obj-0' }, bob);
  let up = bob.since(js[0], 'objUpdate').find((m) => m.obj.id === 'obj-0');
  check(alice.since(i, 'sel').some((m) => m.id === 'obj-0' && m.by === alice.id) && J(up?.obj.p) === J([-1, 0.8, -1.6]), 'Alice tient la poignée : le tiroir glisse de 40 cm, Bob reçoit la nouvelle position (objUpdate)', J(up));
  check(J((await objOf('obj-0')).p) === J([-1, 0.8, -1.6]), 'état du serveur : position changée');
  ({ i, js } = await act(alice, { t: 'deselect', id: 'obj-0' }, bob));
  up = bob.since(js[0], 'objUpdate').find((m) => m.obj.id === 'obj-0');
  check(J(up?.obj.p) === J([-1, 0.8, -2]) && (await objOf('obj-0')).sel === null, 'Alice lâche : le tiroir se referme', J(up));
  ({ i, js } = await act(alice, { t: 'select', id: 'obj-1' }, bob));
  const add = bob.since(js[0], 'objAdd')[0];
  check(add?.obj.id === 'obj-2' && add.obj.classId === 'Echantillon' && J(add.obj.p) === J([1, 1.4, -2]) && add.obj.label === 'Échantillon de Alice', 'Alice presse le distributeur : un échantillon APPARAÎT 40 cm au-dessus, Bob le reçoit (objAdd)', J(add));
  check(alice.since(i, 'sel').some((m) => m.id === 'obj-1' && m.by === alice.id) && !alice.since(i, 'deny').length, 'la pression est une sélection ordinaire (sel, aucun refus)');
  await act(alice, { t: 'deselect', id: 'obj-1' });
  ({ i } = await act(bob, { t: 'select', id: 'obj-2' }, alice));
  check(bob.since(i, 'sel').some((m) => m.id === 'obj-2' && m.by === bob.id), 'Bob prend l’échantillon apparu (sa machine Jetable a démarré)');
  ({ i, js } = await act(bob, { t: 'deselect', id: 'obj-2' }, alice));
  check(alice.since(js[0], 'objRemove').some((m) => m.id === 'obj-2') && !(await objOf('obj-2')), 'Bob le lâche : il est JETÉ, Alice reçoit objRemove, le serveur ne l’a plus');
  // un nouveau joueur voit la scène telle que les machines l'ont laissée
  await act(alice, { t: 'select', id: 'obj-1' }); await act(alice, { t: 'deselect', id: 'obj-1' });
  const carol = new Client('player', 'Carol'); await carol.ready;
  check(carol.welcome.objects.some((o) => o.id === 'obj-3' && o.classId === 'Echantillon') && !carol.welcome.objects.some((o) => o.id === 'obj-2'), 'un joueur qui arrive voit l’échantillon encore là, pas celui qui a été jeté (welcome)');
  const saved = await waitFor(() => { try { const w = JSON.parse(readFileSync(path.join(data1, 'world.json'), 'utf8')); return w.objects.some((o) => o.id === 'obj-3') && !w.objects.some((o) => o.id === 'obj-2') ? w : null; } catch { return null; } }, 6000);
  check(!!saved, 'monde sauvegardé (world.json) : apparitions et retraits des machines conservés');
  const logs = (await stateOf()).logs ?? [];
  check(logs.some((e) => e.cat === 'behavior' && /La machine fait apparaître Échantillon de Alice/.test(e.msg)) && logs.some((e) => e.cat === 'behavior' && /La machine retire Échantillon de Alice/.test(e.msg)), 'journal : apparition et retrait par la machine');
  await api('POST', '/api/rec/stop');
  const text = readRecText(data1, rs.json.id);
  const ev = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const sc = ev.filter((e) => e.e === 'scene' && e.cause === 'model');
  check(sc.filter((e) => e.op === 'move').length === 2 && sc.filter((e) => e.op === 'add').length === 2 && sc.filter((e) => e.op === 'remove').length === 1 && sc.every((e) => typeof e.by === 'string'), 'enregistrement : scene move ×2, add ×2, remove ×1, cause « model », par qui', J(sc));
  const an = analyze(parseRecording(text));
  check(an.modelActions?.move === 2 && an.modelActions.spawn === 2 && an.modelActions.despawn === 1 && an.modelActions.byClass.Echantillon === 2 && an.modelActions.byObject.find((o) => o.id === 'obj-2')?.lifeSec > 0, 'analyse : modelActions (move 2, spawn 2, despawn 1 ; durée de vie de l’échantillon jeté)', J(an.modelActions));
  check(an.users.find((u) => u.name === 'Bob')?.selection.count === 1, 'analyse : la sélection de l’échantillon par Bob est comptée (puis close par sa désélection)');
  await Promise.all([alice.close(), bob.close(), carol.close()]);
  await stopServer();

  /* ============================================================================================ 2. domaine d'essai */
  section('2. Bulle qui éclate, objet tenu retiré par la minuterie, clip joué une fois');
  const data2 = path.join(TMP, 'data2');
  await startServer({ data: data2, domain: path.join(DOMS, 'm3-essai.xrm.json') });
  const rs2 = await api('POST', '/api/rec/start', { name: 'M3 essai' });
  const a2 = new Client('player', 'Alice'); await a2.ready;
  const b2 = new Client('player', 'Bob'); await b2.ready;
  ({ i, js } = await act(a2, { t: 'select', id: 'obj-0' }, b2));
  check(b2.since(js[0], 'objRemove').some((m) => m.id === 'obj-0') && !a2.since(i, 'sel').length && !a2.since(i, 'deny').length && !(await objOf('obj-0')), 'sélection de la bulle : elle ÉCLATE (objRemove), ni sel ni refus', J(a2.msgs.slice(i)));
  ({ i } = await act(a2, { t: 'select', id: 'obj-1' }));
  check(a2.since(i, 'sel').some((m) => m.id === 'obj-1' && m.by === a2.id), 'Alice tient le glaçon');
  const gone = await waitFor(() => b2.msgs.find((m) => m.t === 'objRemove' && m.id === 'obj-1'), 6000);
  check(!!gone && !(await objOf('obj-1')), 'la minuterie le retire alors qu’Alice le tient (objRemove)');
  const t0 = Date.now();
  ({ i, js } = await act(a2, { t: 'select', id: 'obj-2' }, b2));
  const clipUp = b2.since(js[0], 'objUpdate').find((m) => m.obj.id === 'obj-2');
  check(clipUp?.obj.anim.clip === 'Ouvrir' && clipUp.obj.anim.once === true && Math.abs(clipUp.obj.anim.clipAt - t0) < 3000, 'Alice prend la hotte : clip « Ouvrir » joué UNE fois depuis clipAt (horloge du serveur), diffusé à Bob', J(clipUp?.obj.anim));
  ({ i, js } = await act(a2, { t: 'deselect', id: 'obj-2' }, b2));
  const stop = b2.since(js[0], 'objUpdate').find((m) => m.obj.id === 'obj-2');
  check(stop?.obj.anim.clip === '' && !('once' in stop.obj.anim) && !('clipAt' in stop.obj.anim), 'elle la repose : clip arrêté, anim au format d’avant', J(stop?.obj.anim));
  await api('POST', '/api/rec/stop');
  const ev2 = readRecText(data2, rs2.json.id).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  check(!ev2.some((e) => (e.e === 'select' || e.e === 'deselect') && e.obj === 'obj-0') && ev2.some((e) => e.e === 'scene' && e.op === 'remove' && e.id === 'obj-0' && e.cause === 'model' && e.by === a2.id), 'enregistrement : la bulle éclatée n’est pas une sélection ; son retrait est enregistré (par Alice)');
  const dz = ev2.find((e) => e.e === 'deselect' && e.obj === 'obj-1');
  check(dz?.cause === 'despawn' && dz.uid === a2.id && ev2.some((e) => e.e === 'scene' && e.op === 'remove' && e.id === 'obj-1' && e.cause === 'model' && !e.by), 'le glaçon retiré par la minuterie : désélection enregistrée (cause « despawn ») puis retrait sans auteur', J(dz));
  check(ev2.filter((e) => e.e === 'scene' && e.op === 'clip').map((e) => `${e.clip}${e.once ? '/once' : ''}`).join() === 'Ouvrir/once,', 'enregistrement des clips : « Ouvrir » une fois, puis arrêt');
  const an2 = analyze(parseRecording(readRecText(data2, rs2.json.id)));
  const aSel = an2.users.find((u) => u.name === 'Alice')?.selection;
  check(an2.modelActions?.despawn === 2 && an2.modelActions.clip === 2 && aSel?.count === 2, 'analyse : 2 retraits, 2 clips ; 2 sélections d’Alice (glaçon, hotte), la bulle n’en est pas une', J({ m: an2.modelActions, aSel }));
  await Promise.all([a2.close(), b2.close()]);
  await stopServer();

  /* ============================================================================================ 3. banc d'essai complet */
  section('3. Banc d’essai complet (serveur éphémère) sur labo-actions3d');
  const docs = (id) => ({ model: JSON.parse(readFileSync(path.join(DOMS, `${id}.xrm.json`), 'utf8')), scene: JSON.parse(readFileSync(path.join(DOMS, `${id}.xrs.json`), 'utf8')) });
  const rep = await runBench(docs('labo-actions3d'), { layers: ['structure', 'instanciation', 'comportements'] });
  const beh = rep.layers.find((l) => l.id === 'comportements');
  const obs = beh?.findings.find((f) => f.code === 'actions-3d-observed');
  check(beh?.status === 'ok' && /2 apparitions \(spawn\), 1 disparition \(despawn\), 1 objet déplacé/.test(obs?.message ?? ''), 'couche Comportements : ok ; actions 3D vues par un joueur (2 apparitions, 1 disparition, 1 objet déplacé)', J(beh?.findings));
  const rows = beh?.data?.dynamic?.server ?? [];
  check(rows.some((r) => r.class === 'Echantillon' && r.despawned === 'deselect') && J(beh.data.dynamic.actions3d) === J({ added: 2, removed: 1, moved: 1, clips: 0 }), 'l’échantillon apparu pendant le banc est joué à son tour (jeté quand on le lâche)', J(rows));
  check(rep.layers.every((l) => l.status !== 'error'), 'aucune couche en erreur', J(rep.layers.map((l) => `${l.id}:${l.status}`)));
} catch (e) {
  check(false, 'exception', e?.stack ?? String(e));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* Windows : fichier encore ouvert */ }
}
console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
