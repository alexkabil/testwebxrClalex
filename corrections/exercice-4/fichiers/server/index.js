// Serveur local XR : fichiers statiques (HTTP + HTTPS), WebSocket temps réel, monitoring.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { ensureCert, lanAddresses } from './cert.js';
import { World, SHAPES, MAX_OBJECTS } from './world.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const THREE_DIR = path.join(ROOT, 'node_modules', 'three');

const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const HTTP_PORT = Number(process.env.HTTP_PORT || 8080);
const ALLOW_REMOTE_MONITOR = process.env.ALLOW_REMOTE_MONITOR === '1';
const POSE_HZ = 15;
const MAX_LOGS = 1500;

const world = new World();
const startedAt = Date.now();

/* ------------------------------------------------------------------ logs */
const logs = [];
const stats = { in: 0, out: 0, inPerSec: 0, outPerSec: 0, errors: 0, warns: 0, droppedLogs: 0, totalIn: 0, totalOut: 0 };
let logSeq = 0;
const monitors = new Set();

const COLORS = { debug: '\x1b[90m', info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m' };

/**
 * @param {'debug'|'info'|'warn'|'error'} level
 * @param {string} cat  catégorie : server | net | interaction | locomotion | xr | client...
 * @param {string} msg
 * @param {object} [user]
 * @param {{pub?:boolean, to?:object, data?:string}} [opts] pub: diffusé à tous les clients, to: à un seul client
 */
function slog(level, cat, msg, user, opts = {}) {
  const e = {
    seq: ++logSeq,
    ts: Date.now(),
    level, cat, msg,
    uid: user?.id ?? null,
    name: user?.name ?? null,
    color: user?.color ?? null,
  };
  if (opts.data) e.data = opts.data;
  logs.push(e);
  if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS);
  if (level === 'error') stats.errors++;
  if (level === 'warn') stats.warns++;

  const t = new Date(e.ts).toLocaleTimeString('fr-FR');
  console.log(`${COLORS[level] || ''}${t} [${level}] [${cat}]${user ? ` <${user.name}>` : ''} ${msg}\x1b[0m`);

  for (const c of monitors) send(c, { t: 'log', e });
  if (opts.pub) for (const u of world.users.values()) send(u.conn, { t: 'event', e });
  else if (opts.to) send(opts.to.conn, { t: 'event', e });
  return e;
}

/* ---------------------------------------------------------------- réseau */
function send(conn, obj) {
  if (!conn || conn.ws.readyState !== 1) return;
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
  conn.ws.send(s);
  stats.out++; stats.totalOut++;
  conn.msgOut++;
}

function broadcast(obj, exceptId) {
  const s = JSON.stringify(obj);
  for (const u of world.users.values()) if (u.id !== exceptId) send(u.conn, s);
}

const isLoopback = (addr = '') => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
const finiteArr = (a, n, lim = 1000) =>
  Array.isArray(a) && a.length === n && a.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= lim);

/** Seau à jetons par joueur et par type d'action : `burst` actions d'un coup, puis `perSec` par seconde. */
function takeToken(user, key, burst, perSec) {
  const now = Date.now();
  const b = (user[key] ??= { v: burst, t: now });
  b.v = Math.min(burst, b.v + ((now - b.t) / 1000) * perSec);
  b.t = now;
  if (b.v < 1) return false;
  b.v -= 1;
  return true;
}

function snapshot() {
  const users = [...world.users.values()].map((u) => ({
    ...world.publicUser(u),
    ip: u.conn.ip, rtt: u.rtt, fps: u.fps, xr: u.xr, mode: u.mode, ua: u.ua,
    head: u.pose?.h ?? null, hands: u.pose?.c ?? [],
    sel: [...world.objects.values()].filter((o) => o.sel === u.id).map((o) => o.id),
    connectedAt: u.connectedAt, msgIn: u.conn.msgIn, msgOut: u.conn.msgOut, errors: u.errors,
  }));
  return {
    t: 'state', ts: Date.now(), uptime: Date.now() - startedAt,
    stats: {
      inPerSec: stats.inPerSec, outPerSec: stats.outPerSec, errors: stats.errors, warns: stats.warns,
      droppedLogs: stats.droppedLogs, totalIn: stats.totalIn, totalOut: stats.totalOut,
    },
    users,
    objects: world.publicObjects(),
  };
}

