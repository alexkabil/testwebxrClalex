// Interface d'administration 2D : plan de dessus, liste, inspecteur (objet / matériau / animation), aperçu 3D, import de modèles.
// Toutes les modifications partent au serveur (WebSocket rôle « admin ») qui valide, sauvegarde et diffuse aux joueurs.
import * as THREE from 'three';
import { SceneObjects, FLOOR_HALF, applyEnvironmentMap } from './scene.js';
import {
  CATEGORY_LABELS, MATERIAL_TYPES, SHADER_PRESETS, ANIM_PRESETS, CUSTOM_TEMPLATE, LIMITS, SHAPES, validateGlsl,
} from './shared.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const SHAPE_LABELS = { box: 'Cube', sphere: 'Sphère', icosa: 'Icosaèdre', cylinder: 'Cylindre', torus: 'Tore', cone: 'Cône', octa: 'Octaèdre' };
const TOKEN = new URLSearchParams(location.search).get('token');

const state = {
  objects: new Map(), models: [], players: [], selId: null, maxObjects: 200,
  filter: 'all', search: '', tab: 'object', snap: true, selectNext: false, connected: false,
};
const view = { cx: 0, cz: 0, k: 22 };       // plan : centre (m) et échelle (pixels par mètre)

const selected = () => state.objects.get(state.selId) ?? null;
const clone = (o) => JSON.parse(JSON.stringify(o));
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

