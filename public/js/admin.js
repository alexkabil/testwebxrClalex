// Interface d'administration 2D : plan de dessus, liste, inspecteur (objet / matériau / animation), aperçu 3D, import de modèles.
// Toutes les modifications partent au serveur (WebSocket rôle « admin ») qui valide, sauvegarde et diffuse aux joueurs.
import * as THREE from 'three';
import { SceneObjects, applyEnvironmentMap } from './scene.js';
import { MIX_MODES } from './colormix.js';
import { readModelFile, wholeToGlb, sceneNodes, nodeToGlb, normalizeParams, parseValueFor, applyClassDefaults, CLASS_INTERACTION_KEYS, MODEL_EXTENSIONS, UNITS } from './convert.js';
import {
  CATEGORY_LABELS, SELECTION_MODES, MIX_MODE_KEYS, MATERIAL_TYPES, SHADER_PRESETS, ANIM_PRESETS, CUSTOM_TEMPLATE, LIMITS, SHAPES, validateGlsl, LEGACY_CLASS, classIdOf,
} from './shared.js';
import { canWriteProp, getPropValue, stepOf } from './metamodel.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const SHAPE_LABELS = { box: 'Cube', sphere: 'Sphère', icosa: 'Icosaèdre', cylinder: 'Cylindre', torus: 'Tore', cone: 'Cône', octa: 'Octaèdre' };
const TOKEN = new URLSearchParams(location.search).get('token');

const state = {
  settings: { floorRadius: 18, selectionMode: 'takeover', colorMix: 'additive', conflictColor: '#ffffff', panel: { enabled: true, x: 0, z: 0, h: 1.12 } },
  decor: (() => { try { return localStorage.getItem('xr-admin-decor') || 'outline'; } catch { return 'outline'; } })(),   // objets non sélectionnables sur le plan : contour / masqué
  alias: new Map(), expectAdd: 0, aliasNext: null,
  objects: new Map(), models: [], players: [], selId: null, maxObjects: 200,
  generators: null, genPreview: null,                                    // générateurs d'environnement (phase 5) : déclarations du modèle ; aperçu en cours { req, items, report }
  agents: null,                                                          // agents (phase 4) : { classes, declared, agents, stats } — absent si le domaine n'en déclare pas
  domain: { id: null, active: false, classes: {}, instantiable: [] },   // le modèle de domaine (classes, propriétés) : reçu dans « admin:init »
  filter: 'all', search: '', tab: 'object', snap: true, selectNext: false, connected: false, ready: false,
};
const view = { cx: 0, cz: 0, k: 22 };       // plan : centre (m) et échelle (pixels par mètre)

const selected = () => state.objects.get(state.selId) ?? null;
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
/** La classe d'un objet (description reçue du serveur) ; « Legacy » si elle est inconnue. */
const classDef = (o) => state.domain.classes[classIdOf(o)] ?? state.domain.classes[LEGACY_CLASS] ?? { id: LEGACY_CLASS, name: 'Hérité', properties: [], interaction: {} };
function deepMerge(t, p) {
  for (const [k, v] of Object.entries(p)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) { if (!t[k] || typeof t[k] !== 'object') t[k] = {}; deepMerge(t[k], v); } else t[k] = v;
  }
  return t;
}
const getPath = (o, path) => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);

/* ----------------------------------------------------------------- toasts / modale */
function toast(msg, kind = 'info', ms = 4200) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}
function modal(text, buttons) {
  return new Promise((resolve) => {
    $('#modal-text').textContent = text;
    const box = $('#modal-btns'); box.replaceChildren();
    for (const [label, value, cls] of buttons) {
      const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls;
      b.onclick = () => { $('#modal').classList.remove('on'); resolve(value); };
      box.appendChild(b);
    }
    $('#modal').classList.add('on');
  });
}

/* ------------------------------------------------------------------------ réseau */
let ws = null;
const send = (o) => { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); };

function api(path, opts = {}) {
  const headers = { 'x-requested-with': 'xr-admin', ...(TOKEN ? { 'x-admin-token': TOKEN } : {}), ...(opts.headers || {}) };
  return fetch(path, { ...opts, headers });
}

