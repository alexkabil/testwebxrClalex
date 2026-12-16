// Point d'entrée client : rendu three.js, session WebXR (VR / AR), réseau, boucle principale.
import * as THREE from 'three';
import { installErrorHooks, log, onLog, entries } from './logger.js';
import { Net } from './net.js';
import { buildEnvironment, applyEnvironmentMap, setFloorRadius, floor, SceneObjects } from './scene.js';
import { RemoteUsers } from './avatars.js';
import { Controls } from './controls.js';
import { XRHud } from './hud.js';
import { XRMenu } from './menu.js';
import { createPanel3D, SHAPE_ITEMS } from './panel3d.js';
import { canWriteProp, canDo, getPropValue, setPropValue, editableOnDevice, withInteractionDefaults, withRepresentationDefaults, representationDefaults, M_LIMITS } from './metamodel.js';
import { LEGACY_CLASS, classIdOf } from './shared.js';
import { Sfx } from './audio.js';
import { Tooltip, propLabel as propLabelOf } from './tooltip.js';
import { PointAlert } from './pointalert.js';
import { mixColors } from './colormix.js';
import { Fade } from './fade.js';
import { detectSystem, readEnv, systemForMode, kindLabel } from './system.js';
import { helpFor } from './help.js';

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
const makeFog = () => new THREE.Fog(BG, Math.max(25, floor.half * 1.4), Math.max(60, floor.half * 3.3));   // la brume suit la taille de la zone
scene.fog = makeFog();

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 120);
const rig = new THREE.Group(); // « chariot » : on déplace le rig, jamais la caméra XR directement
rig.add(camera);
scene.add(rig);

const env = buildEnvironment(scene);

/** Réglages de la scène (zone navigable) envoyés par le serveur : sol, brume et distance de vue suivent. */
function applySettings(st) {
  if (!st) return;
  settings = st;
  objects.applyOptions(st);          // mélange des couleurs, couleur de conflit, changement de forme
  refreshPanel();                    // position / activation du pupitre 3D
  if (st.floorRadius === floor.half) return;
  setFloorRadius(env, st.floorRadius);
  if (scene.fog) { scene.fog.near = Math.max(25, floor.half * 1.4); scene.fog.far = Math.max(60, floor.half * 3.3); }
  camera.far = Math.max(120, floor.half * 6);
  camera.updateProjectionMatrix();
}
applyEnvironmentMap(renderer, scene);   // reflets pour les matériaux métalliques / vernis
const objects = new SceneObjects(scene);
const users = new RemoteUsers(scene);
const net = new Net();
objects.clock = () => net.animTime();   // animations pilotées par l'horloge du serveur (voir net.js)
objects.wallClock = () => net.serverNow();   // lot M3 : clip joué une fois (playClip once) depuis un instant du serveur
const controls = new Controls({ renderer, scene, camera, rig, objects, net, canvas: renderer.domElement });
const hud = new XRHud(camera);
controls.userColor = (uid) => users.users.get(uid)?.color;

const me = { id: null, name: '', color: '#888888', mode: 'desktop', palette: [], canEdit: false, roles: ['Participant'], actions: null };
// lot 2 : `Role.allowedActions` — mes actions effectives, envoyées par le serveur (null = toutes, [] = aucune ; un serveur ancien n'en envoie pas : toutes).
// Ce n'est qu'un CONFORT d'interface (ne pas proposer ce qui sera refusé) : le serveur reste l'autorité et refuse « forbidden » ce qu'il n'autorise pas.
const can = (action) => canDo(me.actions, action);
/** Envoie une demande si mes actions l'autorisent ; sinon rien n'est envoyé et le joueur est prévenu (même retour qu'un refus du serveur). */
function sendAction(msg) {
  if (can(msg.t)) { net.send(msg); return true; }
  controls.denied(); sfx.play('deny');
  log('warn', 'interaction', `Action « ${msg.t} » non autorisée pour vos rôles`, { send: false });
  return false;
}
let settings = null;   // réglages de la scène (dernier état reçu du serveur)
/** État des machines à états des objets { id: { machine, state, presentation? } } : informatif, mis à jour par « welcome » et « estate ». */
const entityStates = new Map();
let domain = { id: null, active: false, classes: {}, instantiable: [] };   // le modèle de domaine (classes, propriétés, droits) : reçu dans « welcome »
const classOf = (def) => domain.classes[classIdOf(def)] ?? domain.classes[LEGACY_CLASS] ?? { properties: [] };

/* ------------------------------------------------------------ confort : sons, fondu, info-bulle */
const sfx = new Sfx();
const fade = new Fade(camera);
const tooltip = new Tooltip(scene);
const pointAlert = new PointAlert(camera);
controls.tooltip = tooltip; controls.users = users;
controls.sfx = sfx; controls.fade = fade;
const prefs = (() => { try { return JSON.parse(store.get('xr-prefs') || '{}'); } catch { return {}; } })();
sfx.enabled = prefs.sound !== false;
fade.enabled = prefs.blink !== false;
pointAlert.enabled = prefs.pointAlert !== false;
const savePrefs = () => store.set('xr-prefs', JSON.stringify({ sound: sfx.enabled, blink: fade.enabled, pointAlert: pointAlert.enabled }));
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => sfx.unlock(), { passive: true });   // l'audio exige un geste de l'utilisateur

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);   // le rapport de pixels (plafond de representation.byDevice) est celui que applyRepresentation a fixé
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

