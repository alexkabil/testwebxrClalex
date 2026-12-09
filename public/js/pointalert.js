// Alerte « un joueur me pointe avec son rayon » : teinte de l'écran à la couleur du pointeur (plusieurs pointeurs : couleurs mélangées).
// Un plan collé devant la caméra, texture en dégradé radial (bords colorés, centre presque transparent : on voit toujours la scène).
// Comme Fade, il est dessiné dans les DEUX modes (écran et casque : le HTML n'est pas visible en VR).
import * as THREE from 'three';

export class PointAlert {
  constructor(camera) {
    this.enabled = true;
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0.05)');     // centre quasi transparent : on voit toujours la scène
    grad.addColorStop(0.45, 'rgba(255,255,255,0.14)');
    grad.addColorStop(0.8, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0.9)');     // bords bien colorés
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    this.mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), this.mat);   // à 11 cm de l'œil, 26 cm couvrent le champ de vision (écran ≈ 70°, casque ≈ 100°)
    this.mesh.position.z = -0.11;       // devant le fondu de téléportation (z = -0.12) : le fondu noir passe donc par-dessus
    this.mesh.renderOrder = 999;
    this.mesh.visible = false;
    camera.add(this.mesh);
    this.target = 0;                     // 0 : éteint, 1 : allumé
    this.level = 0;
    this.t = 0;
  }

  /** @param {string|null} color couleur '#rrggbb' à afficher, ou null pour éteindre. */
  set(color) {
    if (color && this.enabled) { this.mat.color.set(color); this.target = 1; } else this.target = 0;
  }

  update(dt) {
    this.t += dt;
    const k = 1 - Math.exp(-dt * 12);
    this.level += (this.target - this.level) * k;
    if (this.level < 0.01 && this.target === 0) { this.mesh.visible = false; this.level = 0; return; }
    this.mesh.visible = true;
    this.mat.opacity = this.level * (0.7 + 0.3 * Math.sin(this.t * 7));   // léger battement : attire l'œil sans éblouir
  }
}
