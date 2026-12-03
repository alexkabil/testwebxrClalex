// Point d'entrée client : rendu three.js, session WebXR (VR / AR), réseau, boucle principale.
import * as THREE from 'three';
import { installErrorHooks, log, onLog, entries } from './logger.js';
import { Net } from './net.js';
import { buildEnvironment, SceneObjects } from './scene.js';
import { RemoteUsers } from './avatars.js';
import { Controls } from './controls.js';
import { XRHud } from './hud.js';
import { createPanel3D } from './panel3d.js';

installErrorHooks();

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* stockage indisponible */ } },
};

/* ------------------------------------------------------------ three.js */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const BG = new THREE.Color(0x0b0e16);
scene.background = BG;
scene.fog = new THREE.Fog(BG, 25, 60);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 120);
const rig = new THREE.Group(); // « chariot » : on déplace le rig, jamais la caméra XR directement
rig.add(camera);
scene.add(rig);

const env = buildEnvironment(scene);
const objects = new SceneObjects(scene);
const users = new RemoteUsers(scene);
const net = new Net();
const controls = new Controls({ renderer, scene, camera, rig, objects, net, canvas: renderer.domElement });
const hud = new XRHud(camera);
controls.userColor = (uid) => users.users.get(uid)?.color;

const me = { id: null, name: '', color: '#888888', mode: 'desktop' };

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

/* ---------------------------------------------------------- panneau DOM */
const logEl = $('log');
let logDirty = false;
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
function renderDomLog() {
  logDirty = false;
  const rows = entries.slice(-40).map((e) => {
    const t = new Date(e.ts).toLocaleTimeString('fr-FR', { hour12: false });
    const who = e.color ? `<i style="background:${e.color}"></i>` : '';
    return `<div class="l ${e.level}">${who}<time>${t}</time> <b>${esc(e.cat)}</b> ${esc(e.msg)}${e.count > 1 ? ` <em>×${e.count}</em>` : ''}</div>`;
  });
  logEl.innerHTML = rows.join('');
  logEl.scrollTop = logEl.scrollHeight;
}
onLog((e, dup) => {
  if (!logDirty) { logDirty = true; requestAnimationFrame(renderDomLog); }
  if (!dup && renderer.xr.isPresenting && (e.level === 'error' || e.level === 'warn')) hud.toast(e.level, `${e.cat}: ${e.msg}`);
});

/* ------------------------------------------------ EXERCICE 4 : pupitre 3D (ajout / retrait d'objets) */
let maxObjects = 60;
const clampV = THREE.MathUtils.clamp;

/** Point d'apparition d'un nouvel objet : 1,4 m devant la tête, un peu plus bas que les yeux, dans la zone navigable. */
function spawnPointInFront() {
  const head = camera.getWorldPosition(new THREE.Vector3());
  const dir = camera.getWorldDirection(new THREE.Vector3());
  dir.y = 0;
  if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
  dir.normalize();
  const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar((Math.random() - 0.5) * 0.4);   // évite d'empiler les objets
  const p = head.clone().addScaledVector(dir, 1.4).add(side);
  p.y = clampV(head.y - 0.3, 0.6, 2.2);
  const r = Math.hypot(p.x, p.z);
  if (r > 16.5) { p.x *= 16.5 / r; p.z *= 16.5 / r; }
  return [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)];
}

const panel = createPanel3D(scene, {
  position: [0, 0, 0],
  onAdd: (shape) => net.send({ t: 'addObject', shape, p: spawnPointInFront() }),   // une DEMANDE : le serveur valide et diffuse `objAdd`
  onRemoveMine: () => {
    const mine = [...objects.items.values()].filter((it) => it.sel === me.id);
    if (!mine.length) { log('info', 'interaction', 'Rien à supprimer : sélectionnez d’abord un objet', { send: false }); return; }
    for (const it of mine) net.send({ t: 'removeObject', id: it.def.id });
  },
});
controls.ui = panel;
const updateCount = () => panel.setCount(objects.items.size, maxObjects);
updateCount();