/* ------------------------------------------------ réglages : menu de manette (XR) + panneau HTML (écran) */
const NAME_PRESETS = ['Pilote', 'Astro', 'Rôdeur', 'Lynx', 'Orion', 'Nova', 'Zeta', 'Kilo'];
const homeName = (store.get('xr-name') || '').trim();   // pseudo de l'écran d'accueil : premier de la liste
const colorsOfOthers = () => new Set([...users.users.values()].filter((u) => u.id !== me.id).map((u) => u.color));

function setName(name) {
  nameInput.value = name;
  store.set('xr-name', name);
  sendAction({ t: 'rename', name });   // le serveur répond par `user` : c'est LUI qui fait foi
}
function cycleName(dir) {
  const list = [...new Set([homeName, ...NAME_PRESETS].filter(Boolean))];
  setName(list[(list.indexOf(me.name) + dir + list.length) % list.length]);
}

const menu = new XRMenu({
  color: () => me.color,
  name: () => me.name || '…',
  speed: () => controls.speed,
  palette: () => me.palette,
  isTaken: (hex) => colorsOfOthers().has(hex),
  changeSpeed: (d) => controls.setSpeed(controls.speed + d),
  cycleName,
  pickColor: (hex) => sendAction({ t: 'setColor', color: hex }),   // demande : on attend la confirmation du serveur
  sound: () => sfx.enabled,
  blink: () => fade.enabled,
  toggleSound: () => { sfx.enabled = !sfx.enabled; savePrefs(); syncPrefs(); if (sfx.enabled) sfx.play('ui'); },
  toggleBlink: () => { fade.enabled = !fade.enabled; savePrefs(); syncPrefs(); },
  home: () => controls.home(),
});
controls.menu = menu;

let hudWasVisible = true;
controls.onToggleMenu = () => {
  menu.mesh.visible = !menu.mesh.visible;
  menu.dirty = true;
  // le menu et le journal occupent le même emplacement : un seul à la fois
  if (menu.mesh.visible) { hudWasVisible = hud.panel.visible; hud.panel.visible = false; } else hud.panel.visible = hudWasVisible;
};
controls.onToggleHud = () => {
  if (renderer.xr.isPresenting) { if (!menu.mesh.visible) hud.toggle(); }
  else logEl.classList.toggle('hidden');
};
controls.onControllerConnected = (c, hand) => {
  // journal ET menu vivent sur le contrôleur gauche (à défaut, le premier disponible)
  if (hand === 'left' || !hud.panel.parent) { c.add(hud.panel); c.add(menu.mesh); }
};

// version « écran » des mêmes réglages (le HTML n'existe pas en VR, mais il est pratique au bureau)
const speedInput = $('speed'), speedOut = $('speed-out'), swatchBox = $('swatches');
controls.onSpeedChange = (v) => { speedInput.value = v; speedOut.textContent = `${v.toFixed(1)} m/s`; menu.dirty = true; };
speedInput.addEventListener('input', () => controls.setSpeed(parseFloat(speedInput.value)));
controls.onSpeedChange(controls.speed);
function syncPrefs() { $('pref-sound').checked = sfx.enabled; $('pref-blink').checked = fade.enabled; $('pref-point').checked = pointAlert.enabled; menu.dirty = true; }
$('pref-sound').addEventListener('change', (e) => { sfx.enabled = e.target.checked; savePrefs(); menu.dirty = true; if (sfx.enabled) sfx.play('ui'); });
$('pref-blink').addEventListener('change', (e) => { fade.enabled = e.target.checked; savePrefs(); menu.dirty = true; });
$('pref-point').addEventListener('change', (e) => { pointAlert.enabled = e.target.checked; if (!pointAlert.enabled) pointAlert.set(null); savePrefs(); });
syncPrefs();

function buildSwatches() {
  if (!me.palette.length) return;
  const taken = colorsOfOthers();
  swatchBox.replaceChildren(...me.palette.map((hex) => {
    const b = document.createElement('button');
    b.className = `sw${hex === me.color ? ' current' : ''}`;
    b.style.background = hex;
    b.disabled = taken.has(hex) || !can('setColor');
    b.title = b.disabled ? 'Déjà prise' : hex;
    b.setAttribute('aria-label', `Couleur ${hex}${b.disabled ? ' (prise)' : ''}`);
    b.addEventListener('click', () => sendAction({ t: 'setColor', color: hex }));
    return b;
  }));
  menu.dirty = true;
}

/** Identité confirmée par le serveur (message `user` qui me concerne). */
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