function handleClientMessage(conn, msg) {
  const user = conn.user;

  if (msg.t === 'hello') {
    if (user) return;
    const u = world.addUser({
      conn,
      token: clean(msg.token, 64) || null,
      name: clean(msg.name, 20) || `Joueur ${world.nextId}`,
      device: clean(msg.device, 16) || 'desktop',
      mode: 'desktop', xr: false,
      ua: clean(msg.ua, 160),
      rtt: null, fps: null, pose: null, poseDirty: false,
      connectedAt: Date.now(), errors: 0,
      bucket: 30, bucketAt: Date.now(),
    });
    conn.user = u;
    send(conn, {
      t: 'welcome', id: u.id, color: u.color, name: u.name,
      users: [...world.users.values()].filter((x) => x.id !== u.id).map((x) => world.publicUser(x)),
      objects: world.publicObjects(),
      maxObjects: MAX_OBJECTS,
      poseHz: POSE_HZ,
    });
    broadcast({ t: 'join', user: world.publicUser(u) }, u.id);
    slog('info', 'net', `${u.name} connecté (${u.device}, ${conn.ip}) — couleur ${u.color}`, u, { pub: true });
    return;
  }
  if (!user) return;

  switch (msg.t) {
    case 'pose': {
      const c = Array.isArray(msg.c) ? msg.c.slice(0, 2) : [];
      if (!finiteArr(msg.h, 7) || !c.every((x) => finiteArr(x, 8))) return;
      user.pose = { h: msg.h, c };
      user.poseDirty = true;
      break;
    }
    case 'select': {
      const o = world.objects.get(msg.id);
      const r = world.select(user.id, msg.id);
      if (r.ok) {
        broadcast({ t: 'sel', id: msg.id, by: user.id });
        slog('info', 'interaction', `${user.name} sélectionne ${o.label}`, user, { pub: true });
      } else {
        send(conn, { t: 'deny', id: msg.id, reason: r.reason, owner: r.owner ?? null });
        const owner = r.owner && world.users.get(r.owner)?.name;
        slog('warn', 'interaction', `Sélection de ${o?.label ?? msg.id} refusée (${r.reason}${owner ? ` : ${owner}` : ''})`, user, { to: user });
      }
      break;
    }
    case 'deselect': {
      const o = world.objects.get(msg.id);
      const r = world.deselect(user.id, msg.id);
      if (r.ok) {
        broadcast({ t: 'sel', id: msg.id, by: null });
        slog('info', 'interaction', `${user.name} désélectionne ${o.label}`, user, { pub: true });
      } else {
        send(conn, { t: 'deny', id: msg.id, reason: r.reason, owner: r.owner ?? null });
        slog('warn', 'interaction', `Désélection de ${o?.label ?? msg.id} refusée (${r.reason})`, user, { to: user });
      }
      break;
    }
    case 'addObject': {
      // 1) débit  2) validation de CHAQUE champ  3) règle du monde (limite)  4) diffusion
      const deny = (reason) => {
        send(conn, { t: 'deny', id: null, reason, owner: null });
        slog('warn', 'interaction', `Ajout d'objet refusé (${reason})`, user, { to: user });
      };
      if (!takeToken(user, 'objBucket', 8, 2)) return deny('rate-limit');
      const p = msg.p;
      const s = Number.isFinite(msg.s) ? Math.min(0.6, Math.max(0.15, msg.s)) : 0.3;
      if (!SHAPES.includes(msg.shape) || !finiteArr(p, 3, 100)) return deny('invalid');
      if (Math.hypot(p[0], p[2]) > 17 || p[1] < 0.3 || p[1] > 2.5) return deny('out-of-bounds');
      const r = world.addObject({ shape: msg.shape, p: p.map((x) => Math.round(x * 100) / 100), s });
      if (!r.ok) return deny(r.reason);
      broadcast({ t: 'objAdd', obj: r.obj });    // à TOUS, y compris l'émetteur : un seul chemin pour créer l'objet
      slog('info', 'interaction', `${user.name} ajoute ${r.obj.label} (${r.obj.shape}) — ${world.objects.size}/${MAX_OBJECTS}`, user, { pub: true });
      break;
    }
    case 'removeObject': {
      if (!takeToken(user, 'objBucket', 8, 2)) {
        send(conn, { t: 'deny', id: msg.id ?? null, reason: 'rate-limit', owner: null });
        return;
      }
      const r = world.removeObject(user.id, msg.id);
      if (r.ok) {
        broadcast({ t: 'objRemove', id: msg.id });
        slog('info', 'interaction', `${user.name} retire ${r.label} — ${world.objects.size}/${MAX_OBJECTS}`, user, { pub: true });
      } else {
        send(conn, { t: 'deny', id: msg.id ?? null, reason: r.reason, owner: r.owner ?? null });
        const owner = r.owner && world.users.get(r.owner)?.name;
        slog('warn', 'interaction', `Retrait de ${clean(msg.id, 24)} refusé (${r.reason}${owner ? ` : ${owner}` : ''})`, user, { to: user });
      }
      break;
    }
    case 'log': {
      // Jeton de débit : 30 en rafale, +10/s (protège contre une boucle d'erreurs côté client)
      const now = Date.now();
      user.bucket = Math.min(30, user.bucket + ((now - user.bucketAt) / 1000) * 10);
      user.bucketAt = now;
      if (user.bucket < 1) { stats.droppedLogs++; return; }
      user.bucket -= 1;
      const level = ['debug', 'info', 'warn', 'error'].includes(msg.level) ? msg.level : 'info';
      if (level === 'error') user.errors++;
      slog(level, clean(msg.cat, 24) || 'client', clean(msg.msg, 400), user, { data: clean(msg.data, 800) || undefined });
      break;
    }
    case 'ping':
      send(conn, { t: 'pong', ts: msg.ts });
      break;
    case 'stats':
      if (Number.isFinite(msg.rtt)) user.rtt = Math.round(msg.rtt);
      if (Number.isFinite(msg.fps)) user.fps = Math.round(msg.fps);
      break;
    case 'mode': {
      const mode = ['desktop', 'vr', 'ar'].includes(msg.mode) ? msg.mode : 'desktop';
      user.mode = mode; user.xr = mode !== 'desktop';
      user.device = user.xr ? 'xr' : 'desktop';
      slog('info', 'xr', `${user.name} passe en mode ${mode}`, user, { pub: true });
      broadcast({ t: 'user', user: world.publicUser(user) });
      break;
    }
    case 'rename': {
      const name = clean(msg.name, 20);
      if (name && name !== user.name) {
        slog('info', 'net', `${user.name} devient ${name}`, user, { pub: true });
        user.name = name;
        broadcast({ t: 'user', user: world.publicUser(user) });
      }
      break;
    }
    default:
      slog('debug', 'net', `Message inconnu: ${clean(msg.t, 24)}`, user);
  }
}

