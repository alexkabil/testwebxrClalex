// EXERCICE 3 — Menu de réglages affiché sur une manette (vitesse, pseudo, couleur).
//
// En réalité virtuelle le HTML de la page n'est pas visible : on dessine donc l'interface dans un <canvas> 2D,
// utilisé comme texture d'un rectangle 3D (comme XRHud), et on retrouve « quel bouton est visé » avec un
// lancer de rayon : le point d'impact fournit des coordonnées de texture (uv, entre 0 et 1) qu'on convertit en pixels.
import * as THREE from 'three';

const W = 512, H = 640;

export class XRMenu {
  /**
   * @param {object} api  fournit l'état et les actions (voir main.js) :
   *   color(), name(), speed(), palette(), isTaken(hex), changeSpeed(delta), cycleName(dir), pickColor(hex)
   */
  constructor(api) {
    this.api = api;
    this.W = W; this.H = H;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.30, 0.30 * (H / W)),   // même rapport que le canvas : pas de déformation
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false }),
    );
    this.mesh.position.set(0, 0.17, 0.02);   // au-dessus de la manette, incliné vers le visage
    this.mesh.rotation.x = -0.85;
    this.mesh.renderOrder = 998;
    this.mesh.visible = false;
    this.buttons = [];
    this.hoverKey = null;
    this.dirty = true;
    this.lastDraw = 0;
  }

  /** Bouton situé sous les coordonnées de texture `uv` (origine en BAS à gauche, comme OpenGL), ou null. */
  buttonAt(uv) {
    if (!uv) return null;
    const x = uv.x * W, y = (1 - uv.y) * H;   // le canvas, lui, a son origine en HAUT à gauche
    return this.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) ?? null;
  }

  /** Les boutons sont recréés à chaque dessin : on identifie le survolé par sa position, pas par référence. */
  setHover(btn) {
    const key = btn ? `${btn.x},${btn.y}` : null;
    if (key !== this.hoverKey) { this.hoverKey = key; this.dirty = true; }
  }

  update(now) {
    if (!this.mesh.visible) return;
    if (!this.dirty && now - this.lastDraw < 300) return;   // l'état (joueurs, couleurs prises) peut changer sans événement local
    this.dirty = false; this.lastDraw = now;
    this.draw();
  }

  draw() {
    const g = this.g, a = this.api;
    this.buttons = [];
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(9,12,20,0.94)';
    g.beginPath(); g.roundRect(0, 0, W, H, 28); g.fill();

    // en-tête dans la couleur du joueur
    g.fillStyle = a.color();
    g.beginPath(); g.roundRect(0, 0, W, 84, [28, 28, 0, 0]); g.fill();
    g.fillStyle = '#0a0c14';
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = '700 38px system-ui, sans-serif'; g.fillText('Réglages', 24, 32);
    g.font = '500 24px system-ui, sans-serif'; g.fillText('Visez avec l’autre manette, gâchette pour valider', 24, 64, 470);

    const btn = (x, y, w, h, label, action, opts = {}) => {
      const b = { x, y, w, h, label, action, enabled: opts.enabled !== false, color: opts.color };
      this.buttons.push(b);
      const hover = this.hoverKey === `${x},${y}`;
      if (b.color) {
        g.fillStyle = b.enabled ? b.color : '#2a3046';
        g.beginPath(); g.roundRect(x, y, w, h, 12); g.fill();
        if (!b.enabled) { g.strokeStyle = '#555d78'; g.lineWidth = 3; g.beginPath(); g.moveTo(x + 14, y + h - 14); g.lineTo(x + w - 14, y + 14); g.stroke(); }
        if (opts.current) { g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.beginPath(); g.roundRect(x + 3, y + 3, w - 6, h - 6, 10); g.stroke(); }
      } else {
        g.fillStyle = hover && b.enabled ? '#33406a' : '#1b2238';
        g.beginPath(); g.roundRect(x, y, w, h, 12); g.fill();
        g.fillStyle = '#e8ecf6'; g.textAlign = 'center';
        g.font = '700 38px system-ui, sans-serif'; g.fillText(label, x + w / 2, y + h / 2 + 2, w - 8);
        g.textAlign = 'left';
      }
      if (hover && b.enabled) { g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.beginPath(); g.roundRect(x - 2, y - 2, w + 4, h + 4, 14); g.stroke(); }
      return b;
    };
    const label = (text, y) => { g.fillStyle = '#8b96ad'; g.textAlign = 'left'; g.font = '600 24px system-ui, sans-serif'; g.fillText(text.toUpperCase(), 24, y); };

    // --- Vitesse
    label('Vitesse de déplacement', 112);
    btn(24, 128, 90, 64, '−', () => a.changeSpeed(-0.4));
    g.fillStyle = '#e8ecf6'; g.textAlign = 'center'; g.font = '600 36px ui-monospace, monospace';
    g.fillText(`${a.speed().toFixed(1)} m/s`, W / 2, 162); g.textAlign = 'left';
    btn(W - 24 - 90, 128, 90, 64, '+', () => a.changeSpeed(+0.4));

    // --- Pseudo
    label('Pseudo', 228);
    btn(24, 244, 90, 64, '‹', () => a.cycleName(-1));
    g.fillStyle = '#e8ecf6'; g.textAlign = 'center'; g.font = '600 36px system-ui, sans-serif';
    g.fillText(a.name(), W / 2, 278, 280); g.textAlign = 'left';
    btn(W - 24 - 90, 244, 90, 64, '›', () => a.cycleName(+1));

    // --- Couleur : 12 pastilles ; celles déjà prises par un autre joueur sont barrées et inactives
    label('Couleur', 346);
    const pal = a.palette(), cols = 4, cw = 116, ch = 60, gx = 24, gy = 362;
    pal.forEach((hex, i) => {
      const x = gx + (i % cols) * cw, y = gy + Math.floor(i / cols) * (ch + 12);
      const taken = a.isTaken(hex);
      btn(x, y, cw - 12, ch, hex, () => a.pickColor(hex), { color: hex, enabled: !taken, current: hex === a.color() });
    });

    g.fillStyle = '#6b7690'; g.font = '500 20px system-ui, sans-serif'; g.textAlign = 'left';
    g.fillText('B (manette droite) : fermer', 24, H - 22);
    this.tex.needsUpdate = true;
  }
}
