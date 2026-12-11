// Conversion de fichiers 3D dans le NAVIGATEUR de l'administrateur : .fbx (ou .glb) → un ou plusieurs .glb autonomes.
//
// Pourquoi côté navigateur ? Le serveur n'accepte et ne contrôle que du glTF binaire (.glb) : format ouvert, autonome, vérifiable (aucune
// URL externe, pas d'extension exotique). Un FBX est un format propriétaire complexe, impossible à valider simplement : on le lit ici
// avec le chargeur de three.js, puis on le ré-exporte en .glb, que le serveur contrôle comme n'importe quel .glb.
//
// Deux usages :
//   1. wholeToGlb()  : tout le fichier = UN modèle (avec ses animations) ;
//   2. sceneNodes() + nodeToGlb() : le fichier est une SCÈNE ; chaque objet de premier niveau devient un objet XR distinct, placé là où il
//      se trouve dans le fichier, avec ses paramètres (lus dans le nom du nœud, les propriétés personnalisées d'un .glb, ou saisis).
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { normalizeParams, parseNameParams, parseValueFor, applyClassDefaults, CLASS_INTERACTION_KEYS, UNITS, MODEL_EXTENSIONS } from './sceneparams.js';

export { normalizeParams, parseNameParams, parseValueFor, applyClassDefaults, CLASS_INTERACTION_KEYS, UNITS, MODEL_EXTENSIONS };

/* ---------------------------------------------------------------- lecture */
/** Attend que les textures chargées en arrière-plan (FBX : images intégrées) soient prêtes : sinon elles seraient exportées vides. */
async function waitTextures(root, ms = 8000) {
  const end = Date.now() + ms;
  const pending = () => {
    let n = 0;
    root.traverse((o) => {
      for (const m of [o.material].flat()) {
        if (!m) continue;
        for (const v of Object.values(m)) {
          if (!v?.isTexture) continue;
          const img = v.image;
          if (!img || (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && !img.complete)) n++;
        }
      }
    });
    return n;
  };
  while (pending() && Date.now() < end) await new Promise((r) => setTimeout(r, 60));
}

/** @returns {Promise<{root:THREE.Object3D, animations:THREE.AnimationClip[], unit:number, kind:'fbx'|'glb'}>} */
export async function readModelFile(file) {
  const buf = await file.arrayBuffer();
  if (/\.fbx$/i.test(file.name)) {
    let root;
    try { root = new FBXLoader().parse(buf, ''); } catch (e) { throw new Error(`FBX illisible : ${e.message || e}`); }
    await waitTextures(root);
    // FBX : « UnitScaleFactor » vaut 1 pour des centimètres (défaut des logiciels), 100 pour des mètres
    const f = Number(root.userData?.unitScaleFactor);
    const unit = Number.isFinite(f) && f > 0 ? f / 100 : 0.01;
    return { root, animations: root.animations || [], unit, kind: 'fbx' };
  }
  const gltf = await new GLTFLoader().parseAsync(buf, '');
  return { root: gltf.scene, animations: gltf.animations || [], unit: 1, kind: 'glb' };
}

/* ------------------------------------------------------------- exportation */
async function exportGlb(obj, animations = []) {
  const out = await new GLTFExporter().parseAsync(obj, { binary: true, animations, maxTextureSize: 2048 });
  if (!(out instanceof ArrayBuffer)) throw new Error('export glTF inattendu');
  return out;
}

/** Tout le fichier = un seul modèle (animations comprises). */
export async function wholeToGlb(parsed) {
  return exportGlb(parsed.root, parsed.animations);
}

/* ------------------------------------------------------------------- scène */
const hasMesh = (n) => { let f = false; n.traverse((o) => { if (o.isMesh) f = true; }); return f; };
const ownMesh = (n) => !!n.isMesh;

/**
 * Les objets de premier niveau d'une scène. Un fichier est souvent enveloppé dans un ou deux groupes (« RootNode », « Scene ») sans
 * contenu propre : on descend tant qu'il n'y a qu'un seul enfant et que celui-ci n'a pas de maillage propre.
 */
export function sceneNodes(parsed) {
  let level = parsed.root;
  for (let guard = 0; guard < 4; guard++) {
    const kids = level.children.filter((c) => !c.isLight && !c.isCamera);
    if (kids.length === 1 && !ownMesh(kids[0]) && kids[0].children.length) level = kids[0]; else break;
  }
  const out = [];
  for (const node of level.children) {
    if (node.isLight || node.isCamera || !hasMesh(node)) continue;
    const named = parseNameParams(node.name);
    const raw = { ...(node.userData?.xr ?? {}), ...Object.fromEntries(Object.entries(node.userData ?? {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))), ...named.params };
    out.push({ node, name: named.name, params: normalizeParams(raw) });
  }
  return out;
}

/**
 * Un nœud → un .glb centré sur sa boîte englobante (la position MONDE est rendue à part) et à l'échelle du monde `k` (mètres par unité du fichier).
 * @returns {{glb:ArrayBuffer, center:THREE.Vector3, size:THREE.Vector3}} dimensions et centre en mètres
 */
export async function nodeToGlb(node, k) {
  node.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(node);
  const center = box.getCenter(new THREE.Vector3()).multiplyScalar(k);
  const size = box.getSize(new THREE.Vector3()).multiplyScalar(k);
  const copy = cloneSkinned(node);
  const m = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z)
    .multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(node.matrixWorld);   // place + oriente + met à l'échelle : tout est « cuit » dans le modèle
  copy.matrixAutoUpdate = false;
  copy.matrix.copy(m);
  copy.matrixWorld.copy(m);
  return { glb: await exportGlb(copy), center, size };
}
