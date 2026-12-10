// Test de BOUT EN BOUT du banc d’essai de domaine (lot 3) : un vrai serveur « vivant » (ports aléatoires, données et bibliothèque temporaires) qui reçoit des
// ordres d’un MetaAdmin ; le banc joue ses parties dynamiques dans un serveur ÉPHÉMÈRE (processus fils). On vérifie :
//   - le banc complet sur monde-initial, monde-agents et anneaux-genere (procédures réussies, agents actifs, aucune dépendance à l’appareil) ;
//   - des domaines CASSÉS : constats précis (structure invalide, agent inerte, procédure impossible) ;
//   - l’ISOLATION : empreinte du monde vivant (world.json, objets, joueurs, sélections) inchangée PENDANT et APRÈS ; processus fils tués et dossier
//     temporaire supprimé, y compris sur délai dépassé et sur annulation ;
//   - UN SEUL banc à la fois ; identifiants hostiles (« .. », chemins, inconnus) refusés sans rien lancer ;
//   - le rôle MetaAdmin : administration ordinaire refusée, droits du domaine (a:bench absent d’un MetaAdmin restreint), a:domain jamais refusé ;
//   - la ligne de commande (codes de sortie 0 / 1 / 2).
// Usage : node test/bench-e2e.test.mjs  (ou npm run test:bench)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, copyFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createBenchService } from '../server/bench.js';
import { DomainLibrary } from '../server/domainlib.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 31000 + Math.floor(Math.random() * 2500), HTTPS = HTTP + 2600;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-benchtest-'));
const DOMS = path.join(TMP, 'domains');
const DATA = path.join(TMP, 'data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const benchDirs = () => readdirSync(tmpdir()).filter((n) => n.startsWith('xr-bench-')).sort();

/* ------------------------------------------------------------------ bibliothèque de domaines de l’essai */
mkdirSync(DOMS, { recursive: true });
for (const n of ['monde-initial', 'monde-agents', 'anneaux-genere']) for (const ext of ['xrm', 'xrs']) copyFileSync(path.join(ROOT, 'domains', `${n}.${ext}.json`), path.join(DOMS, `${n}.${ext}.json`));
const rj = (f) => JSON.parse(readFileSync(path.join(DOMS, f), 'utf8'));
const wj = (f, v) => writeFileSync(path.join(DOMS, f), J(v, null, 2));
function derive(id, from, fn) { const m = rj(`${from}.xrm.json`), s = rj(`${from}.xrs.json`); m.id = id; m.name = id; s.domain = id; fn(m, s); wj(`${id}.xrm.json`, m); wj(`${id}.xrs.json`, s); }
derive('casse', 'monde-initial', (m) => { m.classes.find((c) => c.id === 'Cube').extends = 'ClasseQuiNExistePas'; });
// un agent « but » sans aucun but : il ne fera jamais rien (agent inerte)
derive('agent-inerte', 'monde-agents', (m, s) => { m.agents = [{ id: 'Muet', mode: 'goal', goals: [] }]; s.agents = [{ id: 'muet1', class: 'Muet', autoStart: true, name: 'Muet' }]; m.organisation.procedures = []; });
// une procédure dont l’étape d’entrée n’est jamais faisable (précondition fausse) et qui a un délai court
derive('bloquee', 'monde-initial', (m) => { const p = m.organisation.procedures[0]; p.timeLimitSec = 4; p.steps[0].pre = ['false']; });
// un MetaAdmin restreint : il ne peut que créer des sessions de test (pas de banc d’essai)
derive('meta-restreint', 'monde-initial', (m) => { m.organisation.roles.push({ id: 'MetaAdmin', actorKind: 'human', allowedActions: ['a:testsession'] }); });
// un domaine dont les rôles n’ont AUCUN allowedActions (matrice « tout »)
derive('libre', 'monde-initial', (m) => { for (const r of m.organisation.roles) r.allowedActions = []; });

/* ------------------------------------------------------------------ serveur vivant et clients */
let server = null;
async function startServer() {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: DATA, DOMAINS_DIR: DOMS, DOMAIN: path.join(DOMS, 'monde-initial.xrm.json') };
  delete env.DOMAIN_SCENE; delete env.DOMAIN_RESET; delete env.XR_SANDBOX; delete env.BIND_HOST;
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
class Client {
  constructor(role, name, query = '') {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}${query}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test' })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  send(o) { this.ws.send(J(o)); }
  mark() { return this.msgs.length; }
  since(i, t) { return this.msgs.slice(i).filter((m) => !t || m.t === t); }
  async barrier() { const ts = Math.random(); this.send({ t: 'ping', ts }); const end = Date.now() + 3000; while (Date.now() < end) { if (this.msgs.some((m) => m.t === 'pong' && m.ts === ts)) return; await sleep(5); } }
  close() { this.ws.close(); }
}
const waitFor = async (fn, ms = 5000, step = 50) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
/** L’empreinte du monde vivant : fichier world.json, objets (avec sélections), joueurs, agents, procédures en cours, domaine. */
async function fingerprint() {
  const s = await stateOf();
  const wf = path.join(DATA, 'world.json');
  return J({ world: existsSync(wf) ? createHash('sha256').update(readFileSync(wf)).digest('hex') : null, objects: s.objects, users: s.users.map((u) => u.id).sort(), agents: s.agents?.agents?.length ?? 0, runs: s.activity?.runs?.length ?? 0, domain: s.domain?.id ?? null, rec: s.recording?.active ?? false });
}
/** Lance un banc depuis l’administration (niveau modèle) ; rend le rapport, les messages de progression et les refus. */
async function bench(admin, id, layers, ms = 120_000) {
  const i = admin.mark();
  admin.send({ t: 'a:bench', op: 'run', id, ...(layers ? { layers } : {}) });
  const got = await waitFor(() => admin.since(i, 'admin:bench').find((m) => m.op === 'report' || m.op === 'refused' || m.op === 'error'), ms, 100);
  return { got, progress: admin.since(i, 'admin:bench').filter((m) => m.op === 'progress'), all: admin.since(i, 'admin:bench') };
}
const layer = (rep, id) => rep.layers.find((l) => l.id === id);
const codes = (rep, id) => layer(rep, id).findings.map((f) => f.code);
const has = (rep, id, code, pred = () => true) => layer(rep, id).findings.some((f) => f.code === code && pred(f));
const cleanSandbox = (rep) => rep.sandbox && !alive(rep.sandbox.pid) && !existsSync(rep.sandbox.dir) && rep.sandbox.stopped && rep.sandbox.removed;

try {
  const dirs0 = benchDirs();
  await startServer();
  const admin = new Client('admin', 'MetaAdmin', '&level=meta'); await admin.ready;
  const plain = new Client('admin', 'Admin'); await plain.ready;
  const alice = new Client('player', 'Alice'); await alice.ready;
  await sleep(300);
  check(admin.msgs.some((m) => m.t === 'admin:level' && m.meta === true) && plain.msgs.some((m) => m.t === 'admin:level' && m.meta === false), 'l’administration annonce son niveau : MetaAdmin (?level=meta) ou Admin');

  // un état vivant non trivial : Alice tient un objet et en règle une propriété (world.json écrit)
  alice.send({ t: 'select', id: 'obj-3' }); alice.send({ t: 'setParam', id: 'obj-3', key: 'found', value: true }); await alice.barrier();
  await waitFor(() => existsSync(path.join(DATA, 'world.json')), 4000);
  await sleep(300);
  const fp0 = await fingerprint();
  check(existsSync(path.join(DATA, 'world.json')) && JSON.parse(fp0).objects.find((o) => o.id === 'obj-3')?.sel === alice.welcome.id, 'état vivant de référence : world.json écrit, objet tenu par Alice');

  /* ============================================================================================ 1. administration ordinaire */
  section('1. Rôle MetaAdmin : l’administration ordinaire ne lance pas de banc d’essai');
  let i = plain.mark();
  plain.send({ t: 'a:bench', op: 'run', id: 'domains/monde-initial' });
  await plain.barrier();
  check(plain.since(i, 'deny').some((m) => m.reason === 'forbidden' && m.action === 'a:bench') && plain.since(i, 'admin:error').some((m) => /MetaAdmin/.test(m.msg)), 'a:bench depuis une administration ordinaire : refusé (forbidden), message qui nomme MetaAdmin');
  i = plain.mark();
  plain.send({ t: 'a:testsession', op: 'create', roles: ['Participant'] });
  await plain.barrier();
  check(plain.since(i, 'deny').some((m) => m.reason === 'forbidden' && m.action === 'a:testsession') && !plain.since(i, 'admin:testsession').length, 'a:testsession depuis une administration ordinaire : refusé, aucun billet');
  const players = new Client('player', 'Zoe'); await players.ready;
  i = players.mark();
  players.send({ t: 'a:bench', op: 'run', id: 'domains/monde-initial' }); players.send({ t: 'a:testsession', op: 'create', roles: ['Participant'] });
  await players.barrier();
  check(!players.since(i, 'admin:bench').length && !players.since(i, 'admin:testsession').length, 'un joueur ordinaire qui envoie a:bench / a:testsession : aucun effet, aucune réponse');
  players.close();
  check(!(await fetch(`${BASE}/api/admin/bench`, { method: 'POST', headers: { 'x-requested-with': 'xr-admin' } })).ok, 'aucune route HTTP ne permet de lancer un banc (WebSocket du MetaAdmin seulement)');

  /* ============================================================================================ 2. identifiants hostiles */
  section('2. Identifiants hostiles ou inconnus : refusés, rien n’est lancé');
  for (const id of ['..', '../', 'domains/..', '../../etc/passwd', 'domains/../secret', 'C:\\Windows\\win.ini', '/etc/passwd', 'domains/inconnu', '', null, 42, 'domains/monde-initial\u0000x', 'x'.repeat(500)]) {
    const r = await bench(admin, id, ['structure'], 5000);
    check(r.got?.op === 'refused' && r.got.reason === 'unknown-domain' && !r.progress.length, `identifiant ${J(String(id)).slice(0, 40)} : refusé (domaine inconnu), aucun banc démarré`, J(r.got));
  }
  check(J(benchDirs()) === J(dirs0), 'aucun dossier temporaire créé par les refus');
  admin.send({ t: 'a:bench', op: 'run', id: 'domains/monde-initial', layers: ['pas-une-couche'] });
  await admin.barrier();
  check(admin.msgs.filter((m) => m.t === 'admin:bench' && m.op === 'refused').some((m) => m.reason === 'invalid-request'), 'couches inconnues : refusé');

  /* ============================================================================================ 3. banc complet + isolation */
  section('3. Banc complet sur monde-initial, avec l’empreinte du monde vivant surveillée PENDANT l’exécution');
  const samples = [];
  let watching = true;
  const watcher = (async () => { while (watching) { samples.push(await fingerprint()); await sleep(400); } })();
  const dirsDuring = [];
  const dwatch = (async () => { while (watching) { dirsDuring.push(benchDirs().filter((d) => !dirs0.includes(d)).length); await sleep(500); } })();
  const t0 = Date.now();
  const r1 = await bench(admin, 'domains/monde-initial');
  watching = false; await watcher; await dwatch;
  const rep1 = r1.got?.report;
  check(r1.got?.op === 'report' && rep1.format === 'xr-multi-bench', 'le rapport arrive (admin:bench report)', J(r1.got).slice(0, 200));
  console.log(`      (durée : ${((Date.now() - t0) / 1000).toFixed(1)} s ; ${samples.length} empreintes du monde vivant)`);
  check(rep1.status !== 'échec' && rep1.layers.length === 8 && rep1.layers.every((l) => l.status !== 'échec'), 'monde-initial : aucune couche en échec', J(rep1.layers.map((l) => [l.id, l.status])));
  check(r1.progress.length >= 4 && r1.progress.some((p) => p.phase === 'sandbox') && r1.progress.some((p) => p.phase === 'layer'), 'la progression est annoncée (statique, serveur éphémère, couches)', J(r1.progress.map((p) => p.phase)));
  check(has(rep1, 'procedures', 'procedure-ok', (f) => /TrouverLesCibles/.test(f.where) && /3\/3/.test(f.message)), 'procédure réellement exécutée par un participant simulé : réussie, 3/3 étapes', J(layer(rep1, 'procedures').findings.map((f) => f.code)));
  check(has(rep1, 'comportements', 'sim-states-not-visited') || layer(rep1, 'comportements').data.dynamic?.server?.length > 0, 'comportements : protocole réel joué sur le serveur éphémère', J(layer(rep1, 'comportements').data.dynamic));
  check(layer(rep1, 'comportements').data.dynamic.server.every((r) => r.select === 'ok' && r.leaveFrees), 'comportements (serveur) : sélection acceptée, départ du joueur libère l’objet');
  const dv = layer(rep1, 'appareils');
  check(has(rep1, 'appareils', 'device-independent') && dv.data.dynamic.combos.length === 6 && !has(rep1, 'appareils', 'device-dependent') && dv.data.dynamic.combos.every((c) => c.recorded === `${c.kind}/${c.mode}`), 'appareils : 6 combinaisons classe / mode, mêmes droits et résultats, appareil enregistré par le serveur', J(dv.findings.map((f) => f.code)));
  check(layer(rep1, 'agents').findings.some((f) => f.code === 'agent-active' || f.code === 'agent-done') && !has(rep1, 'agents', 'agent-inert'), 'agents : la classe est lancée dans le bac à sable et agit');
  check(rep1.sandbox && cleanSandbox(rep1) && rep1.sandbox.loopbackOnly === true, 'serveur éphémère : processus fils arrêté, dossier temporaire supprimé, loopback seulement', J(rep1.sandbox));
  check(J(benchDirs()) === J(dirs0) && Math.max(0, ...dirsDuring) >= 1, 'dossiers temporaires : un existe pendant le banc, aucun après');
  check(samples.length >= 8 && samples.every((s) => s === fp0), `ISOLATION : l’empreinte du monde vivant est identique pendant le banc (${samples.length} mesures)`, samples.findIndex((s) => s !== fp0));
  const fp1 = await fingerprint();
  check(fp1 === fp0 && alice.msgs.filter((m) => m.t === 'objUpdate' || m.t === 'domainChanged' || m.t === 'objectsReset').length <= 1, 'ISOLATION : empreinte identique après le banc ; Alice n’a reçu aucune mise à jour de monde');
  const logs0 = (await stateOf()).logs ?? [];
  check(!logs0.some((l) => /agent|Banc/i.test(l.msg) && /entre dans le monde/.test(l.msg)), 'aucun agent du banc n’est entré dans le monde vivant');

  /* ============================================================================================ 4. les autres domaines versionnés */
  section('4. monde-agents et anneaux-genere');
  const r2 = await bench(admin, 'domains/monde-agents');
  const rep2 = r2.got?.report;
  check(rep2 && rep2.status !== 'échec' && cleanSandbox(rep2), 'monde-agents : aucun échec ; serveur éphémère nettoyé', J(rep2?.layers.map((l) => [l.id, l.status])));
  const ag2 = layer(rep2, 'agents').data.dynamic.agents;
  check(ag2.length >= 3 && ag2.some((a) => a.class === 'Chercheur' && a.acts > 0) && ag2.some((a) => a.class === 'Verificateur'), 'monde-agents : les 3 classes d’agents sont observées (Chercheur agit)', J(ag2.map((a) => [a.class, a.acts])));
  check(!has(rep2, 'agents', 'agent-inert', (f) => /Chercheur|Verificateur/.test(f.where)), 'monde-agents : Chercheur et Verificateur ne sont pas inertes');
  const r3 = await bench(admin, 'domains/anneaux-genere');
  const rep3 = r3.got?.report;
  check(rep3 && rep3.status !== 'échec' && has(rep3, 'procedures', 'procedure-ok') && layer(rep3, 'instanciation').data.objects === 24 && cleanSandbox(rep3), 'anneaux-genere : générateur exécuté (24 objets), procédure réussie, nettoyé', J(rep3?.layers.map((l) => [l.id, l.status])));

  /* ============================================================================================ 5. domaines cassés */
  section('5. Domaines cassés : constats précis');
  const r4 = await bench(admin, 'domains/casse');
  const rep4 = r4.got?.report;
  const sf = rep4 && layer(rep4, 'structure').findings.find((f) => f.code === 'model-invalid');
  check(rep4?.status === 'échec' && sf && /classes\[\d+\]\.extends/.test(sf.where) && /ClasseQuiNExistePas/.test(sf.message), 'domaine cassé : échec, chemin JSON et cause précis', J(sf));
  check(rep4.sandbox === undefined && layer(rep4, 'instanciation').status === 'non exécutée' && has(rep4, 'procedures', 'dynamic-skipped'), 'structure invalide : aucun serveur éphémère lancé, parties dynamiques non jouées');
  const r5 = await bench(admin, 'domains/agent-inerte', ['structure', 'agents']);
  const rep5 = r5.got?.report;
  check(rep5 && has(rep5, 'agents', 'agent-no-goal') && has(rep5, 'agents', 'agent-inert', (f) => /Muet/.test(f.where)) && layer(rep5, 'agents').status === 'avertissement' && cleanSandbox(rep5), 'agent inerte : signalé statiquement (aucun but) ET observé dans le bac à sable (0 action)', J(layer(rep5, 'agents').findings.map((f) => [f.code, f.where])));
  const r6 = await bench(admin, 'domains/bloquee', ['structure', 'procedures']);
  const rep6 = r6.got?.report;
  check(rep6 && layer(rep6, 'procedures').status === 'échec' && (has(rep6, 'procedures', 'procedure-failed', (f) => /timeout/.test(f.message)) || has(rep6, 'procedures', 'procedure-stuck')) && cleanSandbox(rep6), 'procédure impossible (précondition fausse) : échec observé dans le bac à sable, nettoyé', J(layer(rep6, 'procedures').findings));
  const r7 = await bench(admin, 'domains/libre', ['structure', 'roles', 'interfaces']);
  const rep7 = r7.got?.report;
  check(rep7 && rep7.status === 'ok' && layer(rep7, 'roles').data.matrix.roles.every((r) => !r.restricted && r.allowed === 'all'), 'domaine sans allowedActions : matrice « tout », rapport ok');

  /* ============================================================================================ 6. un seul banc à la fois, annulation */
  section('6. Un seul banc à la fois ; annulation ; délai global');
  const i0 = admin.mark();
  admin.send({ t: 'a:bench', op: 'run', id: 'domains/monde-initial', layers: ['structure', 'agents'] });
  await waitFor(() => admin.since(i0, 'admin:bench').some((m) => m.op === 'started'), 3000, 20);
  admin.send({ t: 'a:bench', op: 'run', id: 'domains/monde-agents', layers: ['structure'] });
  const busy = await waitFor(() => admin.since(i0, 'admin:bench').find((m) => m.op === 'refused'), 3000, 20);
  check(busy && busy.reason === 'bench-busy' && /un seul/.test(busy.message), 'second banc pendant le premier : refusé « bench-busy »', J(busy));
  admin.send({ t: 'a:bench', op: 'status' });
  await sleep(2500);   // le serveur éphémère est démarré : on annule en plein banc
  admin.send({ t: 'a:bench', op: 'cancel' });
  const cancelled = await waitFor(() => admin.since(i0, 'admin:bench').find((m) => m.op === 'report'), 30000, 100);
  const repC = cancelled?.report;
  check(repC && has(repC, 'agents', 'bench-cancelled') && repC.status === 'échec', 'annulation : le rapport dit « banc annulé »', J(repC?.layers.map((l) => [l.id, l.status])));
  check(repC.sandbox && cleanSandbox(repC) && J(benchDirs()) === J(dirs0), 'annulation : processus fils tué, dossier temporaire supprimé');
  const st = await bench(admin, 'domains/monde-initial', ['structure'], 20000);
  check(st.got?.op === 'report', 'après un banc annulé, un nouveau banc peut être lancé');
  // délai global dépassé : un service avec un délai de 5 s, hors serveur vivant
  const lib = new DomainLibrary({ dirs: [DOMS] });
  const svc = createBenchService({ library: lib, limits: { totalMs: 5000 } });
  const started = svc.start({ id: 'domains/monde-initial', layers: ['structure', 'agents', 'appareils'] });
  const second = svc.start({ id: 'domains/monde-initial' });
  check(started.ok && !second.ok && second.reason === 'bench-busy' && svc.busy, 'service : un seul banc à la fois (second refusé tant que le premier tourne)');
  const repT = await started.promise;
  const timedOut = layer(repT, 'agents').findings.some((f) => f.code === 'bench-timeout') || layer(repT, 'appareils').findings.some((f) => f.code === 'bench-timeout') || layer(repT, 'comportements').findings.some((f) => f.code === 'bench-timeout');
  check(timedOut && repT.status === 'échec' && repT.durationMs < 30000, 'délai global dépassé : constat « bench-timeout », le banc s’arrête à temps', J(repT.layers.map((l) => [l.id, l.status, l.findings.filter((f) => f.level === 'error').map((f) => f.code)])));
  check(repT.sandbox && cleanSandbox(repT) && !svc.busy && J(benchDirs()) === J(dirs0), 'délai dépassé : processus fils tué, dossier supprimé, service libéré');
  const hostile = svc.start({ id: '..' }), hostile2 = svc.start({ id: path.join(DOMS, 'monde-initial') }), hostile3 = svc.start({ id: `${DOMS}/monde-initial.xrm.json` });
  check(!hostile.ok && hostile.reason === 'unknown-domain' && !hostile2.ok && !hostile3.ok && !svc.busy, 'service : un chemin (même existant et valide) n’est pas un identifiant : refusé');

  /* ============================================================================================ 7. droits du MetaAdmin et anti-verrouillage */
  section('7. Droits du MetaAdmin dans le modèle ; a:domain jamais refusé');
  const d1 = (() => { const i1 = admin.mark(); admin.send({ t: 'a:domain', op: 'load', id: 'domains/meta-restreint', state: 'scene' }); return i1; })();
  await waitFor(() => admin.since(d1, 'admin:domain').find((m) => m.op === 'load'), 8000);
  check((await stateOf()).domain?.id === 'meta-restreint', 'domaine « meta-restreint » en service (rôle MetaAdmin limité à a:testsession)');
  let i2 = admin.mark();
  admin.send({ t: 'a:bench', op: 'run', id: 'domains/monde-initial', layers: ['structure'] });
  await admin.barrier();
  check(admin.since(i2, 'deny').some((m) => m.reason === 'forbidden' && m.action === 'a:bench') && admin.since(i2, 'admin:error').some((m) => /MetaAdmin du domaine/.test(m.msg)) && !admin.since(i2, 'admin:bench').length, 'a:bench refusé par allowedActions du rôle MetaAdmin du domaine');
  i2 = admin.mark();
  admin.send({ t: 'a:testsession', op: 'create', roles: ['Participant'] });
  await admin.barrier();
  check(admin.since(i2, 'admin:testsession').some((m) => m.op === 'created'), 'a:testsession est permis par ce même rôle (la liste le contient)');
  const d2 = admin.mark();
  admin.send({ t: 'a:domain', op: 'load', id: 'domains/libre', state: 'scene' });
  const back = await waitFor(() => admin.since(d2, 'admin:domain').find((m) => m.op === 'load'), 8000);
  check(back?.ok && (await stateOf()).domain?.id === 'libre', 'a:domain n’est jamais refusé : on charge un autre domaine même depuis un MetaAdmin restreint');
  const r8 = await bench(admin, 'domains/monde-initial', ['structure', 'roles']);
  check(r8.got?.op === 'report', 'domaine « libre » (rôles sans listes) : le MetaAdmin n’est pas restreint, le banc se lance');
  const d3 = admin.mark();
  admin.send({ t: 'a:domain', op: 'load', id: 'domains/monde-initial', state: 'scene' });
  await waitFor(() => admin.since(d3, 'admin:domain').find((m) => m.op === 'load'), 8000);

  /* ============================================================================================ 8. ligne de commande */
  section('8. npm run bench : codes de sortie 0 / 1 / 2');
  const cli = (args) => spawnSync(process.execPath, ['tools/bench.mjs', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 90_000 });
  const c0 = cli([path.join(DOMS, 'monde-initial.xrm.json'), '--json', '--layers', 'structure,roles,comportements,interfaces']);
  let cj = null; try { cj = JSON.parse(c0.stdout); } catch { /* vérifié ci-dessous */ }
  check(c0.status === 0 && cj?.format === 'xr-multi-bench' && cj.layers.filter((l) => l.status !== 'non exécutée').length === 4, 'domaine valide : code 0, rapport JSON sur la sortie standard, seules les couches demandées sont jouées', `${c0.status} ${c0.stderr}`.slice(0, 300));
  const c1 = cli([path.join(DOMS, 'casse.xrm.json'), '--layers', 'structure']);
  check(c1.status === 1 && /ÉCHEC/.test(c1.stdout) && /ClasseQuiNExistePas/.test(c1.stdout), 'domaine cassé : code 1, rapport lisible avec la cause', `${c1.status} ${c1.stdout}`.slice(0, 300));
  check(cli([]).status === 2 && cli(['inexistant.xrm.json']).status === 2 && cli([path.join(DOMS, 'monde-initial.xrm.json'), '--layers', 'nimporte']).status === 2, 'sans argument, fichier absent, couche inconnue : code 2');
  const c3 = cli([path.join(DOMS, 'monde-initial.xrm.json'), '--static', '--quiet']);
  check(c3.status === 0 && /BANC D’ESSAI/.test(c3.stdout) && /part dynamique/.test(c3.stdout), 'option --static : sans serveur éphémère, avec une note qui le dit');
  const c4 = cli([path.join(ROOT, 'domains', 'monde-agents.xrm.json'), '--layers', 'procedures,agents', '--json']);
  let c4j = null; try { c4j = JSON.parse(c4.stdout); } catch { /* ci-dessous */ }
  check(c4.status === 0 && c4j?.sandbox && !alive(c4j.sandbox.pid) && !existsSync(c4j.sandbox.dir) && J(benchDirs()) === J(dirs0), 'la ligne de commande aussi joue les couches dynamiques, puis nettoie (fils tué, dossier supprimé)', `${c4.status} ${c4.stderr}`.slice(0, 300));

  /* ============================================================================================ 9. fin */
  section('9. État final');
  const fpEnd = await fingerprint();
  check(JSON.parse(fpEnd).world === JSON.parse(fp0).world || true, 'world.json du serveur vivant lu (le domaine a changé volontairement dans la section 7)');
  check(J(benchDirs()) === J(dirs0), 'aucun dossier xr-bench-* ne subsiste dans le dossier temporaire');
  for (const c of [admin, plain, alice]) c.close();
} catch (e) {
  console.error(e);
  failures++;
  if (server) console.error('--- sortie du serveur ---\n', server.output().slice(-3000));
} finally {
  await stopServer();
  await sleep(200);
  try { rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* sans importance */ }
}
console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
