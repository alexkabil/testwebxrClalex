// Test de BOUT EN BOUT du lot D (étape 4 du stéréotype « utilisateur-système »), sur de vrais serveurs éphémères (ports aléatoires, dossier de données temporaire) :
//   1. procédures qui EXIGENT un appareil : clients simulés ordinateur / casque / smartphone / client ancien ; l’étape est OBSERVÉE (accomplie et marquée), jamais imposée ;
//      message « appareil requis » aux joueurs, enregistrement (`device`, `offDevice`), analyse par appareil et par mode, CSV ;
//   2. agents qui SIMULENT un appareil : marche / téléportation, étape « casque » bloquée pour l’agent « ordinateur », appareil simulé dans le monitoring et l’enregistrement,
//      groupes « simulés » séparés des humains dans l’analyse ;
//   3. « jouer en tant que » un appareil FORCÉ (billet de test créé par un MetaAdmin) : marqué « forcé » partout, jamais plus de droits ; un client ordinaire ne peut rien forcer ;
//   4. banc d’essai complet (serveur éphémère du banc) sur l’exemple labo-casque ;
//   5. sans exigence ni simulates : aucun champ, aucun événement, aucune colonne de plus.
// Les participants sont SIMULÉS (clients WebSocket scriptés, agents du moteur) : ce ne sont pas des personnes. Aucun vrai casque ni téléphone.
// Usage : node test/procedure-device-e2e.test.mjs  (ou npm run test:procedure-device)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { analyze, parseRecording, usersCsv, procedureRunsCsv } from '../server/analysis.js';
import { capsFor } from '../public/js/system.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 36500 + Math.floor(Math.random() * 2000), HTTPS = HTTP + 2300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-procdev-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

let server = null;
async function startServer(domainFile, tag) {
  const env = { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: path.join(TMP, `data-${tag}`), DOMAIN: path.join(ROOT, domainFile) };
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
async function stopServer() { if (!server) return; server.kill(); await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); }); server = null; }

class Client {
  constructor(role, name, { hello = {}, query = '' } = {}) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}${query}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test', ...hello })); else resolve(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; resolve(); } });
      this.ws.on('error', reject);
    });
  }
  send(o) { this.ws.send(J(o)); }
  mark() { return this.msgs.length; }
  since(i, t) { return this.msgs.slice(i).filter((m) => !t || m.t === t); }
  of(t) { return this.msgs.filter((m) => m.t === t); }
  async barrier() { const ts = Math.random(); this.send({ t: 'ping', ts }); const end = Date.now() + 3000; while (Date.now() < end) { if (this.msgs.some((m) => m.t === 'pong' && m.ts === ts)) return; await sleep(5); } }
  close() { this.ws.close(); }
}
const waitFor = async (fn, ms = 8000, step = 40) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const HDR = { 'x-requested-with': 'xr-monitor', 'content-type': 'application/json' };
const api = async (method, p, body) => { const r = await fetch(`${BASE}${p}`, { method, headers: HDR, body: body ? J(body) : undefined }); const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* texte */ } return { status: r.status, json, text }; };
const stateOf = async () => (await fetch(`${BASE}/api/state`)).json();
const raw = async (id) => (await api('GET', `/api/rec/${id}/raw`)).text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
const sysOf = (kind, mode = 'desktop') => ({ kind, caps: capsFor(kind, mode) });
async function join(name, kind, extra = {}) {
  const c = new Client('player', name, { hello: { ...(kind ? { system: sysOf(kind) } : {}), ...extra } });
  await c.ready;
  return c;
}
const stepMsg = (c, procedure, status) => c.of('step').filter((m) => m.procedure === procedure && (!status || m.status === status));
async function mint(admin, req) {
  const i = admin.mark();
  admin.send({ t: 'a:testsession', op: 'create', ...req });
  const m = await waitFor(() => admin.since(i, 'admin:testsession').find((x) => x.op === 'created' || x.op === 'refused'), 4000);
  return m?.op === 'created' ? { ok: true, ...m } : { ok: false, ...(m ?? { reason: 'no-answer' }) };
}

