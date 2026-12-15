// Test de BOUT EN BOUT de l’appareil de l’utilisateur-système (lot A) : un vrai serveur éphémère (DOMAIN=domains/monde-initial.xrm.json, ports aléatoires, dossier de
// données temporaire), des clients simulés par WebSocket — ordinateur, smartphone, casque (page 2D → vr → page 2D), ordinateur qui passe en VR, client ANCIEN sans
// `system`, client menteur, client hostile, agent — puis l’enregistrement et l’analyse : bonnes classes, bons temps par mode, `byDevice`, colonnes CSV conditionnelles,
// messages diffusés inchangés, aucun privilège accordé, rien d’interdit enregistré, anciens enregistrements inchangés.
// Usage : node test/system-e2e.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { analyze, parseRecording, usersCsv } from '../server/analysis.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 31000 + Math.floor(Math.random() * 2500), HTTPS = HTTP + 3000;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-system-'));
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
  /** @param {object} hello champs du hello (le champ `system` est mis tel quel ; `raw` : chaîne JSON envoyée telle quelle à la place) */
  constructor(role, name, hello = {}, raw = null) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(raw ?? J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'Mozilla/5.0 test', ...hello })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
    this.x = 0; this.z = 0;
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
  pose(x, z) { this.x = x; this.z = z; this.send({ t: 'pose', h: [x, 1.6, z, 0, 0, 0, 1], c: [] }); }
  /** Marche vers +x à ~2 m/s pendant `sec` secondes (une pose tous les 220 ms : l’enregistreur échantillonne à 5 Hz). */
  async walk(sec) { const n = Math.round((sec * 1000) / 220); for (let i = 0; i < n; i++) { this.pose(this.x + 0.44, this.z); await sleep(220); } }
  teleport(x, z) { this.send({ t: 'log', level: 'info', cat: 'locomotion', msg: 'Téléportation', data: J({ x, z, via: 'controller' }) }); this.pose(x, z); }
  close() { this.ws.close(); }
}
const api = async (method, p, body) => {
  const r = await fetch(`${BASE}${p}`, { method, headers: { 'x-requested-with': 'xr-monitor', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? J(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* pas du JSON */ }
  return { status: r.status, json, text };
};
const waitFor = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } return null; };
const stateOf = async () => (await api('GET', '/api/state')).json;
const userOf = async (c) => (await stateOf()).users.find((u) => u.id === c.welcome.id);
const rawOf = async (id) => (await api('GET', `/api/rec/${id}/raw`)).text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

const SYS = {
  computer: { kind: 'computer', caps: ['pointer:mouse', 'locomotion:keyboard', 'display:2d', 'text-input', 'audio'] },
  phone: { kind: 'smartphone', caps: ['pointer:touch', 'locomotion:touch-joystick', 'display:2d', 'text-input', 'audio'] },
  headset: { kind: 'xr-headset', caps: ['pointer:ray6dof', 'hands:controllers', 'display:2d', 'text-input', 'haptics', 'audio'] },
  headsetVr: { kind: 'xr-headset', caps: ['pointer:ray6dof', 'locomotion:teleport', 'locomotion:joystick', 'hands:controllers', 'display:stereo', 'haptics', 'audio'] },
};

try {
  section('1. Serveur avec domaine (procédures) ; un enregistrement ; des clients de toutes sortes');
  await startServer({ data: path.join(TMP, 'data1'), domain: 'domains/monde-initial.xrm.json' });
  const admin = new Client('admin', 'Admin'); await admin.ready;
  const monitor = new Client('monitor', 'Monitor'); await monitor.ready;
  const rs = await api('POST', '/api/rec/start', { name: 'Appareils' });
  check(rs.json.ok, 'enregistrement démarré');
  const REC = rs.json.id;

  const alice = new Client('player', 'Alice', { ua: 'Mozilla/5.0 (Windows NT 10.0) test-ua-secret-ordinateur', system: SYS.computer }); await alice.ready;
  const bob = new Client('player', 'Bob', { ua: 'Mozilla/5.0 (iPhone) test-ua-secret-telephone', system: SYS.phone }); await bob.ready;
  const carol = new Client('player', 'Carol', { ua: 'OculusBrowser/35 Quest 3 test-ua-secret-casque', system: { ...SYS.headset, model: 'Quest 3', ua: 'OculusBrowser Quest 3', serial: 'SN-123' } }); await carol.ready;
  const dave = new Client('player', 'Dave', { ua: 'Mozilla/5.0 test-ua-ancien' }); await dave.ready;           // client ANCIEN : aucun champ system
  const eve = new Client('player', 'Eve', { system: SYS.computer }); await eve.ready;
  // client qui ment : se dit casque, avec toutes les capacités, un faux rôle et des clés piégées
  const mallory = new Client('player', 'Mallory', {}, '{"t":"hello","name":"Mallory","device":"desktop","token":"tok-Mallory","ua":"x","system":{"kind":"xr-headset","caps":["pointer:ray6dof","hands:tracking","haptics","admin","root","text-input","audio"],"isAdmin":true,"canEdit":true,"roles":["Editeur","Admin"],"__proto__":{"kind":"computer","canEdit":true},"model":"Quest 3"},"canEdit":true,"roles":["Editeur"]}');
  await mallory.ready;
  const trudy = new Client('player', 'Trudy', { system: { kind: 'x'.repeat(20000), caps: Array.from({ length: 2000 }, (_, i) => (i % 2 ? 'audio' : `zzz${i}`)) } }); await trudy.ready;
  const uma = new Client('player', 'Uma', { system: 'computer' }); await uma.ready;                              // pas un objet
  const clients = [alice, bob, carol, dave, eve, mallory, trudy, uma];
  for (const c of clients) await c.barrier();

  section('2. Le serveur normalise et mémorise ; les messages diffusés ne changent PAS');
  const st = await stateOf();
  const su = (c) => st.users.find((u) => u.id === c.welcome.id);
  check(J(su(alice).system) === J({ kind: 'computer', mode: 'desktop', caps: ['pointer:mouse', 'locomotion:keyboard', 'display:2d', 'text-input', 'audio'], declared: true }), 'Alice : { computer, desktop, caps, declared } (monitoring)', J(su(alice).system));
  check(su(bob).system.kind === 'smartphone' && su(carol).system.kind === 'xr-headset' && su(carol).system.mode === 'desktop', 'Bob smartphone ; Carol casque en page 2D (mode desktop, classe xr-headset)');
  check(!('system' in su(dave)) && su(dave).device === 'desktop', 'Dave (client ancien) : aucun champ system dans le monitoring, device inchangé', J(su(dave)));
  check(J(Object.keys(su(carol).system).sort()) === J(['caps', 'declared', 'kind', 'mode']) && !J(su(carol).system).includes('Quest') && !J(su(carol).system).includes('SN-123'), 'Carol : ni modèle ni numéro de série ni agent complet dans system (seulement kind, mode, caps, declared)', J(su(carol).system));
  check(su(mallory).system.kind === 'xr-headset' && J(su(mallory).system.caps) === J(['pointer:ray6dof', 'hands:tracking', 'text-input', 'haptics', 'audio']), 'Mallory : capacités filtrées sur la liste blanche (« admin », « root » écartées, ordre canonique)', J(su(mallory).system));
  check(su(trudy).system.kind === 'other' && J(su(trudy).system.caps) === J(['audio']) && st.users.length === clients.length, 'Trudy (kind de 20 Ko, 2 000 capacités ; le serveur limite déjà un message à 64 Ko) : other, caps bornées, serveur vivant', J(su(trudy).system));
  check(!('system' in su(uma)), 'Uma (system = chaîne, pas un objet) : traitée comme un client sans déclaration');
  check(su(alice).ua.startsWith('Mozilla') && !J(st.users.map((u) => u.system)).includes('Mozilla'), 'le monitoring garde l’ua comme avant, mais system n’en contient rien');
  // messages diffusés : exactement comme avant
  const joinMsg = alice.of('join').find((m) => m.user.id === carol.welcome.id);
  check(J(Object.keys(joinMsg.user).sort()) === J(['color', 'device', 'id', 'name']) && !J(alice.msgs).includes('xr-headset') && !J(alice.msgs).includes('smartphone'), '« join » diffusé : { id, name, color, device } seulement ; aucune classe d’appareil chez les autres joueurs', J(joinMsg));
  check(!('system' in carol.welcome) && carol.welcome.users.every((u) => !('system' in u)), '« welcome » : sans system, ni pour moi ni pour les autres', J(Object.keys(carol.welcome)));

  section('3. Aucun privilège : un client qui se dit casque (et éditeur, admin…) ne gagne rien');
  check(mallory.welcome.canEdit === false && alice.welcome.canEdit === false && J(mallory.welcome.roles) === J(alice.welcome.roles), 'Mallory : même rôles et même droit d’édition qu’Alice (ni canEdit, ni rôle de son hello)', J([mallory.welcome.roles, mallory.welcome.canEdit]));
  for (const c of [alice, mallory, carol]) c.send({ t: 'addObject', shape: 'cube', p: [1, 1, 1] });
  await Promise.all([alice.barrier(), mallory.barrier(), carol.barrier()]);
  check([alice, mallory, carol].every((c) => c.of('deny').some((m) => m.reason === 'not-editor')), 'ajout d’objet refusé (not-editor) pareil pour l’ordinateur, le casque déclaré et le menteur');
  mallory.send({ t: 'mode', mode: 'vr', system: { kind: 'computer', caps: ['pointer:mouse'] } }); await mallory.barrier();
  const sm = await userOf(mallory);
  check(sm.mode === 'vr' && sm.xr === true && sm.system.kind === 'computer' && sm.system.mode === 'vr' && mallory.welcome.canEdit === false, 'Mallory change de déclaration : la dernière est retenue (pour l’analyse) ; ses droits n’ont pas bougé', J(sm.system));
  mallory.send({ t: 'mode', mode: 'desktop', system: { kind: 'xr-headset', caps: [] } }); await mallory.barrier();
  mallory.send({ t: 'addObject', shape: 'cube', p: [1, 1, 1] }); await mallory.barrier();
  check(mallory.of('deny').filter((m) => m.reason === 'not-editor').length === 2 && (await stateOf()).objects.length === st.objects.length, 'toujours refusé après chaque déclaration ; la scène n’a pas changé');
  const toMe = mallory.of('user').filter((m) => m.user.id === mallory.welcome.id);
  const toOthers = alice.of('user').filter((m) => m.user.id === mallory.welcome.id);
  check(toOthers.length >= 2 && toOthers.every((m) => J(Object.keys(m.user).sort()) === J(['color', 'device', 'id', 'name'])) && toOthers.at(-1).user.device === 'desktop' && toOthers[0].user.device === 'xr', '« user » diffusé après un changement de mode : mêmes champs qu’avant, device xr / desktop calculé comme avant', J(toOthers.map((m) => m.user)));

  section('4. Scénario enregistré : modes, changement de classe, téléportations, procédure');
  await Promise.all(clients.slice(0, 6).filter((c) => c !== mallory).map((c) => c.walk(1.5)));          // tout le monde marche en page 2D (~1,5 s)
  carol.send({ t: 'mode', mode: 'vr', system: SYS.headsetVr });                                      // Carol entre en VR (reste casque)
  eve.send({ t: 'mode', mode: 'vr', system: SYS.headsetVr });                                        // Eve (ordinateur relié à un casque) : la classe devient xr-headset
  dave.send({ t: 'mode', mode: 'vr' });                                                              // Dave (ancien) : mode seul, sans system
  await Promise.all([carol.barrier(), eve.barrier(), dave.barrier()]);
  const se = await userOf(eve), sd = await userOf(dave), sc = await userOf(carol);
  check(se.system.kind === 'xr-headset' && se.system.mode === 'vr' && sc.system.mode === 'vr' && sc.mode === 'vr' && se.device === 'xr', 'Eve : classe xr-headset en vr (le device historique passe à « xr » comme avant)', J(se.system));
  check(sd.mode === 'vr' && !('system' in sd) && sd.device === 'xr', 'Dave : le mode change, aucun system n’apparaît (comportement d’avant)', J(sd));
  const proc = await api('POST', '/api/proc/start', { procedure: 'TrouverLesCibles' });
  check(proc.status === 200 && proc.json.runs.length === 8, 'procédure démarrée pour les 8 humains', J(proc.json));
  const act = async (c, msg, wait = 250) => { c.send(msg); await c.barrier(); await sleep(wait); };
  await act(alice, { t: 'select', id: 'obj-0' }); await act(alice, { t: 'setParam', id: 'obj-0', key: 'found', value: true }); await act(alice, { t: 'setParam', id: 'obj-0', key: 'tag', value: 'target' });
  await act(carol, { t: 'select', id: 'obj-1' }); await act(carol, { t: 'setParam', id: 'obj-1', key: 'found', value: true }); await act(carol, { t: 'setParam', id: 'obj-1', key: 'tag', value: 'target' });
  await act(bob, { t: 'select', id: 'obj-2' });
  bob.teleport(8, 5); await bob.barrier(); await sleep(300); bob.teleport(-6, 7); await bob.barrier();
  await Promise.all([alice, bob, carol].map((c) => c.walk(1.5)));                                    // Carol marche en VR ; Alice en page 2D ; Bob sur son smartphone
  eve.send({ t: 'mode', mode: 'desktop', system: SYS.computer });                                    // Eve revient à la page 2D : classe computer de nouveau
  carol.send({ t: 'mode', mode: 'desktop', system: SYS.headset });                                   // Carol quitte la VR : reste casque
  dave.send({ t: 'mode', mode: 'desktop' });
  await Promise.all([carol.barrier(), eve.barrier(), dave.barrier()]);
  await sleep(300);
  const se2 = await userOf(eve);
  check(se2.system.kind === 'computer' && se2.system.mode === 'desktop' && se2.device === 'desktop', 'Eve : retour à computer / desktop', J(se2.system));
  // un agent entre (sans appareil) puis tout se termine
  admin.send({ t: 'a:agent', op: 'add', class: 'Chercheur', name: 'Robbie' });
  const AGJ = await waitFor(() => alice.of('join').find((m) => m.user.agent));
  check(!!AGJ && J(Object.keys(AGJ.user).sort()) === J(['agent', 'color', 'device', 'id', 'name']), 'l’agent entre : « join » inchangé (agent: true), sans appareil', J(AGJ));
  const AG = AGJ.user.id;
  await sleep(1200);
  const sag = (await stateOf()).users.find((u) => u.id === AG);
  check(sag && !('system' in sag) && sag.agent === true, 'monitoring : l’agent n’a pas de system', J(sag));
  const stop = await api('POST', '/api/rec/stop');
  check(stop.json.ok, 'enregistrement arrêté');

  section('5. Enregistrement brut : classe et capacités, jamais l’agent utilisateur ni un modèle');
  const raw = await rawOf(REC);
  const text = J(raw);
  const joins = raw.filter((e) => e.e === 'join');
  const jOf = (c) => joins.find((e) => e.uid === c.welcome.id);
  check(jOf(alice).kind === 'computer' && J(jOf(alice).caps) === J(SYS.computer.caps) && jOf(alice).device === 'desktop', 'join d’Alice : kind + caps, device historique conservé', J(jOf(alice)));
  check(jOf(carol).kind === 'xr-headset' && jOf(bob).kind === 'smartphone', 'join de Carol (casque) et de Bob (smartphone)');
  check(!('kind' in jOf(dave)) && !('caps' in jOf(dave)) && !('kind' in jOf(uma)), 'join de Dave (client ancien) et d’Uma (déclaration invalide) : ni kind ni caps');
  check(jOf(trudy).kind === 'other' && J(jOf(trudy).caps) === J(['audio']), 'join de Trudy : other, caps bornées');
  const agentJoin = joins.find((e) => e.uid === AG);
  check(agentJoin && !('kind' in agentJoin) && agentJoin.actorKind === 'agent', 'join de l’agent : pas d’appareil');
  check(!/test-ua-secret|Mozilla|OculusBrowser|Quest|SN-123|"ua"/.test(text), 'AUCUN agent utilisateur, modèle de casque ni numéro de série dans l’enregistrement');
  const modesOf = (c) => raw.filter((e) => e.e === 'mode' && e.uid === c.welcome.id);
  check(modesOf(carol).length === 2 && modesOf(carol)[0].mode === 'vr' && modesOf(carol)[0].kind === 'xr-headset' && modesOf(carol)[1].mode === 'desktop' && modesOf(carol)[1].kind === 'xr-headset', 'mode de Carol : vr puis desktop, chacun avec kind', J(modesOf(carol)));
  check(modesOf(dave).length === 2 && modesOf(dave).every((e) => !('kind' in e) && !('caps' in e)), 'mode de Dave (ancien) : sans kind ni caps (comme avant)', J(modesOf(dave)));
  const sysEv = raw.filter((e) => e.e === 'system');
  check(sysEv.length >= 2 && sysEv.filter((e) => e.uid === eve.welcome.id).map((e) => e.kind).join() === 'xr-headset,computer', 'événements « system » : Eve computer → xr-headset → computer (seule la CLASSE qui change)', J(sysEv));
  check(!sysEv.some((e) => e.uid === carol.welcome.id || e.uid === alice.welcome.id), 'pas d’événement « system » quand la classe ne change pas (Carol, Alice)');
  check(sysEv.every((e) => Object.keys(e).sort().join() === 'caps,e,kind,ts,uid'), 'forme d’un événement system : ts, e, uid, kind, caps', J(sysEv[0]));

  section('6. Analyse : classes, temps par mode, par appareil ; rien n’est ajouté sans appareil déclaré');
  const a = (await api('GET', `/api/rec/${REC}/analysis`)).json;
  const au = (c) => a.users.find((u) => u.id === c.welcome.id);
  check(au(alice).system.kind === 'computer' && J(au(alice).system.modes) === J(['desktop']) && au(alice).system.declared === true, 'Alice : system { computer, modes [desktop] }', J(au(alice).system));
  check(au(carol).system.kind === 'xr-headset' && J(au(carol).system.modes) === J(['desktop', 'vr']), 'Carol : casque, modes [desktop, vr]', J(au(carol).system));
  check(au(eve).system.kind === 'computer' && J(au(eve).system.kinds) === J(['computer', 'xr-headset']), 'Eve : classe finale computer, classes vues [computer, xr-headset]', J(au(eve).system));
  check(au(dave).system === null && au(uma).system === null, 'Dave et Uma (non déclarés) : system null');
  check(au(carol).modeSec.vr >= 1 && au(carol).modeSec.desktop >= 1 && au(carol).modeSec.ar === 0 && Math.abs(au(carol).modeSec.vr + au(carol).modeSec.desktop - au(carol).connectedSec) < 0.2, 'Carol : temps par mode (vr ≥ 1 s, desktop ≥ 1 s, ar 0), somme = présence', J(au(carol).modeSec));
  check(au(alice).modeSec.vr === 0 && au(alice).modeSec.desktop > 4, 'Alice : tout en page 2D', J(au(alice).modeSec));
  check(au(dave).modeSec.vr >= 1 && au(dave).modeSec.desktop >= 1, 'Dave (ancien, mode seul) : le temps par mode est calculé aussi', J(au(dave).modeSec));
  const ag = au({ welcome: { id: AG } });
  check(ag.kind === 'agent' && ag.system === null && ag.modeSec.vr === 0 && ag.modeSec.desktop > 0, 'agent : system null, mode desktop', J(ag));
  const B = a.byDevice;
  check(B?.source === 'declared', 'byDevice.source = « declared » (jamais vérifié)');
  const K = Object.fromEntries((B?.byKind ?? []).map((k) => [k.kind, k]));
  check(J(Object.keys(K)) === J(['computer', 'smartphone', 'xr-headset', 'other', 'unknown', 'agent']), 'groupes présents et ordonnés : ordinateur, smartphone, casque, autre, non déclaré, agent', J(Object.keys(K)));
  const M = (k, m) => K[k].modes.find((x) => x.mode === m);
  check(J(K.computer.modes.map((x) => x.mode)) === J(['desktop', 'vr']) && J(K.smartphone.modes.map((x) => x.mode)) === J(['desktop']), 'ordinateur : desktop, et vr SEULEMENT pour Mallory (qui a déclaré « computer » en vr) — la VR d’Eve compte pour le casque ; smartphone : desktop', J(K.computer.modes));
  check(J(K['xr-headset'].modes.map((x) => x.mode)) === J(['desktop', 'vr']) && J(K.unknown.modes.map((x) => x.mode)) === J(['desktop', 'vr']), 'casque : desktop et vr ; non déclaré (Dave) : desktop et vr', J(K['xr-headset'].modes));
  check(K.smartphone.teleports === 2 && K.computer.teleports === 0 && K['xr-headset'].teleports === 0, 'téléportations : 2, toutes chez le smartphone (Bob)', J([K.smartphone.teleports, K.computer.teleports]));
  check(K.computer.selections === 1 && K['xr-headset'].selections === 1 && K.smartphone.selections === 1, 'sélections : 1 par classe (Alice, Carol, Bob)', J([K.computer.selections, K['xr-headset'].selections, K.smartphone.selections]));
  check(K.computer.params === 2 && K['xr-headset'].params === 2 && K.smartphone.params === 0, 'réglages de paramètres : 2 pour l’ordinateur (Alice), 2 pour le casque (Carol, en vr)', J([K.computer.params, K['xr-headset'].params]));
  check(M('xr-headset', 'vr').params === 2 && M('xr-headset', 'vr').selections === 1 && M('computer', 'desktop').params === 2, 'attribué au bon mode : les réglages de Carol sont en vr', J(M('xr-headset', 'vr')));
  check(K.computer.walkedM > 2 && K.smartphone.walkedM > 2 && K['xr-headset'].walkedM > 2 && K.agent.walkedM >= 0, 'distances marchées positives', J([K.computer.walkedM, K.smartphone.walkedM, K['xr-headset'].walkedM]));
  const pr = (k) => K[k].procedures;
  check(pr('computer').success === 1 && pr('computer').runs >= 1 && pr('computer').successRate > 0 && pr('computer').durationSec.n === 1 && pr('computer').detoursPerRun != null, 'procédure : l’ordinateur réussit 1 exécution (durée, détours par exécution)', J(pr('computer')));
  check(pr('xr-headset').success === 1 && pr('xr-headset').runs === 3 && pr('smartphone').success === 0 && pr('smartphone').runs === 1, 'procédure : le casque réussit (Carol en VR) ; le smartphone (Bob) non', J([pr('xr-headset'), pr('smartphone')]));
  check(a.procedures.runs.length === Object.values(K).reduce((t, k) => t + k.procedures.runs, 0), 'chaque exécution est comptée dans exactement une période (somme = nombre d’exécutions)', J([a.procedures.runs.length, Object.values(K).map((k) => k.procedures.runs)]));
  const sumConn = a.users.reduce((t, u) => t + u.connectedSec, 0), sumGroups = Object.values(K).reduce((t, k) => t + k.connectedSec, 0);
  check(Math.abs(sumConn - sumGroups) < 0.5, 'la présence totale par appareil recouvre la présence des joueurs (écart < 0,5 s)', `${sumConn} / ${sumGroups}`);
  check(Math.abs(a.overall.walkedM - Object.values(K).reduce((t, k) => t + k.walkedM, 0)) < 4, 'la marche totale par appareil ≈ la marche totale (écart aux frontières de mode)', `${a.overall.walkedM} / ${Object.values(K).reduce((t, k) => t + k.walkedM, 0)}`);
  check(K['xr-headset'].users === 3 && K.computer.users === 3 && K.agent.users === 1 && K.unknown.users === 2, 'joueurs par classe : casque 3 (Carol, Mallory, Eve en VR), ordinateur 3 (Alice, Eve, Mallory), non déclarés 2 (Dave, Uma), agent 1', J(Object.values(K).map((k) => [k.kind, k.users])));
  // CSV
  const csv = (await api('GET', `/api/rec/${REC}/analysis.csv`)).text.replace(/^﻿/, '').split('\r\n').filter(Boolean).map((l) => l.split(','));
  const head = csv[0];
  check(head.slice(-4).join() === 'device_kind,mode_desktop_s,mode_vr_s,mode_ar_s' && head[head.length - 5] === 'proc_blocked' && head[2] === 'device' && head.length === 23 + 7 + 4, 'CSV joueurs : device_kind, mode_*_s ajoutées À LA FIN, après les colonnes de procédures ; « device » historique à sa place', head.join());
  const rowOf = (c) => csv.find((r) => r[0] === c.welcome.id);
  check(rowOf(alice).at(-4) === 'computer' && rowOf(carol).at(-4) === 'xr-headset' && rowOf(dave).at(-4) === 'unknown' && rowOf({ welcome: { id: AG } }).at(-4) === 'agent', 'CSV : device_kind par joueur (computer, xr-headset, unknown, agent)', J([rowOf(alice).slice(-4), rowOf(dave).slice(-4)]));
  check(Number(rowOf(carol).at(-2)) >= 1 && Number(rowOf(carol).at(-3)) >= 1 && rowOf(carol).at(-1) === '0', 'CSV : secondes par mode (Carol : vr ≥ 1, desktop ≥ 1, ar 0)', J(rowOf(carol).slice(-3)));

  section('7. Rien d’autre n’a changé : l’analyse sans appareil == l’analyse avec appareil, moins les champs nouveaux');
  const lines = (await api('GET', `/api/rec/${REC}/raw`)).text.split('\n').filter(Boolean);
  const stripped = lines.map((l) => { const o = JSON.parse(l); if (o.e === 'system') return null; if (o.e === 'join' || o.e === 'mode') { delete o.kind; delete o.caps; } return J(o); }).filter(Boolean).join('\n');
  const aOld = analyze(parseRecording(stripped));
  check(!('byDevice' in aOld) && aOld.users.every((u) => !('system' in u) && !('modeSec' in u)), 'ancien enregistrement : ni byDevice, ni system, ni modeSec');
  const aNew = JSON.parse(J(analyze(parseRecording(lines.join('\n')))));
  check(aNew.meta.events - aOld.meta.events === sysEv.length, 'seul le nombre d’événements (meta.events) diffère : exactement les événements « system » ajoutés', `${aNew.meta.events} / ${aOld.meta.events} / ${sysEv.length}`);
  aNew.meta.events = aOld.meta.events;
  delete aNew.byDevice; for (const u of aNew.users) { delete u.system; delete u.modeSec; }
  // lot D : les procédures gagnent, avec un appareil, la comparaison par appareil (procedures[].byDevice) et l'appareil de chaque exécution (runs[].devices) : des champs NOUVEAUX de plus
  for (const p of aNew.procedures?.procedures ?? []) { delete p.byDevice; for (const r of p.runList ?? []) delete r.devices; }
  for (const r of aNew.procedures?.runs ?? []) delete r.devices;
  if (J(aNew) !== J(JSON.parse(J(aOld)))) { const x = JSON.parse(J(aOld)); for (const k of new Set([...Object.keys(aNew), ...Object.keys(x)])) if (J(aNew[k]) !== J(x[k])) console.log('   différence dans', k, J(aNew[k])?.slice(0, 300), ' ≠ ', J(x[k])?.slice(0, 300)); }
  check(J(aNew) === J(JSON.parse(J(aOld))), 'mêmes résultats, au champ nouveau près (JSON identique, joueur par joueur et pour les procédures)');
  const csvOld = usersCsv(aOld).replace(/^﻿/, '').split('\r\n').filter(Boolean);
  const csvNew = (await api('GET', `/api/rec/${REC}/analysis.csv`)).text.replace(/^﻿/, '').split('\r\n').filter(Boolean);
  check(csvOld.length === csvNew.length && csvOld.every((l, i) => csvNew[i].startsWith(l)) && csvOld[0].endsWith('proc_blocked') && csvNew[0].endsWith('mode_ar_s'), 'CSV ancien == CSV nouveau privé de ses 4 colonnes finales (mêmes colonnes, mêmes valeurs, même ordre)');

  section('8. Enregistrement démarré en cours de session : les joueurs déjà là portent leur appareil');
  carol.send({ t: 'mode', mode: 'vr', system: SYS.headsetVr }); await carol.barrier();   // Carol est en VR AVANT le démarrage
  const rs2 = await api('POST', '/api/rec/start', { name: 'En cours' });
  check(rs2.json.ok, 'second enregistrement démarré (le premier est arrêté)');
  await sleep(300);
  await api('POST', '/api/rec/stop');
  const raw2 = await rawOf(rs2.json.id);
  const ex = raw2.filter((e) => e.e === 'join' && e.existing);
  check(ex.length >= 8 && ex.find((e) => e.uid === alice.welcome.id)?.kind === 'computer' && !('kind' in ex.find((e) => e.uid === dave.welcome.id)), 'joueurs déjà connectés : join existant avec kind (client ancien : sans)', J(ex.map((e) => [e.uid, e.kind])));
  check(raw2.some((e) => e.e === 'mode' && e.uid === carol.welcome.id && e.mode === 'vr' && e.kind === 'xr-headset'), 'un joueur déjà en VR : son mode et sa classe sont enregistrés au démarrage');
  const a2 = (await api('GET', `/api/rec/${rs2.json.id}/analysis`)).json;
  check(a2.users.find((u) => u.id === carol.welcome.id).system.kind === 'xr-headset' && a2.byDevice.byKind.some((k) => k.kind === 'xr-headset'), 'analyse du second enregistrement : casque présent');

  for (const c of clients) c.close();
  admin.close(); monitor.close();
  await sleep(200);
  await stopServer();

  section('9. Serveur SANS client à appareil : enregistrement strictement comme avant (pas de domaine)');
  await startServer({ data: path.join(TMP, 'data2') });
  const rs9 = await api('POST', '/api/rec/start', { name: 'Anciens' });
  const p = new Client('player', 'Ancien1'); await p.ready;
  const q = new Client('player', 'Ancien2', { device: 'desktop' }); await q.ready;
  await Promise.all([p.walk(1.2), q.walk(1.2)]);
  p.send({ t: 'mode', mode: 'vr' }); await p.barrier(); await sleep(300); p.send({ t: 'mode', mode: 'desktop' }); await p.barrier();
  const stOld = await stateOf();
  check(stOld.users.length === 2 && stOld.users.every((u) => !('system' in u)), '/api/state : aucun champ system pour des clients anciens');
  await api('POST', '/api/rec/stop');
  const raw9 = await rawOf(rs9.json.id);
  check(raw9.filter((e) => ['join', 'mode', 'system'].includes(e.e)).every((e) => !('kind' in e) && !('caps' in e) && e.e !== 'system'), 'enregistrement : aucun kind, aucun caps, aucun événement system');
  const a9 = (await api('GET', `/api/rec/${rs9.json.id}/analysis`)).json;
  check(!('byDevice' in a9) && a9.users.every((u) => !('system' in u) && !('modeSec' in u)), 'analyse : ni byDevice, ni system, ni modeSec');
  const csv9 = (await api('GET', `/api/rec/${rs9.json.id}/analysis.csv`)).text.replace(/^﻿/, '').split('\r\n')[0];
  check(csv9.endsWith(',errors') && !csv9.includes('device_kind') && csv9.split(',').length === 23, 'CSV joueurs : exactement les 23 colonnes d’avant, sans colonne d’appareil', csv9);
  p.close(); q.close();
} catch (e) {
  failures++; total++;
  console.log(` FAIL  exception : ${e.stack ?? e}`);
  if (server) console.log(server.output().split('\n').slice(-15).join('\n'));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignoré */ }
}

console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
