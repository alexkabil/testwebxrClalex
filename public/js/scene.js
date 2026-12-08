// Décor + objets interactifs. La couleur de l'utilisateur ne sert qu'à l'interaction :
// les objets sont neutres pour que sélection / survol ressortent.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createMaterial, setShaderTime } from './materials.js';
import { computeAnim } from './animation.js';
import { log } from './logger.js';

export const FLOOR_HALF = 18; // demi-côté de la zone navigable (m)

export function geometryFor(shape, s) {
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

/**
 * Éclairage d'ENVIRONNEMENT (carte de reflets générée une fois au démarrage) : sans lui, un matériau métallique n'a rien à
 * refléter et paraît noir. Une petite « pièce » neutre suffit : les métaux, vernis et verres retrouvent des reflets.
 */
export function applyEnvironmentMap(renderer, scene, intensity = 0.3) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = intensity;
  room.dispose?.();
  pmrem.dispose();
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

/** Géométries UNITAIRES partagées : la taille vient de l'échelle de l'objet (def.s), pas de la géométrie. */
const unitGeos = new Map();
export function unitGeometry(shape) {
  let g = unitGeos.get(shape);
  if (!g) { g = geometryFor(shape, 1); unitGeos.set(shape, g); }
  return g;
}

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const deg = THREE.MathUtils.degToRad;

/**
 * Les objets interactifs de la scène.
 *
 * Un objet = un `root` (position, rotation, échelle, animation) contenant :
 *   - `body` : ce qu'on voit (un Mesh pour une forme simple, un Group pour un modèle .glb) ;
 *   - `pick` : le Mesh donné au lancer de rayon (le corps lui-même pour une forme, une boîte invisible pour un modèle) ;
 *   - `halo` : coque colorée affichée à la sélection (couleur du propriétaire) et au survol (ma couleur).
 *
 * L'état vient du serveur (`def` : voir shared.js). `apply(def)` met à jour À CHAUD : seul ce qui a changé est reconstruit.
 */
export class SceneObjects {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.items = new Map();   // id -> item
    this.meshes = [];         // les `pick` : liste donnée au Raycaster (chaque mesh porte userData.id)
    this.colorOf = () => '#ffffff';                    // résolu par main.js (userId -> couleur)
    this.clock = () => performance.now() / 1000;       // remplacé par l'horloge du SERVEUR (main.js) : animations synchronisées
    this.loader = new GLTFLoader();
    this.modelCache = new Map();                       // id de modèle -> Promise<gltf>
    this._c = new THREE.Color();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
  }

  /* ------------------------------------------------------------ cycle de vie */
  load(defs) {
    for (const id of [...this.items.keys()]) this.remove(id);
    for (const def of defs) this.add(def);
  }

  add(def) {
    if (this.items.has(def.id)) return this.apply(def);
    const root = new THREE.Group();
    this.group.add(root);
    const it = {
      id: def.id, def: null, root, body: null, pick: null, halo: null,
      haloMat: new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, transparent: true, opacity: 0.95, depthWrite: false }),
      sel: def.sel ?? null, hoverColor: null,
      cur: new THREE.Vector3(...def.p), target: new THREE.Vector3(...def.p),
      mat: null, matKey: '', bodyKey: '', baseEmissive: null,
      holder: null, meshes: [], mixer: null, clips: [], clipKey: '', token: 0, ownedGeos: [],
    };
    this.items.set(def.id, it);
    this.apply(def, true);
  }

  remove(id) {
    const it = this.items.get(id);
    if (!it) return;
    it.token++;                                        // annule un chargement de modèle en cours
    this.disposeBody(it);
    it.mat?.dispose();
    it.haloMat.dispose();
    this.group.remove(it.root);
    this.items.delete(id);
  }

  /** Met à jour un objet existant d'après la description du serveur (création si inconnu). */
  apply(def, first = false) {
    const it = this.items.get(def.id);
    if (!it) return this.add(def);
    it.def = def;
    it.sel = def.sel ?? null;
    const bodyKey = def.kind === 'model' ? `m:${def.model}` : `p:${def.shape}`;
    if (it.bodyKey !== bodyKey) this.buildBody(it, def, bodyKey);
    const matKey = JSON.stringify([def.kind, def.material]);
    if (it.matKey !== matKey) this.buildMaterial(it, def, matKey);
    this.updateClip(it);
    it.target.set(...def.p);
    if (first) it.cur.copy(it.target);              // sinon : glissement fluide vers la nouvelle position (déplacement par l'admin)
    this.refresh(def.id);
    this.update(0);                                  // positionne tout de suite (évite une image mal placée)
  }

  /* ------------------------------------------------------------------ corps */
  disposeBody(it) {
    if (it.pick) { const i = this.meshes.indexOf(it.pick); if (i >= 0) this.meshes.splice(i, 1); }
    if (it.body) it.root.remove(it.body);
    if (it.pick && it.pick !== it.body) it.root.remove(it.pick);
    if (it.halo) it.root.remove(it.halo);
    for (const g of it.ownedGeos) g.dispose();
    it.ownedGeos = [];
    if (it.mixer) { it.mixer.stopAllAction(); it.mixer = null; }
    it.body = it.pick = it.halo = it.holder = null;
    it.meshes = [];
    it.clips = []; it.clipKey = '';
  }

  buildBody(it, def, key) {
    it.bodyKey = key;
    this.disposeBody(it);
    it.token++;
    if (def.kind === 'model') {
      // En attendant le chargement : boîte invisible (cliquable) + halo en boîte ; remplacés à l'arrivée du modèle
      const geo = new THREE.BoxGeometry(1, 1, 1);
      it.ownedGeos.push(geo);
      it.pick = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ visible: false }));
      it.pick.visible = false;     // le Raycaster ne regarde pas « visible » : la boîte reste cliquable
      it.root.add(it.pick);
      it.halo = new THREE.Mesh(geo, it.haloMat);
      it.halo.scale.setScalar(1.12);
      it.root.add(it.halo);
      const token = it.token;
      this.getModel(def.model).then((gltf) => {
        if (it.token !== token || !this.items.has(it.id)) return;
        this.attachModel(it, gltf);
      }).catch((e) => log('error', 'model', `Chargement du modèle ${def.model} impossible : ${e.message || e}`));
    } else {
      const geo = unitGeometry(def.shape);              // partagée : jamais libérée avec l'objet
      it.pick = it.body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
      it.root.add(it.body);
      it.halo = new THREE.Mesh(geo, it.haloMat);
      it.halo.scale.setScalar(1.14);
      it.root.add(it.halo);
    }
    it.pick.userData.id = it.id;
    this.meshes.push(it.pick);
    it.matKey = '';                                      // force la réapplication du matériau sur le nouveau corps
  }

  getModel(id) {
    let p = this.modelCache.get(id);
    if (!p) {
      p = this.loader.loadAsync(`/models/${id}.glb`);
      this.modelCache.set(id, p);
      p.catch(() => this.modelCache.delete(id));        // un échec ne reste pas en cache
    }
    return p;
  }

  /** Centre le modèle, le ramène à 1 m dans sa plus grande dimension (la taille réelle vient de def.s), prépare les clips. */
  attachModel(it, gltf) {
    const inst = cloneSkinned(gltf.scene);
    const box = new THREE.Box3().setFromObject(inst);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const k = 1 / (Math.max(size.x, size.y, size.z) || 1);
    inst.position.copy(center).negate();
    const holder = new THREE.Group();
    holder.scale.setScalar(k);
    holder.add(inst);
    it.root.add(holder);
    it.body = it.holder = holder;
    it.meshes = [];
    holder.traverse((o) => { if (o.isMesh) { o.userData._orig = o.material; it.meshes.push(o); } });

    // la boîte invisible épouse le modèle
    const sx = Math.max(size.x * k, 0.02), sy = Math.max(size.y * k, 0.02), sz = Math.max(size.z * k, 0.02);
    const pickGeo = new THREE.BoxGeometry(sx, sy, sz);
    const haloGeo = new THREE.BoxGeometry(sx * 1.1, sy * 1.1, sz * 1.1);
    const oldGeos = it.ownedGeos;
    it.ownedGeos = [pickGeo, haloGeo];
    it.pick.geometry = pickGeo;
    it.halo.geometry = haloGeo;
    it.halo.scale.setScalar(1);
    oldGeos.forEach((g) => g.dispose());

    it.clips = gltf.animations || [];
    it.mixer = it.clips.length ? new THREE.AnimationMixer(inst) : null;
    it.clipKey = '';
    this.applyMaterial(it);
    this.updateClip(it);
    this.refresh(it.id);
  }

  /** Clip d'animation du modèle (def.anim.clip) : joué en continu, pilotée par l'horloge partagée (voir update). */
  updateClip(it) {
    const name = it.def?.kind === 'model' && it.def.category === 'animated' ? it.def.anim.clip : '';
    if (!it.mixer || it.clipKey === name) return;
    it.clipKey = name;
    it.mixer.stopAllAction();
    it.action = null;
    if (!name) return;
    const clip = it.clips.find((c) => c.name === name) || (name === '*' ? it.clips[0] : null);
    if (clip) { it.action = it.mixer.clipAction(clip); it.action.play(); }
  }

  /* --------------------------------------------------------------- matériau */
  buildMaterial(it, def, key) {
    it.matKey = key;
    it.mat?.dispose();
    it.mat = def.kind === 'model' && def.material.type === 'original' ? null : createMaterial(def.material);
    it.baseEmissive = it.mat?.emissive ? it.mat.emissive.clone() : null;
    this.applyMaterial(it);
  }

  applyMaterial(it) {
    if (it.def.kind === 'model') {
      for (const m of it.meshes) m.material = it.mat ?? m.userData._orig;     // null = matériaux d'origine du fichier
    } else if (it.body) {
      it.body.material = it.mat;
    }
  }

  /* -------------------------------------------------------------- sélection */
  setSelected(id, userId) {
    const it = this.items.get(id);
    if (!it) return;
    it.sel = userId;
    this.refresh(id);
  }

  /** Survol local : coque légère dans MA couleur (le halo plein est réservé à la sélection). */
  setHover(ids, color) {
    for (const [oid, it] of this.items) {
      const want = ids.has(oid) ? color : null;
      if (it.hoverColor !== want) { it.hoverColor = want; this.refresh(oid); }
    }
  }

  refresh(id) {
    const it = this.items.get(id);
    if (!it || !it.halo) return;
    const color = it.sel ? this.colorOf(it.sel) : it.hoverColor;
    it.halo.visible = !!color;
    if (color) { it.haloMat.color.set(color); it.haloMat.opacity = it.sel ? 0.95 : 0.3; }
    // teinte d'émission (matériaux qui en ont) : ajoutée à l'émission choisie par l'administrateur
    const m = it.mat;
    if (m?.emissive && it.baseEmissive) {
      m.emissive.copy(it.baseEmissive);
      if (color) m.emissive.add(this._c.set(color).multiplyScalar(it.sel ? 0.35 : 0.22));
    }
  }

  refreshAll() { for (const id of this.items.keys()) this.refresh(id); }

  /* --------------------------------------------------------------- animation */
  /** @param {number} dt durée de l'image (s). Le TEMPS des animations vient de this.clock() : le même chez tous les clients. */
  update(dt) {
    const T = this.clock();
    setShaderTime(T);
    const k = 1 - Math.exp(-dt * 18);
    for (const it of this.items.values()) {
      const def = it.def;
      if (!def) continue;
      if (dt > 0) it.cur.lerp(it.target, k);
      const anim = def.category === 'animated' ? computeAnim(def.anim, T) : null;
      it.root.position.set(it.cur.x + (anim?.dx ?? 0), it.cur.y + (anim?.dy ?? 0), it.cur.z + (anim?.dz ?? 0));
      this._e.set(deg(def.r[0]), deg(def.r[1]), deg(def.r[2]));
      it.root.quaternion.setFromEuler(this._e);
      if (anim?.spinAngle) it.root.quaternion.multiply(this._q.setFromAxisAngle(AXES[anim.spinAxis], anim.spinAngle));
      it.root.scale.setScalar(def.s * (anim?.scale ?? 1));
      if (it.action) it.mixer.setTime(T);              // clip du modèle : position DÉDUITE de l'horloge, donc synchronisée
      if (it.sel && it.halo?.visible) it.haloMat.opacity = 0.85 + Math.sin(T * 5) * 0.1;
    }
  }
}