/* ------------------------------------------------ pupitre 3D (éditeurs seulement) */
const clampV = THREE.MathUtils.clamp;
/** Point d'apparition d'un objet : 1,4 m devant la tête, un peu plus bas que les yeux, dans la zone navigable. */
function spawnPointInFront() {
  const head = camera.getWorldPosition(new THREE.Vector3());
  const dir = camera.getWorldDirection(new THREE.Vector3());
  dir.y = 0;
  if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
  dir.normalize();
  const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar((Math.random() - 0.5) * 0.4);   // évite d'empiler les objets
  const p = head.clone().addScaledVector(dir, 1.4).add(side);
  p.y = clampV(head.y - 0.3, 0.6, 2.2);
  const r = Math.hypot(p.x, p.z), lim = floor.half - 0.6;
  if (r > lim) { p.x *= lim / r; p.z *= lim / r; }
  return [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)];
}
const panel = createPanel3D(scene, {
  // une DEMANDE : le serveur vérifie le droit. Avec un domaine on demande une CLASSE, sans domaine une forme.
  onAdd: (key) => { sfx.play('add'); sendAction({ t: 'addObject', ...(domain.active ? { classId: key } : { shape: key }), p: spawnPointInFront() }); },
  onRemoveMine: () => {
    const mine = [...objects.items.values()].filter((it) => it.sel === me.id);
    if (!mine.length) { log('info', 'interaction', 'Rien à retirer : sélectionnez d’abord un objet', { send: false }); return; }
    for (const it of mine) sendAction({ t: 'removeObject', id: it.def.id });
  },
});
controls.ui = panel;
controls.can = can;   // lot 2 : sélection, survol et pointage ne partent pas si mes rôles ne les permettent pas
const updateCount = () => panel.setCount(objects.items.size, 200);
/** Les boutons « Ajouter » : générés depuis le domaine (une classe instanciable = un bouton), sinon une forme = un bouton. */
function buildPanelItems() {
  panel.setItems(domain.active ? domain.instantiable.filter((c) => c.selectable).map((c) => ({ key: c.id, label: c.name })) : SHAPE_ITEMS);
}
function refreshPanel() {
  const p = settings?.panel;
  const hDev = withInteractionDefaults(me.interaction).panelHeight;   // lot C : hauteur propre à l'appareil (null : celle de la scène)
  panel.show(!!(me.canEdit && can('addObject') && p?.enabled), p?.x ?? 0, p?.z ?? 0, hDev ?? p?.h ?? 1.12);   // lot 2 : sans addObject, pas de pupitre (un éditeur qui n'aurait que removeObject n'a aucune interface : le serveur l'autoriserait)
  updateCount();
}

/* --------------------------------------------------------------- réseau */
let token = store.get('xr-token');
if (!token) { token = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('xr-token', token); }
const nameInput = $('name');
nameInput.value = store.get('xr-name') || '';
nameInput.addEventListener('change', () => {
  const name = nameInput.value.trim().slice(0, 20);
  store.set('xr-name', name);
  if (name) sendAction({ t: 'rename', name });
});

const KIND_LABEL = { computer: 'ordinateur', smartphone: 'smartphone', tablet: 'tablette', 'xr-headset': 'casque XR', other: 'autre appareil' };
const REASONS = { forbidden: 'non autorisé', 'unknown-class': 'classe inconnue', 'abstract-class': 'classe abstraite', 'not-editor': 'réservé aux éditeurs', 'rate-limit': 'trop vite', invalid: 'valeur invalide', 'out-of-bounds': 'hors de la zone', 'too-many': 'trop d’objets', 'unknown-object': 'objet inconnu', 'not-selectable': 'non sélectionnable', busy: 'déjà sélectionné', 'not-owner': 'pas à vous', 'not-selected': 'non sélectionné', 'already-selected': 'déjà à vous' };

/* ------------------------------------------------- tâche en cours (procédures) */
/** Les exécutions de procédure qui me concernent : run → { title, step, role, desc, index, total, missing, blocked, since, result }. */
const tasks = new Map();
const END_LABEL = { success: 'terminée avec succès', stopped: 'arrêtée', abandoned: 'abandonnée', timeout: 'délai écoulé', 'domain-changed': 'interrompue (le domaine a changé)' };
function currentTask() { return [...tasks.values()].filter((t) => !t.result).at(-1) ?? [...tasks.values()].at(-1) ?? null; }
function onStep(m) {
  if (typeof m.run !== 'string') return;
  let t = tasks.get(m.run);
  if (!t) { t = { run: m.run, procedure: m.procedure, title: m.procedure, step: null, done: [], missing: [], total: m.total ?? 0 }; tasks.set(m.run, t); }
  if (m.status === 'start') Object.assign(t, { step: m.step, role: m.role, desc: m.desc ?? '', index: m.index ?? t.index, total: m.total ?? t.total, missing: m.missing ?? [], blocked: false, since: performance.now() });
  else if (m.status === 'update' && m.step === t.step) t.missing = m.missing ?? [];
  else if (m.status === 'blocked' && m.step === t.step) { t.blocked = true; t.missing = m.missing ?? t.missing; }
  else if (m.status === 'done') { if (!t.done.includes(m.step)) t.done.push(m.step); sfx.play('select'); }
  else if (m.status === 'end') { t.result = m.result; t.step = null; t.missing = []; setTimeout(() => { if (tasks.get(m.run) === t) { tasks.delete(m.run); renderTask(); } }, 9000); }
  log(m.status === 'blocked' ? 'warn' : 'info', 'activity', m.status === 'end' ? `Procédure « ${t.procedure} » ${END_LABEL[m.result] ?? m.result}` : `Étape « ${m.step} » : ${m.status === 'start' ? 'à faire' : m.status === 'done' ? 'accomplie' : m.status === 'blocked' ? 'bloquée' : 'mise à jour'}${m.missing?.length ? ` — il manque : ${m.missing.join(' ; ')}` : ''}`, { send: false });
  if (renderer.xr.isPresenting && (m.status === 'start' || m.status === 'end')) hud.toast(m.status === 'end' && m.result !== 'success' ? 'warn' : 'info', m.status === 'end' ? `Procédure ${END_LABEL[m.result] ?? m.result}` : `Tâche : ${m.step}`);
  renderTask();
}
function renderTask() {
  const t = currentTask();
  const box = $('task');
  hud.setTask(t);
  if (!t) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.className = t.result ? `end${t.result === 'success' ? '' : ' bad'}` : '';
  const dots = Array.from({ length: t.total }, (_, i) => `<i class="${t.result === 'success' || (t.index && i < t.index - 1) ? 'on' : t.index && i === t.index - 1 ? 'cur' : ''}"></i>`).join('');
  box.innerHTML = t.result
    ? `<div class="tt">${esc(String(t.title ?? ''))}</div><div class="ts">Procédure ${esc(END_LABEL[t.result] ?? t.result)}</div><div class="tp">${dots}</div>`
    : `<div class="tt">Tâche en cours · ${esc(String(t.title ?? ''))}</div><div class="ts">Étape ${t.index ?? '?'}/${t.total} : ${esc(String(t.step ?? ''))}<span class="tr">${esc(String(t.role ?? ''))}</span></div>
       ${t.desc ? `<div class="td">${esc(String(t.desc))}</div>` : ''}${t.missing.length ? `<div class="tm${t.blocked ? ' blocked' : ''}">${t.blocked ? 'Bloquée — il manque' : 'À faire d’abord'} : ${t.missing.map(esc).join(' ; ')}</div>` : ''}<div class="tp">${dots}</div>`;
}

