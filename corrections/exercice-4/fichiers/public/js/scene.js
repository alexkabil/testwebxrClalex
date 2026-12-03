// Décor + objets interactifs. La couleur de l'utilisateur ne sert qu'à l'interaction :
// les objets sont neutres pour que sélection / survol ressortent.
import * as THREE from 'three';

export const FLOOR_HALF = 18; // demi-côté de la zone navigable (m)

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
  }

  /** Remplace tout le contenu (utilisé à l'arrivée / à la reconnexion : le `welcome` contient tous les objets). */
  load(defs) {
    for (const id of [...this.items.keys()]) this.remove(id);
    for (const def of defs) this.add(def);
  }

  /** EXERCICE 4 — ajoute UN objet (appelé par load() et par le message `objAdd`). Idempotent : un id déjà connu est ignoré. */
  add(def) {
    if (this.items.has(def.id)) return;
    const geo = geometryFor(def.shape, def.s);
    const mat = new THREE.MeshStandardMaterial({ color: 0xe6e8ef, roughness: 0.45, metalness: 0.1, emissive: 0x000000 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...def.p);
    mesh.userData.id = def.id;
    // Halo : coque légèrement agrandie, rendue à l'envers, couleur de l'utilisateur
    const halo = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, transparent: true, opacity: 0.95 }));
    halo.scale.setScalar(1.14);
    halo.visible = false;
    mesh.add(halo);
    this.group.add(mesh);
    this.meshes.push(mesh);
    this.items.set(def.id, {
      def, mesh, halo, sel: def.sel ?? null, hover: new Map(),
      spin: 0.15 + Math.random() * 0.25, phase: Math.random() * 6.28, baseY: def.p[1],
    });
    this.refresh(def.id);
  }

  /** EXERCICE 4 — retire un objet ET libère sa mémoire GPU ; il doit aussi quitter `meshes`, sinon le lancer de rayon voit un fantôme. */
  remove(id) {
    const it = this.items.get(id);
    if (!it) return;
    this.group.remove(it.mesh);
    it.mesh.geometry.dispose(); it.mesh.material.dispose(); it.halo.material.dispose();
    const i = this.meshes.indexOf(it.mesh);
    if (i >= 0) this.meshes.splice(i, 1);
    this.items.delete(id);
  }

  setSelected(id, userId) {
    const it = this.items.get(id);
    if (!it) return;
    it.sel = userId;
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
    if (it.sel) {
      const c = this.colorOf(it.sel);
      it.halo.visible = true;
      it.halo.material.color.set(c);
      m.emissive.set(c).multiplyScalar(0.35);
    } else {
      it.halo.visible = false;
      if (it.hoverColor) m.emissive.set(it.hoverColor).multiplyScalar(0.22);
      else m.emissive.setRGB(0, 0, 0);
    }
  }

  refreshAll() { for (const id of this.items.keys()) this.refresh(id); }

  update(t) {
    for (const it of this.items.values()) {
      it.mesh.rotation.y = t * it.spin + it.phase;
      it.mesh.position.y = it.baseY + Math.sin(t * 0.8 + it.phase) * 0.04;
      if (it.sel) it.halo.scale.setScalar(1.12 + Math.sin(t * 5) * 0.025);
    }
  }
}
