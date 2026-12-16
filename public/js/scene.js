// Décor + objets interactifs. La couleur de l'utilisateur ne sert qu'à l'interaction :
// les objets sont neutres pour que sélection / survol ressortent.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createMaterial, lightenOriginal, setShaderTime } from './materials.js';
import { computeAnim } from './animation.js';
import { mixColors } from './colormix.js';
import { log } from './logger.js';

export const FLOOR_HALF = 18;                 // rayon par défaut de la zone navigable (m)
export const floor = { half: FLOOR_HALF };    // rayon COURANT : réglé par l'administrateur (setFloorRadius), lu par les contrôles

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

/** (Re)construit le sol, la grille et l'anneau de limite pour un rayon donné. */
function fillFloor(env, r) {
  for (const c of [...env.children]) { env.remove(c); c.geometry?.dispose(); c.material?.dispose(); }
  const margin = Math.max(4, r * 0.2);
  env.add(new THREE.Mesh(
    new THREE.CircleGeometry(r + margin, 96).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x151a26, roughness: 0.95, metalness: 0 }),
  ));
  const cells = Math.min(Math.round(r * 2), 400);          // une case = 1 m (plus grande au-delà de 200 m de rayon)
  const grid = new THREE.GridHelper(r * 2, cells, 0x3b4a6b, 0x232c42);
  grid.position.y = 0.002;
  env.add(grid);
  const edge = new THREE.Mesh(                              // anneau de limite de la zone navigable
    new THREE.RingGeometry(r + 0.05, r + 0.2 + r * 0.004, 128).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x4d6bff }),
  );
  edge.position.y = 0.004;
  env.add(edge);
}

/** Change le rayon de la zone navigable (réglage de l'administrateur) : sol, grille et limite suivent. */
export function setFloorRadius(env, r) {
  floor.half = r;
  fillFloor(env, r);
}

