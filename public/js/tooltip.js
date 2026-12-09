// Info-bulle sur un objet. Deux modes, un seul panneau réutilisé :
//   - INFO (objet pointé que je ne tiens pas) : son nom, qui le tient, qui le regarde ;
//   - ÉDITION (objet que JE tiens) : reste affichée même quand je ne la pointe plus, et permet de régler les paramètres d'expérimentation
//     de l'objet (booléen « Trouvé », niveau de confiance, étiquette). Elle disparaît dès que je relâche l'objet.
//
// C'est un rectangle 3D orienté vers la caméra dont la texture est un <canvas> : en VR le HTML n'est pas visible. Les boutons sont
// retrouvés par lancer de rayon (coordonnées de texture `uv` → pixels du canvas), exactement comme pour XRMenu.
import * as THREE from 'three';
import { EXP_TAGS, EXP_LEVEL_MAX } from './shared.js';

const W = 512;
const H_INFO = 128, H_EDIT = 396;

export class Tooltip {
  constructor(scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H_EDIT;
    this.g = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false }),
    );
    this.mesh.renderOrder = 997;
    this.mesh.visible = false;
    this.mesh.userData.canvasUi = this;          // « je suis un panneau à boutons » (lu par Controls)
    scene.add(this.mesh);
    this.key = '';
    this.buttons = [];
    this.h = H_INFO;
    this.hoverKey = null;
    this.camPos = new THREE.Vector3();
    this.camQ = new THREE.Quaternion();
  }

  get visible() { return this.mesh.visible; }
  get interactive() { return this.mesh.visible && this.h === H_EDIT; }

  /**
   * @param {{title:string, lines:{text:string,color?:string}[], edit?:{exp:{found:boolean,level:number,tag:string}, get:()=>object, set:(key:string,value:any)=>void}}} content
   * @param {THREE.Vector3} pos position monde du POINT D'ANCRAGE : le bord bas de l'info-bulle se place là (au-dessus de l'objet)
   */
  show(content, pos, camera) {
    this.edit = content.edit ?? null;
    const h = this.edit ? H_EDIT : H_INFO;
    const key = JSON.stringify([content.title, content.lines, this.edit?.exp, h, this.hoverKey]);
    if (key !== this.key) { this.key = key; this.h = h; this.draw(content); }
    camera.getWorldPosition(this.camPos);
    const d = Math.max(0.5, this.camPos.distanceTo(pos));
    const unit = Math.min(Math.max(d * 0.065, 0.08), 3);     // reste lisible de près comme de loin, sans écraser la scène
    const w = unit * (this.edit ? 4.2 : 3.4);
    const hw = w * (h / W);
    this.mesh.scale.set(w, hw, 1);
    // ancrage par le BORD BAS (l'info-bulle grandit vers le haut) et jamais plus bas que 15 cm du sol : elle ne touche plus le sol
    this.mesh.position.set(pos.x, Math.max(pos.y, 0.15) + hw / 2, pos.z);
    this.mesh.quaternion.copy(camera.getWorldQuaternion(this.camQ));   // toujours de face
    // le canvas fait toujours H_EDIT de haut : en mode info on n'affiche que la bande du haut
    const tex = this.tex;
    tex.repeat.set(1, h / H_EDIT);
    tex.offset.set(0, 1 - h / H_EDIT);
    this.mesh.visible = true;
  }

  hide() {
    this.mesh.visible = false;
    this.edit = null;
    if (this.hoverKey) { this.hoverKey = null; this.key = ''; }
  }

  /** Bouton sous les coordonnées de texture `uv` d'un impact (origine en BAS à gauche) — compte tenu de la bande affichée. */
  buttonAt(uv) {
    if (!uv || !this.edit) return null;
    const x = uv.x * W, y = (1 - uv.y) * this.h;
    return this.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) ?? null;
  }

  setHover(btn) {
    const k = btn ? `${btn.x},${btn.y}` : null;
    if (k !== this.hoverKey) { this.hoverKey = k; this.key = ''; }   // force le redessin
  }

  draw({ title, lines, edit }) {
    const g = this.g, H = this.h;
    this.buttons = [];
    g.clearRect(0, 0, W, H_EDIT);
    g.fillStyle = 'rgba(10,12,20,0.9)';
    g.beginPath(); g.roundRect(6, 6, W - 12, H - 12, 26); g.fill();
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillStyle = '#fff'; g.font = '700 40px system-ui, sans-serif';
    g.fillText(title, 28, lines.length ? 42 : 64, 456);
    let x = 28;
    g.font = '500 28px system-ui, sans-serif';
    for (const l of lines) {
      if (l.color) { g.fillStyle = l.color; g.beginPath(); g.arc(x + 10, 92, 9, 0, 7); g.fill(); x += 26; }
      g.fillStyle = '#cfd6ea';
      g.fillText(l.text, x, 92);
      x += g.measureText(l.text).width + 22;
    }
    if (edit) this.drawEdit(edit);
    this.tex.needsUpdate = true;
  }

  drawEdit({ exp, set, get }) {
    const g = this.g;
    const cur = () => get?.() ?? exp;     // valeur COURANTE au moment du clic (deux clics rapides s'additionnent, même avant l'écho du serveur)
    const btn = (x, y, w, h, label, action, { on, small } = {}) => {
      const b = { x, y, w, h, action, enabled: true };
      this.buttons.push(b);
      const hover = this.hoverKey === `${x},${y}`;
      g.fillStyle = on === true ? '#1f6f4a' : on === false ? '#3a2430' : hover ? '#3a4a7e' : '#1b2238';
      g.beginPath(); g.roundRect(x, y, w, h, 14); g.fill();
      if (hover) { g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.roundRect(x - 1, y - 1, w + 2, h + 2, 15); g.stroke(); }
      g.fillStyle = '#e8ecf6'; g.textAlign = 'center'; g.font = `${small ? 600 : 700} ${small ? 30 : 38}px system-ui, sans-serif`;
      g.fillText(label, x + w / 2, y + h / 2 + 2, w - 12); g.textAlign = 'left';
    };
    const label = (t, y) => { g.fillStyle = '#8b96ad'; g.font = '600 24px system-ui, sans-serif'; g.textAlign = 'left'; g.fillText(t.toUpperCase(), 28, y); };

    g.strokeStyle = '#2a3150'; g.lineWidth = 2; g.beginPath(); g.moveTo(28, 124); g.lineTo(W - 28, 124); g.stroke();

    label('Trouvé', 148);
    btn(28, 160, W - 56, 62, exp.found ? '✓ Oui, trouvé' : '✗ Pas encore', () => set('found', !cur().found), { on: exp.found });

    label('Confiance', 252);
    btn(28, 264, 84, 62, '−', () => set('level', Math.max(0, cur().level - 1)));
    g.fillStyle = '#ffd60a'; g.textAlign = 'center'; g.font = '700 44px system-ui, sans-serif';
    g.fillText('★'.repeat(exp.level) + '☆'.repeat(EXP_LEVEL_MAX - exp.level), W / 2, 296, 280); g.textAlign = 'left';
    btn(W - 28 - 84, 264, 84, 62, '+', () => set('level', Math.min(EXP_LEVEL_MAX, cur().level + 1)));

    label('Étiquette', 358);
    const tags = Object.keys(EXP_TAGS);
    // (la ligne d'étiquette est à droite du libellé : un seul bouton qui fait défiler les valeurs)
    btn(232, 336, W - 28 - 232, 44, EXP_TAGS[exp.tag] ?? '—', () => set('tag', tags[(tags.indexOf(cur().tag) + 1) % tags.length]), { small: true });
  }
}
