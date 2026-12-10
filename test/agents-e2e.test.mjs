// Test de BOUT EN BOUT des agents (phase 4) : un vrai serveur éphémère (DOMAIN=domains/monde-initial.xrm.json, ports aléatoires, dossier de données
// temporaire), un agent ajouté par l'administration, un joueur humain simulé par WebSocket qui exécute la même procédure « TrouverLesCibles » :
// les deux exécutions sont DISTINCTES dans l'analyse, `actor.kind` est correct ; messages request / inform (dont hostiles et usurpation) ;
// zone navigable ; scène avec agents + graine (reproductibilité entre deux serveurs) ; puis, SANS agent, rien ne change.
// Usage : node test/agents-e2e.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 29000 + Math.floor(Math.random() * 2500), HTTPS = HTTP + 3000;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-agents-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

let server = null;
async function startServer({ data, domain, scene }) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data };
  delete env.DOMAIN; delete env.DOMAIN_SCENE;
  if (domain) env.DOMAIN = domain;
  if (scene) env.DOMAIN_SCENE = scene;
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
  constructor(role, name, hello = {}) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test', ...hello })); else resolve(); });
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
  steps() { return this.of('step'); }
  close() { this.ws.close(); }
}
const api = async (method, p, body, headers = {}) => {
  const r = await fetch(`${BASE}${p}`, { method, headers: { 'x-requested-with': 'xr-monitor', ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? J(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* pas du JSON */ }
  return { status: r.status, json, text };
};
const waitFor = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
const rawOf = async (id) => (await api('GET', `/api/rec/${id}/raw`)).text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
const stateOf = async () => (await api('GET', '/api/state')).json;

try {
  /* ============================================================================================ monde-initial + agent ajouté par l'admin */
  section('1. DOMAIN=monde-initial : l’agent « Chercheur » est déclaré, aucun agent n’existe tant qu’on n’en ajoute pas');
  const data1 = path.join(TMP, 'data1');
  await startServer({ data: data1, domain: 'domains/monde-initial.xrm.json' });
  const st0 = await stateOf();
  check(!('agents' in st0) && !st0.users.length, '/api/state : pas de clé « agents » (rien n’a changé pour le monitoring)', J(Object.keys(st0)));
  check(!/Agents :/.test(server.output()), 'le journal ne parle pas d’agents (aucun agent démarré)');
  const admin = new Client('admin', 'Admin'); await admin.ready;
  const monitor = new Client('monitor', 'Monitor'); await monitor.ready;
  await sleep(150);
  const init = admin.of('admin:init')[0];
  check(init.agents?.classes?.length === 1 && init.agents.classes[0].id === 'Chercheur' && init.agents.classes[0].languages[0] === 'fipa-acl' && init.agents.agents.length === 0 && init.agents.declared.length === 0, 'admin:init : la classe d’agent « Chercheur » est proposée à l’administration', J(init.agents));
  const rs = await api('POST', '/api/rec/start', { name: 'Humain contre agent' });
  check(rs.json.ok, 'enregistrement démarré');
  const alice = new Client('player', 'Alice'); await alice.ready;
  const mallory = new Client('player', 'Mallory', { actorKind: 'agent', agent: true, kind: 'agent', id: 'ag-boss', roles: ['Admin'] }); await mallory.ready;
  await alice.barrier(); await mallory.barrier();
  const sMall = (await stateOf()).users.find((u) => u.id === mallory.welcome.id);
  check(sMall && !sMall.agent && !('agentId' in sMall) && mallory.welcome.id.startsWith('u') && mallory.welcome.id !== 'ag-boss', 'un client qui se déclare « agent » dans son hello reste un humain (le genre « agent » n’est attribué que par le serveur)', J(sMall));

  section('2. L’administration fait entrer un agent : joueur virtuel, visible, compté');
  admin.send({ t: 'a:agent', op: 'add', class: 'Chercheur', name: 'Robbie' });
  const join = await waitFor(() => alice.of('join').find((m) => m.user.agent));
  check(join && join.user.name === 'Robbie' && join.user.agent === true && /^ag-/.test(join.user.id) && /^#[0-9a-f]{6}$/.test(join.user.color) && join.user.device === 'agent', 'les joueurs reçoivent « join » avec user.agent = true (avatar, indicateur), nom, couleur', J(join));
  const AG = join.user.id;
  const bob = new Client('player', 'Bob'); await bob.ready;
  const bu = bob.welcome.users.find((u) => u.id === AG);
  check(bu?.agent === true && bu.name === 'Robbie', 'un joueur qui arrive voit l’agent dans « welcome.users » (avec l’indicateur)', J(bob.welcome.users));
  bob.close();
  const ag = await waitFor(async () => { const s = await stateOf(); return s.agents?.agents?.[0] && s.users.length === 3 ? s : null; });   // Bob vient de partir : on attend que le serveur l’ait retiré
  const me = ag?.users.find((u) => u.id === AG);
  check(ag && ag.agents.agents[0].name === 'Robbie' && ag.agents.agents[0].class === 'Chercheur' && me?.agent === true && me.agentId && me.ip === 'agent' && ag.users.length === 3, 'monitoring : /api/state.agents, et l’agent est un participant (genre « agent ») parmi les 3 clients', J(ag?.agents));
  const adminAgents = await waitFor(() => admin.of('admin:agents').at(-1));
  check(adminAgents?.agents?.length === 1 && adminAgents.classes.length === 1, 'admin:agents : la liste est rafraîchie pour l’administration', J(adminAgents));
  const pose = await waitFor(async () => (await stateOf()).users.find((u) => u.id === AG)?.head);
  check(pose && pose[1] === 1.6 && Math.hypot(pose[0], pose[2]) <= 18, 'sa tête est positionnée dans la zone navigable (poses émises par le serveur, même format qu’un humain)', J(pose));
  check(server.output().includes('(agent) entre dans le monde') && !/\[error\]/.test(server.output()) && (await stateOf()).stats.errors === 0, 'le journal annonce l’arrivée de l’agent, sans erreur serveur');
  await waitFor(() => alice.of('poses').some((m) => m.u[AG]));
  const poses = alice.of('poses').filter((m) => m.u[AG]);
  check(poses.length >= 1 && poses[0].u[AG].h.length === 7 && Array.isArray(poses[0].u[AG].c), 'les autres joueurs reçoivent ses poses dans « poses » (comme pour un humain)', J(poses[0]));

  section('3. La même procédure, un humain et un agent : deux exécutions distinctes');
  const st = await api('POST', '/api/proc/start', { procedure: 'TrouverLesCibles' });
  check(st.status === 200 && st.json.runs.length === 3, 'démarrage : une exécution par participant (Alice, Mallory, l’agent)', J(st.json));
  await alice.barrier();
  const t0 = Date.now();
  const act = async (who, msg, wait = 0) => { who.send(msg); await who.barrier(); if (wait) await sleep(wait); };
  await sleep(300);
  await act(alice, { t: 'select', id: 'obj-0' }, 300);
  await act(alice, { t: 'setParam', id: 'obj-0', key: 'found', value: true }, 300);
  await act(alice, { t: 'setParam', id: 'obj-0', key: 'tag', value: 'target' });
  check(alice.steps().at(-1).status === 'end' && alice.steps().at(-1).result === 'success', 'Alice (humaine) termine : succès');
  const done = await waitFor(async () => { const o = (await api('GET', '/api/proc')).json; return o.recent.find((r) => r.actors.some((a) => a.id === AG)) ? o : null; }, 60000);
  const agentRun = done?.recent.find((r) => r.actors.some((a) => a.id === AG));
  check(agentRun?.status === 'success' && agentRun.actors[0].kind === 'agent' && agentRun.actors[0].name === 'Robbie', 'l’agent termine la procédure : succès, acteur de genre « agent »', J(done?.recent));
  const hist = Date.now() - t0;
  const aliceRun = done.recent.find((r) => r.actors.some((a) => a.id === alice.welcome.id));
  check(aliceRun && aliceRun.id !== agentRun.id && aliceRun.actors[0].kind === 'human', 'deux exécutions distinctes (identifiants différents), acteurs de genres différents', J([aliceRun?.id, agentRun?.id]));
  const ao = (await stateOf());
  const held = ao.objects.filter((o) => o.sel === AG).map((o) => o.id);
  check(held.length === 1, 'l’agent tient un objet (comme un joueur qui a sélectionné)', J(held));
  const sel = alice.of('sel').filter((m) => m.by === AG);
  check(sel.length >= 1 && sel[0].id === held[0], 'les joueurs ont reçu « sel » de l’agent (le protocole est le même)', J(sel));
  const hasSel = monitor.of('state').some((s) => s.users.some((u) => u.id === AG && u.sel.length));
  check(hasSel, 'le monitoring voit la sélection de l’agent');

  section('4. Messages request / inform : réponses de l’agent, refus, usurpation');
  const say = async (who, content, performative = 'request', to = AG, extra = {}) => { who.send({ t: 'agent', performative, to, content, ...extra }); await who.barrier(); };
  const lastFrom = (who) => who.of('agent').at(-1);
  await say(alice, { action: 'tell', what: 'position' });
  const rp = await waitFor(() => lastFrom(alice));
  check(rp?.from?.kind === 'agent' && rp.from.id === AG && rp.performative === 'inform' && rp.content.state === 'at' && Number.isFinite(rp.content.x) && rp.to === alice.welcome.id, 'tell position : l’agent répond à Alice (inform, signé { kind: "agent" })', J(rp));
  await say(alice, { action: 'tell', what: 'state' }, 'request', AG, { re: 'q7' });
  const rs2 = await waitFor(() => alice.of('agent').find((m) => m.re === 'q7'));
  check(rs2 && rs2.content.mode === 'procedure', 'tell state : le mode d’activité ; l’identifiant de conversation (re) est repris', J(rs2));
  // usurpation : Mallory se dit agent et se dit expéditeur « ag-boss » ; l'agent répond à Mallory (l'expéditeur réel)
  await say(mallory, { action: 'tell', what: 'position' }, 'request', AG, { from: { kind: 'agent', id: 'ag-boss' }, kind: 'agent', sender: AG });
  const rm = await waitFor(() => lastFrom(mallory));
  check(rm?.to === mallory.welcome.id && rm.from.id === AG && alice.of('agent').length === 2, 'usurpation (from / kind dans le message) : sans effet, la réponse va à l’expéditeur RÉEL (Mallory), pas à « ag-boss »', J(rm));
  // un client ne peut pas agir PAR l'agent
  const before = (await stateOf()).objects.filter((o) => o.sel === AG).length;
  mallory.send({ t: 'select', id: 'obj-5', by: AG, uid: AG }); mallory.send({ t: 'setParam', id: 'obj-0', key: 'tag', value: 'decoy', uid: AG, actor: { kind: 'agent', id: AG } });
  await mallory.barrier();
  check((await stateOf()).objects.filter((o) => o.sel === AG).length === before && (await stateOf()).objects.find((o) => o.id === 'obj-5').sel === mallory.welcome.id, 'un client ne peut pas sélectionner / régler « au nom » de l’agent : l’acteur est celui de la connexion');
  // refus : performatives, contenus
  const refusals = [
    ['propose', { action: 'tell' }, 'unknown-performative'], ['cfp', { action: 'tell' }, 'unknown-performative'], ['subscribe', {}, 'unknown-performative'],
    ['request', { action: 'rm-rf' }, 'unknown-action'], ['request', { action: 'select' }, 'invalid-content'], ['request', 'tell', 'invalid-content'],
    ['request', { a: { b: { c: { d: { action: 'tell' } } } } }, 'content-too-deep'], ['request', Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i])), 'content-too-large'],
    ['inform', { state: 'x'.repeat(2000) }, 'invalid-content'], ['inform', { state: 'ok', admin: true }, 'invalid-content'],
  ];
  const nErr = alice.of('agentError').length;
  await sleep(6000);   // le débit (6 en rafale, +1/s) se refait
  for (const [i, [p, c]] of refusals.entries()) { alice.send({ t: 'agent', performative: p, to: AG, content: c }); if (i === 4) { await alice.barrier(); await sleep(5200); } }
  await alice.barrier();
  const errs = alice.of('agentError').slice(nErr);
  const rsn = errs.map((e) => e.reason);
  check(errs.length >= 8 && refusals.slice(0, 5).every(([, , why], i) => rsn.includes(why)) && rsn.includes('content-too-deep') && rsn.includes('content-too-large'), 'messages hostiles : performative inconnue, action inconnue, contenu absent / trop profond / trop gros / clé inconnue → agentError précis', J(rsn));
  check(!alice.of('agent').some((m) => m.content?.state === 'x'), 'aucun message hostile n’est arrivé jusqu’à l’agent');
  await sleep(2500);
  alice.send({ t: 'agent', performative: 'request', to: 'ag-fantome', content: { action: 'tell' } }); await alice.barrier();
  check(alice.of('agentError').at(-1).reason === 'unknown-agent', 'destinataire inconnu : unknown-agent');
  // débit
  const nE = alice.of('agentError').length;
  for (let i = 0; i < 25; i++) alice.send({ t: 'agent', performative: 'request', to: AG, content: { action: 'tell', what: 'position' } });
  await alice.barrier();
  check(alice.of('agentError').slice(nE).filter((e) => e.reason === 'rate-limit').length >= 10, 'débit limité : au-delà de la rafale, « rate-limit »', J(alice.of('agentError').slice(nE).map((e) => e.reason).slice(0, 5)));
  await sleep(1200);
  // zone et perception
  await sleep(6500);   // laisse le débit se refaire
  await say(alice, { action: 'moveTo', x: 500, z: 0 });
  const zr = await waitFor(() => alice.of('agent').filter((m) => m.content.reason === 'out-of-zone').at(-1));
  check(zr?.content.state === 'refused' && zr.performative === 'inform', 'moveTo hors de la zone navigable : refusé (refused / out-of-zone)', J(zr));
  await sleep(1100);
  await say(alice, { action: 'select', entity: 'obj-99' });
  const nr = await waitFor(() => alice.of('agent').filter((m) => m.content.reason === 'unknown-entity').at(-1));
  check(!!nr, 'select d’un objet inexistant : refusé (unknown-entity)', J(alice.of('agent').at(-1)));
  await sleep(1100);
  await say(alice, { action: 'moveTo', x: 2, z: 2 });
  const ar = await waitFor(() => alice.of('agent').filter((m) => m.content.state === 'arrived').at(-1), 30000);
  check(!!ar, 'moveTo { x, z } dans la zone : l’agent y va et répond « arrived »', J(alice.of('agent').at(-1)));
  const pos = (await stateOf()).users.find((u) => u.id === AG).head;
  check(Math.hypot(pos[0] - 2, pos[2] - 2) < 0.3, 'sa pose est arrivée à destination', J(pos));
  // zone réduite par l'admin : l'agent ne sort jamais de la zone
  admin.send({ t: 'a:settings', settings: { floorRadius: 6 } });
  await sleep(1200);
  const inZone = async () => { const h = (await stateOf()).users.find((u) => u.id === AG).head; return Math.hypot(h[0], h[2]) <= 6.05; };
  check(await inZone(), 'zone réduite à 6 m : l’agent y reste (ou y est ramené)');
  admin.send({ t: 'a:settings', settings: { floorRadius: 18 } });

  section('5. Administration : pause, reprise, retrait ; enregistrement et analyse');
  admin.send({ t: 'a:agent', op: 'pause', id: AG });
  const paused = await waitFor(async () => (await stateOf()).agents?.agents?.[0]?.state === 'paused');
  check(paused, 'pause : l’agent est « paused » dans le monitoring');
  admin.send({ t: 'a:agent', op: 'resume', id: AG });
  check(await waitFor(async () => (await stateOf()).agents?.agents?.[0]?.state !== 'paused'), 'reprise');
  admin.send({ t: 'a:agent', op: 'add', class: 'Inconnue' }); admin.send({ t: 'a:agent', op: 'boum' }); admin.send({ t: 'a:agent', op: 'remove', id: 'ag-nope' });
  admin.send({ t: 'a:agent', op: 'add', class: 'Chercheur', role: 'Admin' });
  await sleep(250);
  check(admin.of('admin:error').length === 4 && /réservé aux humains/.test(admin.of('admin:error').at(-1).msg), 'ajouts / opérations invalides : 4 admin:error, dont « rôle réservé aux humains »', J(admin.of('admin:error').map((m) => m.msg)));
  const stop = await api('POST', '/api/rec/stop');
  check(stop.json.ok, 'enregistrement arrêté');
  const id = stop.json.id;
  const raw = await rawOf(id);
  const ofAgent = raw.filter((r) => r.uid === AG);
  check(ofAgent.length > 5 && ofAgent.every((r) => r.actorKind === 'agent') && raw.filter((r) => r.uid === alice.welcome.id).every((r) => !('actorKind' in r)), 'enregistrement : tous les événements de l’agent portent actorKind: "agent" ; ceux des humains, rien de plus', J([...new Set(ofAgent.map((r) => r.e))]));
  check(['join', 'pose', 'select', 'hover', 'param'].every((k) => ofAgent.some((r) => r.e === k)), 'poses, sélections, survols et réglages de l’agent : mêmes événements que pour un humain', J([...new Set(ofAgent.map((r) => r.e))]));
  check(raw.some((r) => r.e === 'agent.msg' && r.to === AG && r.performative === 'request') && raw.some((r) => r.e === 'agent.msg' && r.from === AG && r.performative === 'inform'), 'messages d’agent journalisés (agent.msg : demandes reçues, réponses)');
  const steps = raw.filter((r) => r.e === 'step.end' && r.actor.id === AG);
  check(steps.map((r) => r.step).join() === 'Chercher,Evaluer,Etiqueter' && steps.every((r) => r.actor.kind === 'agent' && r.pre.ok && r.post.ok), 'step.end de l’agent : 3 étapes, actor.kind = "agent", pré / post vraies', J(steps.map((r) => [r.step, r.actor.kind])));
  const an = (await api('GET', `/api/rec/${id}/analysis`)).json;
  const P = an.procedures;
  const runA = P.runs.find((r) => r.actors.some((a) => a.id === AG)), runH = P.runs.find((r) => r.actors.some((a) => a.id === alice.welcome.id));
  check(runA && runH && runA.runId !== runH.runId && runA.success && runH.success && runA.actors[0].kind === 'agent' && runH.actors[0].kind === 'human' && J(runA.order) === J(runH.order), 'analyse : DEUX exécutions distinctes, réussies, actor.kind correct, même ordre d’étapes', J([runA?.runId, runH?.runId]));
  check(P.procedures[0].byKind.agent.runs === 1 && P.procedures[0].byKind.human.runs >= 1 && P.procedures[0].byKind.agent.success === 1, 'analyse par genre : humains et agents comparés sur la même procédure', J(P.procedures[0].byKind));
  check(an.agents?.count === 1 && an.agents.ids[0] === AG && an.agents.byKind.agent.users === 1 && an.agents.byKind.human.users >= 2 && an.agents.comparison[0].procedure === 'TrouverLesCibles' && an.agents.comparison[0].agent.walkedM.n === 1 && an.agents.comparison[0].human.walkedM.n >= 1, 'analysis.agents : effectifs par genre et comparaison par procédure (réussite, durée, détours, marche)', J(an.agents));
  const uAg = an.users.find((u) => u.id === AG);
  check(uAg.kind === 'agent' && uAg.name === 'Robbie' && uAg.poseSamples > 3 && uAg.distance.walkedM > 0.5 && uAg.selection.count >= 1 && !('kind' in an.users.find((u) => u.id === alice.welcome.id)), 'analyse par joueur : l’agent a des poses, une distance, des sélections, kind = "agent" (les humains n’ont pas ce champ)', J(uAg));
  const csv = (await api('GET', `/api/rec/${id}/analysis.csv`)).text.split('\r\n');
  check(csv[0].endsWith('first_selection_after_join_s,errors,actor_kind,proc_runs,proc_success,proc_failed,proc_total_s,proc_detours,proc_blocked') && csv.some((l) => l.startsWith(`${AG},Robbie`) && l.includes(',agent,')), 'joueurs.csv : mêmes colonnes qu’avant ; l’agent y est avec actor_kind = agent', csv[0]);
  check((await api('GET', `/api/rec/${id}/procedures.csv`)).text.includes(',agent,') && (await api('GET', `/api/rec/${id}/steps.csv`)).text.includes(`,agent,${AG},Robbie`), 'procedures.csv et steps.csv : genre d’acteur « agent »');
  admin.send({ t: 'a:agent', op: 'remove', id: AG });
  const left = await waitFor(() => alice.of('leave').find((m) => m.id === AG));
  check(left && !(await stateOf()).users.some((u) => u.id === AG) && !('agents' in (await stateOf())) && (await stateOf()).objects.every((o) => o.sel !== AG), 'retrait : « leave » diffusé, plus d’agent dans l’état, ce qu’il tenait est libéré');
  mallory.close(); alice.close(); admin.close(); monitor.close();
  await stopServer();

  /* ============================================================================================ scène avec agents + graine */
  section('6. Scène avec agents et graine : démarrage automatique, reproductibilité entre deux serveurs');
  const model = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8'));
  const scene0 = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), 'utf8'));
  const dir = path.join(TMP, 'dom'); mkdirSync(dir);
  writeFileSync(path.join(dir, 'm.xrm.json'), J(model));
  const run = async (seed, tag) => {
    const sc = { ...scene0, seed, agents: [{ id: 'chercheur1', class: 'Chercheur', name: 'Alpha', autoStart: true }, { id: 'dormeur', class: 'Chercheur', name: 'Dormeur', autoStart: false }] };
    writeFileSync(path.join(dir, `m-${tag}.xrs.json`), J(sc));
    await startServer({ data: path.join(TMP, `data-${tag}`), domain: path.join(dir, 'm.xrm.json'), scene: path.join(dir, `m-${tag}.xrs.json`) });
    const adm = new Client('admin', 'Admin'); await adm.ready;
    await api('POST', '/api/rec/start', { name: `graine ${seed}` });
    await sleep(200);
    const s0 = await stateOf();
    const started = s0.agents?.agents?.length === 1 && s0.agents.agents[0].name === 'Alpha' && s0.agents.agents[0].id === 'ag-chercheur1';
    const startInfo = { started, noError: !/\[error\]/.test(server.output()) && s0.stats.errors === 0, log: /Agents : classe\(s\) Chercheur ; 1 agent\(s\) démarré\(s\)/.test(server.output()), seed: s0.agents?.agents?.[0]?.seed };
    const decl = adm.of('admin:init')[0].agents.declared;
    await api('POST', '/api/proc/start', { procedure: 'TrouverLesCibles' });
    const fin = await waitFor(async () => { const o = (await api('GET', '/api/proc')).json; return o.recent.find((r) => r.status === 'success') ?? null; }, 60000);
    const stop2 = await api('POST', '/api/rec/stop');
    const raw2 = await rawOf(stop2.json.id);
    const seq = raw2.filter((r) => r.uid === 'ag-chercheur1' && ['select', 'param', 'deselect'].includes(r.e)).map((r) => `${r.e}:${r.obj}:${r.key ?? ''}:${r.value ?? ''}`);
    const start = raw2.find((r) => r.e === 'pose' && r.uid === 'ag-chercheur1')?.p;
    adm.send({ t: 'a:agent', op: 'start', id: 'dormeur' });
    const dorm = await waitFor(async () => (await stateOf()).agents?.agents?.some((a) => a.id === 'ag-dormeur'));
    adm.send({ t: 'a:agent', op: 'start', id: 'dormeur' }); await sleep(150);
    const dupErr = adm.of('admin:error').length;
    adm.close();
    await stopServer();
    return { fin, seq, start, startInfo, decl, dorm: !!dorm, dupErr };
  };
  const r1 = await run(5, 'a'), r2 = await run(5, 'b'), r3 = await run(31337, 'c');
  check(r1.startInfo.started && r1.startInfo.noError && r1.startInfo.log && r1.decl.length === 2 && r1.decl[1].autoStart === false && r1.decl[1].running === false, 'la scène instancie l’agent « chercheur1 » (autoStart) ; « dormeur » (autoStart: false) attend', J([r1.startInfo, r1.decl]));
  check(r1.dorm && r1.dupErr === 1, 'a:agent start démarre l’agent déclaré ; le démarrer deux fois est refusé (already-here)');
  check(r1.fin && r2.fin && r1.seq.length >= 3, 'dans chaque serveur, l’agent termine la procédure seul', J([r1.seq, r1.fin?.status]));
  check(J(r1.seq) === J(r2.seq) && J(r1.start) === J(r2.start), 'deux serveurs, même scène, même graine : MÊME position de départ et MÊME suite d’actions', J([r1.seq, r2.seq]));
  check(J(r1.seq) !== J(r3.seq) || J(r1.start) !== J(r3.start), 'une autre graine donne un autre départ ou d’autres choix', J([r1.start, r3.start, r3.seq]));

  /* ============================================================================================ sans agent */
  section('7. Sans agent : strictement comme avant');
  const data3 = path.join(TMP, 'data3');
  await startServer({ data: data3, domain: null });
  const s3 = await stateOf();
  check(!('agents' in s3), 'sans domaine : /api/state sans « agents »');
  const p3 = new Client('player', 'Zoé'); await p3.ready;
  p3.send({ t: 'agent', performative: 'request', to: 'ag-x', content: { action: 'tell' } }); await p3.barrier();
  check(p3.of('agentError').at(-1)?.reason === 'no-agents', 'message à un agent sans moteur d’agents : « no-agents » (aucune exception)');
  check(!p3.welcome.users.some((u) => u.agent) && !JSON.stringify(p3.welcome).includes('"agent"'), 'welcome sans trace d’agent');
  const a3 = new Client('admin', 'Admin'); await a3.ready; a3.send({ t: 'a:agent', op: 'add', class: 'X' }); await sleep(150);
  check(a3.of('admin:error')[0]?.msg === 'aucun agent dans le domaine chargé' && !('agents' in a3.of('admin:init')[0]), 'administration : pas de panneau d’agents (admin:init sans « agents »), a:agent refusé');
  p3.close(); a3.close();
  await stopServer();
  await startServer({ data: path.join(TMP, 'data4'), domain: 'domains/monde-initial.xrm.json' });
  const s4 = await stateOf();
  check(!('agents' in s4) && !/Agents :/.test(server.output()) && !/Procédures : .*agent/i.test(server.output()), 'monde-initial sans agent démarré : aucun moteur actif visible (pas d’« agents » dans l’état, pas de journal d’agents)');
  await api('POST', '/api/rec/start', { name: 'sans agent' });
  const z = new Client('player', 'Zoé'); await z.ready;
  z.send({ t: 'select', id: 'obj-0' }); z.send({ t: 'setParam', id: 'obj-0', key: 'found', value: true }); await z.barrier();
  await sleep(300);
  const recId = (await api('POST', '/api/rec/stop')).json.id;
  const rawN = await rawOf(recId);
  check(rawN.some((r) => r.e === 'select') && !rawN.some((r) => 'actorKind' in r || r.e === 'agent.msg' || r.e === 'agent.state') && !JSON.stringify(z.msgs.map(({ actions, ...m }) => m)).includes('"agent"') && !(await api('GET', `/api/rec/${recId}/analysis`)).json.agents, 'sans agent : l’enregistrement n’a ni actorKind ni événement d’agent, l’analyse n’a pas de bloc « agents », les messages n’ont aucune trace d’agent');
  z.close();
} catch (err) {
  failures++; total++;
  console.log(` FAIL  exception : ${err?.stack ?? err}`);
  if (server) console.log(`--- sortie du serveur ---\n${server.output().slice(-1500)}`);
} finally {
  await stopServer();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${total - failures}/${total} vérifications réussies, ${failures} ÉCHEC(S)` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