function connect() {
  const q = TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : '';
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=admin${q}`);
  ws.onopen = () => { state.connected = true; setConn(); };
  ws.onclose = () => { state.connected = false; setConn(); setTimeout(connect, 1500); };
  ws.onmessage = (ev) => { try { onMessage(JSON.parse(ev.data)); } catch (e) { console.error(e); } };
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
  if (obj.id === state.selId) { syncInspector(); preview.set(obj); }
  requestRender();
}

function onMessage(m) {
  switch (m.t) {
    case 'admin:init':
      state.objects = new Map(m.objects.map((o) => [o.id, o]));
      state.maxObjects = m.maxObjects;
      if (m.savedAt) setSaved(`✓ Sauvegardé ${hms(m.savedAt)}`, 'ok'); else setSaved('scène d’origine (pas encore sauvegardée)');
      if (!state.objects.has(state.selId)) select(null);
      renderList(); requestRender();
      break;
    case 'admin:models': state.models = m.models; renderModels(); if (selected()?.kind === 'model') buildInspector(); break;
    case 'objAdd':
      state.objects.set(m.obj.id, m.obj); renderList(); requestRender();
      if (state.selectNext) { state.selectNext = false; select(m.obj.id); }
      break;
    case 'objUpdate': applyEcho(m.obj); break;
    case 'objRemove':
      state.objects.delete(m.id); if (state.selId === m.id) select(null);
      renderList(); requestRender();
      break;
    case 'objectsReset':
      state.objects = new Map(m.objects.map((o) => [o.id, o])); select(null);
      renderList(); requestRender();
      break;
    case 'admin:saved': setSaved(`✓ Sauvegardé ${hms(m.at)}`, 'ok'); break;
    case 'admin:error': toast(m.msg, 'err', 7000); break;
    case 'state':
      state.players = m.users;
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
  deepMerge(o, patch);
  queuePatch(o.id, patch);
  renderList(); requestRender();
  if (parts[0] !== 'p') preview.set(o);
}

/* ---------------------------------------------------------------------- liste */
const matColor = (o) => (o.material.type === 'shader' ? o.material.shader.colorA : o.material.type === 'original' ? '#9aa7c2' : o.material.color);
const FILTERS = [['all', 'Tous'], ['static', 'Statiques'], ['animated', 'Animés'], ['model', 'Modèles']];

function visibleObjects() {
  const q = state.search.trim().toLowerCase();
  return [...state.objects.values()].filter((o) =>
    (state.filter === 'all' || (state.filter === 'model' ? o.kind === 'model' : o.category === state.filter))
    && (!q || `${o.label} ${o.id} ${o.shape}`.toLowerCase().includes(q)));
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
      ${o.kind === 'model' ? '<span class="badge model">glb</span>' : `<span class="badge">${esc(SHAPE_LABELS[o.shape] ?? o.shape)}</span>`}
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
const objRadius = (o) => Math.max(7, Math.min(70, o.s * (o.kind === 'model' ? 2 : 1.7) * view.k));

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
  const step = k >= 60 ? 0.5 : k >= 18 ? 1 : k >= 8 ? 5 : 10;
  g.lineWidth = 1;
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const [sx] = toScreen(x, 0); g.strokeStyle = Math.abs(x) < 1e-6 ? '#2d3a60' : Math.round(x / step) % 5 === 0 ? '#1b2540' : '#131b30'; g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, H); g.stroke(); }
  for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) { const [, sy] = toScreen(0, z); g.strokeStyle = Math.abs(z) < 1e-6 ? '#2d3a60' : Math.round(z / step) % 5 === 0 ? '#1b2540' : '#131b30'; g.beginPath(); g.moveTo(0, sy); g.lineTo(W, sy); g.stroke(); }
  // zone navigable
  const [cx, cy] = toScreen(0, 0);
  g.strokeStyle = '#3552c9'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, FLOOR_HALF * k, 0, 7); g.stroke();
  g.fillStyle = '#51608a'; g.font = '11px system-ui'; g.fillText('zone navigable (18 m)', cx - 50, cy - FLOOR_HALF * k - 6);

  const byId = new Map(state.players.map((u) => [u.id, u]));
  // trajectoires d'orbite
  for (const o of state.objects.values()) {
    if (o.category === 'animated' && o.anim.orbit.on && o.anim.orbit.radius > 0) {
      const [sx, sy] = toScreen(o.p[0], o.p[2]);
      g.setLineDash([4, 5]); g.strokeStyle = '#7a63d6aa'; g.lineWidth = 1.5; g.beginPath(); g.arc(sx, sy, o.anim.orbit.radius * k, 0, 7); g.stroke(); g.setLineDash([]);
    }
  }
  // objets
  for (const o of state.objects.values()) {
    const [sx, sy] = toScreen(o.p[0], o.p[2]);
    if (sx < -80 || sy < -80 || sx > W + 80 || sy > H + 80) continue;
    const r = objRadius(o);
    drawShape(g, o.kind === 'model' ? 'box' : o.shape, sx, sy, r);
    g.fillStyle = matColor(o) + (o.material.opacity < 1 ? '99' : 'e6'); g.fill();
    g.strokeStyle = '#0b0e16'; g.lineWidth = 1.5; g.stroke();
    if (o.kind === 'model') { g.fillStyle = '#0b0e16'; g.font = `bold ${Math.max(8, r * 0.7)}px system-ui`; g.textAlign = 'center'; g.fillText('glb', sx, sy + r * 0.25); g.textAlign = 'left'; }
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
  for (const o of state.objects.values()) {
    const [x, y] = toScreen(o.p[0], o.p[2]);
    const d = Math.hypot(x - sx, y - sy), r = objRadius(o) + 4;
    if (d <= r && d < bd) { best = o; bd = d; }
  }
  return best;
}

function bindMap() {
  const pos = (e) => { const r = map.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  map.addEventListener('pointerdown', (e) => {
    map.setPointerCapture(e.pointerId);
    const [sx, sy] = pos(e);
    const hit = e.button === 0 ? hitTest(sx, sy) : null;
    if (hit) {
      select(hit.id);
      const [wx, wz] = toWorld(sx, sy);
      drag = { id: hit.id, ox: hit.p[0] - wx, oz: hit.p[2] - wz };
    } else {
      pan = { x: sx, y: sy, cx: view.cx, cz: view.cz, moved: false };
    }
  });
  map.addEventListener('pointermove', (e) => {
    const [sx, sy] = pos(e);
    if (drag) {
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
  const end = () => { if (drag) { flush(); drag = null; } if (pan && !pan.moved) select(null); pan = null; };
  map.addEventListener('pointerup', end);
  map.addEventListener('pointercancel', end);
  map.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [sx, sy] = pos(e); const [wx, wz] = toWorld(sx, sy);
    view.k = Math.max(5, Math.min(140, view.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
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

function fitView() { view.cx = 0; view.cz = 0; view.k = Math.max(8, Math.min(map.clientWidth, map.clientHeight) / 42); requestRender(); }

/* ------------------------------------------------------------- actions sur la scène */
function addPrimitive(shape, p) {
  if (state.objects.size >= state.maxObjects) return toast(`Limite de ${state.maxObjects} objets atteinte`, 'err');
  state.selectNext = true;
  send({ t: 'a:add', obj: { kind: 'primitive', shape, p: p ?? [snap(view.cx), 1.2, snap(view.cz)], s: 0.3, category: 'static' } });
}
function addModelObject(model, p) {
  state.selectNext = true;
  send({ t: 'a:add', obj: { kind: 'model', model: model.id, label: model.name.replace(/\.glb$/i, ''), p: p ?? [snap(view.cx), 1.2, snap(view.cz)], s: 0.5, category: 'static', material: { type: 'original' } } });
}
const removeSelected = () => { const o = selected(); if (o) send({ t: 'a:remove', id: o.id }); };
const duplicateSelected = () => { const o = selected(); if (o) { state.selectNext = true; send({ t: 'a:duplicate', id: o.id }); } };

async function importGlb(file, at) {
  if (!/\.glb$/i.test(file.name)) return toast(`« ${file.name} » : seuls les fichiers .glb sont acceptés (exportez votre modèle en glTF binaire)`, 'err');
  toast(`Import de ${file.name}…`);
  let res, j;
  try {
    res = await api('/api/admin/models', { method: 'POST', body: file, headers: { 'x-filename': encodeURIComponent(file.name), 'content-type': 'application/octet-stream' } });
    j = await res.json();
  } catch (e) { return toast(`Import impossible : ${e.message}`, 'err'); }
  if (!res.ok || !j.ok) return toast(`Import refusé : ${j.error || res.status}`, 'err', 8000);
  toast(`${j.model.name} importé`, 'ok');
  addModelObject(j.model, at);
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
  box.replaceChildren(...parts);
  syncInspector();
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
    row('Échelle', ...rangeCtl('s', { min: LIMITS.scale[0], max: 3, step: 0.01 })),
    h('div', { class: 'msg info', text: o.kind === 'model' ? 'Taille = 2 × échelle mètres (plus grande dimension du modèle).' : 'Rayon ≈ échelle × 1 m.' }),
    h('div', { class: 'quick' },
      h('button', { text: 'Dupliquer (Ctrl+D)', onclick: duplicateSelected }),
      h('button', { text: 'Supprimer (Suppr)', className: 'danger', onclick: removeSelected })),
  ];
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
    this.camera = new THREE.PerspectiveCamera(38, 2, 0.05, 100);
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
    if (!this.def || this.def.id !== def.id) this.dist = Math.max(1.4, def.s * (def.kind === 'model' ? 5 : 4.2));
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
  $('#new-shape').innerHTML = SHAPES.map((s) => `<option value="${s}">${SHAPE_LABELS[s]}</option>`).join('');
  $('#btn-add').onclick = () => addPrimitive($('#new-shape').value);
  $('#btn-glb').onclick = () => $('#file-glb').click();
  $('#file-glb').onchange = async (e) => { for (const f of e.target.files) await importGlb(f); e.target.value = ''; };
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
  $('#btn-zoom-in').onclick = () => { view.k = Math.min(140, view.k * 1.3); requestRender(); };
  $('#btn-zoom-out').onclick = () => { view.k = Math.max(5, view.k / 1.3); requestRender(); };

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
    if (e.key === 'Delete' || e.key === 'Backspace') { if (o) { e.preventDefault(); removeSelected(); } }
    else if (e.key === 'Escape') select(null);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); }
    else if (o && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const s = e.shiftKey ? 1 : 0.25;
      const p = [...o.p]; if (e.key === 'ArrowLeft') p[0] -= s; if (e.key === 'ArrowRight') p[0] += s; if (e.key === 'ArrowUp') p[2] -= s; if (e.key === 'ArrowDown') p[2] += s;
      o.p = p.map((v, i) => (i === 1 ? v : clampXZ(Math.round(v * 100) / 100))); queuePatch(o.id, { p: o.p }); syncInspector(); requestRender();
    }
  });
  new ResizeObserver(resizeMap).observe($('#mapwrap'));
  bindMap();
}

preview = new Preview($('#preview'));
bindUi();
renderFilters(); setConn(); resizeMap(); fitView(); buildInspector();
(function frame() { if (needsRender) draw(); requestAnimationFrame(frame); })();
connect();
window.__admin = { state, send, preview, select, view };