/** Niveau « modèle » (rôle MetaAdmin, lot 3) : demandé par ?level=meta dans l'adresse de la page ; mêmes contrôles d'accès (machine locale ou jeton, origine). */
const WANT_META = new URLSearchParams(location.search).get('level') === 'meta';
function connect() {
  const q = (TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : '') + (WANT_META ? '&level=meta' : '');
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=admin${q}`);
  ws.onopen = () => { state.connected = true; setConn(); };
  ws.onclose = () => { state.connected = false; state.ready = false; setConn(); syncReady(); setTimeout(connect, 1500); };
  ws.onmessage = (ev) => { try { onMessage(JSON.parse(ev.data)); } catch (e) { console.error(e); } };
}

/**
 * « Prêt » = connecté ET niveau d'accès reçu (`admin:level`, dernier message envoyé à la connexion). Avant, les fenêtres qui ont besoin du serveur (Domaines, Banc d'essai)
 * ne peuvent pas s'ouvrir : elles afficheraient « (bibliothèque vide) » et un niveau « Admin » par défaut, faux pour un MetaAdmin. Si une fenêtre est déjà ouverte
 * (reconnexion), elle redemande ses données à ce moment.
 */
function syncReady() {
  for (const id of ['#btn-domains', '#btn-bench']) {
    const b = $(id);
    if (!b) continue;
    b.disabled = !state.ready;
    if (!b.dataset.title) b.dataset.title = b.title;
    b.title = state.ready ? b.dataset.title : 'Disponible une fois connecté au serveur…';
  }
}
function onReady() {
  state.ready = true; syncReady();
  if ($('#ddlg')) send({ t: 'a:domain', op: 'list' });
  if ($('#bdlg')) { send({ t: 'a:domain', op: 'list' }); send({ t: 'a:bench', op: 'status' }); send({ t: 'a:bench', op: 'last' }); renderBench(); }
}
function setConn() {
  const c = $('#conn');
  c.textContent = state.connected ? 'connecté' : 'déconnecté — nouvelle tentative…';
  c.className = `pill ${state.connected ? 'ok' : 'err'}`;
}
function setSaved(text, cls = '') { const s = $('#saved'); s.textContent = text; s.className = `pill ${cls}`; }
const hms = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour12: false });

// Les « échos » du serveur (objet complet après chaque modification) ne doivent pas écraser ce que l'administrateur est en train
// de régler : tant qu'il édite un objet, on diffère l'écho de ~0,3 s.
const lastEdit = new Map();
const deferred = new Map();
let deferTimer = null;
function applyEcho(obj) {
  const recent = (lastEdit.get(obj.id) ?? 0) > Date.now() - 300;
  if (!recent) return commitObject(obj);
  deferred.set(obj.id, obj);
  if (!deferTimer) deferTimer = setTimeout(() => { deferTimer = null; for (const o of deferred.values()) commitObject(o); deferred.clear(); }, 320);
}
function commitObject(obj) {
  const prev = state.objects.get(obj.id);
  if (drag && drag.id === obj.id && prev) obj = { ...obj, p: prev.p };    // pas de saut pendant un glisser
  state.objects.set(obj.id, obj);
  renderList();
  if (obj.id === state.selId) { if (prev && prev.classId !== obj.classId) buildInspector(); else syncInspector(); preview.set(obj); }
  requestRender();
}

function onMessage(m) {
  switch (m.t) {
    case 'admin:init':
      state.settings = m.settings ?? state.settings; syncSettings();
      state.domain = m.domain ?? state.domain; fillClassSelect(); renderDomainBox();
      if ($('#ddlg') && !dom.data) send({ t: 'a:domain', op: 'list' });   // la fenêtre « Domaines » a été ouverte avant la connexion : la demande n'était pas partie
      state.agents = m.agents ?? null; renderAgents();
      state.generators = m.generators ?? null; state.genPreview = null; renderGenerators();
      state.objects = new Map(m.objects.map((o) => [o.id, o]));
      state.maxObjects = m.maxObjects;
      if (m.savedAt) setSaved(`✓ Sauvegardé ${hms(m.savedAt)}`, 'ok'); else setSaved('scène d’origine (pas encore sauvegardée)');
      if (!state.objects.has(state.selId)) select(null);
      renderList(); requestRender();
      break;
    case 'admin:models': state.models = m.models; renderModels(); if (selected()?.kind === 'model') buildInspector(); break;
    case 'objAdd':
      state.objects.set(m.obj.id, m.obj); renderList(); requestRender();
      if (state.aliasNext) {                                   // ajout provoqué par un annuler / rétablir : le NOUVEL id remplace l'ancien
        const e = state.aliasNext; state.aliasNext = null;
        state.alias.set(e.id, m.obj.id); e.id = m.obj.id;
      } else if (state.expectAdd > 0) { state.expectAdd--; pushHistory({ type: 'add', id: m.obj.id }); }
      if (state.selectNext) { state.selectNext = false; select(m.obj.id); }
      break;
    case 'objUpdate': applyEcho(m.obj); break;
    case 'objRemove':
      state.objects.delete(m.id); if (state.selId === m.id) select(null);
      renderList(); requestRender();
      break;
    case 'objectsReset':
      state.objects = new Map(m.objects.map((o) => [o.id, o])); select(null); clearHistory();
      renderList(); requestRender();
      break;
    case 'settings': {
      const mine = drag?.panel ? state.settings.panel : null;      // pendant un glisser, l'écho (ancienne position) ne doit pas faire revenir le pupitre
      state.settings = m.settings; if (mine) state.settings.panel = mine;
      syncSettings(); requestRender(); break;
    }
    case 'admin:agents': state.agents = m; renderAgents(); break;
    case 'admin:generate': onGenerate(m); break;
    case 'admin:domain': onDomain(m); break;
    case 'admin:level': state.meta = !!m.meta; renderLevel(); onReady(); break;
    case 'admin:bench': onBench(m); break;
    case 'admin:testsession': onTestSession(m); break;
    case 'admin:saved': setSaved(`✓ Sauvegardé ${hms(m.at)}`, 'ok'); break;
    case 'admin:error': toast(m.msg, 'err', 7000); break;
    case 'state':
      state.players = m.users; renderPlayers();
      if (state.agents) { state.agents = { ...state.agents, agents: m.agents?.agents ?? [], stats: m.agents?.stats ?? state.agents.stats }; renderAgents(); }
      for (const lite of m.objects) { const o = state.objects.get(lite.id); if (o) o.sel = lite.sel; }
      requestRender();
      break;
    default: break;
  }
}

/* Envoi des modifications : regroupées (≈ 15 messages/s au plus par objet) pour ne pas inonder le serveur pendant un curseur. */
const pending = new Map();
let flushTimer = null;
function queuePatch(id, patch) {
  lastEdit.set(id, Date.now());
  pending.set(id, deepMerge(pending.get(id) ?? {}, patch));
  setSaved('Enregistrement…', 'warn');
  if (!flushTimer) flushTimer = setTimeout(flush, 60);
}
function flush() {
  flushTimer = null;
  for (const [id, patch] of pending) send({ t: 'a:set', id, patch });
  pending.clear();
}

/** Modifie un champ de l'objet sélectionné (chemin « material.color », « p.1 »…) : local immédiat + envoi. */
function setPath(path, value) {
  const o = selected();
  if (!o) return;
  const parts = path.split('.');
  const patch = {};
  if ((parts[0] === 'p' || parts[0] === 'r') && parts.length === 2) {
    const arr = [...o[parts[0]]]; arr[Number(parts[1])] = value; patch[parts[0]] = arr;
  } else {
    let cur = patch;
    parts.forEach((k, i) => { if (i === parts.length - 1) cur[k] = value; else cur = (cur[k] = {}); });
  }
  const keys = Object.keys(patch);
  const before = Object.fromEntries(keys.map((k) => [k, clone(o[k])]));     // pour annuler : l'ancienne valeur de chaque champ touché
  deepMerge(o, patch);
  pushSet(o.id, before, Object.fromEntries(keys.map((k) => [k, clone(o[k])])));
  queuePatch(o.id, patch);
  renderList(); requestRender();
  if (parts[0] !== 'p') preview.set(o);
}

/* ------------------------------------------------------------ annuler / rétablir (Ctrl+Z / Ctrl+Y) */
// Une entrée = { type:'set', id, before, after } | { type:'add', id } | { type:'remove', id, def }.
// L'annulation d'une suppression recrée l'objet sous un NOUVEL identifiant (le serveur ne réutilise jamais un id) :
// `alias` relie l'ancien au nouveau pour que les entrées plus anciennes continuent de viser le bon objet.
const undoStack = [], redoStack = [];
let replaying = false, lastPush = 0;
const resolveId = (id) => { let x = id; for (let i = 0; i < 20 && state.alias.has(x); i++) x = state.alias.get(x); return x; };

function pushHistory(entry) {
  if (replaying) return;
  undoStack.push(entry); if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
  lastPush = Date.now();
  syncHistoryButtons();
}
/** Les réglages successifs d'un même champ (un curseur, une flèche tenue) forment UNE seule étape d'annulation. */
function pushSet(id, before, after) {
  if (replaying) return;
  const last = undoStack[undoStack.length - 1];
  const keys = Object.keys(after).sort().join();
  if (last && last.type === 'set' && last.id === id && Date.now() - lastPush < 700 && Object.keys(last.after).sort().join() === keys) {
    last.after = after; lastPush = Date.now(); redoStack.length = 0; syncHistoryButtons(); return;
  }
  pushHistory({ type: 'set', id, before, after });
}
function clearHistory() { undoStack.length = 0; redoStack.length = 0; syncHistoryButtons(); }
function syncHistoryButtons() {
  const u = $('#btn-undo'), r = $('#btn-redo');
  if (u) { u.disabled = !undoStack.length; r.disabled = !redoStack.length; }
}
function doAdd(e) {
  const { id, sel, ...def } = e.def;
  state.aliasNext = e;
  send({ t: 'a:add', obj: def });
}
function doRemove(e) {
  const id = resolveId(e.id), o = state.objects.get(id);
  if (o) e.def = clone(o);
  send({ t: 'a:remove', id });
}
function stepHistory(from, to, dir) {
  const e = from.pop();
  if (!e) return;
  replaying = true;
  try {
    if (e.type === 'set') {
      const id = resolveId(e.id), o = state.objects.get(id), patch = dir === 'undo' ? e.before : e.after;
      if (o) { deepMerge(o, clone(patch)); queuePatch(id, clone(patch)); if (id === state.selId) { syncInspector(); preview.set(o); } renderList(); requestRender(); }
    } else if (e.type === 'gen') send({ t: 'a:generate', op: dir, n: e.n });   // annuler / rétablir une génération : le serveur retire / remet les objets
    else if ((e.type === 'add') === (dir === 'undo')) doRemove(e);   // annuler un ajout / rétablir une suppression
    else doAdd(e);                                                    // annuler une suppression / rétablir un ajout
  } finally { replaying = false; }
  to.push(e);
  toast(`${dir === 'undo' ? 'Annulé' : 'Rétabli'} : ${e.type === 'set' ? 'modification' : e.type === 'add' ? 'ajout' : e.type === 'gen' ? 'génération d’objets' : 'suppression'}`, 'info', 1500);
  syncHistoryButtons();
}
const undo = () => stepHistory(undoStack, redoStack, 'undo');
const redo = () => stepHistory(redoStack, undoStack, 'redo');

/* ---------------------------------------------------------------------- liste */
const matColor = (o) => (o.material.type === 'shader' ? o.material.shader.colorA : o.material.type === 'original' ? '#9aa7c2' : o.material.color);
const FILTERS = [['all', 'Tous'], ['static', 'Statiques'], ['animated', 'Animés'], ['model', 'Modèles']];

function visibleObjects() {
  const q = state.search.trim().toLowerCase();
  return [...state.objects.values()].filter((o) =>
    (state.filter === 'all' || (state.filter === 'model' ? o.kind === 'model' : o.category === state.filter))
    && (!q || `${o.label} ${o.id} ${o.shape} ${o.classId ?? ''}`.toLowerCase().includes(q)));
}

function renderFilters() {
  $('#filters').innerHTML = FILTERS.map(([k, l]) => `<button data-f="${k}" class="${state.filter === k ? 'on' : ''}">${l}</button>`).join('');
}

function renderList() {
  $('#count').textContent = `${state.objects.size}/${state.maxObjects}`;
  const list = $('#list'), top = list.scrollTop;
  const byId = new Map(state.players.map((u) => [u.id, u]));
  list.innerHTML = visibleObjects().map((o) => {
    const owner = o.sel && byId.get(o.sel);
    return `<div class="item ${o.id === state.selId ? 'sel' : ''}" data-id="${esc(o.id)}">
      <span class="dot" style="background:${esc(matColor(o))}"></span>
      <span class="name">${esc(o.label)}</span>
      ${o.category === 'animated' ? '<span class="badge anim" title="Animé">↻</span>' : ''}
      ${o.selectable === false ? '<span class="badge" title="Non sélectionnable par les joueurs">🔒</span>' : ''}
      ${state.domain.active && o.classId ? `<span class="badge" title="Classe">${esc(classDef(o).name)}</span>` : o.kind === 'model' ? '<span class="badge model">glb</span>' : `<span class="badge">${esc(SHAPE_LABELS[o.shape] ?? o.shape)}</span>`}
      ${owner ? `<span class="dot" title="Tenu par ${esc(owner.name)}" style="background:${esc(owner.color)}"></span>` : ''}
    </div>`;
  }).join('') || '<div class="empty">Aucun objet</div>';
  list.scrollTop = top;
}

function renderModels() {
  $('#mcount').textContent = state.models.length;
  const used = new Set([...state.objects.values()].map((o) => o.model));
  $('#models').innerHTML = state.models.map((m) => `<div class="m">
      <span class="n" title="${esc(m.id)}">${esc(m.name)}</span>
      <span class="badge">${(m.bytes / 1024).toFixed(0)} Ko</span>${m.animations?.length ? `<span class="badge anim" title="${esc(m.animations.join(', '))}">${m.animations.length} clip(s)</span>` : ''}
      <button data-add-model="${esc(m.id)}" title="Ajouter une instance">+</button>
      <button data-del-model="${esc(m.id)}" class="danger" ${used.has(m.id) ? 'disabled title="Utilisé par des objets"' : 'title="Supprimer"'}>✕</button>
    </div>`).join('') || '<div class="empty" style="padding:12px">Aucun modèle importé</div>';
}

function select(id) {
  state.selId = id && state.objects.has(id) ? id : null;
  renderList(); preview.set(selected()); buildInspector(); requestRender();
}

/* ----------------------------------------------------------------------- plan */
const map = $('#map'), mctx = map.getContext('2d');
let dpr = 1, needsRender = true, hoverId = null, drag = null, pan = null;

function resizeMap() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = $('#mapwrap').getBoundingClientRect();
  map.width = Math.round(r.width * dpr); map.height = Math.round(r.height * dpr);
  requestRender();
}
const requestRender = () => { needsRender = true; };
const toScreen = (x, z) => [map.clientWidth / 2 + (x - view.cx) * view.k, map.clientHeight / 2 + (z - view.cz) * view.k];
const toWorld = (sx, sy) => [view.cx + (sx - map.clientWidth / 2) / view.k, view.cz + (sy - map.clientHeight / 2) / view.k];
const snap = (v) => (state.snap ? Math.round(v / 0.25) * 0.25 : Math.round(v * 100) / 100);
const clampXZ = (v) => Math.max(-LIMITS.xz, Math.min(LIMITS.xz, v));
const objRadius = (o) => Math.max(7, Math.min(6000, o.s * (o.kind === 'model' ? 1.05 : 1.7) * view.k));   // un modèle de 400 m doit pouvoir remplir le plan

function drawShape(g, shape, x, y, r) {
  g.beginPath();
  switch (shape) {
    case 'sphere': g.arc(x, y, r, 0, 7); break;
    case 'torus': g.arc(x, y, r, 0, 7); g.moveTo(x + r * 0.45, y); g.arc(x, y, r * 0.45, 0, 7, true); break;
    case 'cone': g.moveTo(x, y - r); g.lineTo(x + r, y + r * 0.85); g.lineTo(x - r, y + r * 0.85); g.closePath(); break;
    case 'octa': g.moveTo(x, y - r * 1.1); g.lineTo(x + r * 1.1, y); g.lineTo(x, y + r * 1.1); g.lineTo(x - r * 1.1, y); g.closePath(); break;
    case 'icosa': for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 - Math.PI / 2; g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r); } g.closePath(); break;
    case 'cylinder': g.roundRect(x - r * 0.75, y - r, r * 1.5, r * 2, r * 0.4); break;
    default: g.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
  }
}

function draw() {
  needsRender = false;
  const g = mctx, W = map.clientWidth, H = map.clientHeight, k = view.k;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  // grille
  const [x0, z0] = toWorld(0, 0), [x1, z1] = toWorld(W, H);
  const step = k >= 60 ? 0.5 : k >= 18 ? 1 : k >= 8 ? 5 : k >= 2.5 ? 10 : 50;
  g.lineWidth = 1;
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const [sx] = toScreen(x, 0); g.strokeStyle = Math.abs(x) < 1e-6 ? '#2d3a60' : Math.round(x / step) % 5 === 0 ? '#1b2540' : '#131b30'; g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, H); g.stroke(); }
  for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) { const [, sy] = toScreen(0, z); g.strokeStyle = Math.abs(z) < 1e-6 ? '#2d3a60' : Math.round(z / step) % 5 === 0 ? '#1b2540' : '#131b30'; g.beginPath(); g.moveTo(0, sy); g.lineTo(W, sy); g.stroke(); }
  // zone navigable
  const [cx, cy] = toScreen(0, 0);
  g.strokeStyle = '#3552c9'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, state.settings.floorRadius * k, 0, 7); g.stroke();
  g.fillStyle = '#51608a'; g.font = '11px system-ui'; g.fillText(`zone navigable (${state.settings.floorRadius} m)`, cx - 50, cy - state.settings.floorRadius * k - 6);

  const byId = new Map(state.players.map((u) => [u.id, u]));
  // trajectoires d'orbite
  for (const o of state.objects.values()) {
    if (o.category === 'animated' && o.anim.orbit.on && o.anim.orbit.radius > 0) {
      const [sx, sy] = toScreen(o.p[0], o.p[2]);
      g.setLineDash([4, 5]); g.strokeStyle = '#7a63d6aa'; g.lineWidth = 1.5; g.beginPath(); g.arc(sx, sy, o.anim.orbit.radius * k, 0, 7); g.stroke(); g.setLineDash([]);
    }
  }
  // objets : le DÉCOR (non sélectionnable : une ville, un sol…) est dessiné en premier, en simple contour pointillé et sans remplissage :
  // un grand modèle ne cache plus les objets qu'il recouvre. Le réglage « Décor » du plan permet aussi de le masquer.
  const ordered = [...state.objects.values()].sort((a, b) => (a.selectable === false ? 0 : 1) - (b.selectable === false ? 0 : 1));
  for (const o of ordered) {
    const [sx, sy] = toScreen(o.p[0], o.p[2]);
    const decor = o.selectable === false;
    if (decor && state.decor === 'hidden' && o.id !== state.selId) continue;
    const r0 = objRadius(o);
    if (sx < -r0 - 80 || sy < -r0 - 80 || sx > W + r0 + 80 || sy > H + r0 + 80) continue;
    const r = r0;
    if (decor) {
      drawShape(g, o.kind === 'model' ? 'box' : o.shape, sx, sy, r);
      g.setLineDash([7, 5]); g.lineWidth = o.id === state.selId ? 2.5 : 1.5; g.strokeStyle = o.id === state.selId ? '#ffffff' : '#8fa0c8bb'; g.stroke(); g.setLineDash([]);
      if (o.id === state.selId || o.id === hoverId || r < 60) { g.fillStyle = '#8fa0c8'; g.font = '11px system-ui'; g.textAlign = 'center'; g.fillText(`${o.label} (décor)`, sx, sy - r * (o.kind === 'model' ? 0.85 : 1) - 6); g.textAlign = 'left'; }
      continue;
    }
    drawShape(g, o.kind === 'model' ? 'box' : o.shape, sx, sy, r);
    g.fillStyle = matColor(o) + (o.material.opacity < 1 || r > 150 ? '66' : 'e6'); g.fill();   // un grand modèle reste transparent : on voit ce qu'il recouvre
    g.strokeStyle = '#0b0e16'; g.lineWidth = 1.5; g.stroke();
    if (o.selectable === false) { g.setLineDash([4, 3]); g.strokeStyle = '#ffffffb0'; g.lineWidth = 1.5; drawShape(g, o.kind === 'model' ? 'box' : o.shape, sx, sy, r); g.stroke(); g.setLineDash([]); }   // pointillés : décor non sélectionnable
    if (o.kind === 'model') { g.fillStyle = '#0b0e16'; g.font = `bold ${Math.max(8, Math.min(26, r * 0.7))}px system-ui`; g.textAlign = 'center'; g.fillText('glb', sx, sy + r * 0.25); g.textAlign = 'left'; }
    const owner = o.sel && byId.get(o.sel);
    if (owner) { g.strokeStyle = owner.color; g.lineWidth = 3; g.beginPath(); g.arc(sx, sy, r + 4, 0, 7); g.stroke(); }
    if (o.category === 'animated') { g.fillStyle = '#b9a3ff'; g.font = `${Math.max(10, r * 0.8)}px system-ui`; g.fillText('↻', sx + r * 0.7, sy - r * 0.7); }
    if (o.id === state.selId) {
      g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([5, 3]); g.beginPath(); g.arc(sx, sy, r + 8, 0, 7); g.stroke(); g.setLineDash([]);
    }
    if (k >= 16 || o.id === state.selId || o.id === hoverId) {
      g.fillStyle = o.id === state.selId ? '#fff' : '#aab4cc'; g.font = '11px system-ui'; g.textAlign = 'center';
      g.fillText(`${o.label}${o.id === state.selId ? `  (y ${o.p[1].toFixed(2)})` : ''}`, sx, sy + r + 16); g.textAlign = 'left';
    }
  }
  // aperçu d'un générateur (phase 5) : les objets qui seraient ajoutés, en pointillés
  if (state.genPreview) {
    for (const it of state.genPreview.items) {
      const [sx, sy] = toScreen(it.p[0], it.p[2]);
      const r = objRadius({ s: it.s, kind: 'primitive' });
      if (sx < -r - 20 || sy < -r - 20 || sx > W + r + 20 || sy > H + r + 20) continue;
      const hue = [...it.class].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
      g.beginPath(); g.arc(sx, sy, r, 0, 7); g.fillStyle = `hsla(${hue},85%,62%,.5)`; g.fill();
      g.setLineDash([3, 3]); g.strokeStyle = '#ffffffcc'; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]);
      if (k >= 24) { g.fillStyle = '#dfe6f8'; g.font = '10px system-ui'; g.textAlign = 'center'; g.fillText(it.id, sx, sy + r + 12); g.textAlign = 'left'; }
    }
  }
  // pupitre 3D (se déplace à la souris)
  if (state.settings.panel?.enabled) {
    const [px, py] = toScreen(state.settings.panel.x, state.settings.panel.z);
    g.fillStyle = drag?.panel ? '#ffd60a' : '#ffb300'; g.strokeStyle = '#0b0e16'; g.lineWidth = 2;
    g.beginPath(); g.roundRect(px - 12, py - 12, 24, 24, 5); g.fill(); g.stroke();
    g.fillStyle = '#0b0e16'; g.font = '700 14px system-ui'; g.textAlign = 'center'; g.fillText('P', px, py + 5);
    g.fillStyle = '#ffd98a'; g.font = '11px system-ui'; g.fillText('pupitre 3D', px, py + 26); g.textAlign = 'left';
  }
  // joueurs
  for (const u of state.players) {
    if (!u.head) continue;
    const [sx, sy] = toScreen(u.head[0], u.head[2]);
    const q = u.head; const fx = -2 * (q[3] * q[5] + q[6] * q[4]), fz = -(1 - 2 * (q[3] * q[3] + q[4] * q[4]));
    g.save(); g.translate(sx, sy); g.rotate(Math.atan2(fz, fx));
    g.fillStyle = u.color; g.beginPath(); g.moveTo(11, 0); g.lineTo(-7, 7); g.lineTo(-4, 0); g.lineTo(-7, -7); g.closePath(); g.fill(); g.restore();
    g.fillStyle = '#e8ecf6'; g.font = '600 11px system-ui'; g.fillText(u.name, sx + 10, sy - 9);
  }
}

function hitTest(sx, sy) {
  let best = null, bd = Infinity;
  for (const o of state.objects.values()) {                // 1) les objets sélectionnables : toujours prioritaires
    if (o.selectable === false) continue;
    const [x, y] = toScreen(o.p[0], o.p[2]);
    const d = Math.hypot(x - sx, y - sy), r = objRadius(o) + 4;
    if (d <= r && d < bd) { best = o; bd = d; }
  }
  if (best) return best;
  // 2) le décor : seulement sur son CONTOUR (ou son centre) : cliquer « dans » la ville sélectionne ce qui s'y trouve, pas la ville
  for (const o of state.objects.values()) {
    if (o.selectable !== false || (state.decor === 'hidden' && o.id !== state.selId)) continue;
    const [x, y] = toScreen(o.p[0], o.p[2]);
    const r = objRadius(o), dx = Math.abs(x - sx), dy = Math.abs(y - sy);
    const edge = o.kind === 'model' ? Math.abs(Math.max(dx, dy) - r * 0.85) : Math.abs(Math.hypot(dx, dy) - r);
    const e = Math.min(edge, Math.hypot(dx, dy) <= 10 ? 0 : Infinity);
    if (e <= 8 && e < bd) { best = o; bd = e; }
  }
  return best;
}

/* Pupitre 3D : position envoyée au plus ~15 fois/s pendant le glisser. */
let panelTimer = null, panelMoved = false;
function queuePanel() { if (!panelTimer) panelTimer = setTimeout(flushPanel, 70); }
function flushPanel() {
  clearTimeout(panelTimer); panelTimer = null;
  if (!panelMoved) return;
  panelMoved = false;
  send({ t: 'a:settings', settings: { panel: { x: state.settings.panel.x, z: state.settings.panel.z } } });
}

function bindMap() {
  const pos = (e) => { const r = map.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  map.addEventListener('pointerdown', (e) => {
    map.setPointerCapture(e.pointerId);
    const [sx, sy] = pos(e);
    const hit = e.button === 0 ? hitTest(sx, sy) : null;
    const pp = state.settings.panel;
    if (!hit && e.button === 0 && pp?.enabled) {                   // le pupitre 3D : carré orange « P »
      const [qx, qy] = toScreen(pp.x, pp.z);
      if (Math.abs(qx - sx) <= 14 && Math.abs(qy - sy) <= 14) { const [wx, wz] = toWorld(sx, sy); drag = { panel: true, ox: pp.x - wx, oz: pp.z - wz }; requestRender(); return; }
    }
    if (hit) {
      select(hit.id);
      const [wx, wz] = toWorld(sx, sy);
      drag = { id: hit.id, ox: hit.p[0] - wx, oz: hit.p[2] - wz, start: [...hit.p] };
    } else {
      pan = { x: sx, y: sy, cx: view.cx, cz: view.cz, moved: false };
    }
  });
  map.addEventListener('pointermove', (e) => {
    const [sx, sy] = pos(e);
    if (drag?.panel) {
      const [wx, wz] = toWorld(sx, sy);
      const x = clampXZ(snap(wx + drag.ox)), z = clampXZ(snap(wz + drag.oz));
      if (x !== state.settings.panel.x || z !== state.settings.panel.z) { state.settings.panel = { ...state.settings.panel, x, z }; panelMoved = true; queuePanel(); requestRender(); }
    } else if (drag) {
      const o = state.objects.get(drag.id); if (!o) return;
      const [wx, wz] = toWorld(sx, sy);
      const p = [clampXZ(snap(wx + drag.ox)), o.p[1], clampXZ(snap(wz + drag.oz))];
      if (p[0] !== o.p[0] || p[2] !== o.p[2]) { o.p = p; queuePatch(o.id, { p }); syncInspector(); requestRender(); }
    } else if (pan) {
      pan.moved = true;
      view.cx = pan.cx - (sx - pan.x) / view.k; view.cz = pan.cz - (sy - pan.y) / view.k; requestRender();
    } else {
      const h = hitTest(sx, sy)?.id ?? null;
      if (h !== hoverId) { hoverId = h; map.style.cursor = h ? 'grab' : 'default'; requestRender(); }
    }
  });
  const end = () => {
    if (drag?.panel) { flushPanel(); drag = null; requestRender(); pan = null; return; }
    if (drag) {
      flush();
      const o = state.objects.get(drag.id);
      if (o && (o.p[0] !== drag.start[0] || o.p[2] !== drag.start[2])) pushSet(o.id, { p: drag.start }, { p: [...o.p] });
      drag = null;
    }
    if (pan && !pan.moved) select(null);
    pan = null;
  };
  map.addEventListener('pointerup', end);
  map.addEventListener('pointercancel', end);
  map.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [sx, sy] = pos(e); const [wx, wz] = toWorld(sx, sy);
    view.k = Math.max(0.5, Math.min(140, view.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    view.cx = wx - (sx - map.clientWidth / 2) / view.k; view.cz = wz - (sy - map.clientHeight / 2) / view.k;
    requestRender();
  }, { passive: false });
  map.addEventListener('dblclick', (e) => {
    const [sx, sy] = pos(e);
    if (hitTest(sx, sy)) return;
    const [wx, wz] = toWorld(sx, sy);
    addPrimitive($('#new-shape').value, [clampXZ(snap(wx)), 1.2, clampXZ(snap(wz))]);
  });
}

function fitView() { view.cx = 0; view.cz = 0; view.k = Math.max(0.5, Math.min(map.clientWidth, map.clientHeight) / (2.3 * Math.max(18, state.settings.floorRadius))); requestRender(); }

function syncSettings() {
  const i = $('#floor-radius');
  if (i && document.activeElement !== i) i.value = state.settings.floorRadius;
  settingsSyncers.forEach((f) => f());
}

/* -------------------------------------------------------- réglages de la scène (fenêtre) */
const settingsSyncers = [];
function openSettings() {
  if ($('#sdlg')) return;
  settingsSyncers.length = 0;
  const send2 = (patch) => send({ t: 'a:settings', settings: patch });
  const bindNum = (key, min, max, step, sub) => {
    const i = h('input', { type: 'number', min, max, step });
    i.onchange = () => { const v = parseFloat(i.value); if (Number.isFinite(v)) send2(sub ? { panel: { [key]: v } } : { [key]: v }); else syncSettings(); };
    settingsSyncers.push(() => { if (document.activeElement !== i) i.value = sub ? state.settings.panel[key] : state.settings[key]; });
    return i;
  };
  const bindSel = (key, options) => {
    const sl = h('select', { style: 'flex:1' }, options.map(([v, l]) => h('option', { value: v, text: l })));
    sl.onchange = () => send2({ [key]: sl.value });
    settingsSyncers.push(() => { sl.value = state.settings[key]; });
    return sl;
  };
  const bindChk = (get, set) => {
    const c = h('input', { type: 'checkbox' });
    c.onchange = () => set(c.checked);
    settingsSyncers.push(() => { c.checked = !!get(); });
    return c;
  };
  const conflict = h('input', { type: 'color' });
  conflict.oninput = () => send2({ conflictColor: conflict.value });
  settingsSyncers.push(() => { if (document.activeElement !== conflict) conflict.value = state.settings.conflictColor; });
  const centerBtn = h('button', { text: 'Centre de la vue', title: 'Place le pupitre au centre de ce que vous voyez sur le plan', onclick: () => send2({ panel: { x: Math.round(view.cx * 4) / 4, z: Math.round(view.cz * 4) / 4 } }) });
  const box = h('div', { class: 'box', style: 'width:min(560px,94vw);gap:10px' },
    h('div', { style: 'font-weight:700;font-size:15px', text: 'Réglages de la scène' }),
    row('Zone navigable', bindNum('floorRadius', 6, 300, 1), h('span', { class: 'badge', text: 'mètres de rayon' })),
    row('Sélection', bindSel('selectionMode', Object.entries(SELECTION_MODES))),
    h('div', { class: 'msg info', text: 'Prise de contrôle : le dernier joueur qui sélectionne un objet le prend ; l’ancien propriétaire est prévenu (sons, vibration).' }),
    row('Mélange des couleurs', bindSel('colorMix', MIX_MODE_KEYS.map((k) => [k, MIX_MODES[k]]))),
    row('Couleur de conflit', conflict, h('span', { class: 'badge', text: 'mode « couleur fixe »' })),
    h('div', { class: 'msg info', text: 'Quand plusieurs joueurs tiennent ou survolent le même objet : additif (rouge + vert = jaune), moyenne, un anneau par joueur, ou une couleur fixe.' }),
    h('div', { class: 'msg info', text: 'Le changement de forme à la sélection se règle objet par objet (onglet « Objet » de l’inspecteur).' }),
    row('Pupitre 3D', bindChk(() => state.settings.panel.enabled, (v) => send2({ panel: { enabled: v } })), h('span', { text: 'activé' })),
    row('Position (x, z)', bindNum('x', -300, 300, 0.25, true), bindNum('z', -300, 300, 0.25, true), centerBtn),
    row('Hauteur (m)', bindNum('h', 0.3, 2.5, 0.05, true), h('span', { class: 'badge', text: 'de la tablette, au-dessus du sol' })),
    h('div', { class: 'msg info', text: 'Vous pouvez aussi faire glisser le pupitre (carré « P ») directement sur le plan. Le pupitre (ajout / retrait d’objets dans la scène) n’apparaît que pour les joueurs auxquels vous donnez le droit « Éditeur » (panneau « Joueurs connectés »).' }),
    h('div', { class: 'btns', style: 'display:flex;justify-content:flex-end' }, h('button', { class: 'primary', text: 'Fermer', onclick: () => closeSettings() })));
  const dlg = h('div', { id: 'sdlg', class: 'dlg' }, box);
  dlg.addEventListener('pointerdown', (e) => { if (e.target === dlg) closeSettings(); });
  document.body.appendChild(dlg);
  syncSettings();
}
function closeSettings() { $('#sdlg')?.remove(); settingsSyncers.length = 0; }

/* ----------------------------------------------------------------- joueurs connectés */
let lastPlayersHtml = '';
function renderPlayers() {
  const el = $('#players');
  if (!el) return;
  const html = state.players.map((u) => `<div class="m"><span class="dot" style="background:${esc(u.color)}"></span>
      <span class="n" title="${esc(u.id)} — double-clic : centrer le plan" data-center="${esc(u.id)}">${esc(u.name)}</span><span class="badge">${esc(u.mode)}</span>
      ${u.agent ? '<span class="badge" style="color:#c9a8ff;border-color:#4b3a78">agent</span>' : `<button data-grant="${esc(u.id)}" data-on="${u.canEdit ? 1 : 0}" class="${u.canEdit ? 'primary' : ''}" title="Droit d’utiliser le pupitre 3D (ajout / retrait d’objets) dans la scène">Éditeur${u.canEdit ? ' ✓' : ''}</button>`}</div>`).join('')
    || '<div class="empty" style="padding:12px">Aucun joueur connecté</div>';
  if (html !== lastPlayersHtml) { lastPlayersHtml = html; el.innerHTML = html; }
  $('#pcount').textContent = state.players.length;
}

/* ------------------------------------------------------------------------ agents (phase 4) */
let lastAgentsHtml = '';
const AGENT_STATE = { idle: 'au repos', moving: 'se déplace', working: 'agit', blocked: 'bloqué', paused: 'en pause' };
/** Panneau « Agents » : classes d'agent du modèle, agents de la scène à démarrer, agents vivants (pause, retrait). Caché si le domaine n'en déclare pas. */
function renderAgents() {
  const box = $('#agents-box');
  if (!box) return;
  const A = state.agents;
  box.hidden = !A || !A.classes?.length;
  if (box.hidden) return;
  const sel = $('#agent-class');
  const want = A.classes.map((c) => c.id).join();
  if (sel.dataset.have !== want) { sel.dataset.have = want; sel.innerHTML = A.classes.map((c) => `<option value="${esc(c.id)}" title="${esc(c.description)}">${esc(c.id)}</option>`).join(''); }
  const waiting = (A.declared ?? []).filter((d) => !d.running);
  const html = `${A.agents.map((g) => `<div class="m"><span class="n" title="${esc(g.id)} · classe ${esc(g.class)} · mode ${esc(g.mode)} · graine ${g.seed}">${esc(g.name)}</span><span class="badge">${esc(AGENT_STATE[g.state] ?? g.state)}</span>
      <button data-apause="${esc(g.id)}" data-on="${g.paused ? 1 : 0}" title="${g.paused ? 'Relancer' : 'Mettre en pause'}">${g.paused ? '▶' : '⏸'}</button><button data-aremove="${esc(g.id)}" class="danger" title="Retirer l’agent du monde">✕</button></div>`).join('')}${
    waiting.map((d) => `<div class="m"><span class="n" title="Agent déclaré par la scène (autoStart: false)">${esc(d.id)} <small style="color:var(--dim)">${esc(d.class)}</small></span><button data-astart="${esc(d.id)}" class="primary">Démarrer</button></div>`).join('')}`
    || '<div class="empty" style="padding:12px">Aucun agent</div>';
  if (html !== lastAgentsHtml) { lastAgentsHtml = html; $('#agents').innerHTML = html; }
  $('#acount').textContent = A.agents.length;
}

/* ------------------------------------------------------------------------ domaines (lot 1) */
// Bibliothèque de domaines et changement à chaud : le serveur liste les domaines de ses dossiers configurés (validés, sans être chargés) ; on les désigne par
// IDENTIFIANT, jamais par un chemin. Charger / recharger / retirer le domaine remplace le monde (sauvegarde faite avant) ; un domaine invalide ne change rien.
const dom = { data: null, msg: null, busy: false, state: 'scene', force: false, report: null, backupId: null };
const fmtErr = (e) => `${e.file ? `${e.file} — ` : ''}${e.path ? `${e.path} : ` : ''}${e.msg}`;
function renderDomainBox() {
  const d = state.domain, box = $('#dom-name');
  if (!box) return;
  box.textContent = d.active ? (d.name || d.id) : 'aucun (monde d’origine)';
  box.title = d.active ? `${d.id} · ${Object.keys(d.classes).length - 1} classes` : 'Aucun domaine de modèle : le monde des 24 objets d’origine';
  $('#dom-badge').textContent = d.active ? d.id : '–';
}
function openDomains() {
  if ($('#ddlg') || !state.ready) return;
  const dlg = h('div', { id: 'ddlg', class: 'dlg' }, h('div', { class: 'box' }));
  dlg.addEventListener('pointerdown', (e) => { if (e.target === dlg) closeDomains(); });
  dlg.addEventListener('click', onDomainClick);
  dlg.addEventListener('change', (e) => { if (e.target.id === 'dom-state') dom.state = e.target.value; if (e.target.id === 'dom-force') dom.force = e.target.checked; if (e.target.id === 'dom-backup') dom.backupId = e.target.value; });
  document.body.appendChild(dlg);
  dom.msg = null; dom.report = null;
  renderDomains();
  send({ t: 'a:domain', op: 'list' });
}
function closeDomains() { $('#ddlg')?.remove(); }
function renderDomains() {
  const box = $('#ddlg .box');
  if (!box) return;
  const D = dom.data, cur = D?.current ?? { active: state.domain.active, id: state.domain.id, name: state.domain.name };
  const rows = (D?.library ?? []).map((e) => {
    const isCur = cur.libraryId === e.id;
    const meta = e.ok ? `${e.classes} classes · ${e.objects} objets${e.procedures ? ` · ${e.procedures} procédure(s)` : ''}${e.agents ? ` · ${e.agents} agent(s)` : ''}${e.generators ? ` · ${e.generators} générateur(s)` : ''}` : 'invalide';
    return `<tr class="${isCur ? 'cur' : ''}${e.ok ? '' : ' bad'}"><td>${e.ok ? '<span class="ok" title="valide">✓</span>' : '<span class="err" title="invalide : ne peut pas être chargé">✗</span>'}</td>
      <td class="id"><b>${esc(e.id)}</b>${isCur ? ' <span class="badge">en service</span>' : ''}<br><small style="color:var(--dim)">${esc(e.name ?? '')}${e.name ? ' · ' : ''}${esc(e.file)}${e.scene.found ? '' : ' · scène introuvable'}</small>
        ${e.errors.length ? `<div class="errs">${e.errors.slice(0, 4).map((x) => esc(fmtErr(x))).join('\n')}${e.errors.length > 4 ? `\n… ${e.errors.length - 4} autre(s)` : ''}</div>` : ''}
        ${e.warnings.length ? `<div class="warns" title="Avertissements : le domaine reste chargeable">⚠ ${e.warnings.length} avertissement(s) : ${esc(e.warnings.slice(0, 2).map(fmtErr).join(' ; '))}</div>` : ''}</td>
      <td>${esc(meta)}</td>
      <td class="act"><button data-dact="validate" data-id="${esc(e.id)}" title="Revalide les fichiers (modèle, scène, générateurs, machines) sans rien changer">Valider</button>
        <button data-dact="load" data-id="${esc(e.id)}" class="${isCur ? '' : 'primary'}" ${e.ok && !dom.busy ? '' : 'disabled'} title="${isCur ? 'Recharge ce domaine depuis ses fichiers' : 'Met ce domaine en service'}">${isCur ? 'Recharger' : 'Charger'}</button></td></tr>`;
  }).join('');
  const backupList = D?.backups ?? [];
  if (!backupList.some((b) => b.id === dom.backupId)) dom.backupId = backupList[0]?.id ?? null;
  const backupLabel = (b) => `${b.id} · domaine ${b.from ?? 'aucun'} · ${b.objects ?? '?'} objets (avant ${b.op ?? 'changement'} → ${b.to ?? 'aucun'})`;
  const backups = backupList.length ? `<div class="bar" style="padding:0;border:0;margin-top:6px"><select id="dom-backup" style="flex:1;min-width:0" title="Une sauvegarde du monde, du plus récent au plus ancien">${backupList.map((b) => `<option value="${esc(b.id)}" ${b.id === dom.backupId ? 'selected' : ''}>${esc(backupLabel(b))}</option>`).join('')}</select>
        <button data-dact="restore" class="danger" ${dom.busy ? 'disabled' : ''} title="Remet le monde de cette sauvegarde, dans son domaine (confirmation demandée ; le monde actuel est sauvegardé avant)">Restaurer une sauvegarde…</button></div>` : ' aucune';
  box.innerHTML = `<div style="font-weight:700;font-size:15px">Domaines de modèle</div>
    <div class="msg ${cur.active ? 'ok' : 'info'}">En service : ${cur.active ? `<b>${esc(cur.name || cur.id)}</b> (${esc(cur.id)})${cur.classes != null ? ` · ${cur.classes} classes` : ''}` : 'aucun domaine — monde d’origine'}${cur.objects != null ? ` · ${cur.objects} objets` : ''}${cur.recording ? ' · <b>enregistrement en cours</b>' : ''}</div>
    <div class="body">
      <div class="bar" style="padding:0;border:0">
        <label style="color:var(--dim)">Au changement :
          <select id="dom-state" title="Que devient le monde ?"><option value="scene" ${dom.state === 'scene' ? 'selected' : ''}>repartir de l’état initial du domaine (scène M0)</option><option value="keep" ${dom.state === 'keep' ? 'selected' : ''}>garder les objets actuels (ramenés dans les classes du domaine)</option></select></label>
        <label style="color:var(--dim)" title="Sans cette option, un changement est refusé pendant un enregistrement ; avec elle, l’enregistrement continue et reçoit un événement domain.change"><input type="checkbox" id="dom-force" ${dom.force ? 'checked' : ''}> même pendant un enregistrement</label>
        <span style="flex:1"></span>
        <button data-dact="reload" ${cur.active && !dom.busy ? '' : 'disabled'} title="Relit les fichiers du domaine en service (après une modification à la main)">Recharger le domaine en service</button>
        <button data-dact="none" class="danger" ${dom.busy ? 'disabled' : ''} title="Retire le domaine : le monde d’origine (24 objets, aucune classe)">Sans domaine</button>
        <button data-dact="refresh" title="Relit les dossiers de la bibliothèque">↻</button>
      </div>
      <div id="dom-msg" class="msg ${dom.msg?.kind ?? 'info'}" ${dom.msg ? '' : 'hidden'} style="white-space:pre-wrap">${esc(dom.msg?.text ?? '')}</div>
      ${D ? `<table class="dtable"><thead><tr><th></th><th>Domaine</th><th>Contenu</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="empty">Aucun domaine dans les dossiers configurés</td></tr>'}</tbody></table>
        <div class="msg info">Dossiers : ${(D.dirs ?? []).map((x) => `<b>${esc(x.label)}</b> (${esc(x.dir)}${x.exists ? '' : ' — absent'})`).join(' · ')}. Un domaine = <code>nom.xrm.json</code> + <code>nom.xrs.json</code>. Seuls ces dossiers sont lus ; rien n’est désigné par un chemin.</div>
        <div class="msg info"><b>Sauvegardes du monde</b> (créées avant chaque changement, ${D.keepBackups} gardées, dossier <code>backups/</code> des données) :${backups}</div>` : '<div class="empty">Chargement…</div>'}
    </div>
    <div class="btns" style="display:flex;justify-content:flex-end"><button class="primary" data-dact="close">Fermer</button></div>`;
}
async function onDomainClick(e) {
  const b = e.target.closest('[data-dact]');
  if (!b || b.disabled) return;
  const act = b.dataset.dact, id = b.dataset.id;
  if (act === 'close') return closeDomains();
  if (act === 'refresh') { dom.msg = null; send({ t: 'a:domain', op: 'list' }); return; }
  if (act === 'validate') { dom.msg = { kind: 'info', text: `Validation de « ${id} »…` }; renderDomains(); send({ t: 'a:domain', op: 'validate', id }); return; }
  if (act === 'restore') return restoreBackup();
  const e0 = (dom.data?.library ?? []).find((x) => x.id === id);
  const keep = dom.state === 'keep';
  const what = act === 'none' ? 'Retirer le domaine : retour au monde d’origine (24 objets, aucune classe) ?' : act === 'reload' ? `Recharger le domaine « ${state.domain.id} » depuis ses fichiers ?` : e0 && dom.data?.current?.libraryId === id ? `Recharger le domaine « ${id} » depuis ses fichiers ?` : `Charger le domaine « ${id} » ?`;
  const objects = act === 'none' ? 24 : e0?.objects;
  const text = `${what}\n\nLe monde actuel (${state.objects.size} objets) sera REMPLACÉ${keep ? ' dans ses classes : les objets actuels sont gardés et ramenés dans les classes du nouveau domaine (classe inconnue → Hérité).' : ` par l’état initial${objects != null ? ` (${objects} objets)` : ''}.`}\nUne sauvegarde du monde actuel est faite avant (dossier backups/ des données).\nLes procédures en cours sont terminées, les agents retirés, les sélections libérées. Les joueurs restent connectés.${dom.force ? '\nUn enregistrement en cours reçoit un événement « domain.change ».' : ''}`;
  if (!(await modal(text, [['Annuler', false], ['Changer de domaine', true, 'danger']]))) return;
  dom.busy = true; dom.msg = { kind: 'info', text: 'Changement en cours…' }; renderDomains();
  send({ t: 'a:domain', op: act === 'none' ? 'none' : act === 'reload' ? 'reload' : 'load', ...(act === 'load' ? { id } : {}), state: dom.state, force: dom.force });
}
/** Restaurer la sauvegarde choisie : confirmation explicite, puis `a:domain restore` (le serveur sauvegarde d'abord le monde actuel ; tout ou rien). */
async function restoreBackup() {
  const b = (dom.data?.backups ?? []).find((x) => x.id === dom.backupId);
  if (!b) return;
  const text = `Restaurer la sauvegarde « ${b.id} » ?\n\nLe monde actuel (${state.objects.size} objets) sera REMPLACÉ par celui de la sauvegarde (${b.objects ?? '?'} objets, domaine ${b.from ? `« ${b.from} »` : 'aucun (monde d’origine)'}${b.from && b.from !== dom.data?.current?.id ? ' : ce domaine sera remis en service' : ''}).\nUne sauvegarde du monde actuel est faite AVANT (dossier backups/ des données) : la restauration peut elle-même être annulée en restaurant cette nouvelle sauvegarde.\nSi quelque chose cloche (sauvegarde illisible, domaine absent de la bibliothèque), rien n’est modifié.\nLes procédures en cours sont terminées, les agents retirés, les sélections libérées. Les joueurs restent connectés.${dom.force ? '\nUn enregistrement en cours reçoit un événement « domain.change ».' : ''}`;
  if (!(await modal(text, [['Annuler', false], ['Restaurer cette sauvegarde', true, 'danger']]))) return;
  dom.busy = true; dom.msg = { kind: 'info', text: 'Restauration en cours…' }; renderDomains();
  send({ t: 'a:domain', op: 'restore', id: b.id, force: dom.force });
}
function onDomain(m) {
  if (m.op === 'list') { dom.data = m; dom.busy = false; renderDomains(); return; }
  if (m.op === 'backups') { if (dom.data) dom.data.backups = m.backups; renderDomains(); return; }
  if (m.op === 'validate') {
    if (!m.ok) dom.msg = { kind: 'err', text: m.message };
    else { const r = m.report; dom.msg = r.ok ? { kind: 'ok', text: `« ${r.id} » est valide : ${r.classes} classes, ${r.wouldCreate} objets créés${r.warnings.length ? `\n⚠ ${r.warnings.map(fmtErr).join('\n⚠ ')}` : ''}${r.notes?.length ? `\n${r.notes.join('\n')}` : ''}` } : { kind: 'err', text: `« ${r.id} » est invalide :\n${r.errors.map((x) => `• ${fmtErr(x)}`).join('\n')}` }; }
    renderDomains(); return;
  }
  if (m.op === 'changed') {                      // diffusé à tous les administrateurs : le monde vient d'être remplacé
    clearHistory(); select(null); state.genPreview = null;
    toast(`Domaine en service : ${m.current.active ? m.current.name || m.current.id : 'aucun (monde d’origine)'} — ${m.info.objects} objets`, 'ok', 5000);
    if (dom.data) dom.data.current = m.current;
    if ($('#ddlg') || $('#bdlg')) send({ t: 'a:domain', op: 'list' });
    if ($('#bdlg')) renderBench();
    return;
  }
  // réponse à MA demande de changement (load / reload / none)
  dom.busy = false;
  if (m.ok) {
    dom.msg = { kind: 'ok', text: `Domaine « ${m.to.id ?? 'aucun'} » en service : ${m.objects} objets ; ${m.stopped.runs} procédure(s) terminée(s), ${m.stopped.agents} agent(s) retiré(s), ${m.stopped.released} sélection(s) libérée(s). Sauvegarde : ${m.backup}.${m.warnings?.length ? `\n⚠ ${m.warnings.slice(0, 3).map(fmtErr).join('\n⚠ ')}` : ''}${m.notes?.length ? `\n${m.notes.slice(0, 3).join('\n')}` : ''}` };
  } else {
    dom.msg = { kind: 'err', text: `Refusé — rien n’a été modifié.\n${m.message}${m.errors?.length ? `\n${m.errors.slice(0, 6).map((x) => `• ${fmtErr(x)}`).join('\n')}` : ''}` };
    toast(`Changement de domaine refusé : ${m.message}`, 'err', 8000);
  }
  renderDomains();
  if ($('#bdlg')) { bench.msg = { kind: m.ok ? 'ok' : 'err', text: m.ok ? `Domaine « ${m.to.id ?? 'aucun'} » en service (${m.objects} objets). Sauvegarde ${m.backup}.` : `Chargement refusé — rien n’a été modifié : ${m.message}` }; renderBench(); }
}

/* ------------------------------------------------------------------------ banc d'essai (lot 3, niveau MetaAdmin) */
// Le banc d'essai vérifie un domaine de la bibliothèque COUCHE PAR COUCHE, dans un serveur éphémère isolé du monde vivant (il ne le modifie jamais). Du rapport on peut :
// l'exporter (JSON, texte), le « charger pour de bon » (rechargement à chaud avec sauvegarde, lot 1) ou « jouer en tant que » un rôle / un appareil (billet de session de test).
const BENCH_LAYERS = [['structure', 'Structure'], ['instanciation', 'Instanciation'], ['roles', 'Rôles et droits'], ['comportements', 'Comportements'], ['procedures', 'Procédures'], ['agents', 'Agents'], ['interfaces', 'Interfaces'], ['appareils', 'Appareils']];
const bench = { id: null, layers: BENCH_LAYERS.map((l) => l[0]), running: false, progress: [], report: null, msg: null, ticket: null, as: { roles: [], kind: '', mode: 'desktop' } };
// lot D : « jouer en tant que » un appareil : classes du vocabulaire fermé de system.js (admin.js ne l'importe pas : mêmes quatre libellés que le monitoring)
const AS_KINDS = [['computer', 'ordinateur', 'desktop'], ['smartphone', 'smartphone', 'desktop'], ['tablet', 'tablette', 'desktop'], ['xr-headset', 'casque XR', 'vr'], ['other', 'autre appareil', 'desktop']];
const AS_LABEL = Object.fromEntries(AS_KINDS.map(([k, l]) => [k, l]));
const STATUS_MARK = { ok: '✔', avertissement: '⚠', échec: '✗', 'non exécutée': '–' };
function renderLevel() {
  const el = $('#level'), meta = !!state.meta;
  if (!el) return;
  el.textContent = meta ? 'MetaAdmin' : 'Admin';
  el.className = `pill ${meta ? 'ok' : ''}`;
  el.style.cursor = 'pointer';
  el.onclick = () => { const u = new URL(location.href); if (meta) u.searchParams.delete('level'); else u.searchParams.set('level', 'meta'); location.href = u.toString(); };
  $('#bench-badge').textContent = meta ? 'MetaAdmin' : 'Admin';
  if ($('#bdlg')) renderBench();
}
/** Le rapport en texte brut (même présentation que `npm run bench`). */
function reportToText(r) {
  const out = [`BANC D’ESSAI — domaine « ${r.domain?.id ?? '?'} »${r.domain?.name ? ` (${r.domain.name})` : ''}`, `Résultat global : ${STATUS_MARK[r.status]} ${r.status.toUpperCase()} — ${new Date(r.startedAt).toISOString()}, ${(r.durationMs / 1000).toFixed(1)} s`, ''];
  for (const l of r.layers) {
    out.push(`${STATUS_MARK[l.status]} ${l.title} — ${l.status}${l.summary ? ` : ${l.summary}` : ''}`);
    for (const f of l.findings) { out.push(`    ${{ error: 'ERREUR ', warn: 'avert. ', info: 'info   ' }[f.level]}${f.where ? `[${f.where}] ` : ''}${f.message}`); if (f.advice) out.push(`             → ${f.advice}`); }
  }
  for (const n of r.notes ?? []) out.push('', `Note : ${n}`);
  return out.join('\n');
}
function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.appendChild(a); a.click(); a.remove();
}
function openBench() {
  if ($('#bdlg') || !state.ready) return;
  const dlg = h('div', { id: 'bdlg', class: 'dlg' }, h('div', { class: 'box bench', style: 'width:min(980px,96vw);max-height:92vh;overflow:auto' }));
  dlg.addEventListener('pointerdown', (e) => { if (e.target === dlg) $('#bdlg')?.remove(); });
  dlg.addEventListener('click', onBenchClick);
  dlg.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'bench-domain') bench.id = t.value;
    else if (t.dataset.blayer) bench.layers = BENCH_LAYERS.map((l) => l[0]).filter((id) => id === t.dataset.blayer ? t.checked : bench.layers.includes(id));
    else if (t.dataset.arole) { bench.as.roles = [...dlg.querySelectorAll('[data-arole]')].filter((x) => x.checked).map((x) => x.dataset.arole); renderBench(); }
    else if (t.id === 'as-kind') { bench.as.kind = t.value; const d = AS_KINDS.find((k) => k[0] === t.value); if (d) bench.as.mode = d[2]; renderBench(); }   // un casque XR joue en VR par défaut, les autres en page 2D (modifiable)
    else if (t.id === 'as-mode') { bench.as.mode = t.value; renderBench(); }
  });
  document.body.appendChild(dlg);
  if (!dom.data) send({ t: 'a:domain', op: 'list' });
  send({ t: 'a:bench', op: 'status' });
  if (!bench.report) send({ t: 'a:bench', op: 'last' });   // le dernier rapport du serveur (la page a pu être rechargée)
  renderBench();
}
function renderBench() {
  const box = $('#bdlg .box');
  if (!box) return;
  const lib = dom.data?.library ?? [];
  if (!bench.id) bench.id = dom.data?.current?.libraryId ?? lib.find((e) => e.ok)?.id ?? lib[0]?.id ?? null;
  const rep = bench.report;
  const inService = rep && state.domain.id && rep.domain?.id === state.domain.id;
  const roles = (state.domain.roles ?? []).filter((r) => r.actorKind !== 'agent');
  const layersHtml = rep ? rep.layers.map((l) => `<details class="layer" ${l.status === 'échec' || l.status === 'avertissement' ? 'open' : ''}><summary><span class="st ${l.status === 'non exécutée' ? 'na' : l.status}">${STATUS_MARK[l.status]} ${esc(l.status)}</span><b>${esc(l.title)}</b><span style="color:var(--dim);font-weight:400">${esc(l.summary)}</span></summary>
      ${l.findings.length ? l.findings.map((f) => `<div class="finding ${f.level}"><span class="lv">${{ error: 'ERREUR', warn: 'avertissement', info: 'info' }[f.level]}</span>${f.where ? `<code>${esc(f.where)}</code> ` : ''}${esc(f.message)}${f.advice ? `<div class="adv">→ ${esc(f.advice)}</div>` : ''}</div>`).join('') : '<div class="finding info">aucun constat</div>'}</details>`).join('') : '';
  box.innerHTML = `<div style="font-weight:700;font-size:15px">Banc d’essai de domaine</div>
    ${state.meta ? '' : '<div class="msg err">Réservé au rôle MetaAdmin : l’administration est ouverte au niveau « Admin ». Cliquez sur « Admin » (en haut) pour passer au niveau modèle, ou ouvrez cette page avec <code>?level=meta</code>. Mêmes contrôles d’accès (machine locale ou jeton).</div>'}
    <div class="msg info">Chaque couche est vérifiée sur une COPIE du domaine ; les parties dynamiques (procédures, agents, appareils) sont jouées dans un serveur éphémère (processus fils, port aléatoire en boucle locale, données temporaires) : le monde en cours n’est jamais touché.</div>
    <div class="bar" style="padding:6px 0;border:0;flex-wrap:wrap">
      <label style="color:var(--dim)">Domaine <select id="bench-domain" ${bench.running ? 'disabled' : ''}>${lib.map((e) => `<option value="${esc(e.id)}" ${e.id === bench.id ? 'selected' : ''}>${esc(e.id)}${e.ok ? '' : ' (invalide)'}</option>`).join('') || '<option>(bibliothèque vide)</option>'}</select></label>
      <span class="layers-pick">${BENCH_LAYERS.map(([id, label]) => `<label><input type="checkbox" data-blayer="${id}" ${bench.layers.includes(id) ? 'checked' : ''} ${bench.running ? 'disabled' : ''}> ${esc(label)}</label>`).join('')}</span>
      <span style="flex:1"></span>
      <button id="bench-run" data-bact="run" class="primary" ${state.meta && !bench.running && bench.id ? '' : 'disabled'}>Lancer le banc d’essai</button>
      <button data-bact="cancel" class="danger" ${bench.running ? '' : 'disabled'}>Annuler</button></div>
    ${bench.msg ? `<div class="msg ${bench.msg.kind}" style="white-space:pre-wrap">${esc(bench.msg.text)}</div>` : ''}
    ${bench.running || bench.progress.length ? `<div class="prog">${bench.running ? '⏳ ' : ''}${esc(bench.progress.slice(-6).map((p) => `[${(p.at / 1000).toFixed(1)} s] ${p.message}`).join('\n'))}</div>` : ''}
    ${rep ? `<div class="msg ${rep.status === 'ok' ? 'ok' : rep.status === 'échec' ? 'err' : 'info'}" style="margin-top:8px"><b>${STATUS_MARK[rep.status]} Résultat global : ${esc(rep.status)}</b> — domaine « ${esc(rep.domain?.id ?? '?')} », ${(rep.durationMs / 1000).toFixed(1)} s${rep.sandbox ? ` · serveur éphémère : port ${rep.sandbox.port}, arrêté ${rep.sandbox.stopped ? '✔' : '✗'}, dossier temporaire supprimé ${rep.sandbox.removed ? '✔' : '✗'}` : ''}${(rep.notes ?? []).map((n) => `<br>${esc(n)}`).join('')}</div>
      <div id="bench-layers">${layersHtml}</div>
      <div class="bar" style="padding:8px 0;border:0;flex-wrap:wrap"><button data-bact="json">Exporter (JSON)</button><button data-bact="text">Exporter (texte)</button><span style="flex:1"></span>
        <button data-bact="load" class="danger" ${state.meta && rep.layers.every((l) => l.status !== 'échec') ? '' : 'disabled'} title="${rep.layers.some((l) => l.status === 'échec') ? 'Une couche est en échec : le domaine ne devrait pas être chargé' : 'Rechargement à chaud avec sauvegarde de l’ancien monde (lot 1) ; les joueurs restent connectés'}">Charger pour de bon…</button></div>
      <div class="grp"><div class="hd">Jouer en tant que…</div>
        <div class="msg info">Ouvre le client joueur dans un nouvel onglet avec un billet à usage unique (5 minutes) : les rôles choisis REMPLACENT ceux de la session (pas de cumul avec les droits d’administration) et l’appareil / mode choisi est <b>FORCÉ</b> : imposé par le billet, pas déclaré par le navigateur, et il ne donne aucun droit de plus. La session est marquée « test » et « appareil forcé » (badge visible, marqueur dans l’enregistrement, le monitoring et l’analyse). Le domaine en service doit être celui du rapport${inService ? '' : ' — ce n’est pas le cas : chargez-le d’abord'}.</div>
        <div class="layers-pick">${roles.map((r) => `<label><input type="checkbox" data-arole="${esc(r.id)}" ${bench.as.roles.includes(r.id) ? 'checked' : ''}> ${esc(r.id)}</label>`).join('') || '<i style="color:var(--dim)">aucun rôle dans le domaine en service</i>'}</div>
        <div class="bar" style="padding:0;border:0"><label style="color:var(--dim)">Appareil <select id="as-kind"><option value="">(le vrai appareil)</option>${AS_KINDS.map(([k, l]) => `<option value="${k}" ${bench.as.kind === k ? 'selected' : ''}>${l} (forcé)</option>`).join('')}</select></label>
          <label style="color:var(--dim)">Mode <select id="as-mode" ${bench.as.kind ? '' : 'disabled'}>${['desktop', 'vr', 'ar'].map((k) => `<option ${bench.as.mode === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
          <span style="flex:1"></span><button data-bact="play" class="primary" ${state.meta && inService && bench.as.roles.length ? '' : 'disabled'}>Jouer en tant que…</button></div>
        <div class="bar" style="padding:4px 0 0;border:0;flex-wrap:wrap"><span style="color:var(--dim)">Raccourcis (rôles cochés) :</span>${AS_KINDS.map(([k, l, m]) => `<button data-bact="play-kind" data-kind="${k}" data-mode="${m}" ${state.meta && inService && bench.as.roles.length ? '' : 'disabled'} title="Jouer en tant que ${l} (${m === 'vr' ? 'en VR' : 'page 2D'}), appareil FORCÉ">en tant que ${l}</button>`).join('')}</div>
        ${bench.ticket ? `<div class="msg ok">Billet créé (valable ${bench.ticket.ttlSec} s, à usage unique) pour le(s) rôle(s) ${esc(bench.ticket.roles.join(', '))}${bench.ticket.device ? `, appareil FORCÉ : ${esc(AS_LABEL[bench.ticket.device.kind] ?? bench.ticket.device.kind)} / ${esc(bench.ticket.device.mode)}` : ''}. <a href="${esc(bench.ticket.url)}" target="_blank" rel="noopener" style="color:var(--accent)">Ouvrir la session de test ↗</a></div>` : ''}</div>` : ''}
    <div class="btns" style="display:flex;justify-content:flex-end"><button class="primary" data-bact="close">Fermer</button></div>`;
}
async function onBenchClick(e) {
  const b = e.target.closest('[data-bact]');
  if (!b || b.disabled) return;
  const act = b.dataset.bact;
  if (act === 'close') return $('#bdlg')?.remove();
  if (act === 'run') { bench.msg = null; bench.progress = []; bench.running = true; send({ t: 'a:bench', op: 'run', id: bench.id, layers: bench.layers }); renderBench(); return; }
  if (act === 'cancel') { send({ t: 'a:bench', op: 'cancel' }); return; }
  if (act === 'json') return download(`banc-essai-${bench.report.domain?.id ?? 'domaine'}.json`, JSON.stringify(bench.report, null, 2), 'application/json');
  if (act === 'text') return download(`banc-essai-${bench.report.domain?.id ?? 'domaine'}.txt`, reportToText(bench.report), 'text/plain');
  if (act === 'load') {
    const id = bench.report.domain?.id, entry = (dom.data?.library ?? []).find((x) => x.domainId === id) ?? (dom.data?.library ?? []).find((x) => x.id === bench.id);
    const text = `Charger « ${entry?.id ?? id} » pour de bon ?\n\nLe monde actuel (${state.objects.size} objets) sera REMPLACÉ par l’état initial du domaine ; une sauvegarde est faite avant ; procédures terminées, agents retirés, sélections libérées ; les joueurs restent connectés.${bench.report.status === 'avertissement' ? '\n\nLe banc d’essai a des avertissements (voir le rapport).' : ''}`;
    if (!(await modal(text, [['Annuler', false], ['Charger pour de bon', true, 'danger']]))) return;
    dom.busy = true; send({ t: 'a:domain', op: 'load', id: entry?.id ?? bench.id, state: 'scene', force: false });
    bench.msg = { kind: 'info', text: 'Chargement en cours…' }; renderBench(); return;
  }
  if (act === 'play-kind') { bench.as.kind = b.dataset.kind; bench.as.mode = b.dataset.mode; }   // raccourci : « en tant que casque XR »… puis même chemin que le bouton principal
  if (act === 'play' || act === 'play-kind') {
    bench.ticket = null;
    send({ t: 'a:testsession', op: 'create', roles: bench.as.roles, ...(bench.as.kind ? { device: { kind: bench.as.kind, mode: bench.as.mode } } : {}) });
  }
}
function onBench(m) {
  if (m.op === 'progress') { bench.progress.push({ at: m.at, message: m.message }); if ($('#bdlg')) renderBench(); return; }
  if (m.op === 'started') { bench.running = true; bench.progress = []; if ($('#bdlg')) renderBench(); return; }
  if (m.op === 'report') { bench.running = false; bench.report = m.report; bench.msg = null; if ($('#bdlg')) renderBench(); toast(`Banc d’essai : ${m.report.status}`, m.report.status === 'échec' ? 'err' : 'ok', 4000); return; }
  if (m.op === 'refused' || m.op === 'error') { bench.running = false; bench.msg = { kind: 'err', text: m.message }; if ($('#bdlg')) renderBench(); return; }
  if (m.op === 'status') { bench.running = !!m.busy; if (m.busy) bench.progress = m.progress ?? []; if ($('#bdlg')) renderBench(); return; }
  if (m.op === 'last') { if (m.report) bench.report = m.report; if ($('#bdlg')) renderBench(); }
}
function onTestSession(m) {
  if (m.op === 'created') { bench.ticket = m; renderBench(); window.open(m.url, '_blank', 'noopener'); return; }
  if (m.op === 'refused') { bench.ticket = null; bench.msg = { kind: 'err', text: `Billet refusé : ${m.message}` }; renderBench(); }
}

/* ------------------------------------------------------------------------ générateurs (phase 5) */
const genDecl = () => state.generators?.find((g) => g.id === $('#gen-sel').value) ?? null;
function genMessage(text, cls = 'info') { const el = $('#gen-msg'); el.className = `msg ${cls}`; el.textContent = text; }
/** Panneau « Générateurs » : un générateur du modèle, sa graine, son mode (ajouter / remplacer), ses paramètres (JSON) ; aperçu sur le plan, puis application. */
function renderGenerators() {
  const box = $('#gen-box');
  if (!box) return;
  box.hidden = !state.generators?.length;
  if (box.hidden) { requestRender(); return; }
  const sel = $('#gen-sel'), want = state.generators.map((g) => g.id).join();
  if (sel.dataset.have !== want) { sel.dataset.have = want; sel.innerHTML = state.generators.map((g) => `<option value="${esc(g.id)}">${esc(g.id)} (${esc(g.kind)})</option>`).join(''); pickGenerator(); }
  $('#gcount').textContent = state.generators.length;
  requestRender();
}
function pickGenerator() {
  const d = genDecl();
  if (!d) return;
  $('#gen-desc').textContent = d.description;
  $('#gen-seed').value = d.defaultSeed ?? '';
  $('#gen-params').value = JSON.stringify(d.params, null, 2);
  clearGenPreview();
  genMessage('Réglez la graine et les paramètres, puis prévisualisez.');
}
function clearGenPreview() { state.genPreview = null; const a = $('#gen-apply'); if (a) a.disabled = true; requestRender(); }
/** La demande courante du panneau, ou null (avec un message) si le JSON est illisible. */
function genRequest(op) {
  const d = genDecl();
  if (!d) return null;
  let params;
  try { params = JSON.parse($('#gen-params').value); } catch (e) { genMessage(`Paramètres : JSON invalide — ${e.message}`, 'err'); return null; }
  const seed = $('#gen-seed').value.trim() === '' ? undefined : Number($('#gen-seed').value);
  if (seed !== undefined && !(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 31)) { genMessage('Graine : un entier positif est attendu.', 'err'); return null; }
  return { t: 'a:generate', op, generator: d.id, seed, mode: $('#gen-mode').value, params };
}
function onGenerate(m) {
  if (m.op === 'preview') {
    state.genPreview = { items: m.items, report: m.report, req: state.genReq };
    const r = m.report, classes = Object.entries(r.perClass).map(([c, n]) => `${c} ${n}`).join(', ');
    $('#gen-apply').disabled = false;
    genMessage(`Aperçu : ${r.count} objet(s) (${classes}) · graine ${m.seed} · ${r.attempts} essai(s)${Object.keys(r.rejected).length ? ` · rejets : ${Object.entries(r.rejected).map(([w, n]) => `${w} ×${n}`).join(' ; ')}` : ''}\n${m.mode === 'replace' ? `Remplacera les ${m.existing === 0 ? state.objects.size : m.existing} objet(s) actuels.` : `S’ajoute aux ${m.existing} objet(s) actuels : ${m.total}/${state.maxObjects} au total.`}`, 'ok');
    requestRender();
  } else if (m.op === 'applied') {
    state.genPreview = null; $('#gen-apply').disabled = true;
    pushHistory({ type: 'gen', n: m.n });
    genMessage(`Appliqué : ${m.count} objet(s) ajouté(s)${m.removed ? `, ${m.removed} retiré(s)` : ''} (graine ${m.seed}). Ctrl+Z pour annuler.`, 'ok');
    toast(`Génération « ${m.generator} » appliquée : ${m.count} objet(s)`, 'ok', 3000);
    requestRender();
  } else if (m.op === 'undone' || m.op === 'redone') {
    genMessage(m.op === 'undone' ? `Génération annulée (${m.removed} objet(s) retiré(s), ${m.restored} remis).` : `Génération rétablie (${m.restored} objet(s)).`, 'info');
  } else if (m.op === 'error') {
    $('#gen-apply').disabled = true;
    genMessage(`Refusé :\n${m.errors.slice(0, 6).map((e) => `• ${e.path ? `${e.path} : ` : ''}${e.msg}`).join('\n')}`, 'err');
  }
}
function bindGenerators() {
  const stale = () => { if (state.genPreview) { clearGenPreview(); genMessage('Réglages modifiés : prévisualisez de nouveau.'); } };
  $('#gen-sel').onchange = pickGenerator;
  for (const id of ['#gen-seed', '#gen-mode', '#gen-params']) $(id).oninput = stale;
  $('#gen-preview').onclick = () => { const q = genRequest('preview'); if (q) { state.genReq = q; send(q); } };
  $('#gen-clear').onclick = () => { clearGenPreview(); genMessage('Aperçu effacé.'); };
  $('#gen-apply').onclick = async () => {
    if (!state.genPreview || !state.genReq) return;
    const q = { ...state.genReq, op: 'apply' };
    if (q.mode === 'replace' && !(await modal(`Remplacer les ${state.objects.size} objets actuels par ${state.genPreview.items.length} objets générés ? (Annulable avec Ctrl+Z.)`, [['Annuler', false], ['Remplacer', true, 'danger']]))) return;
    send(q);
  };
}

/** Centre le plan sur un objet (double-clic dans la liste) en réduisant le zoom si l'objet est très grand. */
function centerOn(id) {
  const o = state.objects.get(id);
  if (!o) return;
  view.cx = o.p[0]; view.cz = o.p[2];
  const half = o.s * (o.kind === 'model' ? 1.05 : 1.7);
  view.k = Math.min(Math.max(view.k, 8), Math.max(0.5, (0.42 * Math.min(map.clientWidth, map.clientHeight)) / half));
  requestRender();
}

/* ------------------------------------------------------------- actions sur la scène */
/** Avec un domaine, le sélecteur de l'en-tête liste les CLASSES (on instancie une classe : elle fournit forme, matériau, interaction, valeurs) ; sinon les formes. */
function fillClassSelect() {
  const sel = $('#new-shape');
  if (!sel) return;
  const keep = sel.value;
  sel.title = state.domain.active ? 'Classe à instancier' : 'Forme';
  sel.innerHTML = state.domain.active
    ? state.domain.instantiable.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')
    : SHAPES.map((sh) => `<option value="${sh}">${SHAPE_LABELS[sh]}</option>`).join('');
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
}
const chosenClass = () => (state.domain.active ? $('#new-shape').value || undefined : undefined);
function addPrimitive(shape, p) {
  if (state.objects.size >= state.maxObjects) return toast(`Limite de ${state.maxObjects} objets atteinte`, 'err');
  state.selectNext = true; state.expectAdd++;
  const at = p ?? [snap(view.cx), 1.2, snap(view.cz)];
  send({ t: 'a:add', obj: state.domain.active ? { classId: shape, p: at } : { kind: 'primitive', shape, p: at, s: 0.3, category: 'static' } });
}
function addModelObject(model, p) {
  state.selectNext = true; state.expectAdd++;
  send({ t: 'a:add', obj: { classId: chosenClass(), kind: 'model', model: model.id, label: model.name.replace(/\.glb$/i, ''), p: p ?? [snap(view.cx), 1.2, snap(view.cz)], s: 0.5, category: 'static', material: { type: 'original' } } });
}
const removeSelected = () => { const o = selected(); if (o) { pushHistory({ type: 'remove', id: o.id, def: clone(o) }); send({ t: 'a:remove', id: o.id }); } };
const duplicateSelected = () => { const o = selected(); if (o) { state.selectNext = true; state.expectAdd++; send({ t: 'a:duplicate', id: o.id }); } };

/** Envoie un .glb (Blob) au serveur, qui le contrôle. @returns {Promise<{model?:object, error?:string}>} */
async function uploadGlb(blob, name) {
  let res, j;
  try {
    res = await api('/api/admin/models', { method: 'POST', body: blob, headers: { 'x-filename': encodeURIComponent(name), 'content-type': 'application/octet-stream' } });
    j = await res.json();
  } catch (e) { return { error: e.message }; }
  if (!res.ok || !j.ok) return { error: j.error || String(res.status) };
  return { model: j.model };
}

/** Importe UN modèle : .glb envoyé tel quel ; .fbx converti en .glb dans le navigateur (le serveur ne contrôle que du .glb). */
async function importGlb(file, at) {
  if (!MODEL_EXTENSIONS.test(file.name)) return toast(`« ${file.name} » : formats acceptés : .glb et .fbx (pour .obj, .gltf, .dae… : exportez en glTF binaire .glb)`, 'err');
  let blob = file, name = file.name;
  if (/\.fbx$/i.test(file.name)) {
    toast(`Conversion de ${file.name} en .glb…`);
    try { blob = new Blob([await wholeToGlb(await readModelFile(file))], { type: 'model/gltf-binary' }); } catch (e) { return toast(`Conversion impossible : ${e.message || e}`, 'err', 9000); }
    name = file.name.replace(/\.fbx$/i, '.glb');
  } else toast(`Import de ${file.name}…`);
  const r = await uploadGlb(blob, name);
  if (r.error) return toast(`Import refusé : ${r.error}`, 'err', 8000);
  toast(`${r.model.name} importé`, 'ok');
  addModelObject(r.model, at);
}

/* ------------------------------------------------- import d'une SCÈNE 3D (.fbx / .glb à plusieurs objets) */
async function importScene3D(file) {
  if (!MODEL_EXTENSIONS.test(file.name)) return toast('Formats acceptés : .fbx et .glb', 'err');
  toast(`Lecture de ${file.name}…`);
  let parsed;
  try { parsed = await readModelFile(file); } catch (e) { return toast(`Lecture impossible : ${e.message || e}`, 'err', 9000); }
  const nodes = sceneNodes(parsed);
  if (!nodes.length) return toast('Aucun objet 3D (maillage) de premier niveau dans ce fichier', 'err', 7000);
  openSceneDialog(file.name, parsed, nodes);
}

/** Valeurs des propriétés de la classe lues dans les paramètres : { exp: {...}, values: {...} } (rien d'autre que ce que la classe connaît). */
function rowValuesOf(r) {
  const out = { exp: {}, values: {} };
  const k = state.domain.classes[r.classId];
  if (!k) return out;
  for (const p of k.properties) {
    const key = p.legacyPath?.split('.')[1];
    const raw = key ? r[key] : r.extra?.[p.name];
    if (key ? !r.touched.has(key) : raw === undefined) continue;   // seulement ce que le fichier a dit : le reste garde les valeurs de la classe
    const v = typeof raw === 'string' ? parseValueFor(p, raw) : raw;
    if (v === undefined) continue;
    if (key) out.exp[key] = v; else out.values[p.name] = v;
  }
  return out;
}

function openSceneDialog(fileName, parsed, nodes) {
  if ($('#s3dlg')) return;
  const room = Math.max(0, state.maxObjects - state.objects.size);
  const withClass = state.domain.active;            // avec un domaine : chaque nœud se rattache à une CLASSE (clé « class= » du nom, ou choix ici)
  const classKnown = (id) => state.domain.instantiable.some((c) => c.id === id);
  /** La classe choisie donne leurs valeurs de départ à Sélect. / Rayon / Forme (sinon un décor deviendrait sélectionnable) ; ce qui a été posé explicitement (nom du nœud, .json, case cochée) reste. */
  const applyClass = (r) => applyClassDefaults(r, state.domain.classes[r.classId]?.interaction);
  /** Paramètres lus (nom du nœud, fichier .json) → ligne. La classe d'abord (ses valeurs de départ), puis les paramètres explicites par-dessus. */
  const applyParams = (r, q) => {
    if (withClass && q.classId !== undefined && classKnown(q.classId)) { r.classId = q.classId; applyClass(r); }
    Object.assign(r, Object.fromEntries(Object.entries(q).filter(([k]) => !['exp', 'classId', 'extra'].includes(k))), q.exp ?? {});
    for (const k of CLASS_INTERACTION_KEYS) if (q[k] !== undefined) r.explicit.add(k);   // posé explicitement : un changement de classe ne l'écrasera plus
    if (q.extra) r.extra = { ...r.extra, ...q.extra };
    for (const k of Object.keys(q.exp ?? {})) r.touched.add(k);
  };
  const rowValues = rowValuesOf;
  const rows = nodes.map((n, i) => {
    const r = { node: n.node, on: i < room, name: n.name, classId: '', selectable: true, blocksRay: true, morph: true, found: false, level: 0, tag: 'none', extra: {}, touched: new Set(), explicit: new Set() };
    applyParams(r, n.params);
    return r;
  });
  const cols = withClass ? '28px 1fr 140px 52px 52px 52px 1fr' : '28px 1fr 52px 52px 52px 52px 56px 92px';
  // unité : la plus proche de celle annoncée par le fichier
  let unitKey = Object.entries(UNITS).sort((a, b) => Math.abs(Math.log(a[1][1] / parsed.unit)) - Math.abs(Math.log(b[1][1] / parsed.unit)))[0][0];
  let ground = false;
  const body = h('div', { style: 'max-height:46vh;overflow:auto;border:1px solid var(--line);border-radius:8px' });
  const info = h('div', { class: 'msg info' });
  const importBtn = h('button', { class: 'primary' });
  const cb = (r, key) => { const c = h('input', { type: 'checkbox' }); c.checked = !!r[key]; c.onchange = () => { r[key] = c.checked; if (CLASS_INTERACTION_KEYS.includes(key)) r.explicit.add(key); refresh(); }; return c; };
  function renderRows() {
    const head = h('div', { class: 'srow shead', style: `grid-template-columns:${cols}` }, ...(withClass ? ['', 'Nom', 'Classe', 'Sélect.', 'Rayon', 'Forme', 'Valeurs lues'] : ['', 'Nom', 'Sélect.', 'Rayon', 'Forme', 'Trouvé', 'Conf.', 'Étiquette']).map((t) => h('span', { text: t })));
    body.replaceChildren(head, ...rows.map((r) => {
      const name = h('input', { type: 'text', value: r.name, maxLength: 40 }); name.oninput = () => { r.name = name.value; };
      if (withClass) {
        const cs = h('select', { title: 'Classe du domaine à laquelle se rattache ce nœud (clé « class= » du nom)' },
          [h('option', { value: '', text: '(sans classe)' }), ...state.domain.instantiable.map((c) => h('option', { value: c.id, text: c.name }))]);
        cs.value = r.classId; cs.onchange = () => { r.classId = cs.value; applyClass(r); renderRows(); refresh(); };
        const v = rowValues(r);
        const shown = [...Object.entries(v.exp), ...Object.entries(v.values)].map(([k, x]) => `${k}=${x}`).join(', ');
        const lost = Object.keys(r.extra ?? {}).filter((k) => !state.domain.classes[r.classId]?.properties.some((p) => p.name === k));
        return h('div', { class: 'srow', style: `grid-template-columns:${cols}` }, cb(r, 'on'), name, cs, cb(r, 'selectable'), cb(r, 'blocksRay'), cb(r, 'morph'),
          h('span', { class: 'badge', style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap', title: lost.length ? `Ignorés (la classe n’a pas ces propriétés) : ${lost.join(', ')}` : '', text: shown || '—' }));
      }
      const lv = h('input', { type: 'number', min: 0, max: 5, step: 1, value: r.level }); lv.oninput = () => { r.level = Math.max(0, Math.min(5, Math.round(Number(lv.value) || 0))); };
      const tag = h('select', {}, [['none', '—'], ['target', 'Cible'], ['decoy', 'Leurre'], ['neutral', 'Neutre']].map(([v, l]) => h('option', { value: v, text: l })));
      tag.value = r.tag; tag.onchange = () => { r.tag = tag.value; };
      return h('div', { class: 'srow', style: `grid-template-columns:${cols}` }, cb(r, 'on'), name, cb(r, 'selectable'), cb(r, 'blocksRay'), cb(r, 'morph'), cb(r, 'found'), lv, tag);
    }));
  }
  function refresh() {
    const n = rows.filter((r) => r.on).length;
    importBtn.textContent = `Importer ${n} objet${n > 1 ? 's' : ''}`; importBtn.disabled = n === 0 || n > room;
    info.textContent = n > room ? `Trop d’objets : ${room} place(s) restante(s) sur ${state.maxObjects}.` : `${nodes.length} objet(s) détecté(s). Chaque ligne cochée devient un objet XR distinct, placé comme dans le fichier.`;
  }
  const unitSel = h('select', {}, Object.entries(UNITS).map(([k, [l]]) => h('option', { value: k, text: l })));
  unitSel.value = unitKey; unitSel.onchange = () => { unitKey = unitSel.value; };
  const groundChk = h('input', { type: 'checkbox' }); groundChk.onchange = () => { ground = groundChk.checked; };
  const jsonIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  jsonIn.onchange = async () => {
    try {
      const map = JSON.parse(await jsonIn.files[0].text()); let n = 0;
      for (const r of rows) {
        const p = map?.[r.name] ?? map?.[r.node.name]; if (!p || typeof p !== 'object') continue;
        applyParams(r, normalizeParams(p)); n++;
      }
      renderRows(); refresh(); toast(`Paramètres appliqués à ${n} objet(s)`, 'ok');
    } catch { toast('Fichier de paramètres illisible (JSON attendu : { "nom": { "selectable": false, "found": true } })', 'err', 7000); }
    jsonIn.value = '';
  };
  const dlg = h('div', { id: 's3dlg', class: 'dlg' }, h('div', { class: 'box', style: 'width:min(820px,96vw);gap:10px' },
    h('div', { style: 'font-weight:700;font-size:15px', text: `Importer la scène « ${fileName} »` }),
    info,
    row('Unité du fichier', unitSel, h('span', { class: 'badge', text: parsed.kind === 'fbx' ? 'FBX : centimètres le plus souvent' : 'glTF : mètres' })),
    row('Sol', groundChk, h('span', { text: 'poser la scène sur le sol (le point le plus bas à y = 0)' })),
    body,
    h('div', { class: 'msg info', text: withClass
      ? 'Paramètres : lus dans le nom du nœud (Chaise__class=Siege__selectable=0__found=1), dans les propriétés personnalisées d’un .glb, ou saisis ici. « class= » rattache le nœud à une classe du domaine ; les autres clés qui portent le nom d’une propriété de la classe en donnent la valeur. Un fichier .json { "nom": { "class": "Siege", … } } peut aussi les fournir.'
      : 'Paramètres : lus dans le nom du nœud (Chaise__selectable=0__found=1__tag=cible), dans les propriétés personnalisées d’un .glb, ou saisis ici. Un fichier .json { "nom": { … } } peut aussi les fournir.' }),
    h('div', { class: 'btns', style: 'display:flex;gap:8px;justify-content:flex-end' },
      h('button', { text: 'Paramètres depuis un .json…', onclick: () => jsonIn.click() }),
      h('button', { text: 'Annuler', onclick: () => dlg.remove() }), importBtn), jsonIn));
  importBtn.onclick = async () => {
    importBtn.disabled = true;
    const chosen = rows.filter((r) => r.on);
    dlg.remove();
    await runSceneImport(chosen, UNITS[unitKey][1], ground);
  };
  document.body.appendChild(dlg);
  renderRows(); refresh();
}

/** Convertit chaque nœud coché en .glb, l'envoie, puis crée l'objet XR avec ses paramètres. */
async function runSceneImport(chosen, k, ground) {
  const built = [];
  for (const [i, r] of chosen.entries()) {
    toast(`Conversion ${i + 1}/${chosen.length} : ${r.name}`, 'info', 4000);
    try { built.push({ r, ...(await nodeToGlb(r.node, k)) }); } catch (e) { toast(`« ${r.name} » ignoré : ${e.message || e}`, 'err', 6000); }
  }
  const dy = ground && built.length ? -Math.min(...built.map((b) => b.center.y - b.size.y / 2)) : 0;
  let ok = 0, clamped = 0;
  for (const [i, b] of built.entries()) {
    const up = await uploadGlb(new Blob([b.glb], { type: 'model/gltf-binary' }), `${b.r.name}.glb`);
    if (up.error) { toast(`« ${b.r.name} » refusé : ${up.error}`, 'err', 8000); continue; }
    const p = [b.center.x, b.center.y + dy, b.center.z];
    if (Math.abs(p[0]) > LIMITS.xz || Math.abs(p[2]) > LIMITS.xz || p[1] < LIMITS.yMin || p[1] > LIMITS.yMax) clamped++;
    const s = Math.min(LIMITS.scale[1], Math.max(LIMITS.scale[0], Math.max(b.size.x, b.size.y, b.size.z) / 2));
    state.expectAdd++;
    const vals = b.r.classId ? rowValuesOf(b.r) : null;
    send({ t: 'a:add', obj: {
      ...(b.r.classId ? { classId: b.r.classId } : {}),
      kind: 'model', model: up.model.id, label: b.r.name, p: p.map((v) => Math.round(v * 1000) / 1000), s: Math.round(s * 1000) / 1000, category: 'static',
      material: { type: 'original' }, selectable: b.r.selectable, blocksRay: b.r.blocksRay, morph: b.r.morph,
      // avec un domaine : seulement les valeurs que le fichier a données (le reste vient de la classe) ; sinon les trois champs d'avant
      ...(state.domain.active ? { exp: vals?.exp, values: vals?.values } : { exp: { found: b.r.found, level: b.r.level, tag: b.r.tag } }),
    } });
    ok++;
    if ((i + 1) % 5 === 0) toast(`Import ${i + 1}/${built.length}…`, 'info', 2500);
  }
  toast(`${ok} objet(s) importé(s)${clamped ? ` — ${clamped} hors des limites de la scène (position ramenée)` : ''}`, ok ? 'ok' : 'err', 6000);
}

async function exportScene() {
  const res = await api('/api/admin/scene');
  if (!res.ok) return toast(`Export impossible (${res.status})`, 'err');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = `scene-xr-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function importScene(file) {
  const mode = await modal(`Importer « ${file.name} » : remplacer toute la scène, ou ajouter ces objets à la scène actuelle ?`,
    [['Annuler', null], ['Fusionner', 'merge'], ['Remplacer', 'replace', 'primary']]);
  if (!mode) return;
  const res = await api(`/api/admin/scene?mode=${mode}`, { method: 'POST', body: file, headers: { 'content-type': 'application/json' } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.ok) return toast(`Import refusé : ${j.error || res.status}`, 'err', 8000);
  toast(`Scène importée (${j.objects} objets)`, 'ok');
}

/* ------------------------------------------------------------------ inspecteur */
let syncers = [];
function syncInspector() { for (const f of syncers) f(); }

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else el[k] = v; }
  for (const kid of kids.flat()) if (kid) el.append(kid);
  return el;
};
const row = (label, ...ctl) => h('div', { class: 'row' }, h('label', { text: label }), h('div', { class: 'ctl' }, ...ctl));

/** Contrôles liés à un chemin de l'objet sélectionné : chacun s'enregistre dans `syncers` pour suivre les mises à jour du serveur. */
function numCtl(path, { min, max, step = 0.05, digits = 2 } = {}) {
  const i = h('input', { type: 'number', min, max, step });
  i.oninput = () => { const v = parseFloat(i.value); if (Number.isFinite(v)) setPath(path, Math.min(max ?? v, Math.max(min ?? v, v))); };
  syncers.push(() => { if (document.activeElement !== i) i.value = Number(getPath(selected(), path)).toFixed(digits); });
  return i;
}
function rangeCtl(path, { min, max, step = 0.01, digits = 2, unit = '' }) {
  const r = h('input', { type: 'range', min, max, step });
  const out = h('span', { class: 'badge', style: 'min-width:54px;text-align:center' });
  r.oninput = () => { setPath(path, parseFloat(r.value)); out.textContent = `${Number(r.value).toFixed(digits)}${unit}`; };
  syncers.push(() => { const v = Number(getPath(selected(), path)); if (document.activeElement !== r) r.value = v; out.textContent = `${v.toFixed(digits)}${unit}`; });
  return [r, out];
}
function colorCtl(path) {
  const i = h('input', { type: 'color' });
  i.oninput = () => setPath(path, i.value);
  syncers.push(() => { if (document.activeElement !== i) i.value = getPath(selected(), path); });
  return i;
}
function checkCtl(path, text) {
  const i = h('input', { type: 'checkbox' });
  i.onchange = () => setPath(path, i.checked);
  syncers.push(() => { i.checked = !!getPath(selected(), path); });
  return text ? h('label', { style: 'display:flex;gap:6px;align-items:center' }, i, text) : i;
}
function selCtl(path, options, after) {
  const s = h('select', { style: 'flex:1;min-width:0' }, options.map(([v, l]) => h('option', { value: v, text: l })));
  s.onchange = () => { setPath(path, s.value); after?.(); };
  syncers.push(() => { s.value = getPath(selected(), path) ?? ''; });
  return s;
}
function textCtl(path, maxLength) {
  const i = h('input', { type: 'text', maxLength, style: 'flex:1;min-width:0' });
  i.oninput = () => setPath(path, i.value);
  syncers.push(() => { if (document.activeElement !== i) i.value = getPath(selected(), path); });
  return i;
}

const QUICK_MATERIALS = {
  Plastique: { type: 'standard', color: '#ff5a5a', metalness: 0, roughness: 0.5, opacity: 1, wireframe: false },
  Métal: { type: 'standard', color: '#c9ced6', metalness: 1, roughness: 0.25, opacity: 1, wireframe: false },
  Or: { type: 'physical', color: '#ffcc55', metalness: 1, roughness: 0.2, clearcoat: 0.4, opacity: 1, wireframe: false },
  Verre: { type: 'physical', color: '#9fd8ff', metalness: 0, roughness: 0.05, clearcoat: 1, opacity: 0.35, wireframe: false },
  Néon: { type: 'standard', color: '#102018', emissive: '#39ff9a', emissiveIntensity: 2.5, metalness: 0, roughness: 0.6, opacity: 1, wireframe: false },
  Cartoon: { type: 'toon', color: '#ffb347', opacity: 1, wireframe: false },
  'Fil de fer': { type: 'basic', color: '#7dffb0', wireframe: true, opacity: 1 },
};

const matFields = {   // champs affichés selon le type de matériau
  standard: ['color', 'emissive', 'metalness', 'roughness', 'opacity', 'wireframe', 'flat', 'side'],
  physical: ['color', 'emissive', 'metalness', 'roughness', 'clearcoat', 'opacity', 'wireframe', 'flat', 'side'],
  phong: ['color', 'emissive', 'roughness', 'opacity', 'wireframe', 'flat', 'side'],
  toon: ['color', 'emissive', 'opacity', 'wireframe', 'side'],
  basic: ['color', 'opacity', 'wireframe', 'side'],
  normal: ['opacity', 'wireframe', 'flat', 'side'],
};

function buildInspector() {
  syncers = [];
  const box = $('#insp');
  const o = selected();
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === state.tab);
  if (!o) { box.replaceChildren(h('div', { class: 'empty', text: 'Sélectionnez un objet dans la liste ou sur le plan.' })); return; }
  const parts = state.tab === 'material' ? materialTab(o) : state.tab === 'anim' ? animTab(o) : objectTab(o);
  box.replaceChildren(...parts.filter(Boolean));
  syncInspector();
}

/**
 * Propriétés de la CLASSE de l'objet, générées : booléen → case, entier / décimal → nombre borné, énuméré → liste, texte, couleur.
 * Une propriété que le rôle « Admin » n'a pas le droit d'écrire (`writableBy`) est affichée en lecture seule : le serveur la refuserait.
 */
function propRow(p) {
  const path = p.legacyPath ?? `values.${p.name}`;
  const val = () => getPropValue(selected(), p);
  const can = canWriteProp(p, ['Admin']);
  const has = Array.isArray(p.range);
  let ctl;
  if (p.type === 'bool') {
    ctl = h('input', { type: 'checkbox' });
    ctl.onchange = () => setPath(path, ctl.checked);
    syncers.push(() => { ctl.checked = !!val(); });
  } else if (p.type === 'int' || p.type === 'float') {
    ctl = h('input', { type: 'number', step: stepOf(p), ...(has ? { min: p.range[0], max: p.range[1] } : {}) });
    ctl.oninput = () => {
      const v = parseFloat(ctl.value);
      if (!Number.isFinite(v)) return;
      const n = p.type === 'int' ? Math.round(v) : v;
      setPath(path, has ? Math.min(p.range[1], Math.max(p.range[0], n)) : n);
    };
    syncers.push(() => { if (document.activeElement !== ctl) ctl.value = val(); });
  } else if (p.type === 'enum') {
    ctl = h('select', { style: 'flex:1;min-width:0' }, p.values.map((v) => h('option', { value: v, text: p.valueLabels?.[v] ?? v })));
    ctl.onchange = () => setPath(path, ctl.value);
    syncers.push(() => { ctl.value = val() ?? ''; });
  } else if (p.type === 'color') {
    ctl = h('input', { type: 'color' });
    ctl.oninput = () => setPath(path, ctl.value);
    syncers.push(() => { if (document.activeElement !== ctl) ctl.value = val(); });
  } else {
    ctl = h('input', { type: 'text', maxLength: 200, style: 'flex:1;min-width:0' });
    ctl.oninput = () => setPath(path, ctl.value);
    syncers.push(() => { if (document.activeElement !== ctl) ctl.value = val() ?? ''; });
  }
  if (!can) { ctl.disabled = true; ctl.title = `Réservée aux rôles : ${p.writableBy.join(', ') || '(aucun)'}`; }
  const hint = !can ? h('span', { class: 'badge', text: 'lecture seule' }) : has ? h('span', { class: 'badge', text: `${p.range[0]} à ${p.range[1]}${p.unit ? ` ${p.unit}` : ''}` }) : p.unit ? h('span', { class: 'badge', text: p.unit }) : null;
  return row(p.label ?? p.name, ctl, hint);
}

/** Sélecteur de classe d'un objet (domaine chargé seulement) : changer de classe ramène les valeurs dans la nouvelle classe (le serveur décide). */
function classRow(o) {
  const cur = classIdOf(o);
  const list = [{ id: LEGACY_CLASS, name: `${state.domain.classes[LEGACY_CLASS]?.name ?? 'Hérité'}` }, ...state.domain.instantiable];
  if (!list.some((c) => c.id === cur)) list.push({ id: cur, name: classDef(o).name });
  const s = h('select', { style: 'flex:1;min-width:0' }, list.map((c) => h('option', { value: c.id, text: c.name })));
  s.value = cur;
  s.onchange = () => setPath('classId', s.value);
  return row('Classe', s);
}

function propertiesBlock(o) {
  const cls = classDef(o);
  const old = !state.domain.active || cls.lenient;
  return [
    h('div', { style: 'font-weight:700;margin-top:6px', text: old ? 'Expérimentation (valeurs fictives)' : `Propriétés de la classe « ${cls.name} »` }),
    state.domain.active ? classRow(o) : null,
    ...cls.properties.map(propRow),
    cls.properties.length ? null : h('div', { class: 'msg info', text: 'Cette classe n’a aucune propriété.' }),
    h('div', { class: 'msg info', text: old
      ? 'Le joueur qui TIENT l’objet règle ces trois paramètres depuis son info-bulle ; vous pouvez aussi les modifier ici.'
      : 'Le joueur qui TIENT l’objet règle depuis son info-bulle les propriétés que son rôle lui permet d’écrire ; ici, celles du rôle « Admin ». Une valeur hors intervalle est refusée par le serveur.' }),
  ];
}

function objectTab(o) {
  const vec = (name, labels, opts) => row(name, ...labels.map((_, i) => numCtl(`${name === 'Position (m)' ? 'p' : 'r'}.${i}`, opts)));
  const modelOpts = state.models.map((m) => [m.id, m.name]);
  return [
    row('Nom', textCtl('label', LIMITS.label)),
    o.kind === 'model'
      ? row('Modèle', selCtl('model', modelOpts.length ? modelOpts : [[o.model ?? '', o.model ?? '?']]))
      : row('Forme', selCtl('shape', SHAPES.map((s) => [s, SHAPE_LABELS[s]]))),
    row('Catégorie', selCtl('category', Object.entries(CATEGORY_LABELS), () => { if (state.tab === 'anim') buildInspector(); })),
    vec('Position (m)', ['x', 'y', 'z'], { min: -LIMITS.xz, max: LIMITS.xz, step: 0.05 }),
    vec('Rotation (°)', ['x', 'y', 'z'], { min: -360, max: 360, step: 5, digits: 0 }),
    row('Échelle', ...scaleCtl()),
    row('Taille (m)', sizeCtl()),
    h('div', { class: 'msg info', text: 'Taille ≈ 2 × échelle (plus grande dimension). Pour se tenir DANS un grand modèle (ville, bâtiment), augmentez la taille jusqu\u2019à 400 m et agrandissez la zone navigable (au-dessus du plan).' }),
    row('Joueurs', checkCtl('selectable', 'peuvent le sélectionner')),
    row('Rayon', checkCtl('blocksRay', 'ne peut pas être traversé par le rayon de pointage')),
    row('Forme', checkCtl('morph', 'change de forme (et grossit) quand il est sélectionné')),
    o.kind === 'model' ? h('div', { class: 'msg info', text: 'Un modèle .glb ne change pas de forme : il grossit seulement. Pour un décor creux ou dont le sol gêne le pointage, décochez « Rayon ».' }) : null,
    ...propertiesBlock(o),
    h('div', { class: 'quick' }, h('button', { text: 'Poser au sol', title: 'Place l\u2019objet pour que sa base touche le sol (y = 0)', onclick: groundSelected })),
    h('div', { class: 'quick' },
      h('button', { text: 'Dupliquer (Ctrl+D)', onclick: duplicateSelected }),
      h('button', { text: 'Supprimer (Suppr)', className: 'danger', onclick: removeSelected })),
  ];
}

const LOG_SCALE = (() => { const [lo, hi] = LIMITS.scale; return { lo, hi, toS: (t) => lo * Math.pow(hi / lo, t / 1000), toT: (v) => (1000 * Math.log(v / lo)) / Math.log(hi / lo) }; })();

/** Échelle : curseur LOGARITHMIQUE (précis pour un bouton de 5 cm comme pour une ville de 300 m) + saisie exacte. */
function scaleCtl() {
  const r = h('input', { type: 'range', min: 0, max: 1000, step: 1 });
  const n = h('input', { type: 'number', min: LOG_SCALE.lo, max: LOG_SCALE.hi, step: 0.05, title: 'échelle' });
  r.oninput = () => setPath('s', Math.round(LOG_SCALE.toS(Number(r.value)) * 1000) / 1000);
  n.oninput = () => { const v = parseFloat(n.value); if (Number.isFinite(v)) setPath('s', Math.min(LOG_SCALE.hi, Math.max(LOG_SCALE.lo, v))); };
  syncers.push(() => {
    const s = selected().s;
    if (document.activeElement !== r) r.value = LOG_SCALE.toT(s);
    if (document.activeElement !== n) n.value = Number(s.toFixed(3));
  });
  return [r, n];
}

/** Taille en mètres (grande dimension ≈ 2 × échelle) : plus parlant que l'échelle pour caler un modèle sur la scène. */
function sizeCtl() {
  const i = h('input', { type: 'number', min: LOG_SCALE.lo * 2, max: LOG_SCALE.hi * 2, step: 0.5 });
  i.oninput = () => { const v = parseFloat(i.value); if (Number.isFinite(v)) setPath('s', Math.min(LOG_SCALE.hi, Math.max(LOG_SCALE.lo, v / 2))); };
  syncers.push(() => { if (document.activeElement !== i) i.value = Number((selected().s * 2).toFixed(2)); });
  return i;
}

/** Pose la base de l'objet sur le sol : y = demi-hauteur (la hauteur normalisée vient de l'aperçu une fois le modèle chargé). */
function groundSelected() {
  const o = selected();
  if (!o) return;
  const dims = preview.objects.items.get(o.id)?.dims ?? { y: 2 };
  setPath('p.1', Number(((dims.y * o.s) / 2).toFixed(3)));
}

function materialTab(o) {
  const out = [];
  out.push(h('div', { class: 'quick' }, ...Object.entries(QUICK_MATERIALS).map(([name, patch]) =>
    h('button', { text: name, onclick: () => { for (const [k, v] of Object.entries(patch)) setPath(`material.${k}`, v); buildInspector(); } }))));
  const types = MATERIAL_TYPES.filter(([t]) => t !== 'original' || o.kind === 'model');
  out.push(row('Type', selCtl('material.type', types, () => buildInspector())));
  const type = o.material.type;
  if (type === 'original') { out.push(h('div', { class: 'msg info', text: 'Les matériaux d’origine du fichier .glb sont conservés. Choisissez un autre type pour les remplacer.' })); return out; }
  if (type === 'shader') return out.concat(shaderControls(o));
  const f = matFields[type] ?? matFields.standard;
  if (f.includes('color')) out.push(row('Couleur', colorCtl('material.color')));
  if (f.includes('emissive')) out.push(row('Émission', colorCtl('material.emissive'), ...rangeCtl('material.emissiveIntensity', { min: 0, max: 5, step: 0.05 })));
  if (f.includes('metalness')) out.push(row('Métallique', ...rangeCtl('material.metalness', { min: 0, max: 1 })));
  if (f.includes('roughness')) out.push(row(type === 'phong' ? 'Brillance (inv.)' : 'Rugosité', ...rangeCtl('material.roughness', { min: 0, max: 1 })));
  if (f.includes('clearcoat')) out.push(row('Vernis', ...rangeCtl('material.clearcoat', { min: 0, max: 1 })));
  if (f.includes('opacity')) out.push(row('Opacité', ...rangeCtl('material.opacity', { min: 0.05, max: 1 })));
  if (f.includes('wireframe')) out.push(row('Fil de fer', checkCtl('material.wireframe')));
  if (f.includes('flat')) out.push(row('Facettes', checkCtl('material.flat', 'ombrage plat')));
  if (f.includes('side')) out.push(row('Faces', selCtl('material.side', [['front', 'Avant seulement'], ['double', 'Des deux côtés']])));
  return out;
}

let codeTimer = null;
function shaderControls(o) {
  const sh = o.material.shader, def = SHADER_PRESETS[sh.preset] ?? SHADER_PRESETS.fresnel;
  const out = [row('Preset', selCtl('material.shader.preset', Object.entries(SHADER_PRESETS).map(([k, v]) => [k, v.label]), () => buildInspector()))];
  const p = def.params;
  if (p.includes('colorA')) out.push(row('Couleur A', colorCtl('material.shader.colorA')));
  if (p.includes('colorB')) out.push(row('Couleur B', colorCtl('material.shader.colorB')));
  if (p.includes('scale')) out.push(row('Échelle', ...rangeCtl('material.shader.scale', { min: 0.05, max: 30, step: 0.05, digits: 2 })));
  if (p.includes('speed')) out.push(row('Vitesse', ...rangeCtl('material.shader.speed', { min: 0, max: 10, step: 0.05 })));
  if (p.includes('intensity')) out.push(row('Intensité', ...rangeCtl('material.shader.intensity', { min: 0, max: 5, step: 0.05 })));
  if (sh.preset === 'custom') {
    const ta = h('textarea', { spellcheck: false, value: sh.code });
    const status = h('div', { class: 'msg info', text: 'Seule la fonction shade() est à écrire.' });
    const check = async () => {
      const v = validateGlsl(ta.value);
      if (!v.ok) { status.className = 'msg err'; status.textContent = `Refusé : ${v.error}`; return; }
      const test = clone(selected()); test.material.type = 'shader'; test.material.shader.preset = 'custom'; test.material.shader.code = ta.value;
      status.className = 'msg info'; status.textContent = 'Compilation…';
      const err = await preview.tryCompile(test);
      if (err) { status.className = 'msg err'; status.textContent = `Erreur de compilation :\n${err.slice(0, 700)}`; return; }
      status.className = 'msg ok'; status.textContent = '✓ Compilé — appliqué à tous les clients';
      setPath('material.shader.code', ta.value);
    };
    ta.oninput = () => { clearTimeout(codeTimer); codeTimer = setTimeout(check, 600); };
    ta.onkeydown = (e) => { if (e.key === 'Tab') { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); ta.oninput(); } };
    out.push(ta, status,
      h('div', { class: 'msg info', text: `Garde-fous : pas de #, while, do, gl_ ni de déclaration uniform ; boucles « for (int i = 0; i < N; i++) » avec N ≤ ${LIMITS.maxLoopCount} (${LIMITS.maxLoops} au plus) ; ASCII uniquement ; ${LIMITS.code} caractères max. Un shader trop gourmand peut ralentir les casques : testez-le.` }),
      h('div', { class: 'quick' }, h('button', { text: 'Rétablir le gabarit', onclick: () => { ta.value = CUSTOM_TEMPLATE; check(); } })));
  }
  return out;
}

function animTab(o) {
  const out = [];
  const on = o.category === 'animated';
  out.push(row('Catégorie', selCtl('category', Object.entries(CATEGORY_LABELS), () => buildInspector())));
  if (!on) out.push(h('div', { class: 'msg info', text: 'Catégorie « Statique » : aucune animation n’est jouée (les réglages ci-dessous sont conservés).' }),
    h('div', { class: 'quick' }, h('button', { text: 'Passer en « Animé »', class: 'primary', onclick: () => { setPath('category', 'animated'); buildInspector(); } })));
  out.push(h('div', { class: 'quick' },
    h('button', { text: 'Aucune', onclick: () => { for (const k of ['spin', 'bob', 'orbit', 'pulse']) setPath(`anim.${k}.on`, false); setPath('anim.clip', ''); buildInspector(); } }),
    ...Object.values(ANIM_PRESETS).map((p) => h('button', {
      text: p.label,
      onclick: () => {
        for (const k of ['spin', 'bob', 'orbit', 'pulse']) setPath(`anim.${k}.on`, false);
        for (const [k, v] of Object.entries(p.anim)) for (const [f, val] of Object.entries(v)) setPath(`anim.${k}.${f}`, val);
        if (o.category !== 'animated') setPath('category', 'animated');
        buildInspector();
      },
    }))));
  const grp = (title, key, fields) => h('div', { class: 'grp' }, h('div', { class: 'hd' }, checkCtl(`anim.${key}.on`), title), ...fields);
  out.push(
    grp('Rotation', 'spin', [row('Axe', selCtl('anim.spin.axis', [['x', 'X'], ['y', 'Y (vertical)'], ['z', 'Z']])), row('Vitesse', ...rangeCtl('anim.spin.speed', { min: -360, max: 360, step: 1, digits: 0, unit: '°/s' }))]),
    grp('Flottement', 'bob', [row('Amplitude', ...rangeCtl('anim.bob.amp', { min: 0, max: 1, step: 0.01, unit: ' m' })), row('Fréquence', ...rangeCtl('anim.bob.freq', { min: 0, max: 2, step: 0.01, unit: ' Hz' }))]),
    grp('Orbite', 'orbit', [row('Rayon', ...rangeCtl('anim.orbit.radius', { min: 0, max: 5, step: 0.05, unit: ' m' })), row('Vitesse', ...rangeCtl('anim.orbit.speed', { min: -360, max: 360, step: 1, digits: 0, unit: '°/s' }))]),
    grp('Battement (échelle)', 'pulse', [row('Amplitude', ...rangeCtl('anim.pulse.amp', { min: 0, max: 0.8, step: 0.01 })), row('Fréquence', ...rangeCtl('anim.pulse.freq', { min: 0, max: 3, step: 0.01, unit: ' Hz' }))]),
    row('Décalage', ...rangeCtl('anim.phase', { min: 0, max: Math.PI * 2, step: 0.05 })),
  );
  if (o.kind === 'model') {
    const clips = preview.clipNames();
    out.push(h('div', { class: 'grp' }, h('div', { class: 'hd', text: 'Animation du modèle (.glb)' }),
      clips.length ? row('Clip', selCtl('anim.clip', [['', '(aucun)'], ...clips.map((c) => [c, c])]))
        : h('div', { class: 'msg info', text: 'Ce modèle ne contient aucun clip d’animation (ou il est encore en chargement).' })));
  }
  out.push(h('div', { class: 'msg info', text: 'Les animations sont calculées à partir de l’horloge du serveur : tous les joueurs voient exactement la même chose, au même moment.' }));
  return out;
}

/* ---------------------------------------------------------------------- aperçu 3D */
class Preview {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.debug.onShaderError = (gl, program, vs, fs) => {
      this.shaderError = gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || 'erreur de compilation';
    };
    this.scene = new THREE.Scene();
    applyEnvironmentMap(this.renderer, this.scene, 0.6);
    this.scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x1a1d28, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3, 5, 4); this.scene.add(sun);
    this.objects = new SceneObjects(this.scene);
    this.camera = new THREE.PerspectiveCamera(38, 2, 0.05, 5000);
    this.yaw = 0.7; this.pitch = 0.35; this.dist = 3;
    this.shaderError = null; this.clipSig = '';
    this.def = null;
    let last = null;
    canvas.addEventListener('pointerdown', (e) => { last = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; });
    canvas.addEventListener('pointermove', (e) => { if (!last) return; this.yaw -= (e.clientX - last[0]) * 0.01; this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch + (e.clientY - last[1]) * 0.01)); last = [e.clientX, e.clientY]; });
    canvas.addEventListener('pointerup', () => { last = null; canvas.style.cursor = 'grab'; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.dist = Math.max(0.6, Math.min(30, this.dist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });
    this.prev = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  set(def) {
    if (!def) { this.objects.load([]); this.def = null; return; }
    if (!this.def || this.def.id !== def.id) this.dist = Math.max(1.4, def.s * (def.kind === 'model' ? 5 : 4.2));   // recule d'autant que l'objet est grand
    this.def = def;
    this.apply(def);
  }

  apply(def) { this.objects.apply({ ...clone(def), p: [0, 0, 0], sel: null }); }

  /** Compile le matériau de `def` et renvoie le message d'erreur du compilateur GLSL (ou null si tout va bien). */
  async tryCompile(def) {
    this.shaderError = null;
    this.apply(def);
    this.objects.update(0);
    this.renderer.render(this.scene, this.camera);     // la compilation GLSL a lieu ICI, de façon synchrone (pas d'attente d'animation)
    const err = this.shaderError;
    if (err && this.def) this.apply(this.def);         // l'aperçu retrouve l'objet réel (le shader cassé n'est jamais appliqué)
    return err;
  }

  clipNames() { return this.def ? (this.objects.items.get(this.def.id)?.clips ?? []).map((c) => c.name) : []; }

  loop(now) {
    requestAnimationFrame(this.loop);
    const dt = Math.min((now - this.prev) / 1000, 0.1); this.prev = now;
    const w = this.canvas.clientWidth, hgt = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(w * Math.min(devicePixelRatio, 2)) || this.canvas.height !== Math.round(hgt * Math.min(devicePixelRatio, 2))) {
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); this.renderer.setSize(w, hgt, false);
      this.camera.aspect = w / hgt; this.camera.updateProjectionMatrix();
    }
    const d = this.dist;
    this.camera.position.set(Math.sin(this.yaw) * Math.cos(this.pitch) * d, Math.sin(this.pitch) * d, Math.cos(this.yaw) * Math.cos(this.pitch) * d);
    this.camera.lookAt(0, 0, 0);
    this.objects.update(dt);
    this.renderer.render(this.scene, this.camera);
    const sig = this.clipNames().join('|');
    if (sig !== this.clipSig) { this.clipSig = sig; if (state.tab === 'anim' && selected()?.kind === 'model') buildInspector(); }
  }
}
let preview;

