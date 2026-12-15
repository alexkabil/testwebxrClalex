// Info-bulle sur un objet. Deux modes, un seul panneau réutilisé :
//   - INFO (objet pointé que je ne tiens pas) : son nom, qui le tient, qui le regarde ;
//   - ÉDITION (objet que JE tiens) : reste affichée même quand je ne la pointe plus, et permet de régler les propriétés de la CLASSE de
//     l'objet que mes rôles m'autorisent à écrire (`Property.writableBy`). Elle disparaît dès que je relâche l'objet.
//
// Le panneau d'édition est GÉNÉRÉ depuis les propriétés de la classe (phase 1 du métamodèle) : booléen → bouton, entier ou décimal borné
// → « − valeur + », énuméré → un bouton qui fait défiler les valeurs, texte → un bouton qui ouvre la saisie. Pour la classe implicite « Legacy » cela
// redonne les trois réglages d'avant : trouvé, confiance, étiquette.
//
// Lot C : QUELLES propriétés se modifient dépend des CAPACITÉS de l'appareil (`editableOnDevice`, metamodel.js ; `Property.editableOn`), plus d'une règle codée en dur
// ici. Sans `editableOn` dans le domaine : la règle d'avant (booléen, nombre, énuméré : oui ; texte, couleur, référence : non, « faute de clavier en VR »). Une propriété
// non modifiable depuis cet appareil s'affiche en lecture seule, avec la capacité qui lui manque. Le serveur refuse aussi l'écriture : ce n'est pas qu'une question d'affichage.
//
// C'est un rectangle 3D orienté vers la caméra dont la texture est un <canvas> : en VR le HTML n'est pas visible. Les boutons sont
// retrouvés par lancer de rayon (coordonnées de texture `uv` → pixels du canvas), exactement comme pour XRMenu.
import * as THREE from 'three';
import { stepOf, editableOnDevice } from './metamodel.js';

const W = 512;
const H_INFO = 128;
const HEAD = 124, ROW = 100, MAX_ROWS = 7;           // en-tête, hauteur d'une propriété, nombre maximal de propriétés affichées
const H_MAX = HEAD + MAX_ROWS * ROW + 12;            // hauteur du canvas (le panneau n'en montre que la bande utile)

/** Libellé d'une propriété / d'une valeur d'énuméré : celui du modèle, sinon son identifiant. */
export const propLabel = (p) => p.label ?? p.name;
export const valueLabel = (p, v) => (p.valueLabels?.[v] ?? String(v));

/** Texte d'une valeur numérique : étoiles (`display: 'stars'`) ou nombre avec son unité. */
function numberText(p, v) {
  if (p.display === 'stars' && Array.isArray(p.range) && p.range[0] === 0 && p.range[1] <= 10) return '★'.repeat(v) + '☆'.repeat(p.range[1] - v);
  return `${Number.isInteger(v) ? v : +v.toFixed(3)}${p.unit ? ` ${p.unit}` : ''}`;
}

/** Nouvelle valeur d'un « − » (dir = -1) ou d'un « + » (dir = +1), bornée par l'intervalle de la propriété. */
export function stepValue(p, v, dir) {
  const step = stepOf(p);
  const digits = Math.max(0, Math.ceil(-Math.log10(step)) + 1);
  let n = +(Number(v) + dir * step).toFixed(digits);
  if (Array.isArray(p.range)) n = Math.min(p.range[1], Math.max(p.range[0], n));
  return n;
}

export class Tooltip {
  constructor(scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H_MAX;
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
    this.scale = 1;                  // lot C : `interaction.byDevice.tooltipScale` (borné par metamodel.sanitizeInteraction avant d'arriver ici)
  }

  /** Lot C : échelle d'affichage, réglée par main.js d'après les réglages d'interaction de l'appareil. 1 = la taille d'avant. */
  setScale(s) {
    const v = Number.isFinite(s) ? Math.min(3, Math.max(0.5, s)) : 1;
    if (v !== this.scale) { this.scale = v; this.key = ''; }
  }

  get visible() { return this.mesh.visible; }
  get interactive() { return this.mesh.visible && !!this.edit; }