controls.onToggleHud = () => {
  if (renderer.xr.isPresenting) hud.toggle();
  else logEl.classList.toggle('hidden');
};
controls.onControllerConnected = (c, hand) => {
  // le panneau de logs vit sur le contrôleur gauche (à défaut, le premier disponible)
  if (hand === 'left' || !hud.panel.parent) c.add(hud.panel);
};

/* --------------------------------------------------------------- réseau */
let token = store.get('xr-token');
if (!token) { token = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('xr-token', token); }
const nameInput = $('name');
nameInput.value = store.get('xr-name') || '';
nameInput.addEventListener('change', () => {
  const name = nameInput.value.trim().slice(0, 20);
  store.set('xr-name', name);
  if (name) net.send({ t: 'rename', name });
});

const REASONS = { busy: 'déjà sélectionné', 'not-owner': 'pas à vous', 'not-selected': 'non sélectionné', 'already-selected': 'déjà à vous' };

net
  .on('welcome', (m) => {
    Object.assign(me, { id: m.id, name: m.name, color: m.color });
    users.clear();
    users.users.clear();
    controls.setIdentity(m.id, m.color);
    for (const u of m.users) users.add(u);
    objects.load(m.objects);
    maxObjects = m.maxObjects ?? maxObjects;
    updateCount();
    controls.spawn(parseInt(m.id.slice(1), 10) || 1);
    document.documentElement.style.setProperty('--me', m.color);
    $('swatch').style.background = m.color;
    $('me-name').textContent = $('me-name2').textContent = m.name;
    log('info', 'net', `Vous êtes ${m.name} (${m.color})`, { send: false, color: m.color });
    if (me.mode !== 'desktop') net.send({ t: 'mode', mode: me.mode });
    setStatus();
  })
  .on('join', (m) => users.add(m.user))
  .on('user', (m) => users.update(m.user))
  .on('leave', (m) => users.remove(m.id))
  .on('poses', (m) => users.poses(m.u))
  .on('sel', (m) => objects.setSelected(m.id, m.by))
  .on('objAdd', (m) => { objects.add(m.obj); updateCount(); })
  .on('objRemove', (m) => { objects.remove(m.id); updateCount(); })
  .on('deny', (m) => {
    controls.denied();
    const owner = m.owner && users.users.get(m.owner)?.name;
    if (renderer.xr.isPresenting) hud.toast('warn', `${REASONS[m.reason] || m.reason}${owner ? ` (${owner})` : ''}`);
  })
  .on('event', (m) => {
    const e = m.e;
    log(e.level, e.cat, e.msg, { send: false, ts: e.ts, name: e.name, color: e.color });
    if (e.uid === me.id && e.cat === 'interaction' && e.level === 'info') controls.confirmed();
  })
  .on('close', () => { setStatus(); });

net.connect({ token, name: nameInput.value.trim(), device: 'desktop', ua: navigator.userAgent });

/* ------------------------------------------------------------------ XR */
const supports = { vr: false, ar: false };
function setStatus() {
  const el = $('status');
  if (!window.isSecureContext) { el.textContent = '⚠ Contexte non sécurisé : ouvrez la page en https:// pour activer WebXR.'; el.className = 'err'; }
  else if (!navigator.xr) { el.textContent = 'WebXR indisponible sur ce navigateur — mode bureau uniquement.'; el.className = 'warn'; }
  else el.textContent = '';
  const online = net.connected;
  $('conn').textContent = online ? 'connecté' : 'connexion…';
  $('conn').className = online ? 'ok' : 'warn';
  $('btn-vr').disabled = !supports.vr;
  $('btn-ar').disabled = !supports.ar;
  $('btn-ar').hidden = !supports.ar;
}

async function probeXR() {
  if (!navigator.xr) return setStatus();
  try { supports.vr = await navigator.xr.isSessionSupported('immersive-vr'); } catch (e) { log('warn', 'xr', `isSessionSupported(vr): ${e.message}`); }
  try { supports.ar = await navigator.xr.isSessionSupported('immersive-ar'); } catch { /* AR non supporté */ }
  log('info', 'xr', `WebXR : VR ${supports.vr ? 'oui' : 'non'}, AR ${supports.ar ? 'oui' : 'non'}`);
  setStatus();
}
probeXR();

