// Test de BOUT EN BOUT des procédures (phase 3) : un vrai serveur éphémère (DOMAIN=domains/monde-initial.xrm.json, ports aléatoires, dossier de
// données temporaire), des joueurs simulés par WebSocket qui exécutent la procédure « TrouverLesCibles », l'API de démarrage / arrêt, la vue de
// monitoring, l'enregistrement et l'ANALYSE par procédure (durées, détours, réussites, arrêts), les CSV. Puis, SANS option DOMAIN : rien de tout
// cela n'existe (pas d'API, pas de message, pas d'événement, pas de colonne). Usage : node test/activity-e2e.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 26500 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3200;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-act-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

let server = null;
async function startServer({ data, domain }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data };
  delete env.DOMAIN; delete env.DOMAIN_SCENE;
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

try {
  /* ============================================================================================ avec domaine */
  section('1. Serveur avec DOMAIN : la procédure est connue, rien ne démarre tout seul');
  const data1 = path.join(TMP, 'data1');
  await startServer({ data: data1, domain: 'domains/monde-initial.xrm.json' });
  check(/Procédures : TrouverLesCibles \(individual\)/.test(server.output()), 'le serveur annonce la procédure au démarrage', server.output().slice(-300));
  const st0 = (await api('GET', '/api/state')).json;
  check(st0.activity?.procedures?.[0]?.id === 'TrouverLesCibles' && st0.activity.procedures[0].running === 0 && st0.activity.runs.length === 0, 'monitoring : /api/state porte la vue d’ensemble des procédures (aucune exécution)', J(st0.activity));
  const rs = await api('POST', '/api/rec/start', { name: 'Essai TrouverLesCibles' });
  check(rs.json.ok, 'enregistrement démarré');
  const monitor = new Client('monitor', 'Monitor'); await monitor.ready;
  const admin = new Client('admin', 'Admin'); await admin.ready;
  const alice = new Client('player', 'Alice'); await alice.ready;
  const bob = new Client('player', 'Bob'); await bob.ready;
  const carol = new Client('player', 'Carol'); await carol.ready;
  const players = [alice, bob, carol];
  await Promise.all(players.map((p) => p.barrier()));
  check(players.every((p) => p.steps().length === 0) && !JSON.stringify(alice.welcome).includes('"step"'), 'sans démarrage : aucun message « step », welcome inchangé');

  section('2. API : garde-fous, démarrage');
  check((await api('GET', '/api/proc', null, { origin: 'http://evil.example' })).status === 403, 'origine étrangère refusée (403)');
  check((await fetch(`${BASE}/api/proc/start`, { method: 'POST', body: '{}' })).status === 400, 'POST sans l’en-tête X-Requested-With refusé (400)');
  check((await api('POST', '/api/proc/start', { procedure: 'Nope' })).status === 409 && (await api('POST', '/api/proc/start', {})).status === 400, 'procédure inconnue (409), identifiant absent (400)');
  const bad = await fetch(`${BASE}/api/proc/start`, { method: 'POST', headers: { 'x-requested-with': 'xr-monitor' }, body: '{pas du json' });
  check(bad.status === 400, 'JSON invalide : 400');
  const t0 = Date.now();
  const st = await api('POST', '/api/proc/start', { procedure: 'TrouverLesCibles' });
  check(st.status === 200 && st.json.ok && st.json.runs.length === 3, 'démarrage : une exécution par joueur connecté', J(st.json));
  await Promise.all(players.map((p) => p.barrier()));
  const first = alice.steps()[0];
  check(first && first.status === 'start' && first.step === 'Chercher' && first.role === 'Participant' && first.procedure === 'TrouverLesCibles' && first.actor.kind === 'human' && first.actor.id === alice.welcome.id && first.index === 1 && first.total === 3 && /Visez/.test(first.desc), 'Alice reçoit « step / start » : étape, rôle, acteur (ActorRef), description', J(first));
  check(alice.steps().length === 1 && bob.steps().length === 1 && bob.steps()[0].actor.id === bob.welcome.id, 'chacun reçoit SON message');
  check((await api('POST', '/api/proc/start', { procedure: 'TrouverLesCibles' })).status === 409, 'démarrer deux fois : refusé (déjà en cours)');
  const ov = (await api('GET', '/api/proc')).json;
  check(ov.runs.length === 3 && ov.runs.every((r) => r.active[0].step === 'Chercher' && r.active[0].ready) && ov.procedures[0].running === 3, 'vue d’ensemble : 3 exécutions, étape active « Chercher »', J(ov.runs[0]));

  section('3. Alice : parcours sans détour ; Bob : avec détours ; Carol : abandon par l’administrateur');
  const act = async (who, msg, wait = 0) => { who.send(msg); await who.barrier(); if (wait) await sleep(wait); };
  const tA = Date.now();
  await sleep(500);
  await act(alice, { t: 'select', id: 'obj-0' }, 400);                         // Chercher : ≥ 0,5 s
  await act(alice, { t: 'setParam', id: 'obj-0', key: 'found', value: true }, 300);   // Evaluer : ≥ 0,4 s
  await act(alice, { t: 'setParam', id: 'obj-0', key: 'tag', value: 'target' });     // Etiqueter : ≥ 0,3 s
  const tAliceEnd = Date.now();
  await act(bob, { t: 'select', id: 'obj-1' }, 200);
  await act(bob, { t: 'select', id: 'obj-2' }, 100);                           // détour : repeat (Chercher déjà faite)
  await act(bob, { t: 'deselect', id: 'obj-2' }, 100);                         // détour : off-model
  await act(bob, { t: 'setParam', id: 'obj-1', key: 'level', value: 4 }, 100); // détour : off-model (confiance hors modèle)
  await act(bob, { t: 'setParam', id: 'obj-1', key: 'tag', value: 'decoy' }, 100); // détour : out-of-order (Etiqueter pas encore active)
  await act(bob, { t: 'setParam', id: 'obj-1', key: 'found', value: true }, 100);
  await act(bob, { t: 'setParam', id: 'obj-1', key: 'tag', value: 'target' });
  await act(carol, { t: 'select', id: 'obj-5' }, 100);
  await Promise.all(players.map((p) => p.barrier()));
  const sa = alice.steps().map((m) => `${m.status}:${m.step ?? ''}`);
  check(J(sa) === J(['start:Chercher', 'done:Chercher', 'start:Evaluer', 'done:Evaluer', 'start:Etiqueter', 'done:Etiqueter', 'end:']), 'Alice : suite exacte des messages step (start / done / … / end)', J(sa));
  const endA = alice.steps().at(-1);
  check(endA.result === 'success' && endA.steps === 3 && endA.durationMs >= 800 && endA.durationMs <= tAliceEnd - tA, 'message « end » : succès, 3 étapes, durée plausible', J(endA));
  check(bob.steps().at(-1).result === 'success' && carol.steps().at(-1).status === 'start' && carol.steps().at(-1).step === 'Evaluer', 'Bob : succès ; Carol : en « Evaluer »');
  const mon = await waitFor(() => { const m = monitor.msgs.filter((x) => x.t === 'state').at(-1); return m?.activity?.recent?.length === 2 && m.activity.runs.length === 1 ? m : null; });   // le monitoring est diffusé toutes les 500 ms
  check(mon && mon.activity.runs[0].actors[0].name === 'Carol' && mon.activity.runs[0].active[0].step === 'Evaluer' && mon.activity.recent.map((x) => x.status).join() === 'success,success', 'monitoring : seule l’exécution de Carol est en cours (étape « Evaluer ») ; 2 terminées avec succès', J(monitor.msgs.filter((x) => x.t === 'state').at(-1)?.activity));
  // l'administrateur arrête (a:procedure)
  admin.send({ t: 'a:procedure', op: 'stop', id: 'TrouverLesCibles' });
  await waitFor(() => carol.steps().at(-1).status === 'end');
  check(carol.steps().at(-1).result === 'stopped', 'a:procedure stop : l’exécution de Carol est arrêtée (« stopped »)', J(carol.steps().at(-1)));
  admin.send({ t: 'a:procedure', op: 'start', id: 'TrouverLesCibles' });
  await waitFor(() => alice.steps().at(-1).status === 'start' && alice.steps().length > 7);
  check(alice.steps().at(-1).status === 'start' && alice.steps().at(-1).step === 'Chercher', 'a:procedure start : une nouvelle exécution démarre pour chacun');
  await api('POST', '/api/proc/stop', { procedure: 'TrouverLesCibles' });
  await Promise.all(players.map((p) => p.barrier()));
  check(alice.steps().at(-1).result === 'stopped' && (await api('GET', '/api/proc')).json.runs.length === 0, 'API stop : tout est arrêté');
  admin.send({ t: 'a:procedure', op: 'start', id: 'Inconnue' }); admin.send({ t: 'a:procedure', op: 'boum' });
  await sleep(150);
  check(admin.msgs.filter((m) => m.t === 'admin:error').length === 2, 'a:procedure invalide : deux admin:error, rien ne casse');

  section('4. Enregistrement et analyse par procédure');
  alice.close(); bob.close(); carol.close();
  await sleep(200);
  const stop = await api('POST', '/api/rec/stop');
  check(stop.json.ok, 'enregistrement arrêté');
  const id = stop.json.id;
  const raw = (await api('GET', `/api/rec/${id}/raw`)).text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const header = raw.find((r) => r.type === 'procedures');
  check(header?.procedures?.[0]?.id === 'TrouverLesCibles' && header.procedures[0].steps.length === 3, 'enregistrement brut : le modèle des procédures en tête');
  const kindsRaw = raw.filter((r) => r.e?.startsWith('step.') || r.e?.startsWith('procedure.')).map((r) => r.e);
  check(['procedure.start', 'step.start', 'step.end', 'step.detour', 'procedure.end'].every((k) => kindsRaw.includes(k)), 'événements procedure.* / step.* enregistrés', J([...new Set(kindsRaw)]));
  const ends = raw.filter((r) => r.e === 'step.end' && r.actor.id === alice.welcome.id);
  check(ends.length === 3 && ends.every((r) => r.actor.kind === 'human' && r.pre.ok && r.post.ok) && ends[0].durationMs >= 480 && ends[1].durationMs >= 380 && ends[2].durationMs >= 280 && ends[0].durationMs < 1500, 'step.end d’Alice : acteur, pre / post vraies, durées cohérentes avec les attentes', J(ends.map((r) => r.durationMs)));

  const an = (await api('GET', `/api/rec/${id}/analysis`)).json;
  const P = an.procedures;
  check(P && P.procedures.length === 1 && P.runs.length === 6, 'analyse : une procédure, 6 exécutions (3 puis 3 relancées)', J(P?.runs?.length));
  const runOf = (uid, n = 0) => P.runs.filter((r) => r.actors.some((a) => a.id === uid))[n];
  const ra = runOf(alice.welcome.id), rb = runOf(bob.welcome.id), rc = runOf(carol.welcome.id);
  check(ra.success && ra.status === 'success' && J(ra.order) === J(['Chercher', 'Evaluer', 'Etiqueter']) && ra.detours === 0 && ra.blocked.length === 0, 'Alice : réussite, ordre réel Chercher → Evaluer → Etiqueter, aucun détour', J(ra));
  check(ra.durationSec >= 0.8 && ra.durationSec <= (tAliceEnd - tA) / 1000 + 0.2 && ra.steps[0].sec >= 0.48 && ra.steps[1].sec >= 0.38 && ra.steps[2].sec >= 0 && Math.abs(ra.steps.reduce((t, s) => t + s.sec, 0) - ra.durationSec) < 0.05, 'Alice : durée totale = somme des durées d’étapes, cohérente avec les pauses jouées', J(ra.steps.map((s) => s.sec)));
  check(rb.success && rb.detours === 4 && rb.detourKinds.repeat === 1 && rb.detourKinds['off-model'] === 2 && rb.detourKinds['out-of-order'] === 1 && J(rb.order) === J(['Chercher', 'Evaluer', 'Etiqueter']), 'Bob : réussite MALGRÉ 4 détours (1 répétition, 2 hors modèle, 1 hors ordre)', J([rb.detours, rb.detourKinds]));
  check(rc.status === 'stopped' && !rc.success && rc.stepsDone === 1 && rc.steps.find((s) => s.step === 'Evaluer' && !s.done), 'Carol : exécution arrêtée, 1 étape faite, « Evaluer » inachevée');
  const relaunched = P.runs.filter((r) => r.startTs > rc.endTs);
  check(relaunched.length === 3 && relaunched.every((r) => r.status === 'stopped' || r.status === 'abandoned'), 'les 3 exécutions relancées ont été arrêtées / abandonnées', J(relaunched.map((r) => r.status)));
  const pr = P.procedures[0];
  check(pr.runs === 6 && pr.success === 2 && pr.successRate === 0.333 && pr.byKind.human.runs === 6 && !pr.byKind.agent && pr.durationSec.n === 2, 'agrégat : 6 exécutions, 2 réussites (33,3 %), toutes humaines', J([pr.runs, pr.success, pr.successRate]));
  const ev = pr.stepStats.find((s) => s.step === 'Evaluer');
  check(ev.completed === 2 && ev.sec.n === 2 && ev.sec.mean >= 0.2 && pr.stepStats.map((s) => s.step).join() === 'Chercher,Evaluer,Etiqueter', 'durées moyennes par étape, dans l’ordre du modèle', J(ev));
  check(pr.byActor.length === 3 && pr.byActor.find((x) => x.actor.id === bob.welcome.id).detours === 4 && pr.byActor.find((x) => x.actor.id === alice.welcome.id).success === 1, 'agrégat par acteur (3 joueurs) : détours de Bob, réussite d’Alice');
  const uA = an.users.find((u) => u.id === alice.welcome.id);
  check(uA.procedures.runs === 2 && uA.procedures.success === 1 && uA.procedures.failed === 1, 'analyse par joueur : 2 exécutions, 1 réussie');
  const csvU = (await api('GET', `/api/rec/${id}/analysis.csv`)).text.split('\r\n');
  check(csvU[0].includes('first_selection_after_join_s,errors,actor_kind,proc_runs,proc_success,proc_failed,proc_total_s,proc_detours,proc_blocked') && csvU.length === 5, 'joueurs.csv : colonnes existantes + colonnes de procédure à la fin', csvU[0]);
  const csvR = (await api('GET', `/api/rec/${id}/procedures.csv`)).text.split('\r\n');
  check(csvR.length === 8 && csvR[0].includes('run_id,procedure,mode,actor_kinds') && csvR.some((l) => l.includes('Chercher > Evaluer > Etiqueter') && l.includes('success')), 'procedures.csv : une ligne par exécution (6), ordre réel et statut', csvR[1]);
  const csvS = (await api('GET', `/api/rec/${id}/steps.csv`)).text.split('\r\n');
  check(csvS[0].includes('actor_kind,actor_id,actor_name') && csvS.length > 10 && csvS.some((l) => l.startsWith(`${ra.runId},TrouverLesCibles,Chercher,Participant,human`)), 'steps.csv : une ligne par étape, genre d’acteur', csvS[1]);
  check((await api('GET', `/api/rec/${id}/steps.csv`, null, { origin: 'http://evil.example' })).status === 403, 'les nouveaux CSV suivent la règle d’accès de l’enregistrement');
  monitor.close(); admin.close();
  await stopServer();

  /* ============================================================================================ sans domaine */
  section('5. SANS DOMAIN : strictement comme avant (pas d’API, pas de message, pas d’événement, pas de colonne)');
  const data2 = path.join(TMP, 'data2');
  await startServer({ data: data2, domain: null });
  const s2 = (await api('GET', '/api/state')).json;
  check(!('activity' in s2), '/api/state : pas de clé « activity »');
  check((await api('GET', '/api/proc')).status === 404 && (await api('POST', '/api/proc/start', { procedure: 'x' })).status === 404, '/api/proc : 404');
  await api('POST', '/api/rec/start', { name: 'Sans domaine' });
  const admin2 = new Client('admin', 'Admin'); await admin2.ready;
  const p1 = new Client('player', 'Alice'); await p1.ready;
  await p1.barrier();
  await act(p1, { t: 'select', id: 'obj-0' }, 100);
  await act(p1, { t: 'setParam', id: 'obj-0', key: 'found', value: true }, 100);
  admin2.send({ t: 'a:procedure', op: 'start', id: 'TrouverLesCibles' });
  await sleep(150);
  check(admin2.msgs.some((m) => m.t === 'admin:error' && /aucune procédure/.test(m.msg)), 'a:procedure sans procédure : message d’erreur clair');
  check(p1.steps().length === 0 && !p1.msgs.some((m) => ['estate', 'notify'].includes(m.t)), 'aucun message « step » (ni estate / notify) sans domaine');
  p1.close(); admin2.close();
  await sleep(200);
  const stop2 = await api('POST', '/api/rec/stop');
  const raw2 = (await api('GET', `/api/rec/${stop2.json.id}/raw`)).text;
  check(!/"type":"procedures"|"e":"(procedure|step)\./.test(raw2), 'enregistrement : ni en-tête « procedures » ni événement de procédure');
  const an2 = (await api('GET', `/api/rec/${stop2.json.id}/analysis`)).json;
  check(!('procedures' in an2) && !('procedures' in an2.users[0]) && !('procedures' in an2.overall) && an2.users[0].selection.count === 1, 'analyse : aucune clé « procedures », mesures existantes présentes');
  const csv2 = (await api('GET', `/api/rec/${stop2.json.id}/analysis.csv`)).text.split('\r\n')[0];
  check(csv2.endsWith('first_selection_after_join_s,errors') && !/proc_|actor_kind/.test(csv2), 'joueurs.csv : colonnes d’avant, sans colonne de procédure');
} catch (err) {
  check(false, `exception : ${err.stack || err}`, server?.output?.().slice(-1500));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* nettoyage facultatif */ }
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
