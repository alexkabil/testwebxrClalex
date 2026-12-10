// Test d'ÉQUIVALENCE (phase 2) — le critère décisif de la migration de la sélection.
//
// Un même scénario de protocole (plusieurs joueurs simulés : sélection, prise de contrôle, refus « busy » en mode exclusif, désélection par un
// non-propriétaire, objet devenu non sélectionnable, départ d'un joueur qui tient des objets, réglages d'expérimentation, retrait d'un objet tenu…)
// est rejoué contre trois serveurs ÉPHÉMÈRES (ports aléatoires, dossiers de données temporaires) :
//   A. SANS option DOMAIN : le code historique (World.select / deselect / removeUser) ;
//   B. AVEC DOMAIN=domains/monde-initial.xrm.json : la machine « SelectionMachine » est ACTIVE, c'est le BehaviorEngine qui décide ;
//   C. AVEC un domaine dont la machine est seulement « declared » : le moteur reste inactif, le comportement est celui de A.
// La suite des messages reçus par chaque joueur (et par l'administrateur) doit être IDENTIQUE, au détail près des horodatages, numéros de
// séquence du journal, ordre des clés JSON et champs propres au domaine (classId, values). Idem pour l'enregistrement de la session (hors événements `state` / `prop`,
// que seul le mode modèle produit). Les messages informatifs `estate` et `notify` n'existent qu'en B (ils s'ajoutent, ne remplacent rien).
// Usage : node test/equivalence.test.mjs  (ou npm test)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 23000 + Math.floor(Math.random() * 3000), HTTPS = HTTP + 3500;
const BASE = `http://localhost:${HTTP}`, WS = `ws://localhost:${HTTP}/ws`;
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-equiv-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (v) => JSON.stringify(v);

let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);

/* ----------------------------------------------------------------- serveur */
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

/* ----------------------------------------------------------------- clients */
let pingSeq = 0;
class Client {
  constructor(role, name) {
    this.name = name; this.msgs = []; this.mark = 0;
    this.ws = new WebSocket(role === 'player' ? WS : `${WS}?role=${role}`);
    this.ready = new Promise((resolve, reject) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `tok-${name}`, ua: 'test' })); else resolve(); });
      this.ws.on('message', (d) => {
        const m = JSON.parse(d); this.msgs.push(m);
        if (m.t === 'welcome') { this.welcome = m; this.mark = this.msgs.length; resolve(); }
        if (m.t === 'admin:init') { this.init = m; this.mark = this.msgs.length; }
      });
      this.ws.on('error', reject);
    });
  }
  send(o) { this.ws.send(J(o)); }
  /** Barrière : le pong de MON ping arrive après tout ce que le serveur m'avait déjà envoyé (même socket, ordre conservé). */
  async barrier() {
    const ts = ++pingSeq;
    this.send({ t: 'ping', ts });
    const end = Date.now() + 3000;
    while (Date.now() < end) { if (this.msgs.some((m) => m.t === 'pong' && m.ts === ts)) return; await sleep(5); }
    throw new Error(`${this.name} : pas de pong`);
  }
  close() { this.ws.close(); }
}

/* ------------------------------------------------------------- normalisation */
/** Ordre des clés d'un objet JSON : sans signification (l'objet d'une classe est construit dans un autre ordre que celui d'avant). */
function sortKeys(v) { if (Array.isArray(v)) return v.map(sortKeys); if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])); return v; }
const stripClass = (o) => { if (!o || typeof o !== 'object') return o; const { classId, values, ...rest } = o; return rest; };
/** Un message reçu → sa forme comparable (horodatages, séquences et champs de domaine retirés) ; null = message informatif / de synchronisation. */
function norm(m) {
  if (['pong', 'estate', 'notify', 'poses', 'admin:saved', 'state', 'log', 'logs'].includes(m.t)) return null;
  if (m.t === 'event') { const { level, cat, msg, uid, name, color } = m.e; return { t: 'event', e: { level, cat, msg, uid, name, color } }; }
  if (['objUpdate', 'objAdd'].includes(m.t)) return { ...m, obj: stripClass(m.obj) };
  if (m.t === 'objectsReset') return { ...m, objects: m.objects.map(stripClass) };
  return m;
}
const ADMIN_TYPES = ['objUpdate', 'settings', 'objRemove', 'objAdd', 'objectsReset'];
const seqOf = (c, admin = false) => c.msgs.slice(c.mark).map(norm).filter((m) => m && (!admin || ADMIN_TYPES.includes(m.t))).map(sortKeys);

