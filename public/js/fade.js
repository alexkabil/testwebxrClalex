// Fondu au noir à la téléportation (confort : limite la cinétose en VR). Un plan noir collé devant la caméra.
// La téléportation est exécutée AU MILIEU du fondu, quand l'écran est noir : on ne voit jamais le saut.
import * as THREE from 'three';

export class Fade {
  constructor(camera) {
    this.enabled = true;
    this.mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.mesh.position.z = -0.12;
    this.mesh.renderOrder = 1000;
    this.mesh.visible = false;
    camera.add(this.mesh);
    this.phase = null;         // 'out' | 'in' | null
    this.t = 0;
    this.mid = null;
    this.OUT = 0.09; this.IN = 0.17;   // secondes
  }

  /** Exécute `mid` (la téléportation) derrière un court fondu ; sans fondu (désactivé / déjà en cours), l'exécute tout de suite. */
  run(mid) {
    if (!this.enabled || this.phase) { mid(); return; }
    this.phase = 'out'; this.t = 0; this.mid = mid;
    this.mesh.visible = true;
    // filet de sécurité : si l'onglet est en veille (aucune image dessinée), la téléportation a quand même lieu
    setTimeout(() => this.flushMid(), 500);
  }

  flushMid() { if (this.mid) { const m = this.mid; this.mid = null; m(); } }

  update(dt) {
    if (!this.phase) return;
    this.t += dt;
    if (this.phase === 'out') {
      this.mat.opacity = Math.min(1, this.t / this.OUT);
      if (this.t >= this.OUT) { this.flushMid(); this.phase = 'in'; this.t = 0; }
    } else {
      this.mat.opacity = Math.max(0, 1 - this.t / this.IN);
      if (this.t >= this.IN) { this.phase = null; this.mat.opacity = 0; this.mesh.visible = false; }
    }
  }
}