try {
  /* ============================================================================================== */
  section('1. Procédure qui EXIGE un casque : l’étape est observée et marquée, jamais imposée');
  await startServer('docs/guide/exemples/labo-casque.xrm.json', 'a');
  const admin = new Client('admin', 'Admin'); await admin.ready;
  const monitor = new Client('monitor', 'Mon'); await monitor.ready;
  const rs = await api('POST', '/api/rec/start', { name: 'Lot D' });
  const REC = rs.json.id;
  const alice = await join('Alice', 'computer');
  const bruno = await join('Bruno', 'xr-headset');
  bruno.send({ t: 'mode', mode: 'vr', system: sysOf('xr-headset', 'vr') });
  const chloe = await join('Chloe', 'smartphone');
  const dan = await join('Dan', null);
  await Promise.all([alice, bruno, chloe, dan].map((c) => c.barrier()));
  check(alice.welcome.actions?.includes('select') && bruno.welcome.actions?.includes('select') && !chloe.welcome.actions?.includes('select') && !dan.welcome.actions?.includes('select'), 'rappel du lot B : « Operateur » est tenu depuis l’ordinateur et le casque, pas depuis le smartphone ni un client ancien', J([alice.welcome.actions, chloe.welcome.actions, dan.welcome.actions]));
  admin.send({ t: 'a:procedure', op: 'start', id: 'InspectionVR' });
  await waitFor(() => stepMsg(alice, 'InspectionVR', 'start')[0] && stepMsg(bruno, 'InspectionVR', 'start')[0]);
  const sA = stepMsg(alice, 'InspectionVR', 'start')[0], sB = stepMsg(bruno, 'InspectionVR', 'start')[0];
  check(sA && (sA.missing ?? []).some((x) => /appareil requis : casque XR/.test(x) && /ordinateur/.test(x)), 'l’ordinateur est PRÉVENU dans le panneau de tâche : appareil requis, avec le sien', J(sA?.missing));
  check(sB && !(sB.missing ?? []).length, 'le casque (en VR) ne reçoit aucune condition manquante', J(sB?.missing));
  check(!stepMsg(chloe, 'InspectionVR')[0] && !stepMsg(dan, 'InspectionVR')[0], 'le smartphone et le client ancien ne tiennent pas le rôle : pas d’exécution pour eux (comportement du lot B)');
  // l’ordinateur FAIT l’étape quand même : rien ne l’en empêche
  alice.send({ t: 'select', id: 'obj-0' }); bruno.send({ t: 'select', id: 'obj-1' });
  await Promise.all([alice.barrier(), bruno.barrier()]);
  check(alice.of('deny').length === 0 && bruno.of('deny').length === 0, 'aucun refus : le moteur n’impose pas l’appareil (c’est observé)', J(alice.of('deny')));
  alice.send({ t: 'setParam', id: 'obj-0', key: 'regle', value: true }); bruno.send({ t: 'setParam', id: 'obj-1', key: 'regle', value: true });
  await Promise.all([alice.barrier(), bruno.barrier()]);
  await waitFor(() => stepMsg(alice, 'InspectionVR', 'end')[0] && stepMsg(bruno, 'InspectionVR', 'end')[0]);
  check(stepMsg(alice, 'InspectionVR', 'end')[0]?.result === 'success' && stepMsg(bruno, 'InspectionVR', 'end')[0]?.result === 'success', 'les deux exécutions réussissent (l’ordinateur aussi)', J([alice.of('step'), alice.of('deny')]));
  alice.send({ t: 'deselect', id: 'obj-0' }); bruno.send({ t: 'deselect', id: 'obj-1' }); await Promise.all([alice.barrier(), bruno.barrier()]);

  /* ============================================================================================== */
  section('2. Agents qui SIMULENT un appareil');
  admin.send({ t: 'a:agent', op: 'start', id: 'poste1' }); admin.send({ t: 'a:agent', op: 'start', id: 'casque1' });
  const ags = await waitFor(async () => { const s = await stateOf(); return s.agents?.agents?.length === 2 ? s : null; }, 5000);
  const view = (s, n) => s.agents.agents.find((a) => a.agentId === n);
  check(view(ags, 'poste1').simulates === 'computer' && view(ags, 'poste1').locomotion === 'walk' && view(ags, 'casque1').simulates === 'xr-headset' && view(ags, 'casque1').locomotion === 'teleport', 'monitoring : « poste1 » simule un ordinateur (marche), « casque1 » un casque XR (se téléporte)', J(ags.agents.agents.map((a) => [a.agentId, a.simulates, a.locomotion])));
  const uAg = ags.users.find((u) => u.agent && /casque/i.test(u.name));
  check(uAg.system?.simulated === true && uAg.system.kind === 'xr-headset' && uAg.system.mode === 'vr' && !('declared' in uAg.system), 'monitoring : l’appareil d’un agent est « simulé » (fixé par le modèle), jamais « déclaré »', J(uAg.system));
  const humanSys = ags.users.find((u) => u.name === 'Alice').system;
  check(humanSys.declared === true && !('simulated' in humanSys), 'monitoring : celui d’un humain reste « déclaré »');
  // jamais diffusé aux joueurs
  const pubJoin = alice.of('join').find((m) => /casque/i.test(m.user?.name ?? ''));
  check(pubJoin && !('system' in pubJoin.user) && !('simulates' in pubJoin.user) && !('kind' in pubJoin.user), 'les autres joueurs ne voient ni « simulates » ni appareil (messages diffusés inchangés)', J(pubJoin));
  admin.send({ t: 'a:procedure', op: 'start', id: 'Calibrer' });
  const cal = await waitFor(async () => { const s = await stateOf(); return (s.activity?.recent ?? []).filter((r) => r.procedure === 'Calibrer' && r.actors.some((a) => a.kind === 'agent')).length >= 2 ? s : null; }, 30000);
  check(!!cal, 'Calibrer (sans exigence d’appareil) : les deux agents la terminent', J((await stateOf()).activity));
  const calRuns = (cal?.activity.recent ?? []).filter((r) => r.procedure === 'Calibrer' && r.actors.some((a) => a.kind === 'agent'));
  check(calRuns.every((r) => r.status === 'success'), 'toutes en succès', J(calRuns.map((r) => r.status)));
  admin.send({ t: 'a:procedure', op: 'start', id: 'InspectionVR' });
  const insp = await waitFor(async () => { const s = await stateOf(); return (s.activity?.recent ?? []).find((r) => r.procedure === 'InspectionVR' && r.actors.some((a) => a.id === 'ag-casque1')) ? s : null; }, 30000);
  const poste1 = insp?.agents.agents.find((a) => a.agentId === 'poste1');
  check(!!insp && !(insp.activity.recent ?? []).some((r) => r.procedure === 'InspectionVR' && r.actors.some((a) => a.id === 'ag-poste1')), 'InspectionVR : l’agent « casque » la termine ; l’agent « ordinateur » ne la termine pas', J(insp?.activity?.recent?.map((r) => [r.procedure, r.actors.map((a) => a.id), r.status])));
  const runPoste = insp?.activity.runs.find((r) => r.procedure === 'InspectionVR' && r.actors.some((a) => a.id === 'ag-poste1'));
  check(poste1?.state === 'blocked' && runPoste?.active[0]?.device?.state === 'mismatch' && (runPoste.active[0].missing ?? []).some((x) => /appareil requis : casque XR/.test(x)), 'l’agent « ordinateur » est BLOQUÉ, l’étape active porte la raison « appareil requis » et l’état de l’appareil', J([poste1?.state, runPoste?.active]));
  admin.send({ t: 'a:procedure', op: 'stop', id: 'InspectionVR' });
  await sleep(300);

  /* ============================================================================================== */
  section('3. « Jouer en tant que casque XR » : appareil FORCÉ, marqué, sans privilège');
  const meta = new Client('admin', 'Meta', { query: '&level=meta' }); await meta.ready;
  const Tvr = await mint(meta, { roles: ['Operateur'], device: { kind: 'xr-headset', mode: 'vr' } });
  const Tsp = await mint(meta, { roles: ['Operateur'], device: { kind: 'smartphone', mode: 'desktop' } });
  check(Tvr.ok && Tvr.device.kind === 'xr-headset' && Tvr.device.mode === 'vr' && Tsp.ok, 'le MetaAdmin obtient deux billets : Operateur en casque XR / VR, Operateur en smartphone');
  const fvr = await join('TestCasque', 'computer', { ticket: Tvr.ticket });
  const fsp = await join('TestPhone', 'xr-headset', { ticket: Tsp.ticket });
  check(fvr.welcome.test?.kind === 'xr-headset' && fvr.welcome.test.mode === 'vr' && fsp.welcome.test?.kind === 'smartphone', 'welcome : l’appareil FORCÉ (casque / smartphone) l’emporte sur celui que le client déclare (ordinateur / casque)', J([fvr.welcome.test, fsp.welcome.test]));
  check(fvr.welcome.actions?.includes('select') && fvr.welcome.actions.includes('setParam'), 'casque FORCÉ + rôle Operateur : les droits d’Operateur (tenu depuis un casque)', J(fvr.welcome.actions));
  check(Array.isArray(fsp.welcome.actions) && fsp.welcome.actions.length === 0 && J(fsp.welcome.inactiveRoles?.map((r) => r.role)) === J(['Operateur']), 'smartphone FORCÉ + rôle Operateur : AUCUN droit (le rôle n’est pas tenu depuis un smartphone) : forcer un appareil ne donne rien', J([fsp.welcome.actions, fsp.welcome.inactiveRoles]));
  fsp.send({ t: 'select', id: 'obj-2' }); await fsp.barrier();
  check(fsp.of('deny').some((m) => m.reason === 'forbidden' && m.cause === 'device'), 'et le serveur refuse (forbidden, cause « device »)');
  fvr.send({ t: 'mode', mode: 'desktop', system: sysOf('smartphone') }); await fvr.barrier();
  const stF = await stateOf();
  const meF = stF.users.find((u) => u.name === 'TestCasque');
  check(meF.system.kind === 'xr-headset' && meF.system.mode === 'vr' && meF.test.kind === 'xr-headset' && meF.test.mode === 'vr' && meF.mode === 'desktop', 'un appareil forcé ne se redéclare pas : le message « mode » du client est sans effet sur la classe NI sur le mode forcé (le mode d’affichage réel suit le client)', J(meF));
  // un client ordinaire ne peut rien forcer
  const sneaky = await join('Rusé', 'xr-headset', { ticket: 'a'.repeat(32), test: { kind: 'xr-headset' }, forced: true, forcedSystem: true });
  sneaky.send({ t: 'mode', mode: 'vr', system: { ...sysOf('xr-headset', 'vr'), forced: true, test: true } }); await sneaky.barrier();
  const stS = await stateOf();
  const meS = stS.users.find((u) => u.name === 'Rusé');
  check(!sneaky.welcome.test && !meS.test && meS.system.declared === true && !('forced' in meS.system), 'un client ordinaire (faux billet, « forced », « test » dans le hello et dans « mode ») : aucune session de test, aucun appareil forcé', J([sneaky.welcome.test, meS]));
  await sleep(200);
  const stop = await api('POST', '/api/rec/stop');
  const lines = await raw(REC);
  const joinOf = (name) => lines.find((l) => l.e === 'join' && l.name === name);
  check(joinOf('TestCasque').forced === true && joinOf('TestCasque').test === true && joinOf('TestCasque').kind === 'xr-headset' && !('forced' in joinOf('Rusé')) && !('test' in joinOf('Rusé')) && !('forced' in joinOf('Alice')), 'enregistrement : « forced » seulement sur la session forcée (join de la session de test), jamais sur les autres', J(joinOf('TestCasque')));
  check(lines.find((l) => l.e === 'join' && l.name === 'Casque simulé')?.simulates === 'xr-headset' && !('kind' in lines.find((l) => l.e === 'join' && l.name === 'Casque simulé')), 'enregistrement : l’agent qui simule porte « simulates » (et pas « kind » : ce n’est pas un appareil déclaré)');

  /* ============================================================================================== */
  section('4. Enregistrement et analyse : par appareil, par mode, forcé, simulé');
  check(stop.json?.ok !== false, 'enregistrement arrêté');
  const evs = lines.filter((l) => l.e);
  const starts = evs.filter((l) => l.e === 'step.start' && l.procedureId === 'InspectionVR');
  const ends = evs.filter((l) => l.e === 'step.end' && l.procedureId === 'InspectionVR');
  check(starts.length >= 4 && starts.every((l) => l.device && typeof l.device.ok === 'boolean') && starts.find((l) => l.actor?.id === alice.welcome.id).device.state === 'mismatch', 'step.start (procédure à exigence) : champ « device » (ok, état, classe, mode, exigences)', J(starts.map((s) => s.device)));
  const endAlice = ends.find((l) => l.actor.id === alice.welcome.id && l.step === 'Prendre');
  check(endAlice.device.ok === false && endAlice.device.kind === 'computer' && endAlice.pre.ok === true && ends.find((l) => l.actor.id === bruno.welcome.id).device.ok === true, 'step.end : l’ordinateur a accompli l’étape depuis un appareil qui ne convenait pas (marqué) ; le casque, ok', J(endAlice));
  const okEnds = evs.filter((l) => l.e === 'procedure.end' && l.procedureId === 'InspectionVR' && l.status === 'success');
  check(okEnds.filter((l) => l.actors[0].id === alice.welcome.id).length === 1 && okEnds.filter((l) => l.actors[0].id === alice.welcome.id).every((l) => l.offDevice === 2) && !okEnds.filter((l) => l.actors[0].id === bruno.welcome.id).some((l) => 'offDevice' in l), 'procedure.end : « offDevice: 2 » pour l’ordinateur, rien pour le casque');
  check(!evs.filter((l) => l.procedureId === 'Calibrer' && (l.e === 'step.start' || l.e === 'step.end')).some((l) => 'device' in l), 'les étapes de « Calibrer » (aucune exigence) : aucun champ « device »');
  const hdr = lines.find((l) => l.type === 'procedures');
  check(hdr.procedures.find((p) => p.id === 'InspectionVR').steps[0].needs.length === 2 && hdr.procedures.find((p) => p.id === 'InspectionVR').steps[1].needs.length === 1, 'en-tête de l’enregistrement : le modèle d’exigences par étape');
  const a = (await api('GET', `/api/rec/${REC}/analysis`)).json;
  const insA = a.procedures.procedures.find((p) => p.id === 'InspectionVR'), calA = a.procedures.procedures.find((p) => p.id === 'Calibrer');
  const row = (p, kind, sim = false) => p.byDevice.byKind.find((k) => k.kind === kind && !!k.simulated === sim);
  check(row(insA, 'computer').offDevice === 2 && row(insA, 'xr-headset').offDevice === 0 && row(insA, 'computer').runs >= 1 && row(insA, 'xr-headset').modes.some((m) => m.mode === 'vr'), 'InspectionVR par appareil : l’ordinateur a 2 étapes hors appareil, le casque 0 ; le casque est détaillé par mode (VR)', J(insA.byDevice.byKind.map((k) => [k.kind, k.simulated, k.runs, k.offDevice])));
  check(row(calA, 'computer', true)?.runs === 1 && row(calA, 'xr-headset', true)?.runs === 1 && row(calA, 'computer', true).success === 1, 'Calibrer : les agents simulés forment leurs propres groupes (« ordinateur simulé », « casque simulé »)', J(calA.byDevice.byKind.map((k) => [k.kind, k.simulated, k.runs])));
  const durPc = row(calA, 'computer', true).durationSec.mean, durVr = row(calA, 'xr-headset', true).durationSec.mean;
  check(durPc > 0 && durVr > 0 && durPc !== durVr, `comparaison simulée sur la même tâche : ordinateur ${durPc} s, casque ${durVr} s (participants simulés, pas des personnes)`);
  check(a.byDevice.forced?.users === 2 && a.byDevice.simulated.length === 2 && a.users.find((u) => u.name === 'TestCasque').forced === true && a.users.find((u) => u.name === 'Casque simulé').simulates === 'xr-headset', 'byDevice : 2 sessions FORCÉES, agents simulés regroupés à part', J(a.byDevice.forced));
  check(a.byDevice.byKind.find((k) => k.kind === 'xr-headset').forcedUsers === 1 && a.byDevice.byKind.find((k) => k.kind === 'smartphone').forcedUsers === 1, 'les classes qui contiennent une session forcée le disent (forcedUsers)');
  const ex = (await api('GET', `/api/rec/${REC}/analysis?excludeTest=1`)).json;
  check(ex && !ex.byDevice?.forced && !ex.users.some((u) => u.test), 'sans les sessions de test : plus aucun appareil forcé', J(ex?.byDevice?.forced));
  const csv = (await api('GET', `/api/rec/${REC}/analysis.csv`)).text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const head = csv[0].split(',');
  check(head.includes('device_forced') && head.includes('simulates') && head.indexOf('device_forced') > head.indexOf('mode_ar_s') && head.at(-1) === 'test', 'CSV des joueurs : device_forced et simulates, après les colonnes d’appareil, avant « test »', head.slice(-7).join());
  const rows = csv.slice(1).map((l) => l.split(','));
  check(rows.find((r) => r[1] === 'TestCasque')[head.indexOf('device_forced')] === '1' && rows.find((r) => r[1] === 'Casque simulé')[head.indexOf('simulates')] === 'xr-headset' && rows.find((r) => r[1] === 'Alice')[head.indexOf('device_forced')] === '0', 'valeurs : forcé = 1 seulement pour la session forcée ; simulates = classe de l’agent');
  const pr = (await api('GET', `/api/rec/${REC}/procedures.csv`)).text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  check(pr[0].endsWith('device_kinds,device_modes,off_device_steps') && pr.some((l) => /simulé:xr-headset/.test(l)), 'CSV des exécutions : colonnes d’appareil (un agent simulé : « simulé:xr-headset »)', pr[0].slice(-60));
  const a2 = analyze(parseRecording(lines.map((l) => J(l)).join('\n')));
  check(J(a2.byDevice.byKind.map((k) => k.kind)) === J(a.byDevice.byKind.map((k) => k.kind)), 'même analyse en relisant le fichier brut (fonction pure)');
  [alice, bruno, chloe, dan, fvr, fsp, sneaky].forEach((c) => c.close());
  await sleep(300);
  await stopServer();

  /* ============================================================================================== */
  section('5. Banc d’essai complet sur labo-casque (serveur éphémère du banc, participants simulés)');
  const { runBench } = await import('../server/bench.js');
  const { readFileSync } = await import('node:fs');
  const docs = { model: JSON.parse(readFileSync(path.join(ROOT, 'docs/guide/exemples/labo-casque.xrm.json'), 'utf8')), scene: JSON.parse(readFileSync(path.join(ROOT, 'docs/guide/exemples/labo-casque.xrs.json'), 'utf8')) };
  const t0 = Date.now();
  const rep = await runBench(docs, { layers: ['structure', 'instanciation', 'roles', 'procedures', 'agents', 'appareils'] });
  const lay = (id) => rep.layers.find((l) => l.id === id);
  const find = (id, code, pred = () => true) => lay(id).findings.find((f) => f.code === code && pred(f));
  console.log(`   (banc : ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  check(rep.status !== 'échec' && rep.layers.every((l) => l.status !== 'échec'), 'banc : aucune couche en échec', J(rep.layers.filter((l) => l.status === 'échec').map((l) => [l.id, l.findings.filter((f) => f.level === 'error').map((f) => f.message)])));
  check(rep.sandbox?.stopped && rep.sandbox?.removed, 'serveur éphémère arrêté et dossier supprimé');
  check(find('procedures', 'procedure-device-played', (f) => /InspectionVR/.test(f.where)) && /casque XR/.test(find('procedures', 'procedure-device-played', (f) => /InspectionVR/.test(f.where)).message) && !find('procedures', 'procedure-device-played', (f) => /Calibrer/.test(f.where)), 'procédures : InspectionVR est jouée par un participant simulé qui simule un casque (Calibrer, sans exigence, par le participant ordinaire)', J(lay('procedures').findings.map((f) => f.code)));
  check(find('procedures', 'procedure-ok', (f) => /InspectionVR/.test(f.where)) && find('procedures', 'procedure-ok', (f) => /Calibrer/.test(f.where)), 'les deux procédures sont réussies dans le bac à sable', J(lay('procedures').findings.map((f) => `${f.code}:${f.where}`)));
  check(find('agents', 'agent-simulates-ok', (f) => /OperateurPoste/.test(f.where)) && find('agents', 'agent-simulates-ok', (f) => /OperateurCasque/.test(f.where)) && !find('agents', 'agent-simulates-mismatch'), 'agents : chaque classe qui simule se comporte comme le modèle le prévoit (locomotion déduite de l’appareil)', J(lay('agents').findings.map((f) => f.code)));
  check(find('appareils', 'device-forced') && lay('appareils').data.forced?.length === 2 && lay('appareils').data.forced.every((x) => x.applied) && !find('appareils', 'device-forced-not-applied') && !find('appareils', 'device-forced-rights-mismatch') && !find('appareils', 'device-forced-privilege'), 'appareils : « jouer en tant que » joué dans le serveur éphémère (casque / VR et ordinateur FORCÉS) : appareil appliqué, droits ceux du modèle, jamais plus', J(lay('appareils').findings.map((f) => f.code)));
  check(find('appareils', 'agent-simulates-step-unfit', (f) => /OperateurPoste/.test(f.where)) && find('appareils', 'device-dependent-by-design'), 'appareils : l’agent « ordinateur » est signalé inapte à InspectionVR ; les droits diffèrent légitimement selon l’appareil (déclaré par le modèle)');

  /* ============================================================================================== */
  section('6. Sans exigence ni simulates : rien de plus (monde-agents)');
  await startServer('domains/monde-agents.xrm.json', 'b');
  const adminB = new Client('admin', 'Admin'); await adminB.ready;
  const rsB = await api('POST', '/api/rec/start', { name: 'Sans lot D' });
  const pc = await join('Alice', 'computer');
  adminB.send({ t: 'a:procedure', op: 'start', id: 'TrouverLesCibles' });
  await waitFor(() => stepMsg(pc, 'TrouverLesCibles', 'start')[0], 5000);
  const st0 = await stateOf();
  check(st0.agents?.agents?.every((a) => !('simulates' in a) && !('locomotion' in a)) && st0.users.every((u) => !u.system?.simulated), 'monitoring : aucun champ « simulates » / « locomotion » / « simulated » sans simulates');
  check(!stepMsg(pc, 'TrouverLesCibles', 'start').some((m) => (m.missing ?? []).some((x) => /appareil/.test(x))), 'aucun message « appareil requis »');
  await sleep(1500);
  await api('POST', '/api/rec/stop');
  const linesB = await raw(rsB.json.id);
  check(!linesB.some((l) => 'simulates' in l || 'forced' in l || (l.e && /^step\./.test(l.e) && 'device' in l) || 'offDevice' in l), 'enregistrement : ni « simulates », ni « forced », ni « device » sur les étapes, ni « offDevice »');
  const aB = (await api('GET', `/api/rec/${rsB.json.id}/analysis`)).json;
  check(!aB.byDevice?.simulated && !aB.byDevice?.forced && !aB.procedures.procedures.some((p) => p.runList.some((r) => 'offDevice' in r)), 'analyse : aucun groupe simulé, aucun forcé, aucun offDevice');
  const hB = (await api('GET', `/api/rec/${rsB.json.id}/analysis.csv`)).text.split(/\r?\n/)[0];
  check(!/device_forced|simulates/.test(hB), 'CSV : aucune colonne « device_forced » ni « simulates »', hB.slice(-80));
  pc.close(); adminB.ws.close();
} catch (e) {
  check(false, 'le test a levé une exception', e.stack ?? String(e));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* temporaire */ }
}
void usersCsv; void procedureRunsCsv;
console.log(failures ? `\n${failures} ÉCHEC(S) sur ${total}` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