/* ----------------------------------------------------------------------- démarrage */
function bindUi() {
  fillClassSelect();
  $('#btn-add').onclick = () => addPrimitive($('#new-shape').value);
  $('#btn-glb').onclick = () => $('#file-glb').click();
  $('#file-glb').onchange = async (e) => { for (const f of e.target.files) await importGlb(f); e.target.value = ''; };
  $('#btn-scene3d').onclick = () => $('#file-scene3d').click();
  $('#file-scene3d').onchange = (e) => { if (e.target.files[0]) importScene3D(e.target.files[0]); e.target.value = ''; };
  $('#btn-export').onclick = exportScene;
  $('#btn-import').onclick = () => $('#file-scene').click();
  $('#file-scene').onchange = (e) => { if (e.target.files[0]) importScene(e.target.files[0]); e.target.value = ''; };
  $('#btn-reset').onclick = async () => { if (await modal('Revenir aux 24 objets d’origine ? Les objets ajoutés et les réglages seront perdus (les modèles importés restent dans la bibliothèque).', [['Annuler', false], ['Réinitialiser', true, 'danger']])) send({ t: 'a:reset' }); };
  $('#search').oninput = (e) => { state.search = e.target.value; renderList(); };
  $('#filters').onclick = (e) => { const f = e.target.dataset.f; if (f) { state.filter = f; renderFilters(); renderList(); } };
  $('#list').onclick = (e) => { const it = e.target.closest('.item'); if (it) select(it.dataset.id); };
  $('#models').onclick = (e) => {
    const add = e.target.closest('[data-add-model]'), del = e.target.closest('[data-del-model]');
    if (add) addModelObject(state.models.find((m) => m.id === add.dataset.addModel));
    if (del && !del.disabled) send({ t: 'a:modelDelete', id: del.dataset.delModel });
  };
  $('#tabs').onclick = (e) => { const t = e.target.dataset.tab; if (t) { state.tab = t; buildInspector(); } };
  $('#snap').onchange = (e) => { state.snap = e.target.checked; };
  $('#btn-fit').onclick = fitView;
  $('#floor-radius').onchange = (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) send({ t: 'a:settings', settings: { floorRadius: v } }); else syncSettings(); };
  $('#btn-zoom-in').onclick = () => { view.k = Math.min(140, view.k * 1.3); requestRender(); };
  $('#btn-zoom-out').onclick = () => { view.k = Math.max(0.5, view.k / 1.3); requestRender(); };

  // déposer un .glb sur le plan
  const wrap = $('#mapwrap'), dz = $('#dropzone');
  wrap.addEventListener('dragover', (e) => { if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) { e.preventDefault(); dz.classList.add('on'); } });
  wrap.addEventListener('dragleave', (e) => { if (e.target === wrap || e.target === map) dz.classList.remove('on'); });
  wrap.addEventListener('drop', async (e) => {
    e.preventDefault(); dz.classList.remove('on');
    const r = map.getBoundingClientRect(); const [wx, wz] = toWorld(e.clientX - r.left, e.clientY - r.top);
    let n = 0;
    for (const f of e.dataTransfer.files) await importGlb(f, [clampXZ(snap(wx + n * 0.8)), 1.2, clampXZ(snap(wz))]), n++;
  });

  addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable) return;
    const o = selected();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { if (o) { e.preventDefault(); removeSelected(); } }
    else if (e.key === 'Escape') select(null);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); }
    else if (o && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const s = e.shiftKey ? 1 : 0.25;
      const p = [...o.p]; if (e.key === 'ArrowLeft') p[0] -= s; if (e.key === 'ArrowRight') p[0] += s; if (e.key === 'ArrowUp') p[2] -= s; if (e.key === 'ArrowDown') p[2] += s;
      const old = [...o.p];
      o.p = p.map((v, i) => (i === 1 ? v : clampXZ(Math.round(v * 100) / 100))); pushSet(o.id, { p: old }, { p: [...o.p] }); queuePatch(o.id, { p: o.p }); syncInspector(); requestRender();
    }
  });
  new ResizeObserver(resizeMap).observe($('#mapwrap'));
  bindMap();
}

