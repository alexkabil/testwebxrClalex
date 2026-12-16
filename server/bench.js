// Banc d’essai de domaine (lot 3) — l’exécution : part statique (domaincheck.js) + part DYNAMIQUE jouée dans un serveur ÉPHÉMÈRE, isolé du monde vivant.
// Voir docs/17-banc-d-essai-metaadmin.md.
//
// Le serveur éphémère est un PROCESSUS FILS qui lance le même `server/index.js` que le vrai serveur, avec :
//   - une commande et des arguments FIXES (jamais un chemin venu du réseau : le domaine est désigné par un IDENTIFIANT de la bibliothèque, résolu
//     DANS la liste des dossiers configurés, puis COPIÉ par un lecteur borné et confiné dans un dossier temporaire) ;
//   - un port aléatoire, en boucle locale seulement (BIND_HOST=127.0.0.1) ; un DATA_DIR temporaire (le monde vivant n’est jamais lu ni écrit) ;
//   - un environnement réduit à une liste blanche (aucun jeton, aucune option d’ouverture au réseau) ;
//   - XR_SANDBOX=1 : l’administration du serveur éphémère n’est pas soumise aux droits du domaine candidat (le banc doit pouvoir le piloter ; les
//     droits sont jugés par la couche « Rôles », pas en bloquant le banc) ;
//   - la mémoire bornée (--max-old-space-size) ; durée bornée (délai global) ; UN SEUL banc à la fois ;
//   - un arrêt GARANTI : le fils est tué et le dossier temporaire supprimé à la fin, en cas d’échec, d’annulation ou de délai dépassé.
// Les participants sont SIMULÉS : clients scriptés (humains) et agents du moteur d’agents, graine fixe. L’horloge n’est pas accélérée (le serveur
// n’a pas d’horloge injectable) ; les agents du banc se téléportent pour aller vite.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { checkStatic, buildReport, LAYER_IDS, DYNAMIC_LAYERS, Layer } from './domaincheck.js';
import { sceneFileFor } from './domain.js';
import { boundedReader } from './domainlib.js';
import { candidateValues } from './agents.js';
import { World } from './world.js';
import { hash32 } from '../public/js/prng.js';
import { declarationFields, recordedDevice, capsFor, simulatedDevice, simulatedLocomotion, kindLabel } from '../public/js/system.js';
import { getPropValue, setPropValue, ROLE, actionsOf, interactionFor, hasDeviceInteraction, representationFor, hasDeviceRepresentation, missingCaps, stepNeeds, deviceFitness, parseStepAction } from '../public/js/metamodel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENTRY = path.join(ROOT, 'server', 'index.js');

export const BENCH_LIMITS = {
  totalMs: 150_000,        // délai global du banc (statique + dynamique)
  startMs: 30_000,         // démarrage du serveur éphémère
  procMs: 30_000,          // une procédure
  agentMs: 8_000,          // fenêtre d’observation des agents
  maxHeapMb: 256,          // mémoire du serveur éphémère
};
const SANDBOX_PREFIX = 'xr-bench-';
const ENV_KEEP = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'COMSPEC', 'PATHEXT'];

const sleepRaw = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

export class BenchAbort extends Error {
  constructor(reason) { super(reason === 'timeout' ? 'délai global dépassé' : 'banc annulé'); this.reason = reason; }
}

/* ============================================================================================ serveur éphémère */
const liveChildren = new Set();
process.once('exit', () => { for (const c of liveChildren) { try { c.kill(); } catch { /* déjà mort */ } } });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/**
 * Démarre le serveur éphémère sur une COPIE du domaine candidat. Toujours terminé par `stop()` (fils tué, dossier supprimé).
 * @param {{model:object, scene:object}} docs  documents déjà lus et validés par le banc (jamais un chemin)
 */
async function startSandbox(docs, { startMs, signal }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), SANDBOX_PREFIX));
  const sb = { dir, pid: null, port: null, child: null, output: [], stopped: false, removed: false };
  sb.stop = async () => {
    if (sb.stopped) return;
    sb.stopped = true;
    const c = sb.child;
    if (c) {
      liveChildren.delete(c);
      if (c.exitCode === null && c.signalCode === null) {
        const done = new Promise((r) => c.once('exit', r));
        try { c.kill(); } catch { /* déjà mort */ }
        await Promise.race([done, sleepRaw(3000)]);
        if (c.exitCode === null && c.signalCode === null) { try { c.kill('SIGKILL'); } catch { /* déjà mort */ } await Promise.race([done, sleepRaw(2000)]); }
      }
    }
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }); } catch { /* vérifié ci-dessous */ }
    sb.removed = !fs.existsSync(dir);
  };
  try {
    fs.mkdirSync(path.join(dir, 'domains')); fs.mkdirSync(path.join(dir, 'data'));
    const modelFile = path.join(dir, 'domains', 'bench.xrm.json');
    fs.writeFileSync(modelFile, J(docs.model)); fs.writeFileSync(sceneFileFor(modelFile), J(docs.scene));
    const http = await freePort(); let https = await freePort();
    while (https === http) https = await freePort();
    const env = {};
    for (const k of ENV_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k];
    Object.assign(env, { HTTP_PORT: String(http), HTTPS_PORT: String(https), BIND_HOST: '127.0.0.1', DATA_DIR: path.join(dir, 'data'), DOMAIN: modelFile, DOMAINS_DIR: path.join(dir, 'domains'), XR_SANDBOX: '1' });
    // commande et arguments FIXES ; rien de ce que le réseau envoie n’entre dans la ligne de commande
    const child = spawn(process.execPath, [`--max-old-space-size=${BENCH_LIMITS.maxHeapMb}`, SERVER_ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    sb.child = child; sb.pid = child.pid; sb.port = http;
    liveChildren.add(child);
    const keep = (d) => { for (const l of String(d).split('\n')) if (l.trim()) { sb.output.push(l); if (sb.output.length > 120) sb.output.shift(); } };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const t0 = Date.now();
    for (;;) {
      if (signal?.aborted) throw new BenchAbort(signal.reason ?? 'cancel');
      if (child.exitCode !== null) throw new Error(`le serveur éphémère s’est arrêté (code ${child.exitCode}) : ${sb.output.slice(-6).join(' | ')}`);
      try { const r = await fetch(`http://127.0.0.1:${http}/api/state`, { signal: AbortSignal.timeout(1500) }); if (r.ok) break; } catch { /* pas encore prêt */ }
      if (Date.now() - t0 > startMs) throw new Error(`le serveur éphémère ne démarre pas en ${Math.round(startMs / 1000)} s : ${sb.output.slice(-6).join(' | ')}`);
      await sleepRaw(200);
    }
    return sb;
  } catch (e) { await sb.stop(); throw e; }
}

/* ===================================================================================================== clients */
class SimClient {
  constructor(port, { role = 'player', name = 'Banc', token = null, declare = null, query = '' } = {}) {
    this.name = name; this.msgs = []; this.role = role; this.closed = false; this.welcome = null; this.id = null;
    this.ws = new WebSocket(role === 'player' ? `ws://127.0.0.1:${port}/ws` : `ws://127.0.0.1:${port}/ws?role=${role}${query}`);   // lot D : `query` = « &level=meta » pour créer un billet de test dans le bac à sable
    this.ready = new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error(`${name} : connexion impossible`)), 8000);
      this.ws.on('open', () => {
        if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: token ?? `bench-${name}`, ua: 'banc-essai', ...(declare ?? {}) }));
        else { clearTimeout(to); resolve(); }
      });
      this.ws.on('message', (d) => { let m; try { m = JSON.parse(d); } catch { return; } this.msgs.push(m); if (m.t === 'welcome') { this.welcome = m; this.id = m.id; clearTimeout(to); resolve(); } });
      this.ws.on('error', (e) => { clearTimeout(to); reject(e); });
      this.ws.on('close', () => { this.closed = true; });
    });
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(J(o)); }
  mark() { return this.msgs.length; }
  since(i, t) { return this.msgs.slice(i).filter((m) => (t ? m.t === t : true)); }
  async barrier(ms = 3000) {
    const ts = Math.floor(Math.random() * 1e9);
    this.send({ t: 'ping', ts });
    const end = Date.now() + ms;
    while (Date.now() < end) { if (this.msgs.some((m) => m.t === 'pong' && m.ts === ts)) return true; await sleepRaw(5); }
    return false;
  }
  async close() { if (this.ws.readyState <= 1) { this.ws.close(); await Promise.race([new Promise((r) => this.ws.once('close', r)), sleepRaw(500)]); } }
}

/* ======================================================================================================== aides */
const stateOf = async (port) => (await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(4000) })).json();

