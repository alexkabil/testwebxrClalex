// Panneau de logs affiché en réalité étendue (accroché au contrôleur gauche) + toast d'erreur devant la tête.
import * as THREE from 'three';
import { entries, getVersion } from './logger.js';

const LEVEL_COLOR = { debug: '#8a94a8', info: '#9fd4ff', warn: '#ffd27a', error: '#ff7b7b' };
const CAT_COLOR = { interaction: '#7dffb0', locomotion: '#c9a8ff', net: '#9fd4ff', xr: '#ffb86b' };

function wrap(g, text, maxW) {
  const out = [];
  let line = '';
  for (const word of text.split(/(\s+)/)) {
    const test = line + word;
    if (g.measureText(test).width > maxW && line) { out.push(line.trimEnd()); line = word.trimStart(); }
    else line = test;
  }
  if (line) out.push(line.trimEnd());
  return out.length ? out : [''];
}

const hhmmss = (ts) => new Date(ts).toLocaleTimeString('fr-FR', { hour12: false });

export class XRHud {
  constructor(camera) {
    // --- panneau de logs
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512; this.canvas.height = 704;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.panel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.30, 0.4125),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false }),
    );
    // Posé au-dessus du contrôleur, incliné vers le visage
    this.panel.position.set(0, 0.17, 0.02);
    this.panel.rotation.x = -0.85;
    this.panel.renderOrder = 998;
    this.panel.visible = true;

    // --- toast
    this.tCanvas = document.createElement('canvas');
    this.tCanvas.width = 1024; this.tCanvas.height = 120;
    this.tg = this.tCanvas.getContext('2d');
    this.tTex = new THREE.CanvasTexture(this.tCanvas);
    this.tTex.colorSpace = THREE.SRGBColorSpace;
    this.toastMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.64, 0.075),
      new THREE.MeshBasicMaterial({ map: this.tTex, transparent: true, depthTest: false, depthWrite: false }),
    );
    this.toastMesh.position.set(0, -0.26, -0.9);
    this.toastMesh.renderOrder = 999;
    this.toastMesh.visible = false;
    camera.add(this.toastMesh);
    this.toastUntil = 0;

    // --- carte « Tâche en cours » (procédures, phase 3) : petite, fixée à la tête, en haut à gauche du champ de vision.
    // Jamais touchée par un rayon : elle n'est dans AUCUNE liste de cibles (le Raycaster ne regarde que `pickables()`), et son `raycast` est vide
    // par sécurité, donc elle ne gêne ni le pointage ni la téléportation.
    this.kCanvas = document.createElement('canvas');
    this.kCanvas.width = 768; this.kCanvas.height = 288;
    this.kg = this.kCanvas.getContext('2d');
    this.kTex = new THREE.CanvasTexture(this.kCanvas);
    this.kTex.colorSpace = THREE.SRGBColorSpace;
    this.taskMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.12),
      new THREE.MeshBasicMaterial({ map: this.kTex, transparent: true, opacity: 0.94, depthTest: false, depthWrite: false }),
    );
    this.taskMesh.position.set(-0.30, 0.21, -0.9);
    this.taskMesh.renderOrder = 997;
    this.taskMesh.raycast = () => {};
    this.taskMesh.visible = false;
    camera.add(this.taskMesh);
    this.task = null;
    this.inXR = false;   // mis à jour par main.js à chaque image
    this.taskDrawn = 0;
    this.taskDirty = false;

    this.lastVersion = -1;
    this.lastDraw = 0;
    this.status = { name: '', color: '#888', online: false, rtt: null, fps: 0, users: 0, mode: '' };
    this.dirty = true;
  }

  toggle() { this.panel.visible = !this.panel.visible; return this.panel.visible; }

  toast(level, text) {
    const g = this.tg;
    g.clearRect(0, 0, 1024, 120);
    g.fillStyle = level === 'error' ? 'rgba(120,16,16,0.92)' : 'rgba(110,80,10,0.92)';
    g.beginPath(); g.roundRect(4, 4, 1016, 112, 28); g.fill();
    g.fillStyle = '#fff';
    g.font = '600 40px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(`${level === 'error' ? '⚠ ' : '! '}${text}`.slice(0, 60), 28, 62, 970);
    this.tTex.needsUpdate = true;
    this.toastMesh.visible = true;
    this.toastUntil = performance.now() + 4500;
  }

  setStatus(s) {
    const o = this.status;
    const changed = Object.keys(s).some((k) => o[k] !== s[k]);
    Object.assign(o, s);
    if (changed) this.dirty = true;
  }

  /** La tâche en cours (voir main.js : { title, step, role, desc, index, total, missing, blocked, since, result }), ou null : la carte disparaît. */
  setTask(t) {
    this.task = t;
    this.taskDirty = true;   // la carte n'est visible qu'en réalité étendue (`inXR`) : à l'écran, le panneau HTML de main.js la remplace
  }

  drawTask(now) {
    const g = this.kg, W = 768, H = 288, t = this.task, s = this.status;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(9,12,20,0.9)';
    g.beginPath(); g.roundRect(0, 0, W, H, 26); g.fill();
    g.fillStyle = s.color || '#888';
    g.beginPath(); g.roundRect(0, 0, 14, H, [26, 0, 0, 26]); g.fill();
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillStyle = '#8b96ad'; g.font = '600 26px system-ui, sans-serif';
    g.fillText(t.result ? 'PROCÉDURE' : `TÂCHE EN COURS · ${String(t.title ?? '').toUpperCase()}`, 36, 30, 700);
    if (t.result) {
      g.fillStyle = t.result === 'success' ? '#6dff9e' : '#ffd27a'; g.font = '700 46px system-ui, sans-serif';
      g.fillText({ success: 'terminée : succès', stopped: 'arrêtée', abandoned: 'abandonnée', timeout: 'délai écoulé' }[t.result] ?? t.result, 36, 100, 700);
    } else {
      g.fillStyle = '#e8ecf6'; g.font = '700 44px system-ui, sans-serif';
      g.fillText(`${t.index ?? '?'}/${t.total} · ${t.step}`, 36, 82, 520);
      g.fillStyle = '#9fd4ff'; g.font = '600 26px system-ui, sans-serif'; g.textAlign = 'right';
      g.fillText(`${t.role ?? ''} · ${Math.max(0, Math.round((now - (t.since ?? now)) / 1000))} s`, W - 28, 82, 220); g.textAlign = 'left';
      g.fillStyle = '#c9d2e6'; g.font = '500 28px system-ui, sans-serif';
      const lines = wrap(g, t.desc || '', W - 70).slice(0, 2);
      lines.forEach((l, i) => g.fillText(l, 36, 134 + i * 34, W - 70));
      if (t.missing?.length) {
        g.fillStyle = t.blocked ? '#ff7b7b' : '#ffd27a'; g.font = '600 27px system-ui, sans-serif';
        const m = wrap(g, `${t.blocked ? 'Bloquée — il manque' : 'À faire d’abord'} : ${t.missing.join(' ; ')}`, W - 70).slice(0, 2);
        m.forEach((l, i) => g.fillText(l, 36, 206 + i * 32, W - 70));
      }
    }
    // progression
    const n = Math.max(1, t.total || 1), bw = (W - 72) / n;
    for (let i = 0; i < n; i++) {
      g.fillStyle = t.result === 'success' || (t.index && i < t.index - 1) ? s.color || '#6dff9e' : t.index && i === t.index - 1 && !t.result ? '#ffd27a' : '#243049';
      g.fillRect(36 + i * bw, H - 20, bw - 6, 8);
    }
    this.kTex.needsUpdate = true;
  }

  update(now) {
    const showTask = !!this.task && this.inXR;
    if (this.taskMesh.visible !== showTask) { this.taskMesh.visible = showTask; this.taskDirty = true; }
    if (this.taskMesh.visible && (this.taskDirty || now - this.taskDrawn > 1000) && this.task) { this.taskDirty = false; this.taskDrawn = now; this.drawTask(now); }
    if (this.toastMesh.visible && now > this.toastUntil) this.toastMesh.visible = false;
    if (!this.panel.visible) return;
    if (now - this.lastDraw < 200) return;
    const v = getVersion();
    if (v === this.lastVersion && !this.dirty) return;
    this.lastVersion = v; this.dirty = false; this.lastDraw = now;
    this.draw();
  }

  draw() {
    const g = this.g, W = 512, H = 704, s = this.status;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(9,12,20,0.9)';
    g.beginPath(); g.roundRect(0, 0, W, H, 28); g.fill();
    // en-tête dans la couleur de l'utilisateur
    g.fillStyle = s.color;
    g.beginPath(); g.roundRect(0, 0, W, 84, [28, 28, 0, 0]); g.fill();
    g.fillStyle = '#0a0c14';
    g.font = '700 38px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(s.name || '…', 24, 32, 460);
    g.font = '500 24px system-ui, sans-serif';
    g.fillText(`${s.mode || 'xr'} · ${s.users} joueur(s)`, 24, 64, 460);

    // statut
    g.font = '500 25px ui-monospace, monospace';
    g.fillStyle = s.online ? '#6dff9e' : '#ff6b6b';
    g.fillText(s.online ? '● en ligne' : '○ hors ligne', 24, 112);
    g.fillStyle = '#c9d2e6';
    g.fillText(`${s.rtt == null ? '--' : s.rtt} ms   ${Math.round(s.fps)} fps`, 230, 112);
    g.fillStyle = '#2a3250';
    g.fillRect(16, 134, W - 32, 2);

    // lignes de log (les plus récentes en bas)
    g.font = '500 22px ui-monospace, monospace';
    const lineH = 28, maxW = W - 40, top = 148, bottom = H - 34;
    const rows = [];
    let used = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      const text = `${hhmmss(e.ts)} ${e.cat}: ${e.msg}${e.count > 1 ? ` ×${e.count}` : ''}`;
      const lines = wrap(g, text, maxW);
      if (used + lines.length * lineH > bottom - top) break;
      rows.push({ e, lines });
      used += lines.length * lineH;
    }
    rows.reverse();
    let y = top + lineH / 2;
    for (const { e, lines } of rows) {
      g.fillStyle = e.level === 'info' || e.level === 'debug' ? (CAT_COLOR[e.cat] || LEVEL_COLOR[e.level]) : LEVEL_COLOR[e.level];
      for (const l of lines) { g.fillText(l, 20, y, maxW); y += lineH; }
    }
    g.fillStyle = '#6b7690';
    g.font = '500 20px system-ui, sans-serif';
    g.fillText('X/Y : afficher / masquer ce panneau', 24, H - 18);
    this.tex.needsUpdate = true;
  }
}
