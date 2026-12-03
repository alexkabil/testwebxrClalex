// Décor + objets interactifs. La couleur de l'utilisateur ne sert qu'à l'interaction :
// les objets sont neutres pour que sélection / survol ressortent.
import * as THREE from 'three';

export const FLOOR_HALF = 18; // demi-côté de la zone navigable (m)

// EXERCICE 2 — que se passe-t-il quand plusieurs joueurs tiennent le même objet ?
//   'additive' : on additionne les couleurs comme des lumières (rouge + vert = jaune), plafonné à 1
//   'average'  : moyenne des couleurs (ne sature jamais, mais ternit)
//   'rings'    : un halo par joueur (aucun mélange : on voit chaque couleur)
export const MIX_MODE = 'additive';

/** Mélange une liste de couleurs CSS ('#ff3b30'…) en une THREE.Color. Fonction pure, testable seule. */
export function mixColors(hexes, mode = 'additive') {
  const c = new THREE.Color(0, 0, 0);
  if (!hexes.length) return c;
  for (const hex of hexes) c.add(new THREE.Color(hex));
  if (mode === 'average') c.multiplyScalar(1 / hexes.length);
  else { c.r = Math.min(c.r, 1); c.g = Math.min(c.g, 1); c.b = Math.min(c.b, 1); }   // additive : on plafonne à 1
  return c;
}

function geometryFor(shape, s) {
  switch (shape) {
    case 'sphere': return new THREE.SphereGeometry(s * 0.95, 32, 20);
    case 'icosa': return new THREE.IcosahedronGeometry(s * 1.05, 0);
    case 'cylinder': return new THREE.CylinderGeometry(s * 0.7, s * 0.7, s * 1.8, 28);
    case 'torus': return new THREE.TorusGeometry(s * 0.8, s * 0.3, 16, 36);
    case 'cone': return new THREE.ConeGeometry(s * 0.9, s * 1.8, 28);
    case 'octa': return new THREE.OctahedronGeometry(s * 1.2, 0);
    default: return new THREE.BoxGeometry(s * 1.6, s * 1.6, s * 1.6);
  }
}

export function buildEnvironment(scene) {
  scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x1a1d28, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(4, 10, 3);
  scene.add(sun);

  const env = new THREE.Group();
  env.name = 'environment';
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(FLOOR_HALF + 4, 64).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x151a26, roughness: 0.95, metalness: 0 }),
  );
  env.add(floor);
  const grid = new THREE.GridHelper(FLOOR_HALF * 2, FLOOR_HALF * 2, 0x3b4a6b, 0x232c42);
  grid.position.y = 0.002;
  env.add(grid);
  // Anneau de limite de la zone
  const edge = new THREE.Mesh(
    new THREE.RingGeometry(FLOOR_HALF + 0.05, FLOOR_HALF + 0.2, 96).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x4d6bff }),
  );
  edge.position.y = 0.004;
  env.add(edge);
  scene.add(env);
  return env;
}

export class SceneObjects {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.items = new Map();   // id -> {def, mesh, halo, spin, sel, hover:Set}
    this.meshes = [];
    this.colorOf = () => '#ffffff'; // résolu par main.js (userId -> couleur)
    this._tmp = new THREE.Color();
    this.mixMode = MIX_MODE;        // modifiable à chaud : __xr.objects.mixMode = 'rings'; __xr.objects.refreshAll()
  }

  load(defs) {
    for (const it of this.items.values()) {
      this.group.remove(it.mesh);
      it.mesh.geometry.dispose(); it.mesh.material.dispose();
      for (const h of it.halos) h.material.dispose();
    }
    this.items.clear();
    this.meshes.length = 0;
    for (const def of defs) {
      const geo = geometryFor(def.shape, def.s);
      const mat = new THREE.MeshStandardMaterial({ color: 0xe6e8ef, roughness: 0.45, metalness: 0.1, emissive: 0x000000 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(...def.p);
      mesh.userData.id = def.id;
      this.group.add(mesh);
      this.meshes.push(mesh);
      const it = {
        def, mesh, halos: [], sel: [...(def.sel ?? [])], hover: new Map(),
        spin: 0.15 + Math.random() * 0.25, phase: Math.random() * 6.28, baseY: def.p[1],
      };
      this.items.set(def.id, it);
      this.ensureHalos(it, 1);
      this.refresh(def.id);
    }
  }

  /** Halo = coque légèrement agrandie, rendue à l'envers. En mode « rings » il en faut un par sélectionneur. */
  ensureHalos(it, n) {
    while (it.halos.length < n) {
      const h = new THREE.Mesh(it.mesh.geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, transparent: true, opacity: 0.95 }));
      h.visible = false;
      h.userData.base = 1.12;
      it.mesh.add(h);
      it.halos.push(h);
    }
  }

  /** @param {string[]|null} userIds état FINAL de l'objet (tous ses sélectionneurs), tel que décidé par le serveur */
  setSelected(id, userIds) {
    const it = this.items.get(id);
    if (!it) return;
    it.sel = Array.isArray(userIds) ? [...userIds] : userIds ? [userIds] : [];
    this.refresh(id);
  }

  /** Survol local : colorise légèrement les objets visés (pas de halo, réservé à la sélection). */
  setHover(ids, color) {
    for (const [oid, it] of this.items) {
      const want = ids.has(oid) ? color : null;
      if (it.hoverColor !== want) { it.hoverColor = want; this.refresh(oid); }
    }
  }

  refresh(id) {
    const it = this.items.get(id);
    if (!it) return;
    const m = it.mesh.material;
    for (const h of it.halos) h.visible = false;
    if (it.sel.length) {
      const colors = it.sel.map((uid) => this.colorOf(uid));
      const mixed = mixColors(colors, this.mixMode === 'rings' ? 'additive' : this.mixMode);
      if (this.mixMode === 'rings') {
        // un halo par joueur, de plus en plus grand : on voit CHAQUE couleur
        this.ensureHalos(it, colors.length);
        colors.forEach((c, i) => {
          const h = it.halos[i];
          h.visible = true;
          h.material.color.set(c);
          h.userData.base = 1.10 + 0.07 * i;   // le premier sélectionneur est le plus proche de l'objet
        });
      } else {
        const h = it.halos[0];
        h.visible = true;
        h.material.color.copy(mixed);
        h.userData.base = 1.12;
      }
      m.emissive.copy(mixed).multiplyScalar(0.35);
    } else if (it.hoverColor) m.emissive.set(it.hoverColor).multiplyScalar(0.22);
    else m.emissive.setRGB(0, 0, 0);
  }

  refreshAll() { for (const id of this.items.keys()) this.refresh(id); }

  update(t) {
    for (const it of this.items.values()) {
      it.mesh.rotation.y = t * it.spin + it.phase;
      it.mesh.position.y = it.baseY + Math.sin(t * 0.8 + it.phase) * 0.04;
      if (it.sel.length) for (const h of it.halos) if (h.visible) h.scale.setScalar(h.userData.base + Math.sin(t * 5) * 0.025);
    }
  }
}