function makeWait(signal) {
  const check = () => { if (signal?.aborted) throw new BenchAbort(signal.reason ?? 'cancel'); };
  const sleep = async (ms) => { const end = Date.now() + ms; while (Date.now() < end) { check(); await sleepRaw(Math.min(100, end - Date.now())); } check(); };
  const waitFor = async (fn, ms, step = 150) => { const end = Date.now() + ms; for (;;) { check(); const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleepRaw(step); } };
  return { check, sleep, waitFor };
}

/** Le domaine du serveur éphémère : une copie du modèle, avec — si on en a besoin — une classe d’agent « participant simulé » du banc. */
function sandboxModel(modelDoc, { inject }) {
  const model = JSON.parse(J(modelDoc));
  if (!inject) return { model, injected: null, procClass: new Map() };
  const taken = new Set((model.agents ?? []).map((a) => a.id));
  let id = 'BancEssai';
  for (let n = 2; taken.has(id); n++) id = `BancEssai${n}`;
  model.agents = [...(model.agents ?? []), { id, mode: 'procedure', locomotion: 'teleport', speed: 6, perception: { radius: 300, fov: 360 }, description: 'Participant simulé du banc d’essai (copie temporaire, jamais enregistrée).' }];
  // lot D : une procédure dont des étapes EXIGENT un appareil est jouée par un participant simulé qui SIMULE un appareil qui convient (le premier du vocabulaire qui satisfait toutes ses étapes) ;
  // sans appareil qui convienne, le participant ordinaire (sans appareil) la joue et le banc le dit (étape bloquée)
  const procClass = new Map();
  for (const pr of Array.isArray(model.organisation?.procedures) ? model.organisation.procedures : []) {
    const steps = Array.isArray(pr?.steps) ? pr.steps.filter((s) => s && typeof s === 'object') : [];
    if (!steps.some((s) => stepNeeds(pr, s).length)) continue;
    const kind = ['computer', 'xr-headset', 'smartphone', 'tablet', 'other'].find((k) => steps.every((s) => deviceFitness(stepNeeds(pr, s), simulatedDevice(k)).ok));
    if (!kind) continue;
    const cid = `BancEssai-${kind}`;
    if (!model.agents.some((a) => a.id === cid) && !taken.has(cid)) model.agents.push({ id: cid, mode: 'procedure', simulates: kind, speed: 6, perception: { radius: 300, fov: 360 }, description: `Participant simulé du banc d’essai qui simule : ${kindLabel(kind)} (copie temporaire, jamais enregistrée).` });
    procClass.set(pr.id, { id: cid, kind });
  }
  return { model, injected: id, procClass };
}

/* ================================================================================================= couches dynamiques */
/** Procédures : exécutées pour de bon par des participants simulés (agents du banc, graine fixe). */
async function dynProcedures({ port, L, ctx, helpers, admin, injected, procClass, limits }) {
  const procs = ctx.model.organisation.procedures;
  const { waitFor, sleep } = helpers;
  const results = [];
  const roleDefs = ctx.model.organisation.roles;
  for (const p of procs) {
    const where = `procédure ${p.id}`;
    const stepRoles = [...new Set(p.steps.map((s) => s.role))];
    const spawn = [];
    const humanOnly = [];
    for (const r of stepRoles) {
      if (r === ROLE.PARTICIPANT) continue;
      const def = roleDefs.find((d) => d.id === r);
      if (def?.actorKind === 'human') humanOnly.push(r); else spawn.push(r);
    }
    if (humanOnly.length) L.warn('procedure-human-only', where, `étape(s) réservée(s) à des humains (rôle ${humanOnly.join(', ')}, actorKind: "human") : un participant simulé ne peut pas les faire, la procédure ne peut pas être jouée jusqu’au bout par le banc`, 'jouez-la vous-même (« Jouer en tant que… ») avec ce rôle');
    const plan = [{ role: null, name: 'Banc-1' }, ...spawn.map((r, i) => ({ role: r, name: `Banc-${r}`.slice(0, 20), i }))];
    const ids = [];
    for (const [i, a] of plan.entries()) {
      const i0 = admin.mark();
      admin.send({ t: 'a:agent', op: 'add', class: procClass?.get(p.id)?.id ?? injected, name: a.name, seed: hash32(`bench:${p.id}:${i}`) % 2147483647, ...(a.role ? { role: a.role } : {}) });
      const ok = await waitFor(() => admin.since(i0).find((m) => m.t === 'admin:agents' || m.t === 'admin:error'), 3000);
      if (!ok || ok.t === 'admin:error') { L.warn('procedure-agent-refused', where, `participant simulé « ${a.name} » refusé : ${ok?.msg ?? 'pas de réponse'}`); continue; }
      const ag = (ok.agents ?? []).find((x) => x.name === a.name);
      if (ag) ids.push(ag.id);
    }
    if (!ids.length) { results.push({ procedure: p.id, started: 0 }); continue; }
    const t0 = Date.now();
    admin.send({ t: 'a:procedure', op: 'start', id: p.id });
    const limit = Math.min(limits.procMs, (p.timeLimitSec ?? 20) * 1000 + 3000);
    let finished = [], running = [];
    const done = await waitFor(async () => {
      const s = await stateOf(port);
      const mine = (s.activity?.recent ?? []).filter((r) => r.procedure === p.id);
      running = (s.activity?.runs ?? []).filter((r) => r.procedure === p.id);
      finished = mine;
      return (mine.length > 0 || Date.now() - t0 > 2500) && running.length === 0;
    }, limit, 250);
    const ms = Date.now() - t0;
    const total = p.steps.length;
    if (!done && running.length) {
      for (const r of running) {
        const blocked = r.active.filter((x) => !x.ready || x.blocked);
        L.error('procedure-stuck', where, `exécution ${r.id} (${r.actors.map((a) => a.name).join(', ')}) toujours en cours après ${Math.round(ms / 1000)} s : ${r.steps}/${total} étape(s) faite(s)${r.detours ? `, ${plural(r.detours, 'détour')}` : ''}${blocked.length ? ` ; bloquée à ${blocked.map((x) => `« ${x.step} » (rôle ${x.role}${x.missing?.length ? ` : ${x.missing.join(' ; ')}` : ''})`).join(', ')}` : ''}`, 'vérifiez les préconditions de l’étape, les droits du rôle et la présence d’objets de la bonne classe');
      }
    } else if (!finished.length && !running.length) {
      L.warn('procedure-not-started', where, 'aucune exécution n’a démarré (précondition de la procédure fausse, ou aucun acteur ne tient le rôle de l’étape d’entrée)', 'vérifiez preconditions et le rôle de l’étape d’entrée');
    }
    for (const f of finished) {
      const ok = f.status === 'success';
      const who = (f.actors ?? []).map((a) => a.name ?? a.id).join(', ');
      if (ok) L.info('procedure-ok', where, `réussie par ${who} en ${(f.durationMs / 1000).toFixed(1)} s : ${f.steps}/${total} étape(s), ${plural(f.detours, 'détour')}`);
      else L.error('procedure-failed', where, `terminée en « ${f.status} » pour ${who} après ${(f.durationMs / 1000).toFixed(1)} s : ${f.steps}/${total} étape(s), ${plural(f.detours, 'détour')}`, 'ouvrez le monitoring pour voir l’étape bloquée');
    }
    if (procClass?.get(p.id)) L.info('procedure-device-played', where, `jouée par des participants simulés qui simulent : ${kindLabel(procClass.get(p.id).kind)} (la procédure exige un appareil ; participants simulés, pas des personnes)`);
    results.push({ procedure: p.id, started: ids.length, ...(procClass?.get(p.id) ? { simulates: procClass.get(p.id).kind } : {}), durationMs: ms, finished: finished.map((f) => ({ status: f.status, durationMs: f.durationMs, steps: f.steps, detours: f.detours })), stuck: running.length });
    admin.send({ t: 'a:procedure', op: 'stop', id: p.id });
    for (const id of ids) admin.send({ t: 'a:agent', op: 'remove', id });
    admin.send({ t: 'a:reset' });
    await sleep(300);
  }
  L.data.dynamic = { procedures: results, note: 'participants simulés : agents du banc (graine fixe) ; horloge réelle, téléportation' };
}