net
  .on('welcome', (m) => {
    Object.assign(me, { id: m.id, name: m.name, color: m.color, palette: m.palette ?? [], canEdit: !!m.canEdit, roles: m.roles ?? ['Participant'], actions: m.actions ?? null, inactiveRoles: m.inactiveRoles ?? [], interaction: m.interaction ?? null, effectiveRoles: m.effectiveRoles ?? null, representation: m.representation ?? null, test: m.test ?? null });
    applyInteraction();   // lot C : réglages d'interaction de MON appareil (absents : ceux d'avant)
    applyRepresentation();   // lot E : qualité du rendu de MON appareil (absente : celle d'avant)
    delete net.hello.ticket;   // à usage unique : une reconnexion n'est JAMAIS une session de test (elle serait une session ordinaire)
    if (m.test) { testWas = true; showTestBadge(m.test); if (renderer.xr.isPresenting) hud.toast('warn', 'SESSION DE TEST'); }
    else if (testWas) showTestBadge(null, 'SESSION DE TEST TERMINÉE — vous jouez maintenant avec vos droits ordinaires');
    if (m.domain) domain = m.domain;
    entityStates.clear();
    tasks.clear(); renderTask();
    for (const [id, st] of Object.entries(m.states ?? {})) entityStates.set(id, st);   // phase 2 : état des machines (informatif)
    users.clear();
    users.users.clear();
    controls.setIdentity(m.id, m.color);
    for (const u of m.users) users.add(u);
    net.syncFromWelcome(m.serverTime, m.epoch);
    applySettings(m.settings);
    objects.load(m.objects);
    objects.hoverBy.clear();
    for (const [uid, ids] of Object.entries(m.hovers ?? {})) objects.setHoverOf(uid, ids);   // qui pointe quoi, à mon arrivée
    buildSwatches(); buildPanelItems(); refreshPanel();
    controls.spawn(parseInt(m.id.slice(1), 10) || 1);
    document.documentElement.style.setProperty('--me', m.color);
    $('swatch').style.background = m.color;
    $('me-name').textContent = $('me-name2').textContent = m.name;
    log('info', 'net', `Vous êtes ${m.name} (${m.color})`, { send: false, color: m.color });
    if (me.mode !== 'desktop') net.send({ t: 'mode', mode: me.mode, system: sysFor(me.mode) });
    setStatus();
  })
  // lot 1 : le serveur a changé de domaine À CHAUD. On reste connecté : seul ce qui dépend du domaine est reconstruit (classes pour l'info-bulle et le
  // pupitre 3D, objets, états des machines, rôles, « Tâche en cours »). Les joueurs présents (users) ne changent pas : le serveur envoie join / leave pour les agents.
  .on('testEnded', () => { showTestBadge(null, 'SESSION DE TEST TERMINÉE — le domaine a changé'); })
  .on('domainChanged', (m) => {
    Object.assign(me, { canEdit: !!m.canEdit, roles: m.roles ?? ['Participant'], actions: m.actions ?? null, inactiveRoles: m.inactiveRoles ?? [], interaction: m.interaction ?? null, effectiveRoles: m.effectiveRoles ?? null, representation: m.representation ?? null });
    applyInteraction(); applyRepresentation();
    if (m.domain) domain = m.domain;
    entityStates.clear();
    for (const [id, st] of Object.entries(m.states ?? {})) entityStates.set(id, st);
    tasks.clear(); renderTask();                       // les procédures du domaine précédent n'existent plus (celles du nouveau arrivent par « step »)
    applySettings(m.settings);
    objects.load(m.objects);
    objects.hoverBy.clear();
    focusId = null; tooltip.hide();                     // l'objet tenu (et son info-bulle d'édition) n'existe plus : le serveur a libéré les sélections
    buildPanelItems(); refreshPanel();                  // un bouton « Ajouter » par classe du NOUVEAU domaine ; pupitre, pages et compteur remis à jour
    const what = m.domain?.active ? `« ${m.change?.toName ?? m.domain.id} » (${m.domain.instantiable.length} classes instanciables)` : 'aucun (monde d’origine)';
    log('info', 'net', `Le domaine a changé : ${what} — ${m.objects.length} objets`, { send: false });
    if (renderer.xr.isPresenting) hud.toast('info', `Domaine : ${m.domain?.active ? (m.change?.toName ?? m.domain.id) : 'aucun'}`);
    setStatus();
  })
  .on('join', (m) => { users.add(m.user); buildSwatches(); })
  .on('user', (m) => {
    const u = m.user, prev = users.users.get(u.id);
    if (u.id === me.id) { applyIdentity(u); buildSwatches(); return; }          // confirmation de MES réglages
    users.update(u);                                                              // avatar : nom, pastille, couleurs
    if (prev && prev.color !== u.color) { objects.refreshAll(); buildSwatches(); }   // halos de ses objets + couleurs libres
  })
  .on('leave', (m) => { users.remove(m.id); objects.setHoverOf(m.id, []); buildSwatches(); })
  .on('poses', (m) => users.poses(m.u))
  .on('hover', (m) => objects.setHoverOf(m.uid, m.ids))             // un autre joueur pointe ces objets : couleurs mélangées
  .on('perm', (m) => {                                               // l'administrateur donne / retire le droit « éditeur »
    const wasEdit = me.canEdit, prevActions = JSON.stringify(me.actions), prevInactive = JSON.stringify(me.inactiveRoles ?? []), prevInter = JSON.stringify(me.interaction ?? null), prevEff = JSON.stringify(me.effectiveRoles ?? null);
    me.canEdit = !!m.canEdit; if (m.roles) me.roles = m.roles; me.actions = m.actions ?? null; me.inactiveRoles = m.inactiveRoles ?? []; me.interaction = m.interaction ?? null; me.effectiveRoles = m.effectiveRoles ?? null; me.representation = m.representation ?? null;
    applyInteraction(); applyRepresentation(); refreshPanel(); if (focusId) tooltip.hide();
    // lot C : un `perm` peut ne porter QUE de nouveaux réglages d'interaction (mon appareil a changé : un ordinateur entre en VR) : on le dit, sans prétendre que mes droits ont changé
    const rightsSame = wasEdit === me.canEdit && prevActions === JSON.stringify(me.actions) && prevInactive === JSON.stringify(me.inactiveRoles) && prevEff === JSON.stringify(me.effectiveRoles ?? null);
    if (rightsSame && prevInter !== JSON.stringify(me.interaction ?? null)) log('info', 'net', 'Les réglages d’interaction de votre appareil ont changé (domaine : interaction.byDevice)', { send: false });
    else if (m.inactiveRoles?.length) log('info', 'net', `Rôle non tenu depuis cet appareil : ${m.inactiveRoles.map((r) => `${r.role} (réservé à : ${r.deviceKinds.map((k) => KIND_LABEL[k] ?? k).join(', ')})`).join(' ; ')}`, { send: false });
    else log('info', 'net', me.canEdit ? 'Vous pouvez ajouter / retirer des objets (pupitre 3D)' : 'Droit d’édition retiré', { send: false });
  })
  .on('colorRejected', (m) => {
    if (m.reason === 'same') return;   // déjà ma couleur : rien à signaler
    log('warn', 'net', `Couleur refusée (${m.reason})`, { send: false });
    if (renderer.xr.isPresenting) hud.toast('warn', m.reason === 'taken' ? 'couleur déjà prise' : `couleur refusée : ${m.reason}`);
    controls.denied(); sfx.play('deny'); buildSwatches();
  })
  .on('pointed', (m) => {                                         // des joueurs pointent leur rayon sur MOI (liste complète, mise à jour à chaque changement)
    const by = (m.by ?? []).filter((id) => id !== me.id);
    const names = by.map((id) => users.users.get(id)?.name ?? id);
    const colors = by.map((id) => users.users.get(id)?.color).filter(Boolean);
    const mode = objects.opts.colorMix === 'rings' ? 'additive' : objects.opts.colorMix;   // plusieurs pointeurs : couleurs mélangées comme sur les objets
    pointAlert.set(colors.length ? mixColors(colors, mode, objects.opts.conflictColor) : null);
    const key = names.join(', ');
    if (key && key !== lastPointedBy) {
      sfx.play('alert');
      log('info', 'interaction', `${key} ${by.length > 1 ? 'vous pointent' : 'vous pointe'}`, { send: false });
      if (renderer.xr.isPresenting) hud.toast('info', `${key} ${by.length > 1 ? 'vous pointent' : 'vous pointe'}`);
    }
    lastPointedBy = key;
  })
  // phase 2 (facultatif) : messages INFORMATIFS du moteur de comportements. Le client fonctionne sans eux (rien n'en dépend) : « sel » et « deny » restent la référence.
  .on('estate', (m) => { entityStates.set(m.id, m); })
  // message d'un AGENT (≈ FIPA-ACL, phase 4) : journal à l'écran, bulle en VR. Aucun client n'a besoin de ce message pour jouer.
  .on('agent', (m) => {
    const c = m.content ?? {};
    const text = c.state === 'say' ? c.reason : [c.state, c.entity, c.reason, c.x !== undefined ? `(${c.x} ; ${c.z})` : ''].filter((x) => x !== undefined && x !== '').join(' ');
    const who = m.from?.name ?? m.from?.id ?? 'agent';
    log('info', 'agent', `${who} : ${text}`, { send: false });
    if (renderer.xr.isPresenting) hud.toast('info', `${who} : ${text}`);
  })
  .on('agentError', (m) => { log('warn', 'agent', `message à un agent refusé : ${m.reason}${m.detail ? ` (${m.detail})` : ''}`, { send: false }); })
  .on('notify', (m) => { if (m.text) log(m.level === 'warn' ? 'warn' : m.level === 'debug' ? 'debug' : 'info', 'interaction', m.text, { send: false }); })
  // phase 3 (facultatif) : « Tâche en cours ». Le client fonctionne sans ces messages (rien n'en dépend) ; ils n'arrivent que si le domaine déclare des procédures.
  .on('step', (m) => onStep(m))
  .on('sel', (m) => {
    const before = objects.items.get(m.id)?.sel ?? null;
    objects.setSelected(m.id, m.by);
    const label = objects.items.get(m.id)?.def.label ?? m.id;
    if (m.by === me.id) sfx.play(m.prev ? 'took' : 'select');
    else if (m.prev === me.id) {                                  // quelqu'un m'a PRIS l'objet (le dernier qui sélectionne gagne)
      const who = users.users.get(m.by)?.name ?? 'Un joueur';
      sfx.play('lost'); controls.denied();
      log('warn', 'interaction', `${who} vous a pris ${label}`, { send: false });
      if (renderer.xr.isPresenting) hud.toast('warn', `${who} vous a pris ${label}`);
    } else if (m.by === null && before === me.id) sfx.play('deselect');
  })
  // scène modifiée par l'administrateur : le serveur envoie toujours l'objet COMPLET (aucun calcul de différence côté client)
  .on('objAdd', (m) => { objects.add(m.obj); updateCount(); })
  .on('objUpdate', (m) => objects.apply(m.obj))
  .on('objRemove', (m) => { objects.remove(m.id); updateCount(); })
  .on('objectsReset', (m) => { objects.load(m.objects); updateCount(); })
  .on('settings', (m) => applySettings(m.settings))
  .on('deny', (m) => {
    controls.denied(); sfx.play('deny');
    const owner = m.owner && users.users.get(m.owner)?.name;
    // lot B : refus dû à l'appareil (rôle réservé à d'autres appareils) : on le dit, au lieu d'un « non autorisé » muet
    const device = m.cause === 'device' && Array.isArray(m.roles) ? m.roles.map((r) => `${r.role} : réservé à ${(r.deviceKinds ?? []).map((k) => KIND_LABEL[k] ?? k).join(', ')}`).join(' ; ') : '';
    // lot C : refus dû à la CAPACITÉ de l'appareil (Property.editableOn) : on dit laquelle manque
    const cap = m.cause === 'capability' && Array.isArray(m.needs) ? `« ${String(m.property ?? '').slice(0, 40)} » exige ${m.needs.slice(0, 8).map((c) => String(c).slice(0, 30)).join(' + ')}, que cet appareil n’a pas` : '';
    // lot M1 : refus dû à une contrainte IMPOSÉE du domaine : le message du serveur dit laquelle (texte borné, affiché tel quel, jamais interprété)
    // lot M2 : refus dû à une procédure IMPOSÉE : le message du serveur dit quelle étape est attendue (même traitement)
    const rule = (m.cause === 'constraint' || m.cause === 'procedure') && typeof m.message === 'string' ? m.message.slice(0, 300) : '';
    if (rule) log('warn', 'interaction', `Refusé : ${rule}`, { send: false });
    if (device) log('warn', 'interaction', `Action « ${m.action} » refusée : ${device}`, { send: false });
    if (cap) log('warn', 'interaction', `Réglage refusé : ${cap}`, { send: false });
    if (renderer.xr.isPresenting) hud.toast('warn', `${REASONS[m.reason] || m.reason}${owner ? ` (${owner})` : ''}${device ? ` — ${device}` : ''}${cap ? ` — ${cap}` : ''}${rule ? ` — ${rule}` : ''}`);
  })
  .on('event', (m) => {
    const e = m.e;
    log(e.level, e.cat, e.msg, { send: false, ts: e.ts, name: e.name, color: e.color });
    if (e.uid === me.id && e.cat === 'interaction' && e.level === 'info') controls.confirmed();
  })
  .on('close', () => { setStatus(); });