async function startXR(kind) {
  try {
    const session = await navigator.xr.requestSession(kind === 'ar' ? 'immersive-ar' : 'immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor'],
    });
    me.mode = kind;
    await renderer.xr.setSession(session);
  } catch (err) {
    me.mode = 'desktop';
    log('error', 'xr', `Démarrage session ${kind} impossible : ${err.message}`, { data: err.stack });
  }
}
$('btn-vr').addEventListener('click', () => startXR('vr'));
$('btn-ar').addEventListener('click', () => startXR('ar'));
$('btn-desktop').addEventListener('click', () => { $('overlay').classList.add('hidden'); renderer.domElement.focus(); });
$('btn-menu').addEventListener('click', () => $('overlay').classList.remove('hidden'));

renderer.xr.addEventListener('sessionstart', () => {
  const ar = me.mode === 'ar';
  scene.background = ar ? null : BG;
  scene.fog = ar ? null : new THREE.Fog(BG, 25, 60);
  env.visible = !ar;
  renderer.setClearAlpha(ar ? 0 : 1);
  $('overlay').classList.add('hidden');
  hud.dirty = true;
  log('info', 'xr', `Session ${ar ? 'AR (passthrough)' : 'VR'} démarrée`);
  net.send({ t: 'mode', mode: me.mode });
  const s = renderer.xr.getSession();
  s?.addEventListener('visibilitychange', () => log('info', 'xr', `Visibilité session : ${s.visibilityState}`));
});
renderer.xr.addEventListener('sessionend', () => {
  scene.background = BG;
  scene.fog = new THREE.Fog(BG, 25, 60);
  env.visible = true;
  renderer.setClearAlpha(1);
  controls.resetDesktopCamera();
  me.mode = 'desktop';
  log('info', 'xr', 'Session XR terminée');
  net.send({ t: 'mode', mode: 'desktop' });
});

/* ----------------------------------------------------------- boucle */
const v = new THREE.Vector3(), q = new THREE.Quaternion();
let prevTime = 0, frames = 0, fpsT = 0, fps = 0, lastPose = 0, lastPoseJson = '', lastPoseSent = 0, lastHud = 0;

renderer.setAnimationLoop((time) => {
  const dt = Math.min(Math.max((time - prevTime) / 1000, 0), 0.1);
  prevTime = time;
  frames++;
  if (time - fpsT >= 1000) { fps = (frames * 1000) / (time - fpsT); frames = 0; fpsT = time; net.fps = Math.round(fps); }

  controls.update(dt);
  objects.update(time / 1000);
  users.tick(dt);

  // envoi de la pose à ~15 Hz (renvoyée au moins 1×/s même immobile)
  if (net.connected && me.id && time - lastPose >= 1000 / 15) {
    lastPose = time;
    camera.getWorldPosition(v); camera.getWorldQuaternion(q);
    const r = (n) => Math.round(n * 1000) / 1000;
    const msg = { t: 'pose', h: [r(v.x), r(v.y), r(v.z), r(q.x), r(q.y), r(q.z), r(q.w)], c: controls.getHands() };
    const json = JSON.stringify(msg);
    if (json !== lastPoseJson || time - lastPoseSent > 1000) {
      lastPoseJson = json; lastPoseSent = time;
      net.send(msg);
    }
  }

  if (time - lastHud > 500) {
    lastHud = time;
    hud.setStatus({
      name: me.name, color: me.color, online: net.connected, rtt: net.rtt, fps: Math.round(fps),
      users: users.count + 1, mode: me.mode === 'desktop' ? 'bureau' : me.mode.toUpperCase(),
    });
    $('hud-info').textContent = `${users.count + 1} joueur(s) · ${net.rtt ?? '--'} ms · ${Math.round(fps)} fps`;
    setStatus();
  }
  panel.update(camera.getWorldPosition(v), time);   // le pupitre se tourne vers MA tête (v : vecteur temporaire partagé)
  hud.update(time);
  renderer.render(scene, camera);
});

// Pour le débogage / les tests automatisés
window.__xr = { renderer, scene, camera, rig, controls, objects, users, net, me, hud };