function handleClose(conn) {
  if (conn.isMonitor) { monitors.delete(conn); return; }
  const user = conn.user;
  if (!user) return;
  const released = world.removeUser(user.id);
  for (const id of released) broadcast({ t: 'sel', id, by: null });
  broadcast({ t: 'leave', id: user.id });
  slog('info', 'net', `${user.name} déconnecté${released.length ? ` (${released.length} objet(s) libéré(s))` : ''}`, user, { pub: true });
}

/* ------------------------------------------------------------ HTTP statique */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json',
};
const MONITOR_PATHS = new Set(['/monitor', '/monitor.html', '/js/monitor.js', '/api/state']);

function serveFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('404'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

function requestHandler(req, res) {
  const url = new URL(req.url, 'http://x');
  let p;
  try { p = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';

  if (MONITOR_PATHS.has(p) && !ALLOW_REMOTE_MONITOR && !isLoopback(req.socket.remoteAddress)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end("Monitoring réservé à la machine serveur (ALLOW_REMOTE_MONITOR=1 pour l'ouvrir au réseau).");
  }
  if (p === '/api/state') {
    res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ...snapshot(), logs: logs.slice(-200) }));
  }
  if (p === '/monitor') p = '/monitor.html';

  let base = PUBLIC;
  if (p.startsWith('/vendor/three/')) { base = THREE_DIR; p = p.slice('/vendor/three'.length); }
  const file = path.resolve(base, '.' + p);
  if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403); return res.end(); }
  serveFile(res, file);
}

// HTTP : sert directement en local, redirige vers HTTPS depuis le réseau (WebXR exige un contexte sécurisé).
const httpServer = http.createServer((req, res) => {
  if (isLoopback(req.socket.remoteAddress)) return requestHandler(req, res);
  const host = (req.headers.host || 'localhost').replace(/:\d+$/, '');
  res.writeHead(302, { location: `https://${host}:${HTTPS_PORT}${req.url}` });
  res.end();
});

