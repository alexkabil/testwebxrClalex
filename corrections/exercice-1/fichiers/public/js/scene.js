// Décor + objets interactifs. La couleur de l'utilisateur ne sert qu'à l'interaction :
// les objets sont neutres pour que sélection / survol ressortent.
import * as THREE from 'three';

export const FLOOR_HALF = 18; // demi-côté de la zone navigable (m)

// EXERCICE 1 — formes « de sélection », une par joueur (reconnaissable même sans voir la couleur).
export const SHAPE_BY_RANK = ['octa', 'icosa', 'torus', 'cone', 'cylinder', 'sphere', 'box'];
const SELECTED_SCALE = 1.25;   // échelle d'un objet sélectionné
const SCALE_RATE = 10;         // vitesse de l'animation (1/s) : plus grand = plus rapide

/** Forme associée à un joueur, déduite de son id ("u7" -> 7). Identique chez tous les clients. */
export function shapeForUser(userId) {
  const n = parseInt(String(userId).slice(1), 10) || 0;
  return SHAPE_BY_RANK[n % SHAPE_BY_RANK.length];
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
    this.shapeOf = shapeForUser;    // userId -> forme prise par l'objet sélectionné (remplaçable)
  }

  /** Libère la mémoire GPU d'un objet : TOUTES ses géométries (base + formes de sélection), matériaux. */
  disposeItem(it) {
    this.group.remove(it.mesh);
    for (const g of it.geos.values()) g.dispose();
    it.mesh.material.dispose();
    it.halo.material.dispose();
  }

  /** Change la géométrie du mesh ET du halo (qui doit rester de la même forme), avec un cache par forme. */
  applyShape(it, shape) {
    if (it.shape === shape) return;
    let g = it.geos.get(shape);
    if (!g) { g = geometryFor(shape, it.def.s * (shape === it.def.shape ? 1 : 1.1)); it.geos.set(shape, g); }
    it.mesh.geometry = g;
    it.halo.geometry = g;
    it.shape = shape;
  }

  /** Forme à afficher quand `userId` tient l'objet : celle du joueur, sauf si elle ressemble à la forme de base. */
  selectedShape(it, userId) {
    let s = this.shapeOf(userId) ?? SHAPE_BY_RANK[0];
    if (s === it.def.shape) s = SHAPE_BY_RANK[(SHAPE_BY_RANK.indexOf(s) + 1) % SHAPE_BY_RANK.length];
    return s;
  }

  load(defs) {
    for (const it of this.items.values()) this.disposeItem(it);
    this.items.clear();
    this.meshes.length = 0;
    for (const def of defs) {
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
        geos: new Map([[def.shape, geo]]), shape: def.shape, k: 1,
        spin: 0.15 + Math.random() * 0.25, phase: Math.random() * 6.28, baseY: def.p[1],
      });
      this.refresh(def.id);
    }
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
    // La forme dépend de l'état : sélectionné -> forme du propriétaire ; sinon forme d'origine.
    this.applyShape(it, it.sel ? this.selectedShape(it, it.sel) : it.def.shape);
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

  /** @param {number} t temps (s)   @param {number} dt durée de l'image (s) : rend l'animation indépendante du framerate */
  update(t, dt = 1 / 60) {
    const a = 1 - Math.exp(-SCALE_RATE * dt);   // lissage exponentiel : même résultat à 60 ou 90 images/s
    for (const it of this.items.values()) {
      it.k += ((it.sel ? SELECTED_SCALE : 1) - it.k) * a;
      it.mesh.scale.setScalar(it.k);            // le halo, enfant du mesh, suit
      it.mesh.rotation.y = t * it.spin + it.phase;
      it.mesh.position.y = it.baseY + Math.sin(t * 0.8 + it.phase) * 0.04;
      if (it.sel) it.halo.scale.setScalar(1.12 + Math.sin(t * 5) * 0.025);
    }
  }
}
