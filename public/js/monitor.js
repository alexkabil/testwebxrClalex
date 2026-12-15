// Interface de monitoring : état en direct, plan, journal filtrable.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const hhmmss = (ts) => new Date(ts).toLocaleTimeString('fr-FR', { hour12: false }) + '.' + String(ts % 1000).padStart(3, '0');
const dur = (ms) => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};

let state = null;
const logs = [];
let paused = false;
let logsDirty = true;
const cats = new Set();
const seenUsers = new Map(); // uid -> {name,color}

/* ------------------------------------------------------------- WebSocket */
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=monitor`);
  ws.onopen = () => { $('ws').textContent = 'en direct'; $('ws').className = 'ok'; };
  ws.onclose = () => { $('ws').textContent = 'déconnecté — nouvelle tentative…'; $('ws').className = 'err'; setTimeout(connect, 1500); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'state') { state = m; renderState(); }
    else if (m.t === 'logs') { logs.length = 0; m.list.forEach(addLog); }
    else if (m.t === 'log') addLog(m.e);
  };
}
connect();

function addLog(e) {
  logs.push(e);
  if (logs.length > 1500) logs.shift();
  if (e.uid) seenUsers.set(e.uid, { name: e.name, color: e.color });
  if (!cats.has(e.cat)) {
    cats.add(e.cat);
    const o = document.createElement('option'); o.textContent = e.cat; $('f-cat').appendChild(o);
  }
  logsDirty = true;
}

/* ----------------------------------------------------------------- état */
function sw(color) { return `<span class="sw" style="background:${esc(color)};color:${esc(color)}"></span>`; }

/** Classes d’appareil (lot A) : le vocabulaire est celui de public/js/system.js ; « unknown » = non déclaré (client ancien), « agent » = un agent n’a pas d’appareil. */
const KIND_FR = { computer: 'ordinateur', smartphone: 'smartphone', tablet: 'tablette', 'xr-headset': 'casque XR', other: 'autre', unknown: 'non déclaré', agent: 'agent' };
const MODE_FR = { desktop: 'page 2D', vr: 'VR', ar: 'AR' };

function renderState() {
  const s = state;
  $('s-up').textContent = dur(s.uptime);
  $('s-dom').textContent = s.domain ? s.domain.name || s.domain.id : 'aucun';   // lot 1 : le domaine change à chaud ; absent = monde d'origine
  $('s-dom').title = s.domain ? `${s.domain.id} · ${s.domain.classes} classes` : 'Monde d’origine (aucun domaine de modèle)';
  $('s-cl').textContent = s.users.length;
  $('s-mps').textContent = `${s.stats.inPerSec} · ${s.stats.outPerSec}`;
  $('s-err').textContent = s.stats.errors;
  $('s-err').className = s.stats.errors ? 'err' : 'ok';
  $('s-warn').textContent = s.stats.warns;
  $('s-drop').textContent = s.stats.droppedLogs;
  for (const u of s.users) seenUsers.set(u.id, { name: u.name, color: u.color });

  // utilisateurs : on ne reconstruit le filtre que s'il change
  const sel = $('f-user');
  const have = new Set([...sel.options].map((o) => o.value));
  for (const [id, u] of seenUsers) if (!have.has(id)) { const o = document.createElement('option'); o.value = id; o.textContent = u.name; sel.appendChild(o); }

  $('clients').innerHTML = s.users.length ? `<table><thead><tr><th>Joueur</th><th>Mode</th><th title="Classe d’appareil DÉCLARÉE par le client (estimation, non vérifiée)">Appareil</th><th>IP</th><th>RTT</th><th>FPS</th><th>Msgs</th><th>Err.</th><th>Sélection</th></tr></thead><tbody>${
    s.users.map((u) => {
      const rttCls = u.rtt == null ? '' : u.rtt > 120 ? 'err' : u.rtt > 50 ? 'warn' : 'ok';
      const fpsCls = u.fps == null ? '' : u.fps < 30 ? 'err' : u.fps < 55 ? 'warn' : 'ok';
      return `<tr><td>${sw(u.color)}<b>${esc(u.name)}</b>${u.agent ? ' <span class="kind agent">agent</span>' : ''}${u.test ? ` <span class="kind" style="color:#fbbf24;border-color:#fbbf24" title="session de test : rôle(s) ${esc(u.test.roles.join(', '))}${u.test.kind ? ` ; appareil FORCÉ : ${esc(KIND_FR[u.test.kind] ?? u.test.kind)} / ${esc(u.test.mode)}` : ''}">TEST${u.test.kind ? ' · appareil forcé' : ''}</span>` : ''}<br><small style="color:var(--dim)">${esc(u.id)} · ${dur(s.ts - u.connectedAt)}</small></td>
        <td>${u.agent ? 'AGENT' : esc(u.mode.toUpperCase())}</td><td title="${u.system ? (u.system.simulated ? `SIMULÉ par la classe d’agent (modèle) : ${esc(u.system.caps.join(' '))}` : u.test?.kind ? `FORCÉ par le billet de test (pas déclaré par le client) : ${esc(u.system.caps.join(' '))}` : `déclaré par le client : ${esc(u.system.caps.join(' '))}`) : 'non déclaré'}">${u.system ? esc(KIND_FR[u.system.kind] ?? u.system.kind) + (u.system.simulated ? ' <small>(simulé)</small>' : u.test?.kind ? ' <small>(forcé)</small>' : '') : '–'}</td><td title="${esc(u.ua)}">${esc(u.ip)}</td>
        <td class="${rttCls}">${u.rtt ?? '–'} ms</td><td class="${fpsCls}">${u.fps ?? '–'}</td>
        <td>${u.msgIn}↓ ${u.msgOut}↑</td><td class="${u.errors ? 'err' : ''}">${u.errors}</td>
        <td>${u.sel.map((id) => esc(s.objects.find((o) => o.id === id)?.label ?? id)).join(', ') || '–'}</td></tr>`;
    }).join('')}</tbody></table>` : '<div class="empty">Aucun client connecté</div>';

  renderObjectChips();
  renderRec(s.recording);
  renderActivity(s.activity);
  renderAgents(s.agents);
  drawMap();
}

/* ----------------------------------------------------------------- agents (phase 4) */
let agentsHtml = '';
const ASTATE = { idle: 'au repos', moving: 'se déplace', working: 'agit', blocked: 'bloqué', paused: 'en pause' };
/** Les agents vivants : `agents` est absent de l'état tant qu'il n'y en a pas (la section reste cachée, comme avant). */
function renderAgents(a) {
  const box = $('agents');
  if (!a) { box.hidden = true; return; }
  box.hidden = false;
  $('agents-badge').textContent = a.agents.length;
  const html = `<table><thead><tr><th>Agent</th><th>Classe · mode</th><th>État</th><th>Étape</th><th>Machine</th><th class="num">Position</th><th class="num">Perçus</th><th class="num">Décisions · actions · refus</th><th class="num">Graine</th></tr></thead><tbody>${
    a.agents.map((g) => `<tr><td><b>${esc(g.name)}</b> <span class="kind agent">agent</span><br><small style="color:var(--dim)">${esc(g.id)}${g.role ? ` · rôle ${esc(g.role)}` : ''}</small></td>
      <td>${esc(g.class)}<br><small style="color:var(--dim)">${esc(g.mode)}</small></td><td class="${g.state === 'blocked' ? 'st-bad' : g.state === 'paused' ? 'st-wait' : ''}">${ASTATE[g.state] ?? esc(g.state)}</td>
      <td>${g.step ? esc(g.step) : '–'}</td><td>${g.machine ? esc(g.machine) : '–'}</td><td class="num">${g.pos[0]} ; ${g.pos[1]}</td><td class="num">${g.perceived}</td>
      <td class="num">${g.stats.decisions} · ${g.stats.acts} · ${g.stats.denied}</td><td class="num">${g.seed}</td></tr>`).join('')}</tbody></table>
    <div class="recinfo">Ticks : ${a.stats.ticks} · décisions : ${a.stats.decisions} (reportées par le budget : ${a.stats.skipped}) · durée max d’un tick : ${a.stats.maxTickMs} ms · messages reçus : ${a.stats.messages}</div>`;
  if (html !== agentsHtml) { agentsHtml = html; $('agents-list').innerHTML = html; }
}

/* ------------------------------------------------------------- procédures (phase 3) */
const PSTATUS = { success: 'réussie', stopped: 'arrêtée', abandoned: 'abandonnée', timeout: 'délai écoulé', interrupted: 'interrompue', 'domain-changed': 'interrompue (domaine changé)' };
const kindBadge = (a) => `<span class="kind${a.kind === 'agent' ? ' agent' : ''}">${a.kind === 'agent' ? 'agent' : 'humain'}</span>`;
let procHtml = '', procMsg = '';
const procApi = (method, p, body) => fetch(p, { method, headers: { 'x-requested-with': 'xr-monitor', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });

/** Vue d'ensemble des procédures : n'existe que si le domaine en déclare (`activity` absent sinon : la section reste cachée). */
function renderActivity(a) {
  const box = $('proc');
  if (!a) { box.hidden = true; return; }
  box.hidden = false;
  $('proc-badge').textContent = `${a.runs.length} en cours`;
  const list = `<table><thead><tr><th>Procédure</th><th>Mode</th><th class="num">Étapes</th><th class="num">En cours</th><th></th></tr></thead><tbody>${
    a.procedures.map((p) => `<tr><td><b>${esc(p.id)}</b>${p.autoStart ? ' <span class="kind">auto</span>' : ''}<br><small style="color:var(--dim)">${esc(p.description)}</small></td>
      <td>${p.mode === 'shared' ? 'partagée' : 'individuelle'}${p.timeLimitSec ? `<br><small style="color:var(--dim)">limite ${p.timeLimitSec} s</small>` : ''}</td><td class="num">${p.steps}</td><td class="num">${p.running}</td>
      <td style="white-space:nowrap"><button class="primary" data-pstart="${esc(p.id)}" title="${p.mode === 'shared' ? 'Démarre une exécution collective' : 'Démarre une exécution pour chaque participant connecté'}">▶ Démarrer</button> <button class="danger" data-pstop="${esc(p.id)}" ${p.running ? '' : 'disabled'}>■ Arrêter</button></td></tr>`).join('')}</tbody></table>`;
  const runs = a.runs.length ? `<table><thead><tr><th>Exécution</th><th>Acteur(s)</th><th>Étape active</th><th>État</th><th class="num">Avancement</th><th class="num">Détours</th><th class="num">Depuis</th></tr></thead><tbody>${
    a.runs.map((r) => {
      const act = r.active[0];
      const state = !act ? '–' : act.blocked ? `<span class="st-bad">bloquée : ${esc(act.missing.join(' ; '))}</span>` : act.ready ? '<span class="st-ok">faisable</span>' : `<span class="st-wait">en attente : ${esc(act.missing.join(' ; '))}</span>`;
      return `<tr><td>${esc(r.id)}<br><small style="color:var(--dim)">${esc(r.procedure)}</small></td>
        <td>${r.actors.map((x) => `${esc(x.name)}${kindBadge(x)}`).join('<br>')}</td>
        <td>${r.active.map((x) => `<b>${esc(x.step)}</b> <small style="color:var(--dim)">${esc(x.role)}</small>`).join('<br>') || '–'}</td><td>${state}</td>
        <td class="num">${r.steps}/${r.total}</td><td class="num">${r.detours}${r.attempts ? ` · ${r.attempts} essai(s) raté(s)` : ''}</td><td class="num" data-since="${r.startedAt}"></td></tr>`;
    }).join('')}</tbody></table>` : '<div class="empty">Aucune exécution en cours</div>';
  const recent = a.recent.length ? `<div class="recinfo" style="padding-top:8px">Dernières exécutions : ${a.recent.map((r) => `<span title="${esc(r.id)}">${esc(r.procedure)} · ${r.actors.map((x) => esc(x.name)).join(', ')} · <span class="${r.status === 'success' ? 'st-ok' : 'st-wait'}">${PSTATUS[r.status] ?? r.status}</span> ${(r.durationMs / 1000).toFixed(1)} s</span>`).join(' — ')}</div>` : '';
  const html = `${list}${runs}${recent}`;
  if (html !== procHtml) { procHtml = html; $('proc-list').innerHTML = html; }
  updateSince();
}
function updateSince() { for (const el of document.querySelectorAll('[data-since]')) el.textContent = dur(Date.now() - Number(el.dataset.since)); }
setInterval(updateSince, 1000);
$('proc').addEventListener('click', async (e) => {
  const go = e.target.closest('[data-pstart]'), stop = e.target.closest('[data-pstop]');
  if (!go && !stop) return;
  const r = await procApi('POST', `/api/proc/${go ? 'start' : 'stop'}`, { procedure: (go ?? stop).dataset[go ? 'pstart' : 'pstop'] }).then((x) => x.json()).catch((err) => ({ ok: false, error: err.message }));
  procMsg = r.ok ? '' : `Impossible : ${r.reason ?? r.error ?? 'refusé'}${r.missing?.length ? ` (${r.missing.join(' ; ')})` : ''}${r.skipped?.length ? ` — ${r.skipped.map((s) => `${s.actor} : ${s.reason}`).join(', ')}` : ''}`;
  $('proc-info').textContent = procMsg;
  if (r.ok && go && r.skipped?.length) $('proc-info').textContent = `${r.runs.length} exécution(s) démarrée(s) ; ignoré : ${r.skipped.map((s) => `${s.actor} (${s.reason})`).join(', ')}`;
});

function renderObjectChips() {
  const s = state;
  const byId = new Map(s.users.map((u) => [u.id, u]));
  const shown = s.objects.filter(visibleObject);
  const taken = shown.filter((o) => o.sel);
  $('objects').innerHTML = `<div style="padding:10px 14px" class="chips">${
    shown.map((o) => {
      const u = o.sel && byId.get(o.sel);
      const c = u ? u.color : '#3a4566';
      return `<span class="chip" style="border-color:${esc(c)};${u ? `color:${esc(c)}` : 'color:var(--dim)'}" title="${esc(o.id)}">${esc(o.label)}${u ? ` · ${esc(u.name)}` : ''}</span>`;
    }).join('')}</div><div style="padding:0 14px 10px;color:var(--dim);font-size:12px">${taken.length}/${shown.length} sélectionnés${shown.length < s.objects.length ? ` · ${s.objects.length - shown.length} décor masqué(s)` : ''}</div>`;
}

/* ------------------------------------------------------------------ plan */
const fwd = (q) => [-2 * (q[3] * q[5] + q[6] * q[4]), -(1 - 2 * (q[3] * q[3] + q[4] * q[4]))]; // (x, z) de l'axe -Z

/* Objets non sélectionnables (décor : ville, sol…) : masqués par défaut sur le plan. Un grand modèle y couvrirait tous les autres
   objets ; le plan ne dessine d'ailleurs JAMAIS un modèle en aplat, seulement en contour pointillé quand on choisit de l'afficher. */
let showDecor = (() => { try { return localStorage.getItem('xr-monitor-decor') === '1'; } catch { return false; } })();
$('show-decor').checked = showDecor;
$('show-decor').addEventListener('change', (e) => {
  showDecor = e.target.checked;
  try { localStorage.setItem('xr-monitor-decor', showDecor ? '1' : '0'); } catch { /* ignoré */ }
  if (state?.objects) { drawMap(); renderObjectChips(); }
});
const visibleObject = (o) => showDecor || o.selectable !== false;

function drawMap() {
  const cv = $('map'), g = cv.getContext('2d'), W = cv.width, FL = state.settings?.floorRadius ?? 18, R = Math.max(20, FL * 1.12);
  const px = (x) => W / 2 + (x / R) * (W / 2 - 14), pz = (z) => W / 2 + (z / R) * (W / 2 - 14);
  const k = (W / 2 - 14) / R;
  g.clearRect(0, 0, W, W);
  g.strokeStyle = '#1c2540'; g.lineWidth = 1;
  const ring = FL > 60 ? 50 : 5;
  for (let r = ring; r <= R; r += ring) { g.beginPath(); g.arc(W / 2, W / 2, r * k, 0, 7); g.stroke(); }
  g.beginPath(); g.moveTo(14, W / 2); g.lineTo(W - 14, W / 2); g.moveTo(W / 2, 14); g.lineTo(W / 2, W - 14); g.stroke();
  g.strokeStyle = '#3552c9'; g.lineWidth = 2; g.beginPath(); g.arc(W / 2, W / 2, FL * k, 0, 7); g.stroke();
  g.fillStyle = '#51608a'; g.font = '16px system-ui'; g.fillText(`${ring} m`, W / 2 + ring * k + 4, W / 2 - 4);

  const byId = new Map(state.users.map((u) => [u.id, u]));
  for (const o of state.objects) {
    if (o.selectable === false) {                           // décor : dessiné (sous les autres) seulement si demandé
      if (!showDecor) continue;
      const x = px(o.p[0]), z = pz(o.p[2]), r = Math.max(5, o.s * (o.kind === 'model' ? 1.05 : 1.7) * k);
      g.setLineDash([8, 6]); g.strokeStyle = '#8fa0c8aa'; g.lineWidth = 1.5;
      g.strokeRect(x - r, z - r, r * 2, r * 2); g.setLineDash([]);
      g.fillStyle = '#8fa0c8'; g.font = '14px system-ui'; g.fillText(`${o.label} (décor)`, x - r + 4, z - r + 16);
    }
  }
  for (const o of state.objects) {
    if (o.selectable === false) continue;
    const u = o.sel && byId.get(o.sel), x = px(o.p[0]), z = pz(o.p[2]), r = 3 + o.s * 9;
    g.fillStyle = u ? u.color : '#8892ad';
    g.fillRect(x - r, z - r, r * 2, r * 2);
    if (u) { g.strokeStyle = u.color; g.lineWidth = 2.5; g.beginPath(); g.arc(x, z, r + 6, 0, 7); g.stroke(); }
  }
  for (const u of state.users) {
    if (!u.head) continue;
    const x = px(u.head[0]), z = pz(u.head[2]);
    for (const h of u.hands) {
      const [fx, fz] = fwd([0, 0, 0, h[3], h[4], h[5], h[6]]);
      const hx = px(h[0]), hz = pz(h[2]);
      g.strokeStyle = u.color; g.globalAlpha = 0.55; g.lineWidth = 2;
      g.beginPath(); g.moveTo(hx, hz); g.lineTo(hx + fx * h[7] * k, hz + fz * h[7] * k); g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = u.color; g.beginPath(); g.arc(hx, hz, 4, 0, 7); g.fill();
    }
    const [fx, fz] = fwd([0, 0, 0, u.head[3], u.head[4], u.head[5], u.head[6]]);
    const a = Math.atan2(fz, fx);
    g.save(); g.translate(x, z); g.rotate(a);
    g.fillStyle = u.color; g.shadowColor = u.color; g.shadowBlur = 14;
    g.beginPath(); g.moveTo(15, 0); g.lineTo(-10, 10); g.lineTo(-6, 0); g.lineTo(-10, -10); g.closePath(); g.fill();
    g.restore();
    if (u.agent) { g.shadowBlur = 0; g.strokeStyle = u.color; g.lineWidth = 2; g.setLineDash([5, 4]); g.beginPath(); g.arc(x, z, 17, 0, 7); g.stroke(); g.setLineDash([]); }   // un agent : cercle en pointillés
    g.shadowBlur = 0; g.fillStyle = '#e8ecf6'; g.font = '600 17px system-ui'; g.fillText(u.agent ? `${u.name} (agent)` : u.name, x + 14, z - 12);
  }
}

/* ---------------------------------------------------------------- journal */
const f = { level: $('f-level'), cat: $('f-cat'), user: $('f-user'), q: $('f-q') };
for (const el of Object.values(f)) el.addEventListener('input', () => { logsDirty = true; });
$('b-pause').addEventListener('click', () => { paused = !paused; $('b-pause').textContent = paused ? 'Reprendre' : 'Pause'; logsDirty = true; });
$('b-dl').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(logs, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `xr-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