// lot A : appareil DÉCLARÉ (estimation, jamais vérifiée par le serveur ; voir system.js). `device` reste envoyé tel quel pour les serveurs anciens.
let sysBase = detectSystem(readEnv(window));
/** Texte d'aide (bas de l'écran, tableau « Commandes ») selon la classe d'appareil : toucher sur smartphone / tablette, clavier et souris sinon. Ne change aucun droit ni comportement. */
function applyHelp() {
  const cfg = withInteractionDefaults(me.interaction);
  const h = helpFor(sysBase.kind, me.mode, { pointing: cfg.pointing });   // lot C : selon la classe ET le mode (clavier / souris, toucher, manettes, AR) — et la visée au réticule
  const el = $('hint'); if (el) { el.textContent = h.hint; el.hidden = !cfg.help; }   // `help: false` (interaction.byDevice) : pas de texte d'aide sur cet appareil
  const bd = $('btn-desktop'); if (bd) bd.textContent = h.desktopButton;
  document.body.classList.toggle('touch', h.touch);
  document.body.classList.toggle('no-pad', !h.controllers);   // pas de lignes « manettes » du tableau Commandes sur un smartphone ou une tablette en page 2D
  return h;
}
/**
 * Lot C : saisie d'un TEXTE (propriété de type string rendue modifiable par `editableOn: ['text-input']`) : un petit formulaire HTML, donc réservé aux appareils qui ont un clavier
 * ou un écran tactile ; en VR il n'est pas visible (et ces appareils n'ont pas la capacité). Le serveur valide de toute façon (longueur, caractères interdits).
 */