/** Agents : chaque classe est lancée dans le bac à sable et observée quelques secondes. */
async function dynAgents({ port, L, ctx, helpers, admin, limits }) {
  const { sleep } = helpers;
  const classes = ctx.model.agents;
  const start = await stateOf(port);
  const live = new Map((start.agents?.agents ?? []).map((a) => [a.class, a.id]));
  const spawned = [];
  for (const [i, c] of classes.entries()) {
    if (live.has(c.id)) continue;
    const i0 = admin.mark();
    const decl = (ctx.scene?.agents ?? []).find((d) => d.class === c.id);   // lot D : le rôle que la scène donne à cet agent (sans lui, un agent « Operateur » resterait inerte)
    admin.send({ t: 'a:agent', op: 'add', class: c.id, name: `Banc ${c.id}`.slice(0, 20), seed: hash32(`bench:agent:${c.id}`) % 2147483647, ...(decl?.role ? { role: decl.role } : {}) });
    await helpers.waitFor(() => admin.since(i0).find((m) => m.t === 'admin:agents' || m.t === 'admin:error'), 3000);
    void i;
  }
  for (const p of ctx.model.organisation.procedures) admin.send({ t: 'a:procedure', op: 'start', id: p.id });   // les agents « procedure » n’ont de travail que si une procédure tourne
  const samples = [];
  const t0 = Date.now();
  while (Date.now() - t0 < limits.agentMs) { await sleep(500); const s = await stateOf(port); samples.push({ at: Date.now() - t0, agents: s.agents?.agents ?? [], stats: s.agents?.stats ?? {} }); }
  const first = samples[Math.floor(samples.length / 2) - 1] ?? samples[0], last = samples.at(-1);
  const per = [];
  for (const c of classes) {
    const mine = last.agents.filter((a) => a.class === c.id);
    if (!mine.length) { L.warn('agent-not-running', `agent ${c.id}`, 'aucun agent de cette classe n’a pu entrer dans le bac à sable', 'voyez les avertissements du serveur éphémère'); continue; }
    for (const a of mine) {
      const before = first?.agents.find((x) => x.id === a.id);
      const idle = a.mode === 'idle';
      const row = { id: a.id, name: a.name, class: c.id, mode: a.mode, decisions: a.stats.decisions, acts: a.stats.acts, denied: a.stats.denied, state: a.state, machine: a.machine };
      per.push(row);
      const where = `agent ${c.id} (« ${a.name} », mode ${a.mode})`;
      if (c.simulates) {   // lot D : l'agent qui SIMULE un appareil doit se comporter selon cet appareil (locomotion déduite des capacités, restreinte jamais élargie)
        const want = simulatedLocomotion(simulatedDevice(c.simulates).caps, c.locomotion);
        row.simulates = a.simulates ?? null; row.locomotion = a.locomotion ?? null;
        if (a.simulates !== c.simulates || a.locomotion !== want) L.error('agent-simulates-mismatch', where, `l’agent simule « ${a.simulates ?? 'rien'} » et se déplace en « ${a.locomotion ?? '?'} » alors que le modèle donne « ${c.simulates} » et « ${want} »`, 'le serveur et le modèle doivent déduire la locomotion de l’appareil simulé de la même façon');
        else L.info('agent-simulates-ok', where, `simule ${kindLabel(c.simulates)} et se déplace en « ${want} » comme le modèle le prévoit (participant simulé, pas une personne)`);
      }
      if (idle && !c.behavior) L.info('agent-idle-ok', where, 'immobile par construction (mode idle, aucune machine)');
      else if (a.stats.acts === 0 && !(idle && a.machine)) L.warn('agent-inert', where, `inerte : ${a.stats.decisions} décision(s), 0 action en ${Math.round(limits.agentMs / 1000)} s`, 'vérifiez son mode, ses buts, les procédures et les rôles qu’il tient');
      else if (a.stats.acts > 0 && a.stats.denied >= Math.max(3, a.stats.acts * 0.6)) L.warn('agent-denied', where, `${a.stats.denied} action(s) refusée(s) sur ${a.stats.acts} : l’agent insiste sur des actions que le serveur refuse`, 'vérifiez les droits de ses rôles (allowedActions, writableBy)');
      else if (a.state === 'blocked') L.warn('agent-blocked', where, `bloqué : ${a.step ?? 'aucune étape faisable'} (${a.stats.acts} action(s) avant le blocage)`, 'une condition de l’étape n’est jamais satisfaite pour cet agent : rôle, objet de la bonne classe, précondition');
      else if (!idle && before && a.stats.acts === before.stats.acts && a.state !== 'idle') L.warn('agent-stuck', where, `immobilisé : aucune action dans la seconde moitié de l’observation alors qu’il est « ${a.state} » (${a.stats.acts} au total)`, 'l’agent attend quelque chose qui ne vient pas');
      else if (!idle && before && a.stats.acts === before.stats.acts) L.info('agent-done', where, `au repos après ${a.stats.acts} action(s) : plus rien à faire (procédure terminée ou but atteint)`);
      else L.info('agent-active', where, `actif : ${a.stats.decisions} décision(s), ${a.stats.acts} action(s)${a.stats.denied ? `, ${a.stats.denied} refusée(s)` : ''}`);
    }
  }
  const st = last.stats;
  if (st.skipped > 0) L.warn('agents-budget', 'moteur d’agents', `budget de calcul dépassé : ${st.skipped} décision(s) reportée(s) (tick max ${st.maxTickMs} ms)`, 'réduisez le nombre d’agents ou la complexité de leurs buts');
  else if (st.maxTickMs > 8) L.warn('agents-budget', 'moteur d’agents', `tick le plus long : ${st.maxTickMs} ms (budget 8 ms par tick)`);
  L.data.dynamic = { observedMs: limits.agentMs, agents: per, engine: st };
  for (const p of ctx.model.organisation.procedures) admin.send({ t: 'a:procedure', op: 'stop', id: p.id });
  for (const a of last.agents) if (!live.has(a.class) || live.get(a.class) !== a.id) admin.send({ t: 'a:agent', op: 'remove', id: a.id });
  admin.send({ t: 'a:reset' });
}

/** Comportements, côté serveur : le protocole réel (sélection, désélection, départ) sur un objet de chaque classe à machine. */
async function dynBehaviors({ port, L, ctx, helpers, admin }) {
  const { waitFor } = helpers;
  const s0 = await stateOf(port);
  const byClass = new Map();
  for (const o of s0.objects) if (o.classId && o.selectable !== false && !byClass.has(o.classId)) byClass.set(o.classId, o.id);
  const withMachine = [...byClass].filter(([cid]) => ctx.domain.classOf(cid).machine);
  let A = new SimClient(port, { name: 'BancA' });
  const B = new SimClient(port, { name: 'BancB' });
  await Promise.all([A.ready, B.ready]);
  const rows = [];
  // lot M3 : actions 3D vues par un joueur (objAdd = spawn, objRemove = despawn, objUpdate qui change la position = move)
  const seen3d = { added: [], removed: [], moved: new Set(), clips: new Set() };
  const look3d = (msgs, before) => {
    for (const m of msgs) {
      if (m.t === 'objAdd' && m.obj?.id) seen3d.added.push({ id: m.obj.id, classId: m.obj.classId ?? null });
      else if (m.t === 'objRemove') seen3d.removed.push(m.id);
      else if (m.t === 'objUpdate' && m.obj?.id) {
        const b = before.get(m.obj.id);
        if (b && JSON.stringify(b.p) !== JSON.stringify(m.obj.p)) seen3d.moved.add(m.obj.id);
        if (b && (b.anim?.clip ?? '') !== (m.obj.anim?.clip ?? '')) seen3d.clips.add(m.obj.id);
        before.set(m.obj.id, m.obj);
      }
    }
  };
  const before = new Map(s0.objects.map((o) => [o.id, o]));
  const played = new Set();
  const playOne = async (cid, oid) => {
    played.add(cid);
    const where = `serveur éphémère — classe ${cid}, objet ${oid}`;
    const start = A.mark();
    const gone = () => A.since(start).some((m) => m.t === 'objRemove' && m.id === oid);
    const done = (row) => { look3d(A.since(start), before); rows.push(row); };
    let i = A.mark();
    A.send({ t: 'select', id: oid }); await A.barrier();
    const got = A.since(i);
    const deny = got.find((m) => m.t === 'deny');
    if (deny) { L.error('server-select-denied', where, `la sélection d’un objet libre est refusée par le serveur (${deny.reason})`, 'vérifiez les gardes de la machine et les droits du rôle'); return done({ class: cid, select: `deny:${deny.reason}` }); }
    if (gone()) return done({ class: cid, object: oid, select: 'ok', despawned: 'select' });   // lot M3 : la machine retire l'objet qu'on sélectionne
    if (!got.some((m) => m.t === 'sel' && m.by === A.id)) L.error('server-select-silent', where, 'la sélection n’a produit ni propriétaire (sel) ni refus (deny) : le serveur ne répond pas');
    i = B.mark(); B.send({ t: 'select', id: oid }); await B.barrier();
    i = A.mark(); A.send({ t: 'deselect', id: oid }); await A.barrier();
    if (gone()) return done({ class: cid, object: oid, select: 'ok', despawned: 'deselect' });   // lot M3 : objet jeté quand on le lâche
    A.send({ t: 'select', id: oid }); await A.barrier();
    look3d(A.since(start), before);
    await A.close();   // le joueur part en tenant l’objet : le serveur doit le libérer
    const freed = await waitFor(async () => { const s = await stateOf(port); const o = s.objects.find((x) => x.id === oid); return !o || o.sel === null; }, 3000, 100);
    if (!freed) L.error('server-leave-keeps', where, 'après le départ du joueur qui le tenait, l’objet reste tenu par un absent', 'une transition « user.leave » doit libérer l’objet');
    rows.push({ class: cid, object: oid, select: 'ok', leaveFrees: !!freed });
    A = new SimClient(port, { name: 'BancA' }); await A.ready;
  };
  try {
    for (const [cid, oid] of withMachine.slice(0, 6)) await playOne(cid, oid);
    // lot M3 : les classes à machine absentes de la scène mais apparues par spawn pendant le banc sont jouées à leur tour
    for (const a of seen3d.added) {
      if (played.size >= 8 || !a.classId || played.has(a.classId) || !ctx.domain.classOf(a.classId).machine || seen3d.removed.includes(a.id)) continue;
      await playOne(a.classId, a.id);
    }
  } finally { await A.close().catch(() => {}); await B.close().catch(() => {}); }
  const n3d = seen3d.added.length + seen3d.removed.length + seen3d.moved.size + seen3d.clips.size;
  if (n3d) L.info('actions-3d-observed', 'serveur éphémère', `actions 3D vues par un joueur : ${plural(seen3d.added.length, 'apparition')} (spawn), ${plural(seen3d.removed.length, 'disparition')} (despawn), ${plural(seen3d.moved.size, 'objet')} déplacé(s) (move), ${plural(seen3d.clips.size, 'clip')} changé(s) (playClip)`);
  void admin;
  // ce que le serveur éphémère a journalisé d’anormal pendant le banc
  const s1 = await stateOf(port);
  const logs = (s1.logs ?? []).filter((e) => (e.level === 'error' || e.level === 'warn') && ['behavior', 'activity', 'agent', 'server'].includes(e.cat));
  const seen = new Set();
  for (const e of logs) { if (seen.has(e.msg)) continue; seen.add(e.msg); (e.level === 'error' ? L.error : L.warn).call(L, 'server-log', `journal du serveur éphémère [${e.cat}]`, e.msg.slice(0, 300), 'avertissement émis par le moteur pendant le banc'); }
  L.data.dynamic = { server: rows, note: `protocole réel joué sur ${plural(rows.length, 'objet')} (une classe à machine chacun)`, ...(n3d ? { actions3d: { added: seen3d.added.length, removed: seen3d.removed.length, moved: seen3d.moved.size, clips: seen3d.clips.size } } : {}) };
}