/* ------------------------------------------------------------- WebSocket */
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const connByWs = new Map();

function onUpgrade(req, socket, head) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws') return socket.destroy();
  const isMonitor = url.searchParams.get('role') === 'monitor';
  if (isMonitor && !ALLOW_REMOTE_MONITOR && !isLoopback(req.socket.remoteAddress)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = {
      ws, isMonitor, user: null, alive: true, msgIn: 0, msgOut: 0,
      ip: (req.socket.remoteAddress || '').replace(/^::ffff:/, ''),
    };
    connByWs.set(ws, conn);
    ws.on('pong', () => { conn.alive = true; });
    ws.on('message', (data) => {
      stats.in++; stats.totalIn++; conn.msgIn++;
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg.t !== 'string' || isMonitor) return;
      try { handleClientMessage(conn, msg); }
      catch (err) { slog('error', 'server', `Erreur traitement "${msg.t}": ${err.stack || err}`, conn.user); }
    });
    ws.on('close', () => { connByWs.delete(ws); handleClose(conn); });
    ws.on('error', (err) => slog('warn', 'net', `Erreur socket ${conn.ip}: ${err.message}`, conn.user));

    if (isMonitor) {
      monitors.add(conn);
      send(conn, { t: 'logs', list: logs.slice(-500) });
      send(conn, snapshot());
    }
  });
}
httpServer.on('upgrade', onUpgrade);

/* ----------------------------------------------------------- boucles temps */
// Diffusion des poses (uniquement celles qui ont changé) ; chaque client reçoit celles des autres.
setInterval(() => {
  const dirty = [...world.users.values()].filter((u) => u.poseDirty);
  if (!dirty.length) return;
  for (const target of world.users.values()) {
    const u = {};
    let any = false;
    for (const d of dirty) if (d.id !== target.id) { u[d.id] = d.pose; any = true; }
    if (any) send(target.conn, { t: 'poses', u });
  }
  for (const d of dirty) d.poseDirty = false;
}, 1000 / POSE_HZ);

setInterval(() => {
  stats.inPerSec = stats.in; stats.outPerSec = stats.out; stats.in = 0; stats.out = 0;
}, 1000);

setInterval(() => {
  if (!monitors.size) return;
  const s = JSON.stringify(snapshot());
  for (const m of monitors) send(m, s);
}, 500);

// Détection des connexions mortes (casque éteint, wifi coupé…)
setInterval(() => {
  for (const [ws, conn] of connByWs) {
    if (!conn.alive) { ws.terminate(); continue; }
    conn.alive = false;
    ws.ping();
  }
}, 15000);

/* ------------------------------------------------------------------ start */
const lan = lanAddresses();
const { key, cert, reused } = await ensureCert(path.join(ROOT, 'certs'), lan.map((l) => l.address));
const httpsServer = https.createServer({ key, cert }, requestHandler);
httpsServer.on('upgrade', onUpgrade);

httpServer.listen(HTTP_PORT, '0.0.0.0');
httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
  const b = '\x1b[1m', r = '\x1b[0m', g = '\x1b[32m';
  console.log(`\n${b}Serveur XR multi-utilisateurs${r}  (certificat ${reused ? 'réutilisé' : 'généré'})`);
  console.log('\n  Casques / clients (même wifi) :');
  if (!lan.length) console.log('    (aucune interface réseau détectée)');
  for (const l of lan) console.log(`    ${g}https://${l.address}:${HTTPS_PORT}${r}   (${l.name})`);
  console.log(`\n  Monitoring (machine serveur) : ${g}http://localhost:${HTTP_PORT}/monitor${r}`);
  console.log(`  Client local de test         : ${g}http://localhost:${HTTP_PORT}/${r}\n`);
  slog('info', 'server', `Démarré — HTTPS :${HTTPS_PORT}, HTTP :${HTTP_PORT}, ${world.objects.size} objets`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { console.log('\nArrêt…'); process.exit(0); });
}
process.on('uncaughtException', (err) => slog('error', 'server', `uncaughtException: ${err.stack || err}`));
process.on('unhandledRejection', (err) => slog('error', 'server', `unhandledRejection: ${err?.stack || err}`));
