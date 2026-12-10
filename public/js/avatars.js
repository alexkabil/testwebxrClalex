// Avatars distants : tête, mains/rayons (dans la couleur de l'utilisateur), étiquette de nom.
import * as THREE from 'three';

/** `agent` : un AGENT virtuel (phase 4) porte une pastille « AGENT » sur son étiquette (et un corps, voir Avatar). */
function labelSprite(name, color, agent = false) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(10,12,20,0.78)';
  g.beginPath(); g.roundRect(8, 16, 496, 96, 40); g.fill();
  g.fillStyle = color;
  g.beginPath(); g.arc(64, 64, 22, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff';
  g.font = '600 52px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(name, 104, 66, agent ? 250 : 380);
  if (agent) {
    g.fillStyle = color;
    g.beginPath(); g.roundRect(354, 34, 138, 60, 20); g.fill();
    g.fillStyle = '#0b0d14';
    g.font = '700 38px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText('AGENT', 423, 66, 120);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(0.5, 0.125, 1);
  return sp;
}

class Avatar {
  constructor(user) {
    this.user = user;
    this.group = new THREE.Group();
    this.color = new THREE.Color(user.color);
    this.headTarget = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.hasPose = false;

    const mat = new THREE.MeshStandardMaterial({ color: this.color, roughness: 0.4, emissive: this.color, emissiveIntensity: 0.25 });
    this.head = new THREE.Group();
    this.head.add(new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 16), mat));
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.07, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x0b0d14, roughness: 0.2, metalness: 0.6 }),
    );
    visor.position.set(0, 0.01, -0.09);
    this.head.add(visor);
    this.group.add(this.head);

    this.label = labelSprite(user.name, user.color, !!user.agent);
    this.group.add(this.label);
    // un agent n'a pas de manettes : un corps (capsule translucide du sol à la tête) et une antenne le distinguent d'un humain, même de loin
    if (user.agent) {
      const bodyMat = new THREE.MeshStandardMaterial({ color: this.color, roughness: 0.6, transparent: true, opacity: 0.38, emissive: this.color, emissiveIntensity: 0.15 });
      this.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.95, 6, 14), bodyMat);
      this.group.add(this.body);
      this.antenna = new THREE.Group();
      this.antenna.add(new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 6), mat));
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), mat);
      tip.position.y = 0.09;
      this.antenna.add(tip);
      this.group.add(this.antenna);
      this.bodyMat = bodyMat;
    }

    // Volume invisible donné au lancer de rayon des AUTRES joueurs : on peut pointer un joueur, et il arrête le rayon (on ne vise pas à
    // travers lui). Cylindre du sol à la tête, mis à jour dans update(). Marqué `userData.uid`.
    this.pick = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1, 10), new THREE.MeshBasicMaterial({ visible: false }));
    this.pick.visible = false;
    this.pick.userData.uid = user.id;
    this.group.add(this.pick);

    this.handMat = mat;
    this.rayMat = new THREE.LineBasicMaterial({ color: this.color });
    this.hands = [];
    this.tipMats = [];   // matériaux des points d'impact (un par main) : à recolorer aussi
    this.nameCache = user.name;
  }

  /** Recolore l'avatar à chaud : tête/mains (matériau partagé), rayon, points d'impact. */
  setColor(hex) {
    this.color.set(hex);
    this.handMat.color.set(hex);
    this.handMat.emissive.set(hex);
    this.bodyMat?.color.set(hex); this.bodyMat?.emissive.set(hex);
    this.rayMat.color.set(hex);
    for (const m of this.tipMats) m.color.set(hex);
  }

  ensureHand(i) {
    if (this.hands[i]) return this.hands[i];
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.13), this.handMat);
    body.position.z = 0.02;
    g.add(body);
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    const ray = new THREE.Line(rayGeo, this.rayMat);
    g.add(ray);
    const tipMat = new THREE.MeshBasicMaterial({ color: this.color });
    this.tipMats.push(tipMat);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 8), tipMat);
    g.add(tip);
    this.group.parent?.add(g); // ajoutés à la scène (poses en repère monde)
    const h = { g, ray, tip, target: { p: new THREE.Vector3(), q: new THREE.Quaternion(), d: 1 }, init: false };
    this.hands[i] = h;
    return h;
  }

  setPose(pose) {
    const h = pose.h;
    this.headTarget.p.set(h[0], h[1], h[2]);
    this.headTarget.q.set(h[3], h[4], h[5], h[6]);
    if (!this.hasPose) {
      this.head.position.copy(this.headTarget.p);
      this.head.quaternion.copy(this.headTarget.q);
      this.hasPose = true;
      this.group.visible = true;
    }
    const n = pose.c.length;
    for (let i = 0; i < n; i++) {
      const c = pose.c[i];
      const hand = this.ensureHand(i);
      hand.target.p.set(c[0], c[1], c[2]);
      hand.target.q.set(c[3], c[4], c[5], c[6]);
      hand.target.d = c[7];
      hand.g.visible = true;
      if (!hand.init) { hand.g.position.copy(hand.target.p); hand.g.quaternion.copy(hand.target.q); hand.init = true; }
    }
    for (let i = n; i < this.hands.length; i++) if (this.hands[i]) this.hands[i].g.visible = false;
  }

  update(k) {
    if (!this.hasPose) return;
    this.head.position.lerp(this.headTarget.p, k);
    this.head.quaternion.slerp(this.headTarget.q, k);
    this.label.position.set(this.head.position.x, this.head.position.y + (this.antenna ? 0.45 : 0.3), this.head.position.z);
    if (this.body) {
      this.body.position.set(this.head.position.x, Math.max(0.5, this.head.position.y - 0.62), this.head.position.z);
      this.antenna.position.set(this.head.position.x, this.head.position.y + 0.2, this.head.position.z);
    }
    const top = this.head.position.y + 0.15;
    this.pick.position.set(this.head.position.x, top / 2, this.head.position.z);
    this.pick.scale.y = Math.max(0.3, top);
    this.pick.updateMatrixWorld(true);
    for (const h of this.hands) {
      if (!h || !h.g.visible) continue;
      h.g.position.lerp(h.target.p, k);
      h.g.quaternion.slerp(h.target.q, k);
      h.ray.scale.z = h.target.d;
      h.tip.position.z = -h.target.d;
    }
  }

  dispose(scene) {
    scene.remove(this.group);
    for (const h of this.hands) if (h) scene.remove(h.g);
    this.group.traverse((o) => {
      o.geometry?.dispose();
      if (o.material) { o.material.map?.dispose(); o.material.dispose(); }
    });
    for (const h of this.hands) h?.g.traverse((o) => { o.geometry?.dispose(); });
  }
}