/**
 * Lot M1 : contraintes IMPOSÉES (enforceConstraints), côté serveur. Pour un objet de chaque classe à contrainte imposée : un joueur le prend puis règle chaque
 * propriété qu'il peut écrire avec des valeurs candidates ; un monde LOCAL (copie de l'objet tel que le serveur l'a diffusé) dit si la valeur violerait
 * une contrainte imposée. Le serveur doit refuser (deny, cause « constraint ») EXACTEMENT ces réglages-là, et accepter les autres.
 */
/** Au plus n valeurs RÉPARTIES sur la liste (les bornes comprises), pour atteindre les deux bouts d’un intervalle. */
const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]));
async function dynConstraints({ port, L, ctx, admin, helpers }) {
  const dom = ctx.domain;
  if (!dom?.enforcing) return;
  const s0 = await stateOf(port);
  const picks = new Map();
  for (const o of s0.objects) if (o.classId && o.selectable !== false && dom.enforced.has(o.classId) && !picks.has(o.classId)) picks.set(o.classId, o.id);
  if (!picks.size) { L.info('enforced-no-object', 'contraintes imposées', 'aucune instance sélectionnable d’une classe à contrainte imposée : le refus n’est pas joué sur le serveur'); return; }
  const local = World.candidate(dom, { checkConstraints: false });   // le monde initial, sans contrôle : on y reporte chaque réglage pour prévoir la réponse du serveur
  const c = new SimClient(port, { name: 'BancContraintes' });
  await c.ready;
  const rows = [];
  try {
    for (const [cid, oid] of [...picks].slice(0, 6)) {
      const where = `contraintes imposées — classe ${cid}, objet ${oid}`;
      let i = c.mark(); c.send({ t: 'select', id: oid }); await c.barrier();
      const deny = c.since(i).find((m) => m.t === 'deny');
      if (deny) { L.info('enforced-select-denied', where, `objet non pris (${deny.reason}${deny.cause ? ` / ${deny.cause}` : ''}) : réglages non joués`); continue; }
      const heldRoles = c.welcome.effectiveRoles ?? c.welcome.roles ?? [];
      const cls = c.welcome.domain?.classes?.[cid];
      const props = (cls?.properties ?? []).filter((q) => q.writableBy?.some((r) => heldRoles.includes(r)) && !q.editableOn?.length).slice(0, 6)
        .map((p) => dom.classOf(cid).properties.find((q) => q.name === p.name)).filter(Boolean);
      const tried = [];
      // le monde local suit l'objet tel que le serveur l'a diffusé ; prédiction : la valeur violerait-elle une contrainte imposée ?
      const follow = () => {
        const server = (c.since(0, 'objUpdate').filter((m) => m.obj.id === oid).at(-1)?.obj) ?? c.welcome.objects.find((o) => o.id === oid);
        const lo = local.objects.get(oid);
        if (!lo || !server) return null;
        if (server.values) lo.values = JSON.parse(JSON.stringify(server.values));
        if (server.exp) lo.exp = JSON.parse(JSON.stringify(server.exp));
        return lo;
      };
      const predict = (lo, prop, v) => {
        const before = getPropValue(lo, prop);
        setPropValue(lo, prop, v);
        const x = local.constraintViolations({ focus: new Set([oid]) })[0] ?? null;
        setPropValue(lo, prop, before);
        return x;
      };
      const attempt = async (prop, v, expect) => {
        const i2 = c.mark(); c.send({ t: 'setParam', id: oid, key: prop.name, value: v }); await c.barrier();
        const got = c.since(i2);
        const refused = got.find((m) => m.t === 'deny' && m.cause === 'constraint');
        const other = got.find((m) => m.t === 'deny' && m.cause !== 'constraint');
        tried.push({ property: prop.name, value: v, expectDenied: !!expect, denied: !!refused, constraint: refused?.constraint ?? null });
        if (expect && !refused) L.error('enforced-not-refused', `${where} propriété ${prop.name}`, `la valeur ${J(v)} viole ${expect.constraint} mais le serveur l’a ${other ? `refusée pour une autre raison (${other.reason})` : 'ACCEPTÉE'}`, 'le serveur doit refuser tout réglage qui viole une contrainte imposée (cause « constraint »)');
        else if (!expect && refused) L.error('enforced-wrongly-refused', `${where} propriété ${prop.name}`, `la valeur ${J(v)} ne viole aucune contrainte imposée selon le modèle, mais le serveur l’a refusée (${refused.constraint})`, 'le serveur et le modèle doivent évaluer les contraintes de la même façon');
      };
      // à chaque tour : (1) toutes les valeurs candidates qui VIOLERAIENT dans l'état courant (refus attendu : l'état ne change pas), puis (2) UN réglage
      // permis (propriété suivante) pour changer d'état — ainsi une contrainte qui lie deux propriétés (réglée ⇒ température ≤ 25) est atteinte. Borné.
      let budget = 40;
      for (let round = 0; round <= props.length && budget > 0; round++) {
        for (const prop of props) for (const v of spread(candidateValues(prop), 6)) {
          const lo = follow(); if (!lo || budget <= 0) break;
          if (JSON.stringify(getPropValue(lo, prop)) === JSON.stringify(v)) continue;
          const x = predict(lo, prop, v);
          if (x && !tried.some((t) => t.property === prop.name && J(t.value) === J(v) && t.expectDenied && t.round === round)) { budget--; await attempt(prop, v, x); tried.at(-1).round = round; }
        }
        const prop = props[round];
        if (!prop) break;
        const lo = follow(); if (!lo) break;
        const v = spread(candidateValues(prop), 6).find((x) => JSON.stringify(getPropValue(lo, prop)) !== JSON.stringify(x) && !predict(lo, prop, x));
        if (v !== undefined && budget-- > 0) await attempt(prop, v, null);
      }
      i = c.mark(); c.send({ t: 'deselect', id: oid }); await c.barrier();
      rows.push({ class: cid, object: oid, tried });
    }
  } finally { await c.close(); }
  admin.send({ t: 'a:reset' });
  await helpers.sleep(150);
  const n = rows.reduce((a, r) => a + r.tried.length, 0), refused = rows.reduce((a, r) => a + r.tried.filter((t) => t.denied).length, 0);
  L.info('enforced-checked', 'contraintes imposées', `${plural(n, 'réglage')} joué(s) sur ${plural(rows.length, 'objet')} : ${refused} refusé(s) pour contrainte imposée, exactement ceux que le modèle prévoit${rows.some((r) => r.tried.some((t) => t.expectDenied)) ? '' : ' (aucune valeur candidate ne violait de contrainte : refus non observé)'}`);
  L.data.dynamic = { ...(L.data.dynamic ?? {}), enforced: rows };
}