/* ------------------------------------------------------------------ scénario */
/** Rejoue le scénario sur le serveur en marche ; retourne tout ce qu'il faut comparer. */
async function playScenario() {
  const rec = async (p, method = 'POST') => (await fetch(`${BASE}${p}`, { method, headers: { 'x-requested-with': 'xr-monitor' } }));
  const started = await (await rec('/api/rec/start')).json();
  const admin = new Client('admin', 'Admin'); await admin.ready; await sleep(200); admin.mark = admin.msgs.length;
  const A = new Client('player', 'Alice'); await A.ready;
  const B = new Client('player', 'Bob'); await B.ready;
  const C = new Client('player', 'Carol'); await C.ready;
  const players = [A, B, C];
  await Promise.all(players.map((p) => p.barrier()));
  const trail = [];
  /** Une action d'un joueur : on attend son pong, puis ceux des autres (tout a été diffusé). */
  const act = async (who, msg, label) => {
    trail.push(label);
    who.send(msg);
    await who.barrier();
    await Promise.all(players.filter((p) => p !== who && p.ws.readyState === 1).map((p) => p.barrier()));
  };
  const adminAct = async (msg, label) => {
    trail.push(label);
    admin.send(msg);
    await sleep(150);
    await Promise.all(players.filter((p) => p.ws.readyState === 1).map((p) => p.barrier()));
  };
  const sel = (who, id, label) => act(who, { t: 'select', id }, label ?? `${who.name} select ${id}`);
  const desel = (who, id, label) => act(who, { t: 'deselect', id }, label ?? `${who.name} deselect ${id}`);

  await sel(A, 'obj-0');                                    // Alice prend obj-0
  await sel(A, 'obj-0');                                    // déjà tenu par elle : already-selected
  await sel(B, 'obj-0');                                    // mode takeover : Bob prend l'objet à Alice (prev)
  await desel(A, 'obj-0');                                  // Alice n'est plus propriétaire : not-owner (+ owner)
  await desel(C, 'obj-5');                                  // objet que personne ne tient : not-selected
  await adminAct({ t: 'a:settings', settings: { selectionMode: 'exclusive' } }, 'admin : exclusive');
  await sel(C, 'obj-0');                                    // exclusive : busy (+ owner Bob)
  await sel(C, 'obj-1');                                    // objet libre : accepté
  await sel(B, 'obj-1');                                    // busy (owner Carol)
  await sel(C, 'obj-1');                                    // déjà tenu par elle
  await adminAct({ t: 'a:settings', settings: { selectionMode: 'takeover' } }, 'admin : takeover');
  await sel(B, 'obj-1');                                    // takeover : Bob prend l'objet à Carol
  await desel(B, 'obj-0');                                  // le propriétaire désélectionne
  await sel(A, 'obj-999');                                  // objet inconnu
  await desel(A, 'obj-999');
  await sel(B, 'obj-2'); await sel(B, 'obj-3'); await sel(A, 'obj-4');   // Bob tient obj-1, obj-2, obj-3 ; Alice obj-4
  await act(A, { t: 'hover', ids: ['obj-4', 'obj-5'] }, 'Alice survole');
  await adminAct({ t: 'a:set', id: 'obj-3', patch: { selectable: false } }, 'admin : obj-3 non sélectionnable (tenu par Bob)');
  await sel(A, 'obj-3');                                    // not-selectable
  await sel(C, 'obj-3');
  await adminAct({ t: 'a:set', id: 'obj-3', patch: { selectable: true } }, 'admin : obj-3 sélectionnable');
  await sel(A, 'obj-3');                                    // libre à nouveau : accepté
  await adminAct({ t: 'a:set', id: 'obj-0', patch: { label: 'Cible principale' } }, 'admin : renomme obj-0');
  await act(B, { t: 'setParam', id: 'obj-1', key: 'level', value: 3 }, 'Bob règle obj-1.level = 3');
  await act(A, { t: 'setParam', id: 'obj-1', key: 'level', value: 4 }, 'Alice règle un objet qu’elle ne tient pas');
  await act(B, { t: 'setParam', id: 'obj-1', key: 'tag', value: 'target' }, 'Bob règle obj-1.tag');
  await act(B, { t: 'setParam', id: 'obj-1', key: 'level', value: 3 }, 'Bob : valeur inchangée');
  await act(B, { t: 'setParam', id: 'obj-1', key: 'found', value: true }, 'Bob règle obj-1.found');
  await adminAct({ t: 'a:remove', id: 'obj-4' }, 'admin retire obj-4 (tenu par Alice)');
  await sel(A, 'obj-4');                                    // n'existe plus
  const lite = (await (await fetch(`${BASE}/api/state`)).json()).objects.map((o) => [o.id, o.sel]);
  trail.push('Bob part en tenant obj-1, obj-2');
  B.close();
  await sleep(250);
  await Promise.all([A, C].map((p) => p.barrier()));
  await sel(C, 'obj-2');                                    // l'objet de Bob est libre
  await sel(C, 'obj-1');
  trail.push('Alice part en tenant obj-3');
  A.close();
  await sleep(250);
  await C.barrier();
  const lite2 = (await (await fetch(`${BASE}/api/state`)).json()).objects.map((o) => [o.id, o.sel]);
  await rec('/api/rec/stop');
  const raw = await (await fetch(`${BASE}/api/rec/${started.id}/raw`, { headers: { 'x-requested-with': 'xr-monitor' } })).text();
  const recEvents = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((o) => typeof o.e === 'string').map(({ ts, ...rest }) => sortKeys(rest));
  const out = {
    trail, lite, lite2, recEvents,
    players: { Alice: seqOf(A), Bob: seqOf(B), Carol: seqOf(C) },
    admin: seqOf(admin, true),
    estates: Object.fromEntries([['Alice', A], ['Bob', B], ['Carol', C]].map(([n, c]) => [n, c.msgs.filter((m) => m.t === 'estate')])),
    notifies: Object.fromEntries([['Alice', A], ['Bob', B], ['Carol', C]].map(([n, c]) => [n, c.msgs.filter((m) => m.t === 'notify')])),
    welcomeStates: A.welcome.states ?? null,
    objects0: A.welcome.objects.map((o) => sortKeys(stripClass(o))),
  };
  C.close(); admin.close();
  await sleep(100);
  return out;
}