function askText(label, current, done) {
  const form = $('text-edit'), input = $('te-input');
  if (!form || !input) return;
  $('te-label').textContent = label;
  input.maxLength = M_LIMITS.text;
  input.value = String(current ?? '');
  form.classList.remove('hidden');
  input.focus(); input.select();
  const close = () => { form.classList.add('hidden'); form.onsubmit = null; $('te-cancel').onclick = null; input.onkeydown = null; renderer.domElement.focus(); };
  form.onsubmit = (e) => { e.preventDefault(); const v = input.value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, M_LIMITS.text); close(); done(v); };
  $('te-cancel').onclick = close;
  input.onkeydown = (e) => { if (e.key === 'Escape') close(); };
}
/**
 * Lot C : applique les réglages d'interaction de mon appareil, servis par le serveur (`me.interaction`, partiels ; absents = ceux d'avant). Tout ce qui arrive du réseau est
 * relu et borné (`withInteractionDefaults`). Ces réglages n'ouvrent aucun droit : ils adaptent l'interface.
 */
function applyInteraction() {
  const cfg = withInteractionDefaults(me.interaction);
  controls.setInteraction(me.interaction);
  tooltip.setScale(cfg.tooltipScale);
  panel.setScale(cfg.panelScale);
  if (objects.morphOn !== cfg.morph) { objects.morphOn = cfg.morph; for (const it of objects.items.values()) objects.applyShape?.(it); }
  refreshPanel();
  applyHelp();
}
/**
 * Lot E : applique la qualité du rendu de mon appareil, servie par le serveur (`me.representation`, partielle ; absente = rendu d'avant). Tout ce qui arrive du réseau est relu et borné
 * (`withRepresentationDefaults`). Purement local : aucun message au serveur, aucun effet sur l'état partagé, les droits ni l'enregistrement.
 */