/**
 * Lot M2 : procédures IMPOSÉES (enforceSteps), jouées sur le serveur éphémère par un joueur du banc qui tient le rôle de l'étape d'entrée :
 * une action HORS ÉTAPE (sélection d'un objet que l'étape d'entrée n'attend pas) doit être refusée avec la cause « procedure » ; l'action ATTENDUE
 * (sélection d'un objet de la bonne classe) doit passer. Si l'étape d'entrée exige un appareil, un second joueur à l'appareil inadapté doit être refusé.
 */
const KIND_ORDER = ['computer', 'xr-headset', 'smartphone', 'tablet', 'other'];
async function dynEnforcedSteps({ port, L, ctx, admin, helpers }) {
  const procs = ctx.model.organisation.procedures.filter((p) => p.enforceSteps).slice(0, 4);
  if (!procs.length) return;
  const rows = [];
  const s0 = await stateOf(port);
  const chainOf = (o) => ctx.domain.classOf(o.classId)?.chain ?? [o.classId];
  for (const p of procs) {
    const where = `procédure imposée ${p.id}`;
    const entry = p.steps.find((s) => s.id === (p.entry ?? p.steps[0]?.id));
    if (!entry) continue;
    const needs = stepNeeds(p, entry);
    const fits = (k) => deviceFitness(needs, simulatedDevice(k)).ok;
    const good = needs.length ? KIND_ORDER.find(fits) : null, bad = needs.length ? KIND_ORDER.find((k) => !fits(k)) : null;
    const row = { procedure: p.id, entry: entry.id, offStep: null, expected: null, ...(needs.length ? { device: { fits: good ?? null, unfit: bad ?? null, refused: null } } : {}) };
    const c = new SimClient(port, { name: `Banc ${p.id}`.slice(0, 20), ...(good ? { declare: declarationFields(good, simulatedDevice(good).mode) } : {}) });
    const d = bad ? new SimClient(port, { name: `Banc ${bad}`.slice(0, 20), declare: declarationFields(bad, simulatedDevice(bad).mode) }) : null;
    try {
      await c.ready; if (d) await d.ready;
      let i = c.mark();
      admin.send({ t: 'a:procedure', op: 'start', id: p.id });
      const started = await helpers.waitFor(() => c.since(i, 'step').find((m) => m.procedure === p.id && m.status === 'start'), 3000);
      if (!started) { L.info('enforced-steps-not-started', where, `aucune exécution pour le joueur du banc (il ne tient pas le rôle « ${entry.role} » de l’étape d’entrée, ou une précondition de la procédure est fausse) : refus non joué`); rows.push(row); continue; }
      const act = parseStepAction(entry.action);
      const ofClass = (o) => !entry.on || chainOf(o).includes(entry.on);
      const objs = s0.objects.filter((o) => o.classId && o.selectable !== false);
      // 1. hors étape : une sélection que l'étape d'entrée n'attend pas
      const off = act?.kind === 'event' && act.event === 'user.select' ? objs.find((o) => !ofClass(o)) : objs[0];
      if (!off) L.info('enforced-steps-no-off-step', where, 'aucun objet sélectionnable hors de la classe attendue : la sélection hors étape n’est pas jouée');
      else {
        i = c.mark(); c.send({ t: 'select', id: off.id }); await c.barrier();
        const deny = c.since(i, 'deny').find((m) => m.cause === 'procedure');
        const sel = c.since(i, 'sel').find((m) => m.id === off.id && m.by === c.id);
        row.offStep = { object: off.id, refused: !!deny };
        if (!deny) L.error('enforced-steps-not-refused', `${where} — objet ${off.id}`, `la sélection de ${off.label ?? off.id} n’est attendue par aucune étape active, mais le serveur l’a ${sel ? 'ACCEPTÉE' : 'refusée pour une autre raison'}`, 'pendant une exécution imposée, une action hors étape doit être refusée (cause « procedure »)');
        if (sel) { c.send({ t: 'deselect', id: off.id }); await c.barrier(); }
      }
      // 2. l'appareil inadapté (étape d'entrée qui en exige un) : la sélection attendue est refusée
      const target = act?.kind === 'event' && act.event === 'user.select' ? objs.filter(ofClass).slice(0, 3) : [];
      if (d && target.length) {
        await helpers.waitFor(() => d.since(0, 'step').find((m) => m.procedure === p.id), 1500);   // présent au démarrage : il a son exécution (individuelle) ou participe (partagée)
        const k = d.mark(); d.send({ t: 'select', id: target[0].id }); await d.barrier();
        const deny = d.since(k, 'deny').find((m) => m.cause === 'procedure');
        row.device.refused = !!deny;
        if (!deny) L.error('enforced-steps-device-not-refused', `${where} — appareil ${kindLabel(bad)}`, `l’étape « ${entry.id} » exige un appareil que ${kindLabel(bad)} ne fournit pas, mais la sélection n’a pas été refusée par la procédure`, 'dans une procédure imposée, un appareil inadapté doit être refusé (cause « procedure »)');
        if (d.since(k, 'sel').find((m) => m.by === d.id)) { d.send({ t: 'deselect', id: target[0].id }); await d.barrier(); }
      }
      // 3. l'action attendue passe
      if (!target.length) L.info('enforced-steps-expected-not-played', where, `l’étape d’entrée « ${entry.id} » attend « ${entry.action} » : seule une sélection est jouée par le banc`);
      else {
        let passed = null;
        for (const o of target) {
          i = c.mark(); c.send({ t: 'select', id: o.id }); await c.barrier();
          if (c.since(i, 'sel').find((m) => m.id === o.id && m.by === c.id)) { passed = o; break; }
        }
        row.expected = { passed: !!passed, ...(passed ? { object: passed.id } : {}) };
        if (!passed) L.error('enforced-steps-expected-refused', where, `la sélection attendue par l’étape d’entrée « ${entry.id} » a été refusée sur ${target.map((o) => o.label ?? o.id).join(', ')}`, 'vérifiez les préconditions de l’étape d’entrée et les droits du rôle');
      }
    } finally {
      admin.send({ t: 'a:procedure', op: 'stop', id: p.id });
      await helpers.sleep(100);
      await c.close(); if (d) await d.close();
      admin.send({ t: 'a:reset' });
      await helpers.sleep(150);
    }
    rows.push(row);
  }
  const off = rows.filter((r) => r.offStep), ok = rows.filter((r) => r.expected?.passed);
  if (rows.length) L.info('enforced-steps-checked', 'procédures imposées', `${plural(rows.length, 'procédure imposée', 'procédures imposées')} jouée(s) : ${off.filter((r) => r.offStep.refused).length}/${off.length} action(s) hors étape refusée(s), ${ok.length}/${rows.filter((r) => r.expected).length} action(s) attendue(s) acceptée(s)${rows.some((r) => r.device) ? `, appareil inadapté refusé : ${rows.filter((r) => r.device?.refused).length}/${rows.filter((r) => r.device && r.device.refused !== null).length}` : ''}`);
  L.data.dynamic = { ...(L.data.dynamic ?? {}), enforcedSteps: rows };
}

