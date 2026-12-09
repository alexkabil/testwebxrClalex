// Test de bout en bout de l'enregistrement : serveur éphémère, DEUX joueurs simulés (Alice marche, se téléporte et sélectionne ;
// Bob reste immobile, tient un objet et se heurte à celui d'Alice), puis analyse via l'API (celle qu'utilise le monitoring).
// Usage : node test/recording.test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTTP = 19000 + Math.floor(Math.random() * 800), HTTPS = HTTP + 1000;
const BASE = `http://localhost:${HTTP}`;
const DATA = mkdtempSync(path.join(tmpdir(), 'xr-rec-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

const server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: DATA } });
const stop = async () => { server.kill(); await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); }); };

/** Requête HTTP avec en-têtes libres (fetch ne permet pas d'imposer « Origin »). */
const req = (method, p, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: 'localhost', port: HTTP, path: p, method, headers }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
  });
  r.on('error', reject); r.end(body);
});
const M = { 'x-requested-with': 'xr-monitor' };
const api = async (method, p, opts) => { const r = await req(method, p, { headers: { ...M, ...(opts?.headers || {}) }, body: opts?.body }); try { r.json = JSON.parse(r.text); } catch { /* pas du JSON */ } return r; };

class Client {
  constructor(role, name) {
    this.msgs = [];
    this.ws = new WebSocket(role === 'player' ? `ws://localhost:${HTTP}/ws` : `ws://localhost:${HTTP}/ws?role=${role}`);
    this.ready = new Promise((res, rej) => {
      this.ws.on('open', () => { if (role === 'player') this.ws.send(J({ t: 'hello', name, device: 'desktop', token: `t-${Math.random()}`, ua: 'test' })); else res(); });
      this.ws.on('message', (d) => { const m = JSON.parse(d); this.msgs.push(m); if (m.t === 'welcome') { this.me = m; res(); } });
      this.ws.on('error', rej);
    });
  }
  send(o) { this.ws.send(J(o)); }
  pose(x, z) { this.send({ t: 'pose', h: [x, 1.6, z, 0, 0, 0, 1], c: [] }); }
  last(t, pred = () => true) { return [...this.msgs].reverse().find((m) => m.t === t && pred(m)); }
  async waitFor(t, pred, ms = 2500) { const end = Date.now() + ms; while (Date.now() < end) { const m = this.last(t, pred); if (m) return m; await sleep(25); } return null; }
  close() { this.ws.close(); }
}