export class RemoteUsers {
  constructor(scene) {
    this.scene = scene;
    this.avatars = new Map();
    this.users = new Map(); // id -> {id,name,color,device} (inclut soi-même via setSelf)
  }

  add(user) {
    this.users.set(user.id, user);
    if (this.avatars.has(user.id)) this.remove(user.id, true);
    const a = new Avatar(user);
    a.group.visible = false; // jusqu'à la première pose
    this.scene.add(a.group);
    this.avatars.set(user.id, a);
  }

  /** Mise à jour du nom / mode : on reconstruit l'étiquette si le nom a changé. */
  update(user) {
    const prev = this.users.get(user.id);
    this.users.set(user.id, user);
    const a = this.avatars.get(user.id);
    if (!a || !prev) return;
    const colorChanged = prev.color !== user.color;
    if (colorChanged) a.setColor(user.color);
    if (prev.name !== user.name || colorChanged) {   // l'étiquette contient le nom ET la pastille de couleur
      a.group.remove(a.label);
      a.label.material.map.dispose(); a.label.material.dispose();
      a.label = labelSprite(user.name, user.color, !!user.agent);
      a.group.add(a.label);
    }
  }

  remove(id, keepUser = false) {
    this.avatars.get(id)?.dispose(this.scene);
    this.avatars.delete(id);
    if (!keepUser) this.users.delete(id);
  }

  clear() { for (const id of [...this.avatars.keys()]) this.remove(id); }

  poses(map) {
    for (const [id, pose] of Object.entries(map)) this.avatars.get(id)?.setPose(pose);
  }

  tick(dt) {
    const k = 1 - Math.exp(-dt * 16);
    for (const a of this.avatars.values()) a.update(k);
  }

  /** Volumes visables des autres joueurs (seulement ceux dont on connaît la position : pas de fantôme à l'origine). */
  pickMeshes() {
    const out = [];
    for (const a of this.avatars.values()) if (a.hasPose) out.push(a.pick);
    return out;
  }

  get count() { return this.avatars.size; }
}