/** Appareils : des clients qui déclarent chacun une classe d’appareil et un mode ; la même batterie d’actions ; AUCUNE différence ne doit apparaître. */
const DEVICE_COMBOS = [['computer', 'desktop'], ['smartphone', 'desktop'], ['tablet', 'desktop'], ['xr-headset', 'vr'], ['xr-headset', 'ar'], ['other', 'desktop']];
async function dynDevices({ port, L, helpers, admin, ctx }) {
  const { sleep } = helpers;
  const s0 = await stateOf(port);
  const target = s0.objects.find((o) => o.selectable !== false);
  const sigs = [];
  if (!target) { L.info('device-no-object', 'appareils', 'aucun objet sélectionnable : la batterie d’actions n’est pas jouée'); return; }
  for (const [kind, mode] of DEVICE_COMBOS) {
    const c = new SimClient(port, { name: `Banc ${kind}`.slice(0, 20), declare: declarationFields(kind, 'desktop') });
    await c.ready;
    try {
      if (mode !== 'desktop') { c.send({ t: 'mode', mode, ...declarationFields(kind, mode) }); await c.barrier(); }
      const obj = c.welcome.objects.find((o) => o.id === target.id) ?? target;
      const cls = c.welcome.domain?.classes?.[obj.classId ?? 'Legacy'];
      const heldRoles = c.welcome.effectiveRoles ?? c.welcome.roles ?? [];   // lot E : les rôles EFFECTIFS (scène + appareil), comme le serveur les lit pour writableBy
      const prop = cls?.properties?.find((p) => p.writableBy?.some((r) => heldRoles.includes(r)));
      const value = prop ? candidateValues(prop).find((v) => JSON.stringify(v) !== JSON.stringify(getPropValue(obj, prop))) : undefined;
      const outcome = async (label, msg) => {
        const i = c.mark(); c.send(msg); await c.barrier();
        const got = c.since(i);
        return [label, got.filter((m) => m.t === 'deny').map((m) => `deny:${m.reason}`), got.filter((m) => m.t === 'sel' && m.by === c.id).length ? 'sel-moi' : '', got.some((m) => m.t === 'objUpdate') ? 'objUpdate' : '', got.filter((m) => m.t === 'estate').map((m) => `estate:${m.state}`)].flat().filter(Boolean).join(' ');
      };
      const steps = [await outcome('select', { t: 'select', id: target.id })];
      if (prop && value !== undefined) steps.push(await outcome('setParam', { t: 'setParam', id: target.id, key: prop.name, value }));
      // lot C : les propriétés qui EXIGENT une capacité (Property.editableOn), que mes rôles peuvent écrire : le serveur doit refuser « forbidden / capability » exactement quand l'appareil
      // déclaré n'a pas la capacité, et jamais autrement
      const declaredCaps = capsFor(kind, mode);   // les capacités que ce client simulé a déclarées (declarationFields les prend de capsFor)
      const capChecks = [];
      for (const p of cls?.properties ?? []) {
        if (!p.editableOn?.length || !p.writableBy?.some((r) => heldRoles.includes(r))) continue;
        const v = candidateValues(p).find((x) => JSON.stringify(x) !== JSON.stringify(getPropValue(obj, p)));
        if (v === undefined) continue;
        const i = c.mark(); c.send({ t: 'setParam', id: target.id, key: p.name, value: v }); await c.barrier();
        const got = c.since(i);
        capChecks.push({ property: p.name, needs: p.editableOn, expectDenied: missingCaps(p, declaredCaps).length > 0, denied: got.some((m) => m.t === 'deny' && m.reason === 'forbidden' && m.cause === 'capability'), deniedOther: got.some((m) => m.t === 'deny' && !(m.reason === 'forbidden' && m.cause === 'capability')) });
      }
      const perms = c.since(0, 'perm');
      steps.push(await outcome('hover', { t: 'hover', ids: [target.id] }), await outcome('deselect', { t: 'deselect', id: target.id }));
      const st = await stateOf(port);
      const me = st.users.find((u) => u.id === c.id);
      sigs.push({ kind, mode, actions: c.welcome.actions ?? 'tout', roles: c.welcome.roles, canEdit: c.welcome.canEdit, steps, recorded: recordedDevice(me), caps: declaredCaps, capChecks, served: perms.length ? (perms.at(-1).interaction ?? {}) : (c.welcome.interaction ?? {}), servedRepresentation: perms.length ? (perms.at(-1).representation ?? {}) : (c.welcome.representation ?? {}) });
    } finally { await c.close(); }
    admin.send({ t: 'a:reset' });
    await sleep(150);
  }
  // lot D : « jouer en tant que » un appareil FORCÉ : un billet de test (créé comme le ferait un MetaAdmin) impose la classe et le mode ; le serveur éphémère doit l'appliquer, le marquer « forcé »
  // (session de test) et ne donner AUCUN droit de plus que le modèle n'en donne à cet appareil avec ces rôles
  await forcedTicketCheck({ port, L, ctx, helpers, admin });
  // lot C : (1) les réglages d'interaction SERVIS à chaque appareil sont ceux que calcule le modèle (interaction.byDevice, héritage compris) ; (2) le serveur refuse l'écriture
  // d'une propriété à capacité exactement quand l'appareil déclaré n'a pas cette capacité (cause « capability »), et jamais pour une autre raison
  for (const s of sigs) {
    if (ctx.model && hasDeviceInteraction(ctx.model)) {
      const expected = interactionFor(ctx.model, { kind: s.kind, caps: s.caps });
      if (J(expected) !== J(s.served)) L.error('device-interaction-mismatch', `appareil ${s.kind}/${s.mode}`, `le serveur sert ${J(s.served)} alors que le modèle donne ${J(expected)} pour cet appareil`, 'le serveur et le modèle doivent résoudre interaction.byDevice de la même façon');
    } else if (J(s.served) !== '{}') L.error('device-interaction-unexpected', `appareil ${s.kind}/${s.mode}`, `le serveur sert des réglages d'interaction (${J(s.served)}) alors que le modèle n'en déclare aucun`, 'sans interaction.byDevice, rien ne doit être servi');
    // lot E : de même pour la qualité du rendu servie (representation.byDevice) ; un rendu local, jamais un droit
    if (ctx.model && hasDeviceRepresentation(ctx.model)) {
      const expectedR = representationFor(ctx.model, { kind: s.kind, caps: s.caps });
      if (J(expectedR) !== J(s.servedRepresentation)) L.error('device-representation-mismatch', `appareil ${s.kind}/${s.mode}`, `le serveur sert ${J(s.servedRepresentation)} alors que le modèle donne ${J(expectedR)} pour cet appareil`, 'le serveur et le modèle doivent résoudre representation.byDevice de la même façon');
    } else if (J(s.servedRepresentation) !== '{}') L.error('device-representation-unexpected', `appareil ${s.kind}/${s.mode}`, `le serveur sert des réglages de représentation (${J(s.servedRepresentation)}) alors que le modèle n'en déclare aucun`, 'sans representation.byDevice, rien ne doit être servi');
    for (const k of s.capChecks) {
      if (k.expectDenied !== k.denied) L.error('device-capability-mismatch', `appareil ${s.kind}/${s.mode} propriété ${k.property}`, k.expectDenied ? `la propriété exige ${k.needs.join(' + ')}, que cet appareil n'a pas : le serveur aurait dû refuser (forbidden / capability)` : `la propriété exige ${k.needs.join(' + ')}, que cet appareil a : le serveur l'a refusée à tort (forbidden / capability)`, 'le serveur applique Property.editableOn d\'après les capacités déclarées');
    }
  }
  if (sigs.some((s) => s.capChecks.length)) L.info('device-capability-checked', 'appareils', `écriture des propriétés à capacité jouée depuis ${plural(sigs.length, 'combinaison')} d'appareil / mode : refus « forbidden / capability » exactement quand la capacité manque`);
  // lot B : un modèle qui restreint des rôles par appareil, ou dont une expression lit l'appareil, DIFFÈRE légitimement d'un appareil à l'autre. On vérifie alors
  // autre chose : (1) les droits servis sont ceux que calcule le modèle pour cet appareil ; (2) aucun appareil n'a PLUS de droits que sans filtre d'appareil
  // (le périphérique déclaré ne donne jamais de privilège) ; (3) la déclaration est enregistrée.
  if (L.data.usesDevice) {
    const defs = ctx.model?.organisation?.roles ?? null;
    const assigned = (ctx.scene?.assignments ?? []).filter((a) => a.who === 'any-player').map((a) => a.role);
    const sub = (mine, ceiling) => ceiling === null || (mine !== null && mine.every((a) => ceiling.includes(a)));
    for (const s of sigs) {
      const roles = [...new Set([...(s.roles ?? []), ...assigned])];
      const actor = { kind: 'human', id: 'banc', roles, device: { kind: s.kind, mode: s.mode, caps: [] } };
      const expected = defs ? actionsOf(actor, defs) : null;
      const ceiling = defs ? actionsOf({ ...actor, device: undefined }, defs) : null;
      const got = s.actions === 'tout' ? null : s.actions;
      if (J(expected) !== J(got)) L.error('device-rights-mismatch', `appareil ${s.kind}/${s.mode}`, `le serveur donne ${J(got ?? 'tout')} alors que le modèle en donne ${J(expected ?? 'tout')} pour cet appareil`, 'le serveur et le modèle doivent appliquer la même règle (Role.deviceKinds)');
      if (!sub(got, ceiling)) L.error('device-privilege', `appareil ${s.kind}/${s.mode}`, `cet appareil a PLUS de droits (${J(got ?? 'tout')}) que sans filtre d'appareil (${J(ceiling ?? 'tout')})`, 'le périphérique déclaré ne doit jamais donner de privilège (règle de sécurité du lot A, maintenue au lot B)');
    }
    for (const s of sigs) if (s.recorded !== `${s.kind}/${s.mode}`) L.warn('device-not-recorded', `appareil ${s.kind}/${s.mode}`, `le serveur a enregistré « ${s.recorded ?? 'aucun appareil'} » au lieu de « ${s.kind}/${s.mode} »`, 'la déclaration d’appareil devrait être consignée (lot A)');
    const kinds = new Set(sigs.map((s) => J(s.actions)));
    L.info('device-dependent-by-design', 'appareils', `${plural(sigs.length, 'combinaison')} d’appareil / mode jouée(s) : ${kinds.size > 1 ? 'les droits DIFFÈRENT selon l’appareil, comme le modèle le déclare' : 'mêmes droits partout'} ; aucun appareil n’a plus de droits que sans filtre d’appareil`);
    L.data.dynamic = { combos: sigs, byDesign: true };
    return;
  }
  const ref = sigs[0];
  const sameAs = (s) => J({ a: s.actions, r: s.roles, e: s.canEdit, s: s.steps }) === J({ a: ref.actions, r: ref.roles, e: ref.canEdit, s: ref.steps });
  let diff = 0;
  for (const s of sigs.slice(1)) {
    if (sameAs(s)) continue;
    diff++;
    L.error('device-dependent', `appareil ${s.kind}/${s.mode}`, `droits ou comportement DIFFÉRENTS de ceux de ${ref.kind}/${ref.mode} : ${J({ actions: s.actions, steps: s.steps })} contre ${J({ actions: ref.actions, steps: ref.steps })}`, 'rien ne doit dépendre de l’appareil déclaré : il est déclaré par le client, donc falsifiable (règle de sécurité du lot A)');
  }
  for (const s of sigs) if (s.recorded !== `${s.kind}/${s.mode}`) L.warn('device-not-recorded', `appareil ${s.kind}/${s.mode}`, `le serveur a enregistré « ${s.recorded ?? 'aucun appareil'} » au lieu de « ${s.kind}/${s.mode} »`, 'la déclaration d’appareil devrait être consignée (lot A)');
  if (!diff) L.info('device-independent', 'appareils', `${plural(sigs.length, 'combinaison')} d’appareil / mode (${sigs.map((s) => `${s.kind}/${s.mode}`).join(', ')}) : mêmes droits (${J(ref.actions === 'tout' ? 'tout' : ref.actions.length + ' actions')}), mêmes résultats (${ref.steps.join(' ; ')}) — aucune dépendance à l’appareil`);
  L.data.dynamic = { combos: sigs };
}