async function run(label, domain) {
  const data = path.join(TMP, `data-${label}`);
  await startServer({ data, domain });
  try { return await playScenario(); } finally { await stopServer(); }
}

/* --------------------------------------------------------------------- main */
try {
  // C : le même domaine, mais la machine de sélection est seulement « declared » (comportement d'avant, domaine chargé)
  const declared = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8'));
  declared.machines[0].status = 'declared';
  writeFileSync(path.join(TMP, 'declared.xrm.json'), JSON.stringify(declared));
  writeFileSync(path.join(TMP, 'declared.xrs.json'), readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json')));

  section('A. Sans option DOMAIN (code historique)');
  const A = await run('A');
  const nA = Object.values(A.players).reduce((n, l) => n + l.length, 0);
  check(A.trail.length >= 30 && nA >= 60, `scénario rejoué : ${A.trail.length} actions, ${nA} messages reçus par les joueurs`);
  check(Object.values(A.estates).every((l) => !l.length) && Object.values(A.notifies).every((l) => !l.length) && A.welcomeStates === null, 'sans DOMAIN : aucun message estate ni notify, pas de « states » dans welcome (protocole strictement inchangé)');
  const kinds = (l) => new Set(l.map((m) => m.t));
  check(['sel', 'deny', 'event', 'objUpdate', 'objRemove', 'join', 'leave', 'settings', 'hover'].every((t) => kinds(A.players.Carol).has(t) || kinds(A.players.Alice).has(t)), 'le scénario couvre sel, deny, event, objUpdate, objRemove, join, leave, settings, hover', J([...kinds(A.players.Carol)]));
  const denies = A.players.Alice.concat(A.players.Bob, A.players.Carol).filter((m) => m.t === 'deny').map((m) => `${m.reason}${m.owner ? `:${m.owner}` : ''}`);
  check(['already-selected', 'not-owner:u2', 'not-selected', 'busy:u2', 'busy:u3', 'unknown-object', 'not-selectable'].every((r) => denies.includes(r)), 'refus couverts : already-selected, not-owner, not-selected, busy (deux propriétaires), unknown-object, not-selectable', J(denies));
  check(A.players.Carol.some((m) => m.t === 'sel' && m.prev) && A.players.Carol.filter((m) => m.t === 'sel' && m.by === null).length >= 3, 'prise de contrôle (sel avec prev) et libérations (sel, by: null)');
  check(A.lite2.filter(([, s]) => s).length === 2, 'état final du serveur A : deux objets tenus (Carol)', J(A.lite2.filter(([, s]) => s)));

  section('B. DOMAIN=domains/monde-initial.xrm.json : la machine de sélection est ACTIVE');
  const B = await run('B', path.join('domains', 'monde-initial.xrm.json'));
  check(B.welcomeStates && Object.keys(B.welcomeStates).length === 24 && Object.values(B.welcomeStates).every((s) => s.machine === 'SelectionMachine' && s.state === 'Libre'), 'welcome : état initial des 24 machines (message informatif)');
  check(J(B.objects0) === J(A.objects0), 'le monde servi est identique à celui du mode sans option (hors classId / values)');
  for (const who of ['Alice', 'Bob', 'Carol']) {
    const a = A.players[who], b = B.players[who];
    let i = 0;
    while (i < a.length && i < b.length && J(a[i]) === J(b[i])) i++;
    check(a.length === b.length && i === a.length, `${who} : les ${a.length} messages reçus sont identiques, dans le même ordre`, `différence au message ${i} : ${J(a[i])} ≠ ${J(b[i])} (A ${a.length} / B ${b.length})`);
  }
  check(J(A.admin) === J(B.admin) && A.admin.length >= 5, `administrateur : ${A.admin.length} messages de scène identiques (objUpdate, settings, objRemove)`, `${J(A.admin).slice(0, 300)} ≠ ${J(B.admin).slice(0, 300)}`);
  check(J(A.lite) === J(B.lite) && J(A.lite2) === J(B.lite2), 'propriétaires de chaque objet (monitoring) identiques, avant et après les départs');
  const evOf = (l) => l.filter((o) => o.e !== 'state' && o.e !== 'prop');
  check(J(evOf(B.recEvents)) === J(A.recEvents) && A.recEvents.length >= 35, `enregistrement : les ${A.recEvents.length} événements sont identiques (select, deselect, deny, leave…), hors événements « state » propres au modèle`, (() => { const b = evOf(B.recEvents); let i = 0; while (i < b.length && J(A.recEvents[i]) === J(b[i])) i++; return `événement ${i} : ${J(A.recEvents[i])} ≠ ${J(b[i])}`; })());
  const states = B.recEvents.filter((o) => o.e === 'state');
  check(states.length >= 10 && states.every((s) => s.machine === 'SelectionMachine' && ['Libre', 'Tenu'].includes(s.to)) && states.some((s) => s.from === 'Libre' && s.to === 'Tenu') && states.some((s) => s.from === 'Tenu' && s.to === 'Libre'), `enregistrement : ${states.length} événements « state » (Libre ↔ Tenu) en plus`);

  section('B. Messages informatifs : estate et notify (ajoutés, jamais substitués)');
  const e0 = B.estates.Carol.filter((m) => m.id === 'obj-0');
  check(e0.length >= 3 && e0[0].state === 'Tenu' && e0[0].machine === 'SelectionMachine' && e0[0].presentation.emphasis === 'held' && /^#[0-9a-f]{6}$/.test(e0[0].presentation.halo), 'estate : obj-0 passe à « Tenu » avec la couleur du propriétaire (halo)', J(e0[0]));
  check(B.estates.Carol.every((m) => m.t === 'estate' && typeof m.id === 'string' && typeof m.machine === 'string' && typeof m.state === 'string'), 'estate : { id, machine, state, presentation? }');
  const takeover = B.estates.Carol.find((m) => m.id === 'obj-0' && m.state === 'Tenu' && m.presentation.halo !== e0[0].presentation.halo);
  check(!!takeover, 'estate : la prise de contrôle change la présentation (nouvelle couleur) alors que l’état reste « Tenu »', J(B.estates.Carol.filter((m) => m.id === 'obj-0')));
  check(B.estates.Carol.some((m) => m.id === 'obj-0' && m.state === 'Libre') && B.estates.Carol.some((m) => m.id === 'obj-3' && m.state === 'Libre'), 'estate : retour à « Libre » (désélection, objet devenu non sélectionnable)');
  check(B.notifies.Alice.length === 1 && B.notifies.Alice[0].text === 'Bob vous a pris Objet 1' && B.notifies.Alice[0].level === 'debug' && B.notifies.Alice[0].entity === 'obj-0' && !B.notifies.Bob.length && !B.notifies.Carol.some((n) => /Bob vous a pris Objet 1/.test(n.text)), 'notify : seul l’ancien propriétaire (Alice) reçoit « Bob vous a pris Objet 1 », au niveau debug (le client le sait déjà par « sel.prev »)', J(B.notifies));
  check(B.notifies.Carol.length === 1 && B.notifies.Carol[0].text === 'Bob vous a pris Objet 2', 'notify : Carol, à qui Bob a pris obj-1 (mode takeover)', J(B.notifies.Carol));

  section('C. Même domaine, machine seulement « declared » : le moteur reste inactif');
  const Cc = await run('C', path.join(TMP, 'declared.xrm.json'));
  for (const who of ['Alice', 'Bob', 'Carol']) check(J(Cc.players[who]) === J(A.players[who]), `${who} : messages identiques à ceux du mode sans option`);
  check(Object.values(Cc.estates).every((l) => !l.length) && Cc.welcomeStates === null && J(Cc.admin) === J(A.admin) && J(evOf(Cc.recEvents)) === J(A.recEvents) && !Cc.recEvents.some((o) => o.e === 'state'), 'aucun estate, aucun « states », mêmes messages d’administration, même enregistrement (aucun événement « state »)');
} catch (err) {
  check(false, 'le test s’est terminé sur une exception', err.stack ?? String(err));
} finally {
  await stopServer();
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* dossier temporaire */ }
}

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
