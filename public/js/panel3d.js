// Pupitre 3D dans la scène : boutons en volume pour ajouter / retirer des objets. Réservé aux « éditeurs » (droit donné par
// l'administrateur) : pour les autres joueurs il est caché ET le serveur refuse leurs demandes.
//
// Les boutons sont de vrais objets 3D (des Mesh). Chacun porte sa fonction dans `mesh.userData.ui` : le lancer de rayon de
// Controls les traite donc exactement comme les objets sélectionnables (même rayon, même gâchette, même clic souris).
import * as THREE from 'three';

const SHAPE_LABELS = [
  ['box', 'Cube'], ['sphere', 'Sphère'], ['icosa', 'Icosaèdre'],
  ['cylinder', 'Cylindre'], ['torus', 'Tore'], ['cone', 'Cône'],
  ['octa', 'Octaèdre'],
];

function labelTexture(text, { w = 320, h = 100, bg = '#1b2440', fg = '#ffffff', size = 46 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = `600 ${size}px system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 2, w - 24);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, canvas: c, g };
}

/**
 * @param {THREE.Scene} scene
 * @param {{onAdd:(shape:string)=>void, onRemoveMine:()=>void}} opts
 */
export function createPanel3D(scene, { onAdd, onRemoveMine }) {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 1.0, 16), new THREE.MeshStandardMaterial({ color: 0x2a3150, roughness: 0.7 }));   // hauteur 1 m, étirée selon la hauteur réglée
  post.position.y = 0.5;
  root.add(post);

  // Tablette orientable : elle se tourne vers l'observateur LOCAL (chacun fait tourner SA copie : rien à synchroniser)
  const board = new THREE.Group();
  board.position.y = 1.12;
  root.add(board);
  board.add(new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.66, 0.04), new THREE.MeshStandardMaterial({ color: 0x10152a, roughness: 0.6, metalness: 0.2 })));

  const meshes = [];                 // les boutons : c'est ce qu'on donne au Raycaster
  const buttons = [];
  const addButton = (label, x, y, w, onPress, opts) => {
    const { tex } = labelTexture(label, { w: Math.round(w * 940), h: 100, ...opts });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, 0.03), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0x000000 }));
    mesh.position.set(x, y, 0.035);
    mesh.userData.ui = onPress;      // <- « je suis un bouton » + l'action à lancer
    board.add(mesh); meshes.push(mesh);
    buttons.push({ mesh, baseZ: mesh.position.z, pressedUntil: 0 });
  };

  const title = labelTexture('Ajouter un objet', { w: 640, h: 80, bg: '#10152a', size: 40 });
  const titleMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.60, 0.075), new THREE.MeshBasicMaterial({ map: title.tex }));
  titleMesh.position.set(-0.26, 0.26, 0.022);
  board.add(titleMesh);
  const counter = labelTexture('– / –', { w: 320, h: 80, bg: '#10152a', fg: '#9fd4ff', size: 40 });
  const counterMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 0.075), new THREE.MeshBasicMaterial({ map: counter.tex }));
  counterMesh.position.set(0.43, 0.26, 0.022);
  board.add(counterMesh);

  SHAPE_LABELS.forEach(([shape, label], i) => addButton(label, ((i % 3) - 1) * 0.375, 0.13 - Math.floor(i / 3) * 0.13, 0.34, () => onAdd(shape)));
  addButton('Retirer ma sélection', 0.1875, 0.13 - 2 * 0.13, 0.71, () => onRemoveMine(), { bg: '#5a1e24', size: 40 });

  const hoverColor = new THREE.Color();
  return {
    group: root,
    meshes,
    get visible() { return root.visible; },

    /** Affiche le pupitre à (x, z) — ou le cache. Les boutons n'existent pour le lancer de rayon que s'il est affiché. */
    /** Affiche le pupitre à (x, z), tablette à la hauteur `h` (m) — ou le cache. */
    show(on, x = 0, z = 0, h = 1.12) {
      root.visible = on; root.position.set(x, 0, z);
      board.position.y = h;
      post.scale.y = Math.max(0.05, h - 0.35); post.position.y = post.scale.y / 2;   // le pied s'arrête sous la tablette
    },

    setHover(set, color) {
      hoverColor.set(color);
      for (const b of buttons) {
        if (set.has(b.mesh)) b.mesh.material.emissive.copy(hoverColor).multiplyScalar(0.55);
        else b.mesh.material.emissive.setRGB(0, 0, 0);
      }
    },

    pressed(mesh) {
      const b = buttons.find((x) => x.mesh === mesh);
      if (b) b.pressedUntil = performance.now() + 120;
    },

    setCount(n, max) {
      const g = counter.g;
      g.fillStyle = '#10152a'; g.fillRect(0, 0, 320, 80);
      g.fillStyle = n >= max ? '#ff7b7b' : '#9fd4ff';
      g.font = '600 40px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(`${n} / ${max}`, 160, 42);
      counter.tex.needsUpdate = true;
    },

    /** À chaque image : tourne la tablette vers la caméra, anime l'enfoncement des boutons. */
    update(camPos, now) {
      if (!root.visible) return;
      board.rotation.set(-0.3, Math.atan2(camPos.x - root.position.x, camPos.z - root.position.z), 0, 'YXZ');
      for (const b of buttons) b.mesh.position.z = b.baseZ - (now < b.pressedUntil ? 0.02 : 0);
    },
  };
}