/** Lot D : un billet de test qui FORCE un appareil (casque XR en VR, ordinateur) est consommé dans le serveur éphémère ; contrôles : appareil appliqué et marqué, droits = ceux du modèle, jamais plus. */
async function forcedTicketCheck({ port, L, ctx, helpers }) {
  const defs = ctx.model?.organisation?.roles ?? [];
  const role = (defs.find((d) => d.id === ROLE.PARTICIPANT && d.actorKind !== 'agent') ?? defs.find((d) => d.actorKind !== 'agent' && ![ROLE.ADMIN, ROLE.MONITOR, ROLE.METAADMIN].includes(d.id)))?.id;
  if (!role) { L.info('device-forced-skipped', 'appareils', 'aucun rôle de joueur dans le domaine : le billet « jouer en tant que » n’est pas essayé'); return; }
  let meta = null;
  const checked = [];
  try {
    meta = new SimClient(port, { role: 'admin', name: 'banc-meta', query: '&level=meta' });
    await meta.ready;
    for (const [kind, mode] of [['xr-headset', 'vr'], ['computer', 'desktop']]) {
      const i0 = meta.mark();
      meta.send({ t: 'a:testsession', op: 'create', roles: [role], device: { kind, mode } });
      const reply = await helpers.waitFor(() => meta.since(i0, 'admin:testsession')[0], 3000);
      if (!reply || reply.op !== 'created') { L.error('device-forced-refused', `appareil forcé ${kind}/${mode}`, `le billet est refusé : ${reply?.message ?? 'pas de réponse'}`, 'le MetaAdmin doit pouvoir forcer un appareil du vocabulaire'); continue; }
      const c = new SimClient(port, { name: `Banc forcé ${kind}`.slice(0, 20), declare: { ticket: reply.ticket } });
      await c.ready;
      try {
        const st = await stateOf(port);
        const me = st.users.find((u) => u.id === c.id);
        const caps = capsFor(kind, mode);
        const actor = { kind: 'human', id: 'banc', roles: [role], device: { kind, mode, caps } };
        const expected = defs.length ? actionsOf(actor, defs) : null, ceiling = defs.length ? actionsOf({ ...actor, device: undefined }, defs) : null;
        const got = c.welcome.actions ?? null;
        const where = `appareil forcé ${kind}/${mode}`;
        const seen = recordedDevice(me ?? {});   // « classe/mode » tel que le monitoring le montre (jamais lu pour décider d'un droit)
        const applied = c.welcome.test?.kind === kind && c.welcome.test?.mode === mode && me?.test?.kind === kind && seen === `${kind}/${mode}`;
        if (!applied) L.error('device-forced-not-applied', where, `le billet n’a pas imposé l’appareil : welcome.test = ${J(c.welcome.test ?? null)}, monitoring = ${seen ?? 'aucun'}`, 'un billet de test doit forcer la classe et le mode (marqués « test » dans le monitoring)');
        if (J(expected) !== J(got)) L.error('device-forced-rights-mismatch', where, `le serveur donne ${J(got ?? 'tout')} à cette session forcée alors que le modèle en donne ${J(expected ?? 'tout')}`, 'le billet forcé suit la même règle que l’appareil déclaré (Role.deviceKinds)');
        if (!(ceiling === null || (got !== null && got.every((a) => ceiling.includes(a))))) L.error('device-forced-privilege', where, `la session forcée a PLUS de droits (${J(got ?? 'tout')}) que sans filtre d’appareil (${J(ceiling ?? 'tout')})`, 'un appareil forcé ne doit jamais donner de privilège');
        checked.push({ kind, mode, role, applied, actions: got ?? 'tout' });
      } finally { await c.close(); }
    }
    if (checked.length) L.info('device-forced', 'appareils', `« jouer en tant que » joué dans le serveur éphémère (rôle ${role}) : ${checked.map((x) => `${kindLabel(x.kind)}/${x.mode} forcé`).join(', ')} — appareil imposé par un billet, marqué « test » ; droits identiques à ceux du modèle, jamais plus`);
    L.data.forced = checked;
  } catch (e) {
    if (e instanceof BenchAbort) throw e;
    L.warn('device-forced-failed', 'appareils', `le billet « jouer en tant que » n’a pas pu être essayé : ${e.message}`);
  } finally { await meta?.close().catch(() => {}); }
}

/* ============================================================================================ orchestration du banc */
/**
 * Joue le banc d’essai sur des documents. @param {{model:object, scene:object, source?:object, readErrors?:object[]}} docs
 * @param {{layers?:string[], onProgress?:(p:object)=>void, signal?:AbortSignal, limits?:object, dynamic?:boolean}} [opts]
 * @returns {Promise<object>} le rapport (voir domaincheck.js : buildReport)
 */
