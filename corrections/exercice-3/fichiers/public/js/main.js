// Point d'entrée client : rendu three.js, session WebXR (VR / AR), réseau, boucle principale.
import * as THREE from 'three';
import { installErrorHooks, log, onLog, entries } from './logger.js';
import { Net } from './net.js';
import { buildEnvironment, SceneObjects } from './scene.js';
import { RemoteUsers } from './avatars.js';
import { Controls } from './controls.js';
import { XRHud } from './hud.js';
import { XRMenu } from './menu.js';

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

/* ------------------------------------------------ EXERCICE 3 : réglages (menu XR + panneau HTML) */
const NAME_PRESETS = ['Pilote', 'Astro', 'Rôdeur', 'Lynx', 'Orion', 'Nova', 'Zeta', 'Kilo'];
const homeName = (store.get('xr-name') || '').trim();   // pseudo saisi sur l'écran d'accueil : premier de la liste
const colorsOfOthers = () => new Set([...users.users.values()].filter((u) => u.id !== me.id).map((u) => u.color));

function setName(name) {
  nameInput.value = name;
  store.set('xr-name', name);
  net.send({ t: 'rename', name });   // le serveur répondra par `user` : c'est LUI qui fait foi (me.name n'est pas modifié ici)
}
function cycleName(dir) {
  const list = [...new Set([homeName, ...NAME_PRESETS].filter(Boolean))];
  const i = (list.indexOf(me.name) + dir + list.length) % list.length;
  setName(list[i]);
}

const menu = new XRMenu({
  color: () => me.color,
  name: () => me.name || '…',
  speed: () => controls.speed,
  palette: () => me.palette,
  isTaken: (hex) => colorsOfOthers().has(hex),
  changeSpeed: (d) => controls.setSpeed(controls.speed + d),
  cycleName,
  pickColor: (hex) => net.send({ t: 'setColor', color: hex }),   // demande : on attend la confirmation du serveur
});
controls.menu = menu;

let hudWasVisible = true;
controls.onToggleMenu = () => {
  menu.mesh.visible = !menu.mesh.visible;
  menu.dirty = true;
  // le menu et le journal occupent le même emplacement : un seul à la fois
  if (menu.mesh.visible) { hudWasVisible = hud.panel.visible; hud.panel.visible = false; }
  else hud.panel.visible = hudWasVisible;
};

controls.onToggleHud = () => {
  if (renderer.xr.isPresenting) { if (!menu.mesh.visible) hud.toggle(); }
  else logEl.classList.toggle('hidden');
};
controls.onControllerConnected = (c, hand) => {
  // journal ET menu vivent sur le contrôleur gauche (à défaut, le premier disponible)
  if (hand === 'left' || !hud.panel.parent) { c.add(hud.panel); c.add(menu.mesh); }
};

// --- version « écran » des mêmes réglages (le HTML n'existe pas en VR, mais il est pratique au bureau)
const speedInput = $('speed'), speedOut = $('speed-out'), swatchBox = $('swatches');
controls.onSpeedChange = (v) => { speedInput.value = v; speedOut.textContent = `${v.toFixed(1)} m/s`; menu.dirty = true; };
speedInput.addEventListener('input', () => controls.setSpeed(parseFloat(speedInput.value)));
controls.onSpeedChange(controls.speed);

function buildSwatches() {
  if (!me.palette) return;
  const taken = colorsOfOthers();
  swatchBox.replaceChildren(...me.palette.map((hex) => {
    const b = document.createElement('button');
    b.className = 'sw' + (hex === me.color ? ' current' : '');
    b.style.background = hex;
    b.disabled = taken.has(hex);
    b.title = b.disabled ? 'Déjà prise' : hex;
    b.setAttribute('aria-label', `Couleur ${hex}${b.disabled ? ' (prise)' : ''}`);
    b.addEventListener('click', () => net.send({ t: 'setColor', color: hex }));
    return b;
  }));
  menu.dirty = true;
}

/** Applique l'identité confirmée par le serveur (message `user` qui me concerne). */
function applyIdentity(u) {
  const colorChanged = u.color !== me.color;
  me.name = u.name;
  if (colorChanged) {
    me.color = u.color;
    controls.setIdentity(me.id, me.color);   // rayons, anneaux, halos de MES objets
    document.documentElement.style.setProperty('--me', me.color);
    $('swatch').style.background = me.color;
  }
  $('me-name').textContent = $('me-name2').textContent = me.name;
}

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
    Object.assign(me, { id: m.id, name: m.name, color: m.color, palette: m.palette ?? [] });
    users.clear();
    users.users.clear();
    controls.setIdentity(m.id, m.color);
    for (const u of m.users) users.add(u);
    objects.load(m.objects);
    controls.spawn(parseInt(m.id.slice(1), 10) || 1);
    document.documentElement.style.setProperty('--me', m.color);
    $('swatch').style.background = m.color;
    $('me-name').textContent = $('me-name2').textContent = m.name;
    log('info', 'net', `Vous êtes ${m.name} (${m.color})`, { send: false, color: m.color });
    if (me.mode !== 'desktop') net.send({ t: 'mode', mode: me.mode });
    buildSwatches();
    setStatus();
  })
  .on('join', (m) => { users.add(m.user); buildSwatches(); })
  .on('user', (m) => {
    const u = m.user, prev = users.users.get(u.id);
    if (u.id === me.id) { applyIdentity(u); buildSwatches(); return; }   // confirmation de MES réglages
    users.update(u);                                                       // avatar : nom, pastille, couleurs
    if (prev && prev.color !== u.color) { objects.refreshAll(); buildSwatches(); }   // halos de ses objets + couleurs libres
  })
  .on('colorRejected', (m) => {
    log('warn', 'net', `Couleur refusée (${m.reason})`, { send: false });
    if (renderer.xr.isPresenting) hud.toast('warn', m.reason === 'taken' ? 'couleur déjà prise' : `couleur refusée : ${m.reason}`);
    controls.denied();
    buildSwatches();
  })
  .on('leave', (m) => { users.remove(m.id); buildSwatches(); })
  .on('poses', (m) => users.poses(m.u))
  .on('sel', (m) => objects.setSelected(m.id, m.by))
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
  hud.update(time);
  menu.update(time);
  renderer.render(scene, camera);
});

// Pour le débogage / les tests automatisés
window.__xr = { renderer, scene, camera, rig, controls, objects, users, net, me, hud };