let reprShown = '';
function applyRepresentation() {
  const cfg = withRepresentationDefaults(me.representation);
  renderer.setPixelRatio(Math.min(devicePixelRatio, cfg.maxPixelRatio));
  if (!renderer.xr.isPresenting) { renderer.setSize(innerWidth, innerHeight); renderer.xr.setFramebufferScaleFactor(cfg.xrScale); }   // la résolution XR ne se change pas en séance : elle sera celle de la suivante
  const changed = objects.setRepresentation(cfg);
  const base = representationDefaults(), diff = Object.keys(cfg).filter((k) => cfg[k] !== base[k]).map((k) => `${k} = ${cfg[k]}`).join(', ');
  if (diff !== reprShown) { reprShown = diff; if (diff || changed) log('info', 'render', diff ? `Qualité du rendu de cet appareil (representation.byDevice) : ${diff}` : 'Qualité du rendu : celle par défaut', { send: false }); }
}
controls.onReticle = (on) => document.body.classList.toggle('aim-ray', !!on);
applyHelp();
const sysFor = (mode) => (mode === 'desktop' ? sysBase : systemForMode(sysBase.kind, mode));   // la page 2D garde la détection fine ; VR / AR : valeurs par mode
// lot 3 : billet de session de test (« jouer en tant que ») : `/?ticket=<billet>`. Il est retiré de l'adresse (à usage unique) et joint au premier hello seulement.
const ticket = (() => {
  try {
    const t = new URLSearchParams(location.search).get('ticket');
    if (!t) return null;
    history.replaceState(null, '', location.pathname + location.hash);
    return /^[a-f0-9]{32}$/.test(t) ? t : null;
  } catch { return null; }
})();
let testWas = false;   // cette page a-t-elle été (ou est-elle encore) une session de test ?
function showTestBadge(test, ended = null) {
  const el = $('test-badge');
  if (!el) return;
  if (ended) { el.textContent = ended; el.classList.add('ended'); el.classList.remove('hidden'); return; }
  el.classList.remove('ended');
  if (!test) { el.classList.add('hidden'); return; }
  el.textContent = `SESSION DE TEST · rôle${test.roles.length > 1 ? 's' : ''} : ${test.roles.join(', ')}${test.kind ? ` · appareil FORCÉ : ${kindLabel(test.kind)} / ${test.mode}` : ''}`;   // lot D : « forcé » = imposé par le billet, pas déclaré par ce navigateur
  el.classList.remove('hidden');
}
net.connect({ token, name: nameInput.value.trim(), device: 'desktop', ua: navigator.userAgent, system: sysBase, ...(ticket ? { ticket } : {}) });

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
  // lot A : la sonde WebXR peut préciser la classe d’appareil (agent inconnu + WebXR immersif sans toucher = casque) ; on le redéclare seulement si elle change
  const refined = detectSystem(readEnv(window, { vr: supports.vr, ar: supports.ar }));
  if (refined.kind !== sysBase.kind) {
    sysBase = refined;
    applyHelp();
    net.hello.system = sysBase;
    if (me.mode === 'desktop') net.send({ t: 'mode', mode: 'desktop', system: sysBase });
  }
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
  scene.fog = ar ? null : makeFog();
  env.visible = !ar;
  renderer.setClearAlpha(ar ? 0 : 1);
  $('overlay').classList.add('hidden');
  hud.dirty = true;
  log('info', 'xr', `Session ${ar ? 'AR (passthrough)' : 'VR'} démarrée`);
  document.body.classList.add('immersive');
  const help = applyHelp();
  if (!$('hint').hidden) hud.toast('info', help.hint);   // lot C : en VR / AR la page 2D n'est pas visible : l'aide du mode s'affiche un instant devant le regard
  net.send({ t: 'mode', mode: me.mode, system: sysFor(me.mode) });
  const s = renderer.xr.getSession();
  s?.addEventListener('visibilitychange', () => log('info', 'xr', `Visibilité session : ${s.visibilityState}`));
});
renderer.xr.addEventListener('sessionend', () => {
  scene.background = BG;
  scene.fog = makeFog();
  env.visible = true;
  renderer.setClearAlpha(1);
  controls.resetDesktopCamera();
  me.mode = 'desktop';
  document.body.classList.remove('immersive');
  applyHelp();
  applyRepresentation();   // lot E : la résolution de la prochaine séance immersive est celle de l'appareil
  log('info', 'xr', 'Session XR terminée');
  net.send({ t: 'mode', mode: 'desktop', system: sysFor('desktop') });
});