function renderLogs() {
  if (!logsDirty || paused) return;
  logsDirty = false;
  const q = f.q.value.toLowerCase();
  const rows = logs.filter((e) =>
    (!f.level.value || e.level === f.level.value) && (!f.cat.value || e.cat === f.cat.value) &&
    (!f.user.value || e.uid === f.user.value) && (!q || `${e.msg} ${e.name} ${e.data || ''}`.toLowerCase().includes(q))).slice(-400);
  const box = $('logs');
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  $('log-body').innerHTML = rows.map((e) =>
    `<tr class="${e.level}"><td>${hhmmss(e.ts)}</td><td><span class="lv ${e.level}">${e.level}</span></td><td>${esc(e.cat)}</td>
     <td>${e.name ? sw(e.color) + esc(e.name) : '<span style="color:var(--dim)">serveur</span>'}</td>
     <td title="${esc(e.data || '')}">${esc(e.msg)}${e.data ? ' <span style="color:var(--dim)">⋯</span>' : ''}</td></tr>`).join('');
  if (stick) box.scrollTop = box.scrollHeight;
}
setInterval(renderLogs, 250);

/* -------------------------------------------------------------- enregistrement */
const recApi = (method, p, body) => fetch(p, { method, headers: { 'x-requested-with': 'xr-monitor', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
const fmtDate = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
let recActive = false, recStatus = { active: false }, recErr = '';

function renderRec(r) {
  r = r ?? { active: false };
  const changed = r.active !== recActive;
  recActive = r.active; recStatus = r;
  $('rec-start').disabled = r.active; $('rec-stop').disabled = !r.active; $('rec-name').disabled = r.active;
  const b = $('rec-badge');
  b.className = `badge${r.active ? ' live' : ''}`;
  b.innerHTML = r.active ? '<span class="rec-dot"></span>REC' : 'inactif';
  updateRecLive();
  if (changed) loadRecordings();
}
function updateRecLive() {
  const el = $('rec-live');
  if (recErr) { el.innerHTML = `<span style="color:var(--err)">${esc(recErr)}</span>`; return; }
  el.textContent = recStatus.active
    ? `« ${recStatus.name} » — ${mmss((Date.now() - recStatus.startedAt) / 1000)} · ${recStatus.events} événements · ${recStatus.users} joueur(s) · ${(recStatus.bytes / 1024).toFixed(0)} Ko`
    : 'Aucun enregistrement en cours. Les joueurs déjà connectés sont inclus au démarrage.';
}
setInterval(updateRecLive, 1000);
setInterval(() => { if (recActive) loadRecordings(); }, 3000);   // la liste suit la session en cours (événements, joueurs)

$('rec-start').onclick = async () => {
  recErr = '';
  const r = await recApi('POST', '/api/rec/start', { name: $('rec-name').value }).then((x) => x.json()).catch((e) => ({ ok: false, error: e.message }));
  if (!r.ok) recErr = r.error || 'démarrage impossible';
  updateRecLive();
};
$('rec-stop').onclick = async () => {
  recErr = '';
  const r = await recApi('POST', '/api/rec/stop').then((x) => x.json()).catch((e) => ({ ok: false, error: e.message }));
  if (!r.ok) recErr = r.error || 'arrêt impossible';
  await loadRecordings();
  if (r.ok) showAnalysis(r.id);                       // l'analyse s'affiche dès l'arrêt
};

async function loadRecordings() {
  const j = await recApi('GET', '/api/rec').then((x) => x.json()).catch(() => null);
  if (!j) return;
  $('rec-list').innerHTML = j.recordings.length ? `<table><thead><tr><th>Session</th><th>Début</th><th>Durée</th><th>Événements</th><th>Joueurs</th><th>Fichiers</th></tr></thead><tbody>${
    j.recordings.map((r) => `<tr><td><b>${esc(r.name)}</b>${r.active ? ' <span class="badge live">en cours</span>' : r.reason === 'interrupted' ? ' <span class="badge" title="arrêt brutal du serveur">interrompu</span>' : ''}</td>
      <td>${fmtDate(r.startedAt)}</td><td>${r.durationSec == null ? '–' : mmss(r.durationSec)}</td><td>${r.events ?? '–'}</td><td>${r.users ?? '–'}</td>
      <td><div class="acts">${r.active ? '' : `<button data-an="${esc(r.id)}">Analyse</button>
        <a href="/api/rec/${esc(r.id)}/analysis" download="${esc(r.id)}-analyse.json" title="Fichier d'analyse (JSON)">analyse.json</a>
        <a href="/api/rec/${esc(r.id)}/analysis.csv" title="Une ligne par joueur">joueurs.csv</a>
        <a href="/api/rec/${esc(r.id)}/selections.csv" title="Une ligne par sélection">sélections.csv</a>${r.procedureRuns ? `
        <a href="/api/rec/${esc(r.id)}/procedures.csv" title="Une ligne par exécution de procédure">procédures.csv</a>
        <a href="/api/rec/${esc(r.id)}/steps.csv" title="Une ligne par étape exécutée">étapes.csv</a>` : ''}
        <a href="/api/rec/${esc(r.id)}/raw" title="Tous les événements (JSON Lines)">brut.jsonl</a>
        <button class="danger" data-del="${esc(r.id)}" title="Supprimer">✕</button>`}</div></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Aucun enregistrement</div>';
}
$('rec-list').onclick = async (e) => {
  const an = e.target.closest('[data-an]'), del = e.target.closest('[data-del]');
  if (an) showAnalysis(an.dataset.an);
  if (del && confirm('Supprimer cet enregistrement et son analyse ?')) {
    await recApi('DELETE', `/api/rec/${del.dataset.del}`);
    $('rec-analysis').innerHTML = '';
    loadRecordings();
  }
};

async function showAnalysis(id) {
  const box = $('rec-analysis');
  box.innerHTML = '<div class="an">Chargement de l’analyse…</div>';
  const res = await recApi('GET', `/api/rec/${id}/analysis`);
  if (!res.ok) { box.innerHTML = `<div class="an" style="color:var(--err)">Analyse indisponible (${res.status})</div>`; return; }
  const a = await res.json();
  const f1 = (v) => (v == null ? '–' : Number(v).toFixed(1)), pct = (v) => `${Math.round(v * 100)} %`;
  box.innerHTML = `<div class="an">
    <b>${esc(a.meta.name)}</b> — ${fmtDate(a.meta.startedAt)} · durée ${mmss(a.meta.durationSec)} · ${a.meta.events} événements · ${a.meta.users} joueur(s)${a.meta.endReason === 'interrupted' ? ' · <span style="color:var(--warn)">session interrompue</span>' : ''}
    <h3>Par joueur</h3>
    <table><thead><tr><th>Joueur</th><th class="num">Présence</th><th class="num">Marche (m)</th><th class="num">Téléport. (m · nb)</th><th class="num">Immobile</th><th class="num">Sélections (objets)</th><th class="num">Tenue : total · moy · max (s)</th><th class="num">Refus</th></tr></thead><tbody>${
      a.users.map((u) => `<tr><td>${sw(u.color)}<b>${esc(u.name)}</b>${u.kind === 'agent' ? ' <span class="kind agent">agent</span>' : ''} <small style="color:var(--dim)">${esc(u.id)}</small></td><td class="num">${mmss(u.connectedSec)}</td>
        <td class="num">${f1(u.distance.walkedM)}</td><td class="num">${f1(u.distance.teleportM)} · ${u.distance.teleports}</td>
        <td class="num">${f1(u.idle.idleSec)} s (${pct(u.idle.idleRatio)})<br><small style="color:var(--dim)">${u.idle.periods} période(s), max ${f1(u.idle.longestSec)} s</small></td>
        <td class="num">${u.selection.count} (${u.selection.distinctObjects})</td>
        <td class="num">${f1(u.selection.totalHoldSec)} · ${f1(u.selection.avgHoldSec)} · ${f1(u.selection.maxHoldSec)}</td><td class="num">${u.selection.denied}</td></tr>`).join('')}</tbody></table>
    <h3>Objets sélectionnés (tous joueurs)</h3>
    ${a.objects.length ? `<table><thead><tr><th>Objet</th><th class="num">Sélections</th><th class="num">Joueurs</th><th class="num">Temps total (s)</th><th class="num">Moyenne (s)</th></tr></thead><tbody>${
      a.objects.map((o) => `<tr><td>${esc(o.label)} <small style="color:var(--dim)">${esc(o.id)}</small></td><td class="num">${o.count}</td><td class="num">${o.users}</td><td class="num">${f1(o.totalSec)}</td><td class="num">${f1(o.avgSec)}</td></tr>`).join('')}</tbody></table>` : '<div class="hint">Aucun objet sélectionné pendant cette session.</div>'}
    <h3>Détail des sélections</h3>
    ${a.users.some((u) => u.selection.sessions.length) ? `<table><thead><tr><th>Joueur</th><th>Objet</th><th>Début</th><th class="num">Durée (s)</th><th>Fin</th></tr></thead><tbody>${
      a.users.flatMap((u) => u.selection.sessions.map((s) => ({ u, s }))).sort((x, y) => x.s.startTs - y.s.startTs).map(({ u, s }) =>
        `<tr><td>${esc(u.name)}</td><td>${esc(s.label)}</td><td>${hhmmss(s.startTs)}</td><td class="num">${f1(s.sec)}</td><td>${{ deselect: 'désélection', leave: 'départ du joueur', end: 'fin de l’enregistrement' }[s.closedBy] ?? s.closedBy}</td></tr>`).join('')}</tbody></table>` : '<div class="hint">Aucune sélection.</div>'}
    ${procAnalysisHtml(a, f1, pct)}
    ${agentAnalysisHtml(a, f1)}
    ${deviceAnalysisHtml(a, f1, pct)}
    ${procDeviceHtml(a, f1, pct)}
    <div class="hint">La marche est mesurée par pas d’une seconde (précision ≈ ±1 m sur une session courte) ; les téléportations sont comptées à part. « Immobile » : moins de 15 cm par seconde pendant au moins 2 s ; tourner la tête ne compte pas comme un mouvement.</div>
  </div>`;
}

/** Par classe d’appareil et par mode (lot A) : vide si l’enregistrement ne contient aucune information d’appareil (l’affichage d’avant ne change pas). */
function deviceAnalysisHtml(a, f1, pct) {
  const B = a.byDevice;
  if (!B) return '';
  const D = (s) => (s?.n ? `${f1(s.mean)} (${f1(s.min)}–${f1(s.max)})` : '–');
  const hasProc = B.byKind.some((k) => k.procedures);
  const row = (label, m, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${m.users}</td><td class="num">${mmss(m.connectedSec)}</td><td class="num">${f1(m.walkedM)}</td><td class="num">${m.teleports}</td><td class="num">${f1(m.idleSec)} s (${pct(m.idleRatio)})</td><td class="num">${m.selections}</td><td class="num">${m.denied}</td><td class="num">${m.params}</td>${
    hasProc ? `<td class="num">${m.procedures ? `${m.procedures.success}/${m.procedures.runs}` : '–'}</td><td class="num">${m.procedures ? D(m.procedures.durationSec) : '–'}</td><td class="num">${m.procedures?.detoursPerRun ?? '–'}</td>` : ''}</tr>`;
  return `<h3>Par appareil et par mode</h3>
    <table><thead><tr><th>Appareil · mode</th><th class="num">Joueurs</th><th class="num">Présence</th><th class="num">Marche (m)</th><th class="num">Téléport.</th><th class="num">Immobile</th><th class="num">Sélections</th><th class="num">Refus</th><th class="num">Réglages</th>${
      hasProc ? '<th class="num">Procédures réussies</th><th class="num">Durée d’une réussite (moy. min–max, s)</th><th class="num">Détours par exécution</th>' : ''}</tr></thead><tbody>${
      [...B.byKind.map((k) => [k, '']), ...(B.simulated ?? []).map((k) => [k, ' (simulé)'])].flatMap(([k, tag]) => [row(`<b>${esc(KIND_FR[k.kind] ?? k.kind)}${tag}</b>${k.forcedUsers ? ` <small>(dont ${k.forcedUsers} forcé${k.forcedUsers > 1 ? 's' : ''})</small>` : ''}`, k, 'sum'), ...k.modes.map((m) => row(`<span style="margin-left:14px;color:var(--dim)">${esc(MODE_FR[m.mode] ?? m.mode)}</span>`, m))]).join('')}</tbody></table>
    ${B.forced ? `<div class="hint" style="color:#fbbf24">${B.forced.users} session${B.forced.users > 1 ? 's' : ''} de test avec un appareil <b>FORCÉ</b> (billet « jouer en tant que ») : imposé, pas déclaré par le client ; excluez-les de l’analyse pour ne garder que les participants.</div>` : ''}
    ${B.simulated ? '<div class="hint">Lignes « (simulé) » : des <b>agents</b> qui simulent un appareil (AgentClass.simulates) — des participants simulés, pas des personnes ; jamais mélangés aux humains de la même classe.</div>' : ''}
    <div class="hint">Appareil <b>déclaré</b> par le navigateur du joueur (estimation d’après l’agent utilisateur, l’écran tactile et WebXR : le serveur ne peut pas le vérifier ; aucun modèle de casque n’est enregistré). Chaque joueur est découpé en périodes (appareil, mode) ; une exécution de procédure compte pour la période où elle commence.</div>`;
}

/** Lot D : chaque procédure comparée par classe d’appareil et par mode (durée, réussite, abandon, détours) ; vide sans information d’appareil ou sans procédure. */
function procDeviceHtml(a, f1, pct) {
  const ps = (a.procedures?.procedures ?? []).filter((p) => p.byDevice?.byKind?.length);
  if (!ps.length) return '';
  const D = (s) => (s?.n ? `${f1(s.mean)} (${f1(s.min)}–${f1(s.max)})` : '–');
  const hasOff = ps.some((p) => p.byDevice.byKind.some((k) => k.offDevice !== undefined));
  const row = (label, m, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${m.runs}</td><td class="num">${m.success}</td><td class="num">${m.outcomes.abandoned}</td><td class="num">${m.outcomes.timeout + m.outcomes.stopped + m.outcomes.interrupted}</td><td class="num">${D(m.durationSec)}</td><td class="num">${m.detoursPerRun ?? '–'}</td>${hasOff ? `<td class="num">${m.offDevice ?? '–'}</td>` : ''}</tr>`;
  return `<h3>Procédures par appareil et par mode</h3>
    <table><thead><tr><th>Procédure · appareil · mode</th><th class="num">Exécutions</th><th class="num">Réussites</th><th class="num">Abandons</th><th class="num">Autres issues</th><th class="num">Durée d’une réussite (moy. min–max, s)</th><th class="num">Détours par exécution</th>${hasOff ? '<th class="num">Étapes faites depuis un appareil qui ne convenait pas</th>' : ''}</tr></thead><tbody>${
      ps.flatMap((p) => p.byDevice.byKind.flatMap((k) => [row(`<b>${esc(p.id)}</b> · ${esc(KIND_FR[k.kind] ?? k.kind)}${k.simulated ? ' (simulé)' : ''}`, k, 'sum'), ...k.modes.map((m) => row(`<span style="margin-left:14px;color:var(--dim)">${esc(MODE_FR[m.mode] ?? m.mode)}</span>`, m))])).join('')}</tbody></table>
    <div class="hint">Même tâche, comparée entre appareils. Un appareil « simulé » est celui d’un agent (participant simulé, pas une personne) ; une exécution compte pour l’appareil de son acteur quand elle commence.</div>`;
}

/** Humains et agents comparés (phase 4) : vide sans agent. */
function agentAnalysisHtml(a, f1) {
  const A = a.agents;
  if (!A) return '';
  const D = (s) => (s?.n ? `${f1(s.mean)} (${f1(s.min)}–${f1(s.max)})` : '–');
  const kinds = Object.entries(A.byKind);
  return `<h3>Humains et agents</h3>
    <table><thead><tr><th>Genre</th><th class="num">Participants</th><th class="num">Marche (m)</th><th class="num">Téléportations</th><th class="num">Sélections</th><th class="num">Refus</th><th class="num">Immobile (s)</th></tr></thead><tbody>${
      kinds.map(([k, v]) => `<tr><td>${k === 'agent' ? 'agents' : 'humains'}</td><td class="num">${v.users}</td><td class="num">${f1(v.walkedM)}</td><td class="num">${v.teleports}</td><td class="num">${v.selections}</td><td class="num">${v.denied}</td><td class="num">${f1(v.idleSec)}</td></tr>`).join('')}</tbody></table>
    ${A.comparison.length ? `<table><thead><tr><th>Procédure</th><th>Genre</th><th class="num">Exécutions</th><th class="num">Réussites</th><th class="num">Durée d’une réussite (moy. min–max, s)</th><th class="num">Détours</th><th class="num">Marche pendant l’exécution (m)</th></tr></thead><tbody>${
      A.comparison.flatMap((r) => ['human', 'agent'].filter((k) => r[k]).map((k) => `<tr><td><b>${esc(r.procedure)}</b></td><td>${k === 'agent' ? 'agents' : 'humains'}</td><td class="num">${r[k].runs}</td><td class="num">${r[k].success}</td><td class="num">${D(r[k].durationSec)}</td><td class="num">${r[k].detours}</td><td class="num">${D(r[k].walkedM)}</td></tr>`)).join('')}</tbody></table>
    <div class="hint">Même procédure, mêmes règles : un agent est un joueur virtuel. L’écart de durée moyenne (agents − humains) : ${A.comparison.map((r) => `${esc(r.procedure)} ${r.deltaMeanSec == null ? '–' : `${r.deltaMeanSec > 0 ? '+' : ''}${f1(r.deltaMeanSec)} s`}`).join(' · ')}.</div>` : ''}`;
}

/** Tableaux d'analyse des procédures (vide sans procédure : l'affichage d'avant ne change pas). */
function procAnalysisHtml(a, f1, pct) {
  const P = a.procedures;
  if (!P) return '';
  const D = (s) => (s?.n ? `${f1(s.mean)} (${f1(s.min)}–${f1(s.max)})` : '–');
  const who = (x) => `${esc(x.name ?? x.id)}${kindBadge(x)}`;
  return `<h3>Procédures — par procédure</h3>
    <table><thead><tr><th>Procédure</th><th class="num">Exécutions</th><th class="num">Réussites</th><th class="num">Durée d’une réussite (moy. min–max, s)</th><th class="num">Détours</th><th class="num">Exécutions bloquées</th><th>Humains · agents</th></tr></thead><tbody>${
      P.procedures.map((p) => `<tr><td><b>${esc(p.id)}</b> <small style="color:var(--dim)">${p.mode === 'shared' ? 'partagée' : 'individuelle'}</small></td><td class="num">${p.runs}</td><td class="num">${p.success} (${pct(p.successRate ?? 0)})</td><td class="num">${D(p.durationSec)}</td><td class="num">${p.detours}</td><td class="num">${p.blocked}</td>
        <td>${Object.entries(p.byKind).map(([k, v]) => `${k === 'agent' ? 'agents' : 'humains'} : ${v.success}/${v.runs}`).join(' · ')}</td></tr>`).join('')}</tbody></table>
    <h3>Procédures — par étape</h3>
    <table><thead><tr><th>Procédure</th><th>Étape</th><th class="num">Terminée</th><th class="num">Durée (moy. min–max, s)</th><th class="num">Attente de faisabilité (s)</th><th class="num">Essais ratés</th><th class="num">Bloquée</th></tr></thead><tbody>${
      P.procedures.flatMap((p) => p.stepStats.map((s) => `<tr><td>${esc(p.id)}</td><td><b>${esc(s.step)}</b> <small style="color:var(--dim)">${esc(s.role ?? '')}</small></td><td class="num">${s.completed}/${s.started}</td><td class="num">${D(s.sec)}</td><td class="num">${s.waitSec == null ? '–' : f1(s.waitSec)}</td><td class="num">${s.attempts}</td><td class="num">${s.blocked}</td></tr>`)).join('')}</tbody></table>
    <h3>Procédures — par acteur</h3>
    <table><thead><tr><th>Procédure</th><th>Acteur</th><th class="num">Exécutions</th><th class="num">Réussites</th><th class="num">Durée d’une réussite (s)</th><th class="num">Détours</th><th class="num">Bloquées</th></tr></thead><tbody>${
      P.procedures.flatMap((p) => p.byActor.map((x) => `<tr><td>${esc(p.id)}</td><td>${who({ ...x.actor, name: x.name })}</td><td class="num">${x.runs}</td><td class="num">${x.success}</td><td class="num">${D(x.durationSec)}</td><td class="num">${x.detours}</td><td class="num">${x.blocked}</td></tr>`)).join('')}</tbody></table>
    <h3>Procédures — exécutions (ordre réel des étapes)</h3>
    <table><thead><tr><th>Exécution</th><th>Acteur(s)</th><th>Résultat</th><th class="num">Durée (s)</th><th>Ordre réel</th><th>Détours</th><th>Blocage</th></tr></thead><tbody>${
      P.runs.map((r) => `<tr><td>${esc(r.runId)}<br><small style="color:var(--dim)">${esc(r.procedureId)}</small></td><td>${r.actors.map(who).join('<br>')}</td><td class="${r.success ? 'st-ok' : 'st-wait'}">${PSTATUS[r.status] ?? r.status}${r.partial ? ' (commencée avant l’enregistrement)' : ''}</td><td class="num">${f1(r.durationSec)}</td>
        <td>${r.order.map(esc).join(' → ') || '–'}</td><td>${r.detours ? Object.entries(r.detourKinds).map(([k, n]) => `${{ repeat: 'répétition', 'out-of-order': 'hors ordre', 'off-model': 'hors modèle', role: 'mauvais rôle' }[k] ?? k} ×${n}`).join(', ') : '–'}</td>
        <td>${r.blocked.length ? r.blocked.map((b) => `<span class="st-bad">${esc(b.step)}</span> (${esc(b.missing.join(' ; '))})`).join('<br>') : '–'}</td></tr>`).join('')}</tbody></table>
    <div class="hint">Détours : « répétition » = étape déjà accomplie refaite ; « hors ordre » = action d’une étape qui n’est pas (encore) active ; « hors modèle » = action que la procédure ne prévoit pas. Les étapes ne sont jamais refusées : la procédure observe, elle n’empêche rien.</div>`;
}

loadRecordings();
