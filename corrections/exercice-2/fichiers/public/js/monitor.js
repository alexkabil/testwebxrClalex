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

function renderState() {
  const s = state;
  $('s-up').textContent = dur(s.uptime);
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

  $('clients').innerHTML = s.users.length ? `<table><thead><tr><th>Joueur</th><th>Mode</th><th>IP</th><th>RTT</th><th>FPS</th><th>Msgs</th><th>Err.</th><th>Sélection</th></tr></thead><tbody>${
    s.users.map((u) => {
      const rttCls = u.rtt == null ? '' : u.rtt > 120 ? 'err' : u.rtt > 50 ? 'warn' : 'ok';
      const fpsCls = u.fps == null ? '' : u.fps < 30 ? 'err' : u.fps < 55 ? 'warn' : 'ok';
      return `<tr><td>${sw(u.color)}<b>${esc(u.name)}</b><br><small style="color:var(--dim)">${esc(u.id)} · ${dur(s.ts - u.connectedAt)}</small></td>
        <td>${esc(u.mode.toUpperCase())}</td><td title="${esc(u.ua)}">${esc(u.ip)}</td>
        <td class="${rttCls}">${u.rtt ?? '–'} ms</td><td class="${fpsCls}">${u.fps ?? '–'}</td>
        <td>${u.msgIn}↓ ${u.msgOut}↑</td><td class="${u.errors ? 'err' : ''}">${u.errors}</td>
        <td>${u.sel.map((id) => esc(s.objects.find((o) => o.id === id)?.label ?? id)).join(', ') || '–'}</td></tr>`;
    }).join('')}</tbody></table>` : '<div class="empty">Aucun client connecté</div>';

  const byId = new Map(s.users.map((u) => [u.id, u]));
  // EXERCICE 2 : `o.sel` est un tableau (un tableau vide est « truthy » en JS : il faut tester .length !)
  const taken = s.objects.filter((o) => o.sel.length);
  $('objects').innerHTML = `<div style="padding:10px 14px" class="chips">${
    s.objects.map((o) => {
      const owners = o.sel.map((id) => byId.get(id)).filter(Boolean);
      const c = owners[0]?.color ?? '#3a4566';
      const dots = owners.map((u) => sw(u.color)).join('');
      return `<span class="chip" style="border-color:${esc(c)};${owners.length ? '' : 'color:var(--dim)'}" title="${esc(o.id)}">${esc(o.label)}${owners.length ? ` · ${dots}${owners.map((u) => esc(u.name)).join(' + ')}` : ''}</span>`;
    }).join('')}</div><div style="padding:0 14px 10px;color:var(--dim);font-size:12px">${taken.length}/${s.objects.length} sélectionnés</div>`;

  drawMap();
}

/* ------------------------------------------------------------------ plan */
const fwd = (q) => [-2 * (q[3] * q[5] + q[6] * q[4]), -(1 - 2 * (q[3] * q[3] + q[4] * q[4]))]; // (x, z) de l'axe -Z

function drawMap() {
  const cv = $('map'), g = cv.getContext('2d'), W = cv.width, R = 20;
  const px = (x) => W / 2 + (x / R) * (W / 2 - 14), pz = (z) => W / 2 + (z / R) * (W / 2 - 14);
  const k = (W / 2 - 14) / R;
  g.clearRect(0, 0, W, W);
  g.strokeStyle = '#1c2540'; g.lineWidth = 1;
  for (let r = 5; r <= 20; r += 5) { g.beginPath(); g.arc(W / 2, W / 2, r * k, 0, 7); g.stroke(); }
  g.beginPath(); g.moveTo(14, W / 2); g.lineTo(W - 14, W / 2); g.moveTo(W / 2, 14); g.lineTo(W / 2, W - 14); g.stroke();
  g.strokeStyle = '#3552c9'; g.lineWidth = 2; g.beginPath(); g.arc(W / 2, W / 2, 18 * k, 0, 7); g.stroke();
  g.fillStyle = '#51608a'; g.font = '16px system-ui'; g.fillText('5 m', W / 2 + 5 * k + 4, W / 2 - 4);

  const byId = new Map(state.users.map((u) => [u.id, u]));
  for (const o of state.objects) {
    const owners = o.sel.map((id) => byId.get(id)).filter(Boolean), x = px(o.p[0]), z = pz(o.p[2]), r = 3 + o.s * 9;
    g.fillStyle = owners[0]?.color ?? '#8892ad';
    g.fillRect(x - r, z - r, r * 2, r * 2);
    // un anneau par propriétaire, concentriques : on lit « qui » même quand ils sont plusieurs
    owners.forEach((u, i) => { g.strokeStyle = u.color; g.lineWidth = 2.5; g.beginPath(); g.arc(x, z, r + 6 + i * 5, 0, 7); g.stroke(); });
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
    g.shadowBlur = 0; g.fillStyle = '#e8ecf6'; g.font = '600 17px system-ui'; g.fillText(u.name, x + 14, z - 12);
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