let lastPointedBy = '';
let focusId = null;   // l'objet dont l'info-bulle d'édition est affichée

/**
 * Info-bulle. Objet que JE tiens : panneau d'ÉDITION, qui reste affiché même quand mon rayon est ailleurs (on y règle les paramètres
 * d'expérimentation) et disparaît dès que je relâche l'objet ; plusieurs objets tenus : celui que je pointe, sinon le dernier.
 * Sinon : simple info (nom, qui le tient, qui le regarde) sur l'objet pointé, ou le nom du joueur pointé.
 */
function updateTooltip() {
  const nameOf = (uid) => (uid === me.id ? 'vous' : users.users.get(uid)?.name ?? uid);
  const colorOf = (uid) => (uid === me.id ? me.color : users.users.get(uid)?.color);
  const mine = [...objects.items.values()].filter((it) => it.sel === me.id && it.def);
  const pointedMine = mine.find((it) => it.id === controls.pointedId);
  if (pointedMine) focusId = pointedMine.id;
  else if (!mine.some((it) => it.id === focusId)) focusId = mine.at(-1)?.id ?? null;
  const above = (it) => new THREE.Vector3(it.root.position.x, it.root.position.y + it.dims.y * it.def.s * it.k * 0.55 + 0.1, it.root.position.z);   // bord bas de l'info-bulle : juste au-dessus de l'objet

  const held = focusId && objects.items.get(focusId);
  if (held?.def) {
    const others = [];
    for (const [uid, set] of objects.hoverBy) if (uid !== me.id && set.has(held.id)) others.push({ text: `regardé par ${nameOf(uid)}`, color: colorOf(uid) });
    tooltip.show({
      title: held.def.label,
      lines: others.length ? others.slice(0, 1) : [{ text: 'tenu par vous', color: me.color }],
      // panneau d'édition GÉNÉRÉ : les propriétés de la classe de l'objet que mes rôles m'autorisent à écrire (Property.writableBy)
      edit: (() => {
        const props = can('setParam') ? classOf(held.def).properties.filter((p) => canWriteProp(p, me.effectiveRoles ?? me.roles)) : [];   // lot E : rôles EFFECTIFS (scène + appareil) comme le serveur ; lot 2 : sans « setParam », l'info-bulle est en lecture seule
        const byName = new Map(props.map((p) => [p.name, p]));
        const caps = sysFor(me.mode).caps;   // lot C : capacités DÉCLARÉES de mon appareil dans le mode courant : elles décident de ce qui est modifiable (editableOnDevice)
        return {
          props,
          canEdit: (p) => editableOnDevice(p, caps),
          text: (name, current) => askText(propLabelOf(byName.get(name)), current, (v) => { setPropValue(held.def, byName.get(name), v); sendAction({ t: 'setParam', id: held.id, key: name, value: v }); }),
          get: () => Object.fromEntries(props.map((p) => [p.name, getPropValue(held.def, p)])),
          set: (name, value) => {
            setPropValue(held.def, byName.get(name), value);            // effet immédiat chez moi ; le serveur valide et diffuse (l'écho remplace)
            sendAction({ t: 'setParam', id: held.id, key: name, value });
          },
        };
      })(),
    }, above(held), camera);
    return;
  }
  const it = controls.pointedId && objects.items.get(controls.pointedId);
  if (it?.def) {
    const lines = [];
    if (it.sel) lines.push({ text: `tenu par ${nameOf(it.sel)}`, color: colorOf(it.sel) });
    for (const [uid, set] of objects.hoverBy) if (uid !== it.sel && uid !== me.id && set.has(it.id)) lines.push({ text: `regardé par ${nameOf(uid)}`, color: colorOf(uid) });
    tooltip.show({ title: it.def.label, lines: lines.slice(0, 2) }, above(it), camera);
    return;
  }
  const av = controls.pointedUser && users.avatars.get(controls.pointedUser);
  if (av?.hasPose) {
    const p = av.head.position;
    tooltip.show({ title: av.user.name, lines: [{ text: 'joueur', color: av.user.color }] }, new THREE.Vector3(p.x, p.y + 0.3, p.z), camera);
    return;
  }
  tooltip.hide();
}

/* ----------------------------------------------------------- boucle */
const v = new THREE.Vector3(), q = new THREE.Quaternion();
let prevTime = 0, frames = 0, fpsT = 0, fps = 0, lastPose = 0, lastPoseJson = '', lastPoseSent = 0, lastHud = 0;

renderer.setAnimationLoop((time) => {
  const dt = Math.min(Math.max((time - prevTime) / 1000, 0), 0.1);
  prevTime = time;
  frames++;
  if (time - fpsT >= 1000) { fps = (frames * 1000) / (time - fpsT); frames = 0; fpsT = time; net.fps = Math.round(fps); }

  controls.update(dt);
  objects.update(dt);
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
  hud.inXR = renderer.xr.isPresenting;
  hud.update(time);
  menu.update(time);
  panel.update(camera.getWorldPosition(v), time);
  fade.update(dt);
  pointAlert.update(dt);
  updateTooltip();
  renderer.render(scene, camera);
});

// Pour le débogage / les tests automatisés
window.__xr = { renderer, scene, camera, rig, controls, objects, users, net, me, hud, menu, panel, sfx, fade, tooltip, pointAlert };