preview = new Preview($('#preview'));
bindUi();
(function bindExtras() {
  $('#decor').value = state.decor;
  $('#decor').onchange = (e) => { state.decor = e.target.value; try { localStorage.setItem('xr-admin-decor', state.decor); } catch { /* ignoré */ } requestRender(); };
  $('#btn-undo').onclick = undo; $('#btn-redo').onclick = redo; syncHistoryButtons();
  bindGenerators();
  $('#btn-domains').onclick = openDomains;
  $('#btn-bench').onclick = openBench;
  renderLevel();
  $('#btn-settings').onclick = openSettings;
  $('#list').ondblclick = (e) => { const it = e.target.closest('.item'); if (it) centerOn(it.dataset.id); };
  $('#players').onclick = (e) => {
    const g = e.target.closest('[data-grant]');
    if (g) send({ t: 'a:grant', uid: g.dataset.grant, canEdit: g.dataset.on !== '1' });
  };
  $('#btn-agent').onclick = () => send({ t: 'a:agent', op: 'add', class: $('#agent-class').value, name: $('#agent-name').value.trim() || undefined });
  $('#agents').onclick = (e) => {
    const p = e.target.closest('[data-apause]'), r = e.target.closest('[data-aremove]'), s = e.target.closest('[data-astart]');
    if (p) send({ t: 'a:agent', op: p.dataset.on === '1' ? 'resume' : 'pause', id: p.dataset.apause });
    else if (r) send({ t: 'a:agent', op: 'remove', id: r.dataset.aremove });
    else if (s) send({ t: 'a:agent', op: 'start', id: s.dataset.astart });
  };
  $('#players').ondblclick = (e) => {
    const c = e.target.closest('[data-center]'); const u = c && state.players.find((x) => x.id === c.dataset.center);
    if (u?.head) { view.cx = u.head[0]; view.cz = u.head[2]; requestRender(); }
  };
})();
renderFilters(); setConn(); syncReady(); resizeMap(); fitView(); buildInspector();
(function frame() { if (needsRender) draw(); requestAnimationFrame(frame); })();
connect();
window.__admin = { state, send, preview, select, view };