try {
  for (let i = 0; i < 80; i++) { try { if ((await req('GET', '/api/state')).status === 200) break; } catch { /* démarrage */ } await sleep(250); }

  section('1. Accès à l\'API d\'enregistrement');
  const st0 = await api('GET', '/api/rec');
  check(st0.status === 200 && st0.json.status.active === false && st0.json.recordings.length === 0, 'au départ : aucun enregistrement');
  check((await req('POST', '/api/rec/start', { headers: {} })).status === 400, 'démarrer sans l\'en-tête X-Requested-With -> 400 (anti requêtes forgées)');
  check((await req('GET', '/api/rec', { headers: { origin: 'http://evil.example' } })).status === 403, 'requête venant d\'un autre site web (Origin) -> 403');
  check((await api('POST', '/api/rec/stop')).status === 409, 'arrêter sans enregistrement en cours -> 409');
  check((await api('GET', '/api/rec/rec-99999999-999999/analysis')).status === 404 && (await api('GET', '/api/rec/..%2f..%2fpackage.json/raw')).status !== 200, 'identifiant inconnu ou piégé -> refusé');

  section('2. Deux joueurs déjà connectés AVANT le démarrage');
  const alice = new Client('player', 'Alice'), bob = new Client('player', 'Bob');
  await Promise.all([alice.ready, bob.ready]);
  alice.pose(0, 0); bob.pose(5, 5);
  bob.send({ t: 'mode', mode: 'vr' });
  await sleep(300);
  const monitor = new Client('monitor'); await monitor.ready;
  const start = await api('POST', '/api/rec/start', { body: J({ name: 'Test à 2 joueurs — é/ç' }) });
  check(start.status === 200 && /^rec-\d{8}-\d{6}-test-a-2-joueurs-e-c$/.test(start.json.id), 'démarrage : identifiant lisible, accents et symboles nettoyés', start.json?.id);
  check((await api('POST', '/api/rec/start')).status === 409, 'un second démarrage pendant l\'enregistrement -> 409');
  const recId = start.json.id;
  const snap = await monitor.waitFor('state', (m) => m.recording?.active);
  check(snap?.recording.id === recId && snap.recording.users === 2, 'le monitoring reçoit l\'état de l\'enregistrement (en cours, 2 joueurs)', J(snap?.recording));

  section('3. Pendant l\'enregistrement : marche, sélections, conflit, téléportation');
  // Ce scénario teste l'enregistrement du REFUS : le serveur passe donc en mode « propriétaire unique » (le mode par défaut est la prise de
  // contrôle, couverte par test/qol.test.mjs).
  const admin = new Client('admin'); await admin.ready;
  admin.send({ t: 'a:settings', settings: { selectionMode: 'exclusive' } });
  await sleep(200);
  alice.send({ t: 'select', id: 'obj-0' });
  bob.send({ t: 'select', id: 'obj-1' });
  await sleep(200);
  bob.send({ t: 'select', id: 'obj-0' });                       // déjà tenu par Alice -> refus
  for (let i = 0; i <= 30; i++) { alice.pose(i * 0.1, 0); bob.pose(5, 5); await sleep(100); }   // Alice : 3 m en 3 s ; Bob ne bouge pas
  alice.send({ t: 'deselect', id: 'obj-0' });
  alice.send({ t: 'log', level: 'info', cat: 'locomotion', msg: 'Téléportation (test) → (10.0, 0.0)', data: J({ x: 10, z: 0, via: 'test' }) });
  for (let i = 0; i < 30; i++) { alice.pose(10, 0); bob.pose(5, 5); await sleep(100); }          // saut de 7 m, puis 3 s immobile
  // pose envoyée très vite : l'enregistreur échantillonne (5 Hz au plus)
  const before = (await api('GET', '/api/rec')).json.status.events;
  for (let i = 0; i < 50; i++) { alice.pose(10, 0); await sleep(10); }
  const burst = (await api('GET', '/api/rec')).json.status.events - before;
  check(burst <= 6, `50 positions en 0,5 s : ${burst} enregistrées (échantillonnage à 5 Hz)`, String(burst));
  admin.send({ t: 'a:add', obj: { kind: 'primitive', shape: 'cone', label: 'Ajouté pendant la session', p: [1, 1, 1] } });
  await sleep(250);
  alice.send({ t: 'log', level: 'error', cat: 'js', msg: 'erreur simulée' });
  await sleep(150);
  alice.close();                                                  // Alice part : ses sélections sont libérées
  await sleep(300);

  section('4. Arrêt : le fichier d\'analyse est créé');
  const stopRes = await api('POST', '/api/rec/stop');
  check(stopRes.status === 200 && stopRes.json.events > 50 && stopRes.json.users === 2 && stopRes.json.analysis?.meta.users === 2, 'arrêt : événements comptés, analyse produite', J({ e: stopRes.json?.events, u: stopRes.json?.users }));
  const files = ['jsonl', 'analysis.json'].map((e) => path.join(DATA, 'recordings', `${recId}.${e}`));
  check(files.every(existsSync), 'les fichiers .jsonl (brut) et .analysis.json (analyse) existent sur le disque');
  const list = (await api('GET', '/api/rec')).json;
  check(list.status.active === false && list.recordings.length === 1 && list.recordings[0].id === recId && list.recordings[0].hasAnalysis && list.recordings[0].users === 2, 'la liste contient l\'enregistrement, avec son analyse');

  section('5. Contenu du fichier brut');
  const raw = await api('GET', `/api/rec/${recId}/raw`);
  const lines = raw.text.trim().split('\n').map((l) => JSON.parse(l));
  const kinds = (e) => lines.filter((l) => l.e === e);
  check(lines[0].type === 'meta' && lines[1].type === 'objects' && lines[1].objects.length === 24 && lines.at(-1).type === 'end', 'en-tête, état de la scène (24 objets) et ligne de fin');
  check(raw.headers['content-disposition']?.includes(`${recId}.jsonl`), 'téléchargement avec un nom de fichier explicite');
  check(kinds('join').filter((j) => j.existing).length === 2, 'les deux joueurs déjà présents sont enregistrés (existing)');
  check(kinds('select').length === 2 && kinds('deselect').length === 1, '2 sélections et 1 désélection acceptées');
  const deny = kinds('deny');
  check(deny.length === 1 && deny[0].reason === 'busy' && deny[0].obj === 'obj-0', 'le conflit de Bob est enregistré (refus busy sur obj-0)');
  check(kinds('teleport').length === 1 && kinds('teleport')[0].x === 10, 'la téléportation est enregistrée avec sa destination');
  check(kinds('mode').some((m) => m.mode === 'vr'), 'le mode VR de Bob est enregistré');
  check(kinds('scene').some((s) => s.op === 'add' && s.label === 'Ajouté pendant la session'), 'un ajout d\'objet par l\'administrateur est enregistré (événement « scene »)');
  check(kinds('error').length === 1, 'l\'erreur JS d\'Alice est enregistrée');
  check(kinds('leave').length === 1 && kinds('leave')[0].released.includes('obj-0') === false, 'le départ d\'Alice est enregistré');
  check(lines.every((l, i, a) => i < 2 || !l.ts || !a[i - 1].ts || a[i - 1].ts <= l.ts), 'horodatages croissants');

  section('6. Analyse (celle que lit le monitoring)');
  const an = (await api('GET', `/api/rec/${recId}/analysis`)).json;
  const A = an.users.find((u) => u.name === 'Alice'), B = an.users.find((u) => u.name === 'Bob');   // l'ordre d'arrivée de deux connexions parallèles n'est pas garanti
  check(an.meta.users === 2 && an.meta.endReason === 'stop' && an.meta.durationSec >= 6, `2 utilisateurs, ${an.meta.durationSec} s`, J(an.meta));
  check(A.name === 'Alice' && B.name === 'Bob', 'les noms viennent de l\'enregistrement');
  check(A.distance.walkedM > 2.7 && A.distance.walkedM < 3.3, `Alice a marché ≈ 3 m (mesuré : ${A.distance.walkedM} m)`, J(A.distance));
  check(A.distance.teleports === 1 && A.distance.teleportM > 6 && A.distance.teleportM < 8, `une téléportation d'≈ 7 m comptée à part (${A.distance.teleportM} m), pas dans la marche`, J(A.distance));
  check(A.idle.idleSec >= 2 && A.idle.idleSec <= 6, `Alice immobile après le saut : ${A.idle.idleSec} s`, J(A.idle));
  check(A.selection.count === 1 && A.selection.byObject[0].id === 'obj-0' && A.selection.totalHoldSec > 2.4 && A.selection.totalHoldSec < 4.2, `Alice : 1 sélection (obj-0) pendant ${A.selection.totalHoldSec} s (≈ 3,5 s)`, J(A.selection));
  check(B.distance.walkedM === 0 && B.distance.teleports === 0, 'Bob n\'a pas bougé : 0 m (la position fixe n\'est pas du déplacement)');
  check(B.idle.idleSec >= 5 && B.idle.idleRatio > 0.9, `Bob immobile ${B.idle.idleSec} s (${Math.round(B.idle.idleRatio * 100)} %)`, J(B.idle));
  check(B.selection.count === 1 && B.selection.denied === 1 && B.selection.byObject[0].id === 'obj-1' && B.selection.sessions[0].closedBy === 'end', 'Bob : 1 sélection (obj-1) encore tenue à l\'arrêt, 1 refus', J(B.selection));
  check(B.selection.totalHoldSec > 5, `Bob tient obj-1 ≈ ${B.selection.totalHoldSec} s (de sa sélection jusqu'à l'arrêt)`);
  check(an.objects.length === 2 && an.objects.every((o) => o.count === 1) && an.overall.selections === 2 && an.overall.denied === 1, 'classement des objets : obj-0 et obj-1 chacun 1 fois ; total 2 sélections, 1 refus', J(an.overall));
  check(B.modes.length === 1 && B.modes[0].mode === 'vr', 'mode VR de Bob dans l\'analyse');
  check(A.errors === 1, 'l\'erreur d\'Alice est comptée');

  section('7. Exports CSV');
  const c1 = await api('GET', `/api/rec/${recId}/analysis.csv`), c2 = await api('GET', `/api/rec/${recId}/selections.csv`);
  const u = c1.text.replace('﻿', '').trim().split('\r\n');
  check(c1.headers['content-type'].startsWith('text/csv') && u.length === 3 && u[0].startsWith('user_id,name,'), 'CSV des joueurs : en-tête + 2 lignes');
  const s = c2.text.replace('﻿', '').trim().split('\r\n');
  check(s.length === 3 && s.join('|').includes('obj-0') && s.join('|').includes('obj-1'), 'CSV des sélections : 2 sélections (obj-0 et obj-1)');

  section('8. Suppression et sécurité');
  check((await req('DELETE', `/api/rec/${recId}`)).status === 400, 'supprimer sans l\'en-tête -> 400');
  const del = await api('DELETE', `/api/rec/${recId}`);
  check(del.status === 200 && !existsSync(files[0]) && !existsSync(files[1]) && (await api('GET', '/api/rec')).json.recordings.length === 0, 'suppression : fichiers effacés, liste vide');
  check((await api('GET', `/api/rec/${recId}/analysis`)).status === 404, 'l\'enregistrement supprimé n\'existe plus');
  monitor.close(); admin.close(); bob.close();

  section('9. Enregistrement interrompu par l\'arrêt du serveur');
  const alice2 = new Client('player', 'Zoé'); await alice2.ready;
  const s2 = await api('POST', '/api/rec/start', { body: J({ name: 'interrompu' }) });
  alice2.send({ t: 'select', id: 'obj-3' }); await sleep(900);   // l'enregistreur écrit sur disque toutes les 500 ms
  server.kill('SIGKILL');                                           // arrêt brutal : aucune ligne de fin, aucune analyse
  await new Promise((r) => { server.once('exit', r); setTimeout(r, 2000); });
  const raw2 = readFileSync(path.join(DATA, 'recordings', `${s2.json.id}.jsonl`), 'utf8');
  check(raw2.includes('"type":"objects"') && raw2.includes('"e":"select"'), 'les données écrites survivent à un arrêt brutal (écriture toutes les 500 ms, y compris la sélection)');
  alice2.close();
} catch (e) {
  failures++; console.error('\n ERREUR DU TEST :', e);
} finally {
  await stop();
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* ignoré */ }
}
console.log(failures ? `\n${failures} échec(s) sur ${total} vérifications` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