export async function runBench(docs, { layers = LAYER_IDS, onProgress = () => {}, signal = null, limits = {}, dynamic = true } = {}) {
  const lim = { ...BENCH_LIMITS, ...limits };
  const t0 = Date.now();
  const progress = (phase, message, extra = {}) => { try { onProgress({ phase, message, at: Date.now() - t0, ...extra }); } catch { /* un abonné défaillant ne casse pas le banc */ } };
  const wanted = LAYER_IDS.filter((id) => layers.includes(id));
  progress('static', 'vérification statique (structure, instanciation, rôles, comportements, procédures, agents, interfaces)');
  const { layers: results, ctx } = checkStatic(docs, { layers: wanted });
  const byId = new Map(results.map((l) => [l.id, l]));
  const notes = [];
  let sandboxInfo = null;
  const needDyn = dynamic && ctx.domain && wanted.some((id) => DYNAMIC_LAYERS.includes(id) || id === 'comportements');
  // lot M1 : un état initial qui viole une contrainte IMPOSÉE empêche le serveur de démarrer : la part dynamique n’est pas jouée (l’erreur est dans « instanciation »)
  const enforcedBroken = !!byId.get('instanciation')?.findings.some((f) => f.code === 'constraint-enforced');
  if (needDyn && enforcedBroken) for (const id of ['comportements', ...DYNAMIC_LAYERS]) if (wanted.includes(id) && !byId.get(id).skipped) byId.get(id).info('dynamic-skipped', 'serveur éphémère', 'part dynamique non jouée : l’état initial viole une contrainte imposée (le serveur refuserait de démarrer)');
  if (dynamic && !ctx.domain && wanted.some((id) => DYNAMIC_LAYERS.includes(id))) {
    for (const id of DYNAMIC_LAYERS) if (wanted.includes(id) && !byId.get(id).skipped) byId.get(id).info('dynamic-skipped', 'serveur éphémère', 'part dynamique non jouée : le domaine ne s’instancie pas');
  }
  if (needDyn && !enforcedBroken) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(signal.reason ?? 'cancel');
    if (signal) { if (signal.aborted) ctl.abort(signal.reason ?? 'cancel'); else signal.addEventListener('abort', onAbort, { once: true }); }
    const timer = setTimeout(() => ctl.abort('timeout'), Math.max(1000, lim.totalMs - (Date.now() - t0)));
    const helpers = makeWait(ctl.signal);
    const wantsProc = wanted.includes('procedures') && ctx.model.organisation.procedures.length > 0;
    const { model, injected, procClass } = sandboxModel(docs.model, { inject: wantsProc });
    let sb = null, admin = null;
    let current = ['comportements', ...DYNAMIC_LAYERS].find((id) => wanted.includes(id));
    try {
      progress('sandbox', 'démarrage du serveur éphémère (processus fils, port aléatoire en boucle locale, données temporaires)');
      sb = await startSandbox({ model, scene: docs.scene }, { startMs: lim.startMs, signal: ctl.signal });
      sandboxInfo = { pid: sb.pid, port: sb.port, dir: sb.dir, loopbackOnly: true, injectedAgentClass: injected };
      admin = new SimClient(sb.port, { role: 'admin', name: 'banc-admin' });
      await admin.ready;
      const base = { port: sb.port, ctx, helpers, admin, injected, procClass, limits: lim };
      const run = async (id, label, fn, layerId = id) => {
        if (!wanted.includes(layerId)) return;
        current = layerId; progress('layer', label, { layer: layerId });
        const L = byId.get(layerId);
        if (L.skipped) return;
        try { await fn({ ...base, L }); } catch (e) { if (e instanceof BenchAbort) throw e; L.error('dynamic-crashed', 'serveur éphémère', `la part dynamique a échoué : ${e.message}`, 'voir le journal du serveur éphémère'); }
      };
      await run('comportements', 'comportements : protocole réel sur le serveur éphémère', dynBehaviors);
      if (ctx.domain?.enforcing) await run('instanciation-dyn', 'contraintes imposées : réglages refusés par le serveur éphémère', dynConstraints, 'instanciation');
      if (wantsProc && injected) await run('procedures', 'procédures : exécution par des participants simulés', dynProcedures);
      if (wantsProc && ctx.model.organisation.procedures.some((p) => p.enforceSteps)) await run('procedures-imposees', 'procédures imposées : action hors étape refusée, action attendue acceptée', dynEnforcedSteps, 'procedures');   // lot M2
      await run('agents', 'agents : observation de chaque classe', dynAgents);
      await run('appareils', 'appareils : même batterie d’actions pour chaque classe d’appareil et mode', dynDevices);
      if (wantsProc && !injected) byId.get('procedures').warn('dynamic-skipped', 'procédures', 'procédures non jouées : classe de participant simulé impossible à ajouter');
    } catch (e) {
      const L = byId.get(current);
      if (e instanceof BenchAbort) {
        const msg = e.reason === 'timeout' ? `délai global dépassé (${Math.round(lim.totalMs / 1000)} s) : banc interrompu` : 'banc annulé';
        L.error(e.reason === 'timeout' ? 'bench-timeout' : 'bench-cancelled', 'banc d’essai', msg, e.reason === 'timeout' ? 'réduisez les couches (--layers) ou simplifiez les procédures' : '');
        for (const id of ['comportements', ...DYNAMIC_LAYERS]) { const x = byId.get(id); if (wanted.includes(id) && x !== L && !x.skipped && !x.data.dynamic) x.info('dynamic-skipped', 'serveur éphémère', `part dynamique non jouée : ${msg}`); }
      } else {
        L.error('sandbox-failed', 'serveur éphémère', `impossible de jouer la part dynamique : ${e.message}`, 'le banc statique reste valable ; relancez avec --layers pour le limiter aux couches statiques');
      }
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (admin) await admin.close().catch(() => {});
      if (sb) { await sb.stop(); sandboxInfo = { ...sandboxInfo, stopped: sb.child ? sb.child.exitCode !== null || sb.child.signalCode !== null : true, removed: sb.removed }; }
    }
  } else if (!dynamic && wanted.some((id) => DYNAMIC_LAYERS.includes(id))) notes.push('part dynamique (serveur éphémère) non jouée à la demande : seule l’analyse statique et la simulation du moteur de comportements ont eu lieu');
  progress('done', 'terminé');
  return buildReport({ layers: results, domain: ctx.model ? { id: ctx.model.id, name: ctx.model.name } : { id: docs.model?.id ?? null, name: docs.model?.name ?? null }, source: docs.source ?? null, startedAt: t0, durationMs: Date.now() - t0, sandbox: sandboxInfo, notes });
}

/* ========================================================================================== service (serveur) */
/**
 * Le service du serveur : UN seul banc à la fois ; le domaine est désigné par un IDENTIFIANT de la bibliothèque (jamais un chemin).
 * @param {{library: import('./domainlib.js').DomainLibrary, limits?: object, run?: Function}} ctx
 */
export function createBenchService({ library, limits = {}, run = runBench }) {
  let current = null;   // { id, layers, startedAt, controller, progress: [], promise }
  let last = null;

  const readDocs = (entry) => {
    const read = library.readerFor(entry);
    const docs = { model: null, scene: null, source: { model: library.shown(entry, entry.modelFile), scene: library.shown(entry, entry.sceneFile) }, readErrors: [] };
    for (const [key, file, kind] of [['model', entry.modelFile, 'modèle (M1)'], ['scene', entry.sceneFile, 'scène (M0)']]) {
      try { docs[key] = JSON.parse(read(file).replace(/^﻿/, '')); }
      catch (e) { docs.readErrors.push({ where: library.shown(entry, file), msg: `${kind} ${e.code === 'ENOENT' ? 'introuvable' : `illisible (${e.message})`}` }); }
    }
    return docs;
  };

  return {
    get busy() { return !!current; },
    status() { return { busy: !!current, ...(current ? { id: current.id, layers: current.layers, startedAt: current.startedAt, progress: current.progress.slice(-30) } : {}), ...(last ? { last: { id: last.domain?.id ?? null, status: last.status, at: last.startedAt } } : {}) }; },
    lastReport() { return last; },
    cancel() { if (!current) return false; current.controller.abort('cancel'); return true; },
    /** @returns {{ok:true, promise:Promise<object>}|{ok:false, reason:string, message:string}} */
    start({ id, layers }, onProgress = () => {}) {
      if (current) return { ok: false, reason: 'bench-busy', message: `un banc d’essai est déjà en cours (« ${current.id} ») : un seul à la fois` };
      const entry = library.resolve(id);   // dans la LISTE des dossiers configurés : « .. », un chemin ou un identifiant inconnu n’y figurent pas
      if (!entry) return { ok: false, reason: 'unknown-domain', message: `domaine inconnu : « ${String(id).slice(0, 60)} » (il n’est pas dans la bibliothèque)` };
      const want = Array.isArray(layers) && layers.length ? LAYER_IDS.filter((l) => layers.includes(l)) : LAYER_IDS;
      if (!want.length) return { ok: false, reason: 'invalid-request', message: `couches inconnues (attendu : ${LAYER_IDS.join(', ')})` };
      const controller = new AbortController();
      const me = { id: entry.id, layers: want, startedAt: Date.now(), controller, progress: [] };
      current = me;
      const emit = (p) => { me.progress.push(p); if (me.progress.length > 80) me.progress.shift(); onProgress(p); };
      const promise = (async () => {
        try {
          const docs = readDocs(entry);
          const report = await run(docs, { layers: want, signal: controller.signal, limits, onProgress: emit });
          last = report;
          return report;
        } finally { current = null; }
      })();
      return { ok: true, promise, id: entry.id, layers: want };
    },
  };
}

export { Layer };