export function buildEnvironment(scene) {
  scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x1a1d28, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(4, 10, 3);
  scene.add(sun);

  const env = new THREE.Group();
  env.name = 'environment';
  fillFloor(env, floor.half);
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

/** Formes « de sélection », une par joueur (on reconnaît qui tient l'objet même sans voir la couleur). */
export const SHAPE_BY_RANK = ['octa', 'icosa', 'torus', 'cone', 'cylinder', 'sphere', 'box'];
export function shapeForUser(userId) {                     // "u7" -> 7 -> forme n° 7 % 7 : identique chez tous les clients
  const n = parseInt(String(userId).slice(1), 10) || 0;
  return SHAPE_BY_RANK[n % SHAPE_BY_RANK.length];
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
    this._occ = null;         // cache de occluders() ; null = à reconstruire
    this.colorOf = () => '#ffffff';                    // résolu par main.js (userId -> couleur)
    this.meId = null;                                  // mon identifiant (pour mon propre survol)
    this.repr = { materials: 'full', animations: 'full' };   // lot E : `representation.byDevice` (qualité du rendu de CET appareil) — voir setRepresentation
    this.morphOn = true;                               // lot C : `interaction.byDevice.morph` — faux : sur CET appareil, un objet tenu ne change ni de forme ni de taille (l'attribut de l'objet reste exigé en plus)
    this.hoverBy = new Map();                          // userId -> Set d'objets pointés (MOI et les autres joueurs)
    this.shapeOf = shapeForUser;                       // userId -> forme prise par l'objet qu'il tient
    this.opts = { colorMix: 'additive', conflictColor: '#ffffff' };   // réglages de la scène (voir applyOptions)
    this.clock = () => performance.now() / 1000;       // remplacé par l'horloge du SERVEUR (main.js) : animations synchronisées
    this.wallClock = () => Date.now();                 // lot M3 : heure du SERVEUR en ms (main.js) — début d'un clip joué une fois (anim.clipAt)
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
      sel: def.sel ?? null, extra: [], haloBase: 1.14, shape: null, k: 1,
      cur: new THREE.Vector3(...def.p), target: new THREE.Vector3(...def.p),
      mat: null, matKey: '', bodyKey: '', baseEmissive: null, dims: { x: 1, y: 1, z: 1 },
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
    for (const h of it.extra) h.material.dispose();
    this.group.remove(it.root);
    this.items.delete(id);
    this._occ = null;
  }

  /** Met à jour un objet existant d'après la description du serveur (création si inconnu). */
  apply(def, first = false) {
    const it = this.items.get(def.id);
    if (!it) return this.add(def);
    it.def = def;
    it.sel = def.sel ?? null;
    const bodyKey = def.kind === 'model' ? `m:${def.model}` : `p:${def.shape}`;
    if (it.bodyKey !== bodyKey) this.buildBody(it, def, bodyKey);
    this.syncPickable(it);
    this._occ = null;
    const matKey = JSON.stringify([def.kind, def.material, this.repr.materials]);   // lot E : la qualité des matériaux fait partie de la clé (elle change : le matériau est refait)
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
    for (const h of it.extra) { it.root.remove(h); h.material.dispose(); }
    it.extra = [];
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
      it.haloBase = 1.12;
      it.root.add(it.halo);
      const token = it.token;
      this.getModel(def.model).then((gltf) => {
        if (it.token !== token || !this.items.has(it.id)) return;
        this.attachModel(it, gltf);
      }).catch((e) => log('error', 'model', `Chargement du modèle ${def.model} impossible : ${e.message || e}`));
    } else {
      const geo = unitGeometry(def.shape);              // partagée : jamais libérée avec l'objet
      geo.computeBoundingBox();
      const bb = geo.boundingBox.getSize(new THREE.Vector3());
      it.dims = { x: bb.x, y: bb.y, z: bb.z };
      it.pick = it.body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
      it.root.add(it.body);
      it.halo = new THREE.Mesh(geo, it.haloMat);
      it.halo.scale.setScalar(1.14);
      it.haloBase = 1.14;
      it.shape = def.shape;
      it.root.add(it.halo);
    }
    it.pick.userData.id = it.id;
    it.matKey = '';                                      // force la réapplication du matériau sur le nouveau corps
  }

  /**
   * Un objet NON sélectionnable (décor : une ville, un sol…) n'est pas dans la liste des objets visables : on ne peut ni le survoler ni le
   * sélectionner. Il ARRÊTE pourtant le rayon (voir occluders) : on ne vise pas à travers un mur.
   */
  syncPickable(it) {
    if (!it.pick) return;
    const want = it.def.selectable !== false;
    const i = this.meshes.indexOf(it.pick);
    if (want && i < 0) this.meshes.push(it.pick);
    else if (!want && i >= 0) { this.meshes.splice(i, 1); this.refresh(it.id); }
  }

  /**
   * Les objets qui ARRÊTENT le rayon sans être sélectionnables : le décor (ville, sol, murs…). Pour un modèle ce sont ses vrais maillages
   * (pas une boîte : on doit pouvoir viser à travers une fenêtre). Un objet dont `blocksRay` est faux est ignoré (sol géant, décor creux…).
   * Liste mise en cache, reconstruite quand un objet change.
   */
  occluders() {
    if (this._occ) return this._occ;
    const out = [];
    for (const it of this.items.values()) {
      if (it.def?.selectable !== false || it.def.blocksRay === false) continue;
      if (it.def.kind === 'model') out.push(...it.meshes); else if (it.pick) out.push(it.pick);
    }
    return (this._occ = out);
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
    const k = 2 / (Math.max(size.x, size.y, size.z) || 1);      // 2 unités dans la plus grande dimension : taille réelle = 2·s mètres
    it.dims = { x: size.x * k, y: size.y * k, z: size.z * k };  // dimensions normalisées (avant l'échelle de l'objet)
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
    it.extra.forEach((h) => { h.geometry = haloGeo; });
    it.haloBase = 1;
    it.halo.scale.setScalar(1);
    oldGeos.forEach((g) => g.dispose());

    this._occ = null;                                   // les vrais maillages sont maintenant connus
    it.clips = gltf.animations || [];
    it.mixer = it.clips.length ? new THREE.AnimationMixer(inst) : null;
    it.clipKey = '';
    this.applyMaterial(it);
    this.updateClip(it);
    this.refresh(it.id);
  }

  /**
   * Lot E : qualité du rendu de CET appareil (`representation.byDevice` servi par le serveur ; `{ materials, animations }` bornés). Purement local : ni l'état partagé, ni les droits.
   * Les matériaux sont refaits quand leur qualité change ; les animations (mouvements calculés depuis l'horloge du serveur, clips de modèles) sont seulement lues autrement par `update`.
   * @returns {boolean} vrai si quelque chose a changé
   */
  setRepresentation({ materials = 'full', animations = 'full' } = {}) {
    if (this.repr.materials === materials && this.repr.animations === animations) return false;
    const matChanged = this.repr.materials !== materials;
    this.repr = { materials, animations };
    if (matChanged) for (const it of this.items.values()) if (it.def) { it.matKey = ''; this.apply(it.def); }
    for (const it of this.items.values()) if (it.action) it.mixer.setTime(animations === 'full' ? this.clock() : 0);   // clip : pose de départ si l'appareil ne les joue plus
    return true;
  }

  /** Clip d'animation du modèle (def.anim.clip) : joué en continu, pilotée par l'horloge partagée (voir update). */
  updateClip(it) {
    const name = it.def?.kind === 'model' && it.def.category === 'animated' ? it.def.anim.clip : '';
    const once = !!name && it.def.anim.once === true && Number.isFinite(it.def.anim.clipAt);   // lot M3 : playClip { once: true }
    const key = once ? `${name}@${it.def.anim.clipAt}` : name;
    if (!it.mixer || it.clipKey === key) return;
    it.clipKey = key;
    it.clipAt = once ? it.def.anim.clipAt : null;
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
    it.mat = def.kind === 'model' && def.material.type === 'original' ? null : createMaterial(def.material, this.repr.materials);
    it.baseEmissive = it.mat?.emissive ? it.mat.emissive.clone() : null;
    this.applyMaterial(it);
  }

  applyMaterial(it) {
    if (it.def.kind === 'model') {
      for (const m of it.meshes) m.material = it.mat ?? (this.repr.materials === 'light' ? lightenOriginal(m.userData._orig) : m.userData._orig);     // null = matériaux d'origine du fichier (lot E : en version légère si l'appareil le demande)
    } else if (it.body) {
      it.body.material = it.mat;
    }
  }

  /* -------------------------------------------------------------- sélection */
  /** Propriétaire d'un objet (un seul : le dernier qui a sélectionné). */
  setSelected(id, userId) {
    const it = this.items.get(id);
    if (!it) return;
    it.sel = userId;
    this.refresh(id);
  }

  /** Les objets que `uid` pointe (moi ou un autre joueur). Le survol COMMUN de plusieurs joueurs mélange leurs couleurs. */
  setHoverOf(uid, ids) {
    const prev = this.hoverBy.get(uid) ?? new Set();
    const next = new Set(ids);
    if (next.size) this.hoverBy.set(uid, next); else this.hoverBy.delete(uid);
    for (const id of new Set([...prev, ...next])) if (prev.has(id) !== next.has(id)) this.refresh(id);
  }

  setLocalHover(ids) { if (this.meId) this.setHoverOf(this.meId, ids); }

  /** Réglages de la scène : mode de mélange des couleurs et couleur de conflit. (Le changement de forme est un attribut de chaque objet.) */
  applyOptions({ colorMix, conflictColor } = {}) {
    const next = { colorMix: colorMix ?? this.opts.colorMix, conflictColor: conflictColor ?? this.opts.conflictColor };
    if (JSON.stringify(next) === JSON.stringify(this.opts)) return;
    this.opts = next;
    this.refreshAll();
  }

  ensureExtraHalos(it, n) {
    while (it.extra.length < n) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, transparent: true, opacity: 0.4, depthWrite: false });
      const h = new THREE.Mesh(it.halo.geometry, m);
      h.visible = false;
      it.root.add(h);
      it.extra.push(h);
    }
  }

  /** Forme affichée : celle de l'objet, ou — s'il est tenu et que la scène l'autorise — celle de son propriétaire (formes simples seulement). */
  applyShape(it) {
    if (it.def?.kind !== 'primitive' || !it.body) return;
    let shape = it.def.shape;
    if (this.morphOn && it.def.morph !== false && it.sel) {            // attribut de l'objet (case à cocher de l'administrateur) ET réglage de l'appareil (lot C)
      shape = this.shapeOf(it.sel);
      if (shape === it.def.shape) shape = SHAPE_BY_RANK[(SHAPE_BY_RANK.indexOf(shape) + 1) % SHAPE_BY_RANK.length];   // sinon rien ne changerait
    }
    if (it.shape === shape) return;
    const g = unitGeometry(shape);                      // géométries unitaires PARTAGÉES : rien à libérer
    it.body.geometry = g; it.halo.geometry = g;
    it.extra.forEach((h) => { h.geometry = g; });
    it.shape = shape;
  }

  /**
   * Apparence d'un objet = propriétaire (s'il y en a un) + joueurs qui le SURVOLENT. Les participants sont dessinés avec le mode de
   * mélange de la scène : additif / moyenne (un halo de la couleur mélangée), couleur fixe de conflit, ou anneaux (un halo par joueur).
   * Un propriétaire donne un halo net ; un simple survol, un halo léger.
   */
  refresh(id) {
    const it = this.items.get(id);
    if (!it || !it.halo) return;
    const owner = it.sel;
    const hovering = [...this.hoverBy].filter(([uid, set]) => uid !== owner && set.has(id)).map(([uid]) => uid);
    const parts = (owner ? [owner] : []).concat(hovering);
    const colors = parts.map((u) => this.colorOf(u));
    const mode = this.opts.colorMix;
    for (const h of [it.halo, ...it.extra]) h.visible = false;
    let tint = null;
    if (parts.length) {
      const show = (h, color, opacity, scale) => { h.visible = true; h.material.color.set(color); h.material.opacity = opacity; h.scale.setScalar(scale); };
      if (mode === 'rings' && parts.length > 1) {
        this.ensureExtraHalos(it, parts.length - 1);
        [it.halo, ...it.extra].forEach((h, i) => { if (i < parts.length) show(h, colors[i], i === 0 && owner ? 0.95 : 0.4, it.haloBase * (1 + 0.07 * i)); });
        tint = mixColors(colors, 'additive');
      } else {
        tint = mixColors(colors, mode, this.opts.conflictColor);
        show(it.halo, tint, owner ? 0.95 : 0.3, it.haloBase);
      }
    }
    // teinte d'émission (matériaux qui en ont) : ajoutée à l'émission choisie par l'administrateur
    const m = it.mat;
    if (m?.emissive && it.baseEmissive) {
      m.emissive.copy(it.baseEmissive);
      if (tint) m.emissive.add(this._c.set(tint).multiplyScalar(owner ? 0.35 : 0.22));
    }
    this.applyShape(it);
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
      const anim = def.category === 'animated' && this.repr.animations !== 'off' ? computeAnim(def.anim, T) : null;   // lot E : `animations: 'off'` = rien ne bouge sur cet appareil
      it.root.position.set(it.cur.x + (anim?.dx ?? 0), it.cur.y + (anim?.dy ?? 0), it.cur.z + (anim?.dz ?? 0));
      this._e.set(deg(def.r[0]), deg(def.r[1]), deg(def.r[2]));
      it.root.quaternion.setFromEuler(this._e);
      if (anim?.spinAngle) it.root.quaternion.multiply(this._q.setFromAxisAngle(AXES[anim.spinAxis], anim.spinAngle));
      it.k += (((this.morphOn && def.morph !== false && it.sel) ? 1.25 : 1) - it.k) * (1 - Math.exp(-10 * dt));   // grossit en douceur quand il est tenu
      it.root.scale.setScalar(def.s * (anim?.scale ?? 1) * it.k);
      if (it.action && this.repr.animations === 'full') {
        if (it.clipAt === null || it.clipAt === undefined) it.mixer.setTime(T);
        else {   // lot M3 : joué UNE fois depuis clipAt, puis figé sur sa dernière image (même instant chez tous les clients)
          const d = it.action.getClip().duration;
          it.action.time = Math.min(Math.max(0, (this.wallClock() - it.clipAt) / 1000), Math.max(0, d - 1e-3));
          it.mixer.update(0);
        }
      }   // lot E : « reduced » et « off » ne jouent pas les clips ; clip du modèle : position DÉDUITE de l'horloge, donc synchronisée
      if (it.sel && it.halo?.visible) it.haloMat.opacity = 0.85 + Math.sin(T * 5) * 0.1;
    }
  }
}
