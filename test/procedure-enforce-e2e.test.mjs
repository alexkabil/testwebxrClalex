// Test de BOUT EN BOUT du LOT M2 (procédures IMPOSÉES) : un vrai serveur éphémère (ports aléatoires, dossier de données temporaire, bibliothèque de
// domaines temporaire), des clients simulés par WebSocket.
//   1. l'exemple versionné docs/guide/exemples/labo-procedure (Calibrer, imposée) : JOUEUR (hors étape refusé, rien de diffusé ; attendu accepté),
//      acteur HORS exécution (non concerné), ADMINISTRATION (jamais bloquée), CONTRAINTE imposée (M1) qui refuse ce que l'étape permet, journal ;
//      une exécution TERMINÉE ne bloque plus rien ;
//   2. APPAREIL (InspectionVR, imposée, exige un casque) : l'ordinateur est refusé, le casque passe ;
//   3. AGENT qui suit la procédure : aucun refus, succès ; ENREGISTREMENT et ANALYSE (refus par procédure, étape, appareil ; colonnes CSV) ;
//   4. AGENT à but dans une procédure imposée : refusé, sans boucler ;
//   5. ÉQUIVALENCE : le même domaine sans enforceSteps accepte l'action hors étape (et n'ajoute aucun champ) ;
//   6. le banc d'essai complet (serveur éphémère) : action hors étape refusée, action attendue acceptée, appareil inadapté refusé.
// Usage : node test/procedure-enforce-e2e.test.mjs  (ou npm run test:procedure-enforce)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { runBench } from '../server/bench.js';
import { parseRecording, analyze, procedureRunsCsv, procedureStepsCsv } from '../server/analysis.js';
import { declarationFields } from '../public/js/system.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 40100 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3300;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-m2-e2e-'));
const DOMS = path.join(TMP, 'domains');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------------ jeu d'essai */
mkdirSync(DOMS, { recursive: true });
const EX = (ext) => path.join(ROOT, 'docs', 'guide', 'exemples', `labo-procedure.${ext}.json`);
for (const ext of ['xrm', 'xrs']) copyFileSync(EX(ext), path.join(DOMS, `labo-procedure.${ext}.json`));
const MODEL = JSON.parse(readFileSync(EX('xrm'), 'utf8')), SCENE = JSON.parse(readFileSync(EX('xrs'), 'utf8'));
const writeDomain = (id, m, s) => { writeFileSync(path.join(DOMS, `${id}.xrm.json`), J(m)); writeFileSync(path.join(DOMS, `${id}.xrs.json`), J(s)); };
// équivalence : le MÊME domaine (même identifiant), procédures seulement observées
{ const m = clone(MODEL); for (const p of m.organisation.procedures) delete p.enforceSteps; writeDomain('m2-obs', m, SCENE); }
// agent à BUT (« la lentille est réglée ») dans une procédure imposée qui n'attend que prendre puis poser
{
  const m = clone(MODEL);
  m.id = 'm2-agent';
  m.organisation.procedures = [{ id: 'Observer', mode: 'individual', enforceSteps: true, timeLimitSec: 120, steps: [
    { id: 'Prendre', role: 'Operateur', action: 'user.select', on: 'Lentille', next: ['Poser'] },
    { id: 'Poser', role: 'Operateur', action: 'user.deselect', on: 'Lentille', pre: ['self.holder = actor'], next: [] }] }];
  m.agents = [{ id: 'Regleur', perception: { radius: 30, fov: 360 }, goals: ['self.regle'], languages: [], mode: 'goal' }];
  const s = clone(SCENE); s.domain = 'm2-agent';
  s.agents = [{ id: 'robot', class: 'Regleur', name: 'Robot', role: 'Operateur', autoStart: false, at: [0, 1] }];
  writeDomain('m2-agent', m, s);
}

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
  constructor(role, name, declare = null) {
    this.name = name; this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}-${Math.random().toString(36).slice(2, 7)}`, ua: 'test', ...(declare ?? {}) })); else resolve(); });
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
  of(t) { return this.msgs.filter((m) => m.t === t); }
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
const readRecText = (dir, id) => readFileSync(path.join(dir, 'recordings', `${id}.jsonl`), 'utf8');
const seen = (c, id) => (c.of('objUpdate').filter((m) => m.obj.id === id).at(-1)?.obj ?? c.welcome.objects.find((o) => o.id === id))?.values;
const act = async (c, msg, ...others) => { const i = c.mark(); const js = others.map((o) => o.mark()); c.send(msg); await c.barrier(); for (const o of others) await o.barrier(); return { i, js }; };
const startProc = async (admin, id, who) => { const i = who.mark(); admin.send({ t: 'a:procedure', op: 'start', id }); return waitFor(() => who.since(i, 'step').find((m) => m.procedure === id && m.status === 'start'), 3000); };

try {
  /* ============================================================================================ 1. joueur, administration, contrainte */
  section('1. Exemple labo-procedure (Calibrer imposée) : joueur, hors exécution, administration, contrainte imposée');
  const data1 = path.join(TMP, 'data1');
  await startServer({ data: data1, domain: 'docs/guide/exemples/labo-procedure.xrm.json' });
  const rs = await api('POST', '/api/rec/start', { name: 'M2 procédures imposées' });
  const admin = new Client('admin', 'Admin'); await admin.ready;
  const alice = new Client('player', 'Alice', declarationFields('computer', 'desktop')); await alice.ready;
  check(!!(await startProc(admin, 'Calibrer', alice)), 'Calibrer démarrée par l’administration : Alice reçoit l’étape « Prendre »');
  const bob = new Client('player', 'Bob'); await bob.ready;   // arrivé APRÈS le démarrage : hors exécution
  await Promise.all([alice.barrier(), bob.barrier()]);
  // hors étape : le miroir
  let { i, js } = await act(alice, { t: 'select', id: 'obj-2' }, bob);
  const d1 = alice.since(i, 'deny')[0];
  check(d1?.reason === 'forbidden' && d1.action === 'select' && d1.cause === 'procedure' && d1.procedure === 'Calibrer' && J(d1.steps) === J(['Prendre']) && /étape attendue : « Prendre »/.test(d1.message ?? ''), 'JOUEUR : sélection du miroir hors étape : deny forbidden / procedure, étapes attendues, message', J(d1));
  check(!bob.since(js[0], 'sel').length && (await stateOf()).objects.find((o) => o.id === 'obj-2').sel === null, 'atomique : rien de diffusé, le miroir reste libre');
  ({ i } = await act(bob, { t: 'select', id: 'obj-2' }));
  check(!bob.since(i, 'deny').length && bob.since(i, 'sel').some((m) => m.id === 'obj-2' && m.by === bob.id), 'Bob, HORS exécution : la même sélection est acceptée (non concerné)');
  await act(bob, { t: 'deselect', id: 'obj-2' });
  // l'action attendue
  ({ i } = await act(alice, { t: 'select', id: 'obj-1' }, bob));
  check(!alice.since(i, 'deny').length && alice.since(i, 'step').some((m) => m.status === 'start' && m.step === 'Regler'), 'sélection de la Lentille B : attendue, acceptée ; l’étape « Regler » devient active', J(alice.msgs.slice(i)));
  ({ i, js } = await act(alice, { t: 'setParam', id: 'obj-1', key: 'temperature', value: 10 }, bob));
  const d2 = alice.since(i, 'deny')[0];
  check(d2?.cause === 'procedure' && d2.action === 'setParam' && d2.property === 'temperature' && J(d2.steps) === J(['Regler']), 'réglage de la température pendant « Regler » : refusé (procedure)', J(d2));
  check(!bob.since(js[0], 'objUpdate').length && seen(bob, 'obj-1').temperature === 24, 'rien de diffusé : la température reste 24 °C');
  // l'administration n'est jamais bloquée
  let k = admin.mark();
  admin.send({ t: 'a:set', id: 'obj-1', patch: { values: { temperature: 27 } } }); await sleep(250); await bob.barrier();
  check(!admin.since(k, 'admin:error').length && seen(bob, 'obj-1').temperature === 27, 'ADMINISTRATION : a:set pendant l’exécution imposée : accepté (27 °C)', J(admin.msgs.slice(k)));
  // la procédure permet « regle », la contrainte imposée (M1) le refuse : l'imposition ne fait que retirer
  ({ i } = await act(alice, { t: 'setParam', id: 'obj-1', key: 'regle', value: true }, bob));
  const d3 = alice.since(i, 'deny')[0];
  check(d3?.cause === 'constraint' && d3.constraint === 'Lentille.constraints[0]', 'réglage attendu (« regle ») mais contrainte imposée violée (27 °C) : refusé par la CONTRAINTE', J(d3));
  ({ i } = await act(alice, { t: 'deselect', id: 'obj-1' }, bob));
  check(alice.since(i, 'deny')[0]?.cause === 'procedure' && (await stateOf()).objects.find((o) => o.id === 'obj-1').sel === alice.id, 'poser la lentille pendant « Regler » : refusé ; Alice la tient toujours (blocage réel, documenté)');
  k = admin.mark();
  admin.send({ t: 'a:set', id: 'obj-1', patch: { values: { temperature: 20 } } }); await sleep(250);
  ({ i } = await act(alice, { t: 'setParam', id: 'obj-1', key: 'regle', value: true }, bob));
  check(!alice.since(i, 'deny').length && seen(bob, 'obj-1').regle === true, 'l’administration ramène 20 °C : « regle » accepté');
  ({ i } = await act(alice, { t: 'deselect', id: 'obj-1' }, bob));
  const endMsg = await waitFor(() => alice.since(i, 'step').find((m) => m.status === 'end'), 2000);
  check(!alice.since(i, 'deny').length && endMsg?.result === 'success', 'poser : attendu (« Poser ») ; exécution terminée en succès', J(alice.msgs.slice(i)));
  ({ i } = await act(alice, { t: 'select', id: 'obj-2' }));
  check(!alice.since(i, 'deny').length, 'exécution TERMINÉE : le miroir se sélectionne de nouveau');
  await act(alice, { t: 'deselect', id: 'obj-2' });
  const logs = (await stateOf()).logs ?? [];
  check(logs.some((e) => e.cat === 'procedure' && e.level === 'warn' && e.name === 'Alice' && /Action « select » refusée — procédure imposée « Calibrer »/.test(e.msg)), 'journal du serveur : refus de procédure (catégorie « procedure »)', J(logs.slice(-6).map((e) => `${e.cat}: ${e.msg}`)));

  /* ============================================================================================ 2. appareil */
  section('2. Appareil (InspectionVR, imposée, exige un casque XR)');
  const casque = new Client('player', 'Casque', declarationFields('xr-headset', 'vr')); await casque.ready;
  await startProc(admin, 'InspectionVR', casque);
  ({ i } = await act(alice, { t: 'select', id: 'obj-0' }));
  const d4 = alice.since(i, 'deny')[0];
  check(d4?.cause === 'procedure' && d4.procedure === 'InspectionVR' && d4.step === 'Prendre' && /appareil requis : casque XR/.test(d4.message ?? ''), 'ORDINATEUR : la prise attendue est refusée (appareil inadapté), avec la raison', J(d4));
  ({ i } = await act(casque, { t: 'select', id: 'obj-0' }));
  check(!casque.since(i, 'deny').length && casque.since(i, 'sel').some((m) => m.by === casque.id), 'CASQUE : acceptée');
  ({ i } = await act(casque, { t: 'deselect', id: 'obj-0' }));
  check(!!(await waitFor(() => casque.since(i, 'step').find((m) => m.status === 'end' && m.result === 'success'), 2000)), 'le casque termine InspectionVR');
  admin.send({ t: 'a:procedure', op: 'stop', id: 'InspectionVR' }); await sleep(150);
  ({ i } = await act(alice, { t: 'select', id: 'obj-0' }));
  check(!alice.since(i, 'deny').length, 'procédure ARRÊTÉE : l’ordinateur prend la lentille sans refus');
  await act(alice, { t: 'deselect', id: 'obj-0' });
  await Promise.all([alice.close(), bob.close(), casque.close()]);
  await sleep(200);

  /* ============================================================================================ 3. agent qui suit la procédure, enregistrement, analyse */
  section('3. Agent qui suit la procédure ; enregistrement et analyse');
  k = admin.mark();
  admin.send({ t: 'a:agent', op: 'add', class: 'OperateurPoste', name: 'Poste', role: 'Operateur', seed: 7 });
  check(!!(await waitFor(() => admin.since(k, 'admin:agents')[0], 3000)), 'agent « Poste » ajouté (participant simulé)');
  admin.send({ t: 'a:procedure', op: 'start', id: 'Calibrer' });
  const agentDone = await waitFor(async () => ((await stateOf()).activity?.recent ?? []).find((r) => r.procedure === 'Calibrer' && r.actors.some((a) => a.kind === 'agent')), 20000);
  check(agentDone?.status === 'success', 'l’agent termine Calibrer en succès', J(agentDone));
  await sleep(200);
  const stop = await api('POST', '/api/rec/stop');
  const text = readRecText(data1, stop.json?.id ?? rs.json?.id);
  const ev = text.trim().split('\n').map((l) => JSON.parse(l));
  const den = ev.filter((e) => e.e === 'deny' && e.cause === 'procedure');
  check(den.length === 4 && den.every((e) => e.reason === 'forbidden' && typeof e.runId === 'string' && Array.isArray(e.steps)), 'enregistrement : 4 refus de procédure (cause, exécution, étapes) ; le refus dû à la contrainte n’en est pas un', J(den));
  check(den.some((e) => e.action === 'select' && e.obj === 'obj-2' && e.device?.kind === 'computer') && den.some((e) => e.action === 'setParam' && e.property === 'temperature') && den.some((e) => e.action === 'deselect') && den.some((e) => e.procedure === 'InspectionVR' && e.step === 'Prendre'), 'refus enregistrés : sélection (avec l’appareil), réglage (avec la propriété), désélection, appareil inadapté');
  check(den.length > 0 && den.every((e) => e.uid === alice.id) && ev.some((e) => e.e === 'step.end' && e.actor?.kind === 'agent'), 'tous les refus sont ceux d’Alice : l’agent qui suit la procédure (étapes faites) n’en a AUCUN', J(den.map((e) => e.uid)));
  check(!ev.some((e) => e.e === 'param' && e.key === 'temperature' && e.value === 10), 'aucun « param » pour un réglage refusé');
  check(ev.find((e) => e.type === 'procedures')?.procedures?.every((p) => p.enforceSteps === true), 'en-tête : définitions avec enforceSteps');
  const endCal = ev.find((e) => e.e === 'procedure.end' && e.procedureId === 'Calibrer' && e.status === 'success' && e.refusals);
  check(endCal?.refusals === 3, 'procedure.end de Calibrer (Alice) : refusals: 3', J(endCal));
  const an = analyze(parseRecording(text));
  const pc = an.procedures.procedures.find((p) => p.id === 'Calibrer'), pv = an.procedures.procedures.find((p) => p.id === 'InspectionVR');
  check(pc.enforceSteps && pc.refusalStats.total === 3 && pc.refusalStats.byStep.Prendre === 1 && pc.refusalStats.byStep.Regler === 2 && pc.refusalStats.byDevice.computer === 3 && J(pc.refusalStats.byAction) === J({ select: 1, setParam: 1, deselect: 1 }), 'analyse Calibrer : 3 refus (Prendre 1, Regler 2 ; sélection, réglage, désélection), tous depuis un ordinateur', J(pc.refusalStats));
  check(pv.refusalStats.total === 1 && pv.refusalStats.byDevice.computer === 1 && pv.refusalStats.byStep.Prendre === 1, 'analyse InspectionVR : 1 refus (appareil inadapté)', J(pv.refusalStats));
  check(procedureRunsCsv(an).split('\n')[0].trim().endsWith('refusals') && procedureStepsCsv(an).split('\n')[0].trim().endsWith('refusals'), 'CSV : colonne refusals (procedures.csv, steps.csv)');
  await admin.close();
  await stopServer();

  /* ============================================================================================ 4. agent à but */
  section('4. Agent à but dans une procédure imposée : refusé, sans boucler');
  const data2 = path.join(TMP, 'data2');
  await startServer({ data: data2, domain: path.join(DOMS, 'm2-agent.xrm.json') });
  const admin2 = new Client('admin', 'Admin'); await admin2.ready;
  k = admin2.mark();
  admin2.send({ t: 'a:agent', op: 'start', id: 'robot' });
  await waitFor(() => admin2.since(k, 'admin:agents')[0], 3000);
  await sleep(300);
  admin2.send({ t: 'a:procedure', op: 'start', id: 'Observer' });
  const refusedLog = await waitFor(async () => ((await stateOf()).logs ?? []).find((e) => e.cat === 'procedure' && e.name === 'Robot' && /refusée — procédure imposée « Observer »/.test(e.msg)), 15000);
  check(!!refusedLog, 'AGENT à but : son réglage « regle » est refusé par la procédure imposée (même règle qu’un joueur)', J(((await stateOf()).logs ?? []).slice(-10).map((e) => `${e.name}: ${e.msg}`)));
  await sleep(5000);
  const st2 = await stateOf();
  const nDen = (st2.logs ?? []).filter((e) => e.cat === 'procedure' && e.name === 'Robot').length;
  check(nDen >= 1 && nDen <= 3, `l’agent ne boucle pas sur le refus : ${nDen} refus en plus de 5 s (cible mise de côté dès le premier refus)`, J((st2.logs ?? []).filter((e) => e.name === 'Robot').map((e) => e.msg)));
  const obsRun = (st2.activity?.recent ?? []).find((r) => r.procedure === 'Observer');
  check(obsRun?.status === 'success', 'il lâche la lentille (« Poser » attendu) : l’exécution se termine en succès', J(st2.activity));
  await admin2.close();
  await stopServer();

  /* ============================================================================================ 5. équivalence */
  section('5. Équivalence : le même domaine sans enforceSteps');
  const data3 = path.join(TMP, 'data3');
  await startServer({ data: data3, domain: path.join(DOMS, 'm2-obs.xrm.json') });
  const admin3 = new Client('admin', 'Admin'); await admin3.ready;
  const eve = new Client('player', 'Eve'); await eve.ready;
  await startProc(admin3, 'Calibrer', eve);
  ({ i } = await act(eve, { t: 'select', id: 'obj-2' }));
  check(!eve.since(i, 'deny').length && eve.since(i, 'sel').some((m) => m.by === eve.id), 'la sélection du miroir hors étape est ACCEPTÉE (procédure observée : un détour)');
  const st3 = await stateOf();
  check(st3.activity.procedures.every((p) => !('enforceSteps' in p)) && st3.activity.runs.every((r) => !('refusals' in r)), 'monitoring : aucun champ de plus');
  await Promise.all([eve.close(), admin3.close()]);
  await stopServer();

  /* ============================================================================================ 6. banc d'essai */
  section('6. Banc d’essai complet (serveur éphémère)');
  const docs = (id) => ({ model: JSON.parse(readFileSync(path.join(DOMS, `${id}.xrm.json`), 'utf8')), scene: JSON.parse(readFileSync(path.join(DOMS, `${id}.xrs.json`), 'utf8')) });
  const b1 = await runBench(docs('labo-procedure'), { layers: ['structure', 'instanciation', 'procedures'] });
  const P = b1.layers.find((l) => l.id === 'procedures');
  const chk = P.findings.find((f) => f.code === 'enforced-steps-checked');
  check(P.status === 'ok' && chk && /2\/2 action\(s\) hors étape refusée\(s\), 2\/2 action\(s\) attendue\(s\) acceptée\(s\), appareil inadapté refusé : 1\/1/.test(chk.message), 'procédures imposées : hors étape refusé, attendu accepté, appareil inadapté refusé', J({ status: P.status, findings: P.findings }));
  check(P.data.dynamic?.enforcedSteps?.length === 2 && P.data.dynamic.enforcedSteps.every((r) => r.offStep?.refused && r.expected?.passed), 'données dynamiques : une ligne par procédure imposée', J(P.data.dynamic?.enforcedSteps));
  const b2 = await runBench(docs('m2-obs'), { layers: ['structure', 'procedures'] });
  check(!b2.layers.find((l) => l.id === 'procedures').findings.some((f) => /^enforced-/.test(f.code)), 'domaine observé : aucun constat de procédure imposée');
} catch (e) {
  failures++;
  console.error(' FAIL  exception :', e);
  if (server) console.error(server.output().slice(-2000));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* fichiers encore ouverts sous Windows : sans conséquence */ }
}

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