  /**
   * @param {{title:string, lines:{text:string,color?:string}[], edit?:{props:object[], get:()=>object, set:(name:string,value:any)=>void, canEdit?:(p:object)=>boolean, text?:(name:string,current:string)=>void}}} content
   *   `edit.props` : propriétés de la classe que le joueur peut écrire (nom, type, intervalle, libellés…) ; `get()` : leurs valeurs COURANTES ;
   *   `edit.canEdit(p)` (lot C) : cette propriété est-elle modifiable depuis cet appareil ? (défaut : la règle d'avant, sans capacités) ; `edit.text(name, courant)` : ouvre la saisie d'un texte
   * @param {THREE.Vector3} pos position monde du POINT D'ANCRAGE : le bord bas de l'info-bulle se place là (au-dessus de l'objet)
   */
  show(content, pos, camera) {
    this.edit = content.edit?.props?.length ? content.edit : null;
    const rows = this.edit ? Math.min(this.edit.props.length, MAX_ROWS) : 0;
    const h = this.edit ? HEAD + rows * ROW + 12 : H_INFO;
    const values = this.edit ? this.edit.get() : null;
    const key = JSON.stringify([content.title, content.lines, this.edit?.props.map((p) => [p.name, this.editable(p)]), values, h, this.hoverKey]);
    if (key !== this.key) { this.key = key; this.h = h; this.draw(content, values); }
    camera.getWorldPosition(this.camPos);
    const d = Math.max(0.5, this.camPos.distanceTo(pos));
    const unit = Math.min(Math.max(d * 0.065, 0.08), 3);     // reste lisible de près comme de loin, sans écraser la scène
    const w = unit * (this.edit ? 4.2 : 3.4) * this.scale;
    const hw = w * (h / W);
    this.mesh.scale.set(w, hw, 1);
    // ancrage par le BORD BAS (l'info-bulle grandit vers le haut) et jamais plus bas que 15 cm du sol : elle ne touche plus le sol
    this.mesh.position.set(pos.x, Math.max(pos.y, 0.15) + hw / 2, pos.z);
    this.mesh.quaternion.copy(camera.getWorldQuaternion(this.camQ));   // toujours de face
    // le canvas fait toujours H_MAX de haut : on n'affiche que la bande du haut utile
    const tex = this.tex;
    tex.repeat.set(1, h / H_MAX);
    tex.offset.set(0, 1 - h / H_MAX);
    this.mesh.visible = true;
  }

  /** Lot C : la propriété est-elle modifiable depuis cet appareil ? (`edit.canEdit` de main.js : les capacités DÉCLARÉES ; sinon la règle d'avant.) */
  editable(p) { return this.edit?.canEdit ? !!this.edit.canEdit(p) : editableOnDevice(p, null); }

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

  draw({ title, lines, edit }, values) {
    const g = this.g, H = this.h;
    this.buttons = [];
    g.clearRect(0, 0, W, H_MAX);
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
    if (edit && this.edit) this.drawEdit(edit, values);
    this.tex.needsUpdate = true;
  }

  drawEdit({ props, set, get }, values) {
    const g = this.g;
    const cur = () => get?.() ?? values;     // valeurs COURANTES au moment du clic (deux clics rapides s'additionnent, même avant l'écho du serveur)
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
    const label = (t, y) => { g.fillStyle = '#8b96ad'; g.font = '600 24px system-ui, sans-serif'; g.textAlign = 'left'; g.fillText(t.toUpperCase(), 28, y, W - 56); };
    const plain = (t, y) => { g.fillStyle = '#cfd6ea'; g.font = '600 32px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(t, W / 2, y, W - 56); g.textAlign = 'left'; };

    g.strokeStyle = '#2a3150'; g.lineWidth = 2; g.beginPath(); g.moveTo(28, 124); g.lineTo(W - 28, 124); g.stroke();

    props.slice(0, MAX_ROWS).forEach((p, i) => {
      const y0 = HEAD + i * ROW, yb = y0 + 36, hb = 56;
      const v = values?.[p.name] ?? p.default;
      const ok = this.editable(p);
      label(propLabel(p) + (!ok && p.editableOn?.length ? `  ·  exige ${p.editableOn.join(' + ')}` : ''), y0 + 20);
      if (!ok) {
        plain(p.type === 'bool' ? (v ? '✓ Oui' : '✗ Non') : p.type === 'int' || p.type === 'float' ? numberText(p, Number(v) || 0) : p.type === 'enum' ? valueLabel(p, v) : (String(v ?? '') || '—'), yb + hb / 2 + 2);   // lecture seule : la valeur sans bouton
      } else if (p.type === 'bool') {
        btn(28, yb, W - 56, hb, v ? '✓ Oui' : '✗ Non', () => set(p.name, !cur()[p.name]), { on: !!v });
      } else if (p.type === 'int' || p.type === 'float') {
        const n = Number(v) || 0;
        btn(28, yb, 84, hb, '−', () => set(p.name, stepValue(p, cur()[p.name] ?? p.default, -1)));
        g.fillStyle = p.display === 'stars' ? '#ffd60a' : '#e8ecf6'; g.textAlign = 'center'; g.font = `700 ${p.display === 'stars' ? 44 : 40}px system-ui, sans-serif`;
        g.fillText(numberText(p, n), W / 2, yb + hb / 2 + 2, 280); g.textAlign = 'left';
        btn(W - 28 - 84, yb, 84, hb, '+', () => set(p.name, stepValue(p, cur()[p.name] ?? p.default, +1)));
      } else if (p.type === 'enum') {
        const list = p.values ?? [];
        btn(28, yb, W - 56, hb, valueLabel(p, v), () => set(p.name, list[(list.indexOf(cur()[p.name]) + 1) % list.length]), { small: true });
      } else if (p.type === 'string') {
        btn(28, yb, W - 56, hb, String(v ?? '') || '—', () => this.edit?.text?.(p.name, String(cur()[p.name] ?? '')), { small: true });   // ouvre la saisie (main.js) : demande la capacité text-input
      } else {
        plain(String(v ?? '—'), yb + hb / 2 + 2);   // couleur, référence : jamais de saisie
      }
    });
  }
}
