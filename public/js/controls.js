// Locomotion + interaction : contrôleurs XR (rayon, gâchette, joysticks, téléportation) et clavier/souris.
//
//  XR   : gâchette = sélectionner / désélectionner l'objet visé
//         stick gauche = déplacement fluide · stick droit ←/→ = rotation par crans
//         stick droit vers l'avant (relâcher) OU bouton grip maintenu (relâcher) = téléportation en arc
//         X / Y (main gauche) = afficher/masquer le panneau de logs
//  PC   : ZQSD/WASD/flèches = déplacement (Maj = rapide) · E/R = rotation · glisser = regarder
//         clic sur un objet = sélectionner / désélectionner · clic au sol = téléportation
import * as THREE from 'three';
import { floor } from './scene.js';
import { log } from './logger.js';
import { withInteractionDefaults } from './metamodel.js';

const UP = new THREE.Vector3(0, 1, 0);
const EYE = 1.6;
const SNAP = THREE.MathUtils.degToRad(30);
// la vitesse de marche est un réglage du joueur (this.speed, mémorisé dans le navigateur)
const DEFAULT_SPEED = 2.4;
const MIN_SPEED = 0.8, MAX_SPEED = 6;
const SPEED_KEY = 'xr-speed';
const DEADZONE = 0.16;
const ARC_POINTS = 32;
const ARC_SPEED = 8;
const MAX_TELEPORT = 16;

const NONE = new Set();                 // ensemble vide partagé (lot C : survol supprimé sur cet appareil)
const CENTER = new THREE.Vector2(0, 0); // centre de l'écran (lot C : pointage au réticule)

const stick = (gp) => (gp.axes.length >= 4 ? [gp.axes[2], gp.axes[3]] : [gp.axes[0] || 0, gp.axes[1] || 0]);

export class Controls {
  constructor({ renderer, scene, camera, rig, objects, net, canvas }) {
    Object.assign(this, { renderer, scene, camera, rig, objects, net, canvas });
    this.me = { id: null, color: '#ffffff' };
    this.can = () => true;   // lot 2 : `(action) => bool`, branché par main.js (actions effectives du joueur) ; confort : le serveur reste l'autorité
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = 40;
    this.hoverIds = new Set();      // objets pointés par MOI (envoyés au serveur : les autres joueurs les voient)
    this.hoverUis = new Set();      // boutons du pupitre pointés
    this.pointedId = null;          // l'objet pointé (info-bulle)
    this.pointedUser = null;        // le joueur pointé par mon rayon (ou null)
    this.hoverUsers = new Set();
    this.lastPointSent = null;
    this.occCache = {};             // cache du lancer de rayon contre le décor (voir occlusion)
    this.users = null;              // RemoteUsers : volumes visables des autres joueurs (fourni par main.js)
    this.tooltip = null;            // info-bulle interactive (fournie par main.js)
    this.lastHoverSent = '';
    this.onToggleHud = null;
    this.menu = null;               // XRMenu (couleur, pseudo, vitesse…), branché par main.js
    this.ui = null;                 // pupitre 3D (éditeurs seulement), branché par main.js
    this.onToggleMenu = null;       // bouton B de la manette droite
    this.onSpeedChange = null;
    this.fade = null;               // fondu à la téléportation (confort)
    this.sfx = null;                // retours sonores (confort)
    this.spawnSeed = 1;
    this.cfg = withInteractionDefaults(null);   // lot C : réglages d'interaction de CET appareil (interaction.byDevice) ; les valeurs par défaut sont le comportement d'avant
    this.speed = DEFAULT_SPEED;
    try { const v = parseFloat(localStorage.getItem(SPEED_KEY)); if (Number.isFinite(v)) this.speed = THREE.MathUtils.clamp(v, MIN_SPEED, MAX_SPEED); } catch { /* stockage indisponible */ }
    this.onControllerConnected = null;
    this.lastActive = null;

    // matériaux partagés (couleur de l'utilisateur)
    this.mats = {
      ray: new THREE.LineBasicMaterial({ color: 0xffffff }),
      solid: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      body: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, emissive: 0xffffff, emissiveIntensity: 0.25 }),
      arc: new THREE.LineBasicMaterial({ color: 0xffffff }),
      ring: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
      disc: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, side: THREE.DoubleSide }),
    };

    this.buildTeleportVisuals();
    this.xr = [0, 1].map((i) => this.buildController(i));
    this.buildDesktop();
    this.tmp = { v1: new THREE.Vector3(), v2: new THREE.Vector3(), v3: new THREE.Vector3(), q: new THREE.Quaternion(), m: new THREE.Matrix4() };
  }

  /**
   * Lot C : applique les réglages d'interaction servis par le serveur (`interaction.byDevice` du domaine, résolus pour mon appareil) : `hoverFeedback`, `pointing`, `lookSpeed`, `speedScale`.
   * Ce qui arrive du réseau est relu et BORNÉ (liste blanche, metamodel.sanitizeInteraction) ; absent = les valeurs d'avant. Ne donne aucun droit.
   */
  setInteraction(raw) {
    this.cfg = withInteractionDefaults(raw);
    this.onReticle?.(this.cfg.pointing === 'ray');
  }

  /** Vitesse de déplacement effective : le choix du joueur × le multiplicateur de l'appareil (1 par défaut). */
  get moveSpeed() { return this.speed * this.cfg.speedScale; }

  /** Règle la vitesse de marche (m/s) : bornée, arrondie au dixième, mémorisée. Purement locale. */
  setSpeed(v) {
    this.speed = Math.round(THREE.MathUtils.clamp(v, MIN_SPEED, MAX_SPEED) * 10) / 10;
    try { localStorage.setItem(SPEED_KEY, String(this.speed)); } catch { /* ignoré */ }
    this.onSpeedChange?.(this.speed);
  }

  setIdentity(id, color) {
    this.me.id = id; this.me.color = color; this.objects.meId = id;
    for (const m of Object.values(this.mats)) { m.color.set(color); m.emissive?.set(color); }
    this.objects.colorOf = (uid) => (uid === id ? color : this.userColor?.(uid) ?? '#ffffff');
    this.objects.refreshAll();
  }

  /** Point de départ du joueur : un cercle de 11 m (réduit si la zone navigable est plus petite), face au centre. */
  spawnPoint() {
    const a = (this.spawnSeed * 2.399963) % (Math.PI * 2);
    const r = Math.min(11, floor.half - 1);
    return { a, x: Math.sin(a) * r, z: Math.cos(a) * r };
  }

  /** Retour au point de départ (menu) : avec le fondu, comme une téléportation. */
  home() {
    const { a, x, z } = this.spawnPoint();
    this.teleportTo(x, z, 'départ');
    this.rig.rotation.y = a; this.d.yaw = a;
  }

  spawn(seed) {
    this.spawnSeed = seed;
    const { a, x, z } = this.spawnPoint();
    this.rig.position.set(x, 0, z);
    this.rig.rotation.y = a; // regarde vers le centre
    this.d.yaw = a;          // le mode bureau réécrit rig.rotation.y depuis d.yaw
  }

  /* ------------------------------------------------------------ construction */
  buildTeleportVisuals() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ARC_POINTS + 1) * 3), 3));
    this.arc = new THREE.Line(geo, this.mats.arc);
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    this.scene.add(this.arc);

    this.marker = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.28, 40).rotateX(-Math.PI / 2), this.mats.ring);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.2, 32).rotateX(-Math.PI / 2), this.mats.disc);
    this.marker.add(ring, disc);
    this.marker.position.y = 0.01;
    this.marker.visible = false;
    this.scene.add(this.marker);
  }

  buildController(i) {
    const c = this.renderer.xr.getController(i);
    this.rig.add(c);
    const visual = new THREE.Group();
    visual.visible = false;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.13), this.mats.body);
    body.position.z = 0.03;
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    const ray = new THREE.Line(rayGeo, this.mats.ray);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), this.mats.solid);
    visual.add(body, ray, tip);
    c.add(visual);

    const st = {
      i, c, visual, ray, tip, src: null, hand: 'none',
      hover: null, rayLen: 2.5, snapArmed: true, aimStick: false, aimSqueeze: false, wasAiming: false,
      target: null, prev: [], pulseAt: 0,
    };
    c.addEventListener('connected', (e) => {
      st.src = e.data;
      st.hand = e.data.handedness || 'none';
      st.visual.visible = e.data.targetRayMode === 'tracked-pointer';
      log('info', 'xr', `Contrôleur ${st.hand} connecté (${e.data.profiles?.[0] || 'profil inconnu'})`);
      this.onControllerConnected?.(c, st.hand);
    });
    c.addEventListener('disconnected', () => {
      log('warn', 'xr', `Contrôleur ${st.hand} déconnecté`);
      st.src = null; st.visual.visible = false; st.hover = null; st.aimStick = st.aimSqueeze = false;
    });
    c.addEventListener('selectstart', () => this.onTrigger(st));
    c.addEventListener('squeezestart', () => { st.aimSqueeze = true; });
    c.addEventListener('squeezeend', () => { st.aimSqueeze = false; });
    return st;
  }

  buildDesktop() {
    const d = this.d = {
      keys: new Set(), yaw: 0, pitch: 0, ndc: null, down: null, dragging: false,
      hoverId: null, floor: null, aim: new THREE.Vector3(), handPose: null,
    };
    const typing = (e) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName);
    addEventListener('keydown', (e) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'l' && !e.repeat) { this.onToggleHud?.(); return; }
      if (k === 'h' && !e.repeat) { this.home(); return; }                 // retour au point de départ
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
      d.keys.add(k);
    });
    addEventListener('keyup', (e) => d.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => d.keys.clear());

    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      if (this.renderer.xr.isPresenting) return;
      d.down = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, btn: e.button };
      d.dragging = false;
      c.setPointerCapture?.(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      d.ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      if (!d.down) return;
      if (!d.dragging && Math.hypot(e.clientX - d.down.sx, e.clientY - d.down.sy) > 6) d.dragging = true;
      if (d.dragging) {
        d.yaw -= (e.clientX - d.down.x) * 0.0042 * this.cfg.lookSpeed;
        d.pitch = THREE.MathUtils.clamp(d.pitch - (e.clientY - d.down.y) * 0.0042 * this.cfg.lookSpeed, -1.45, 1.45);
        d.down.x = e.clientX; d.down.y = e.clientY;
      }
    });
    c.addEventListener('pointerleave', () => { if (!d.down) d.ndc = null; });
    c.addEventListener('pointerup', (e) => {
      const was = d.down; const dragged = d.dragging;
      d.down = null; d.dragging = false;
      c.releasePointerCapture?.(e.pointerId);
      if (!was || dragged || was.btn !== 0 || this.renderer.xr.isPresenting) return;
      const r = c.getBoundingClientRect();
      d.ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.rig.updateMatrixWorld(true);
      this.pickDesktop(this.cfg.pointing === 'ray' ? CENTER : d.ndc); // visée exacte au moment du clic (indépendante de la frame) ; lot C : au réticule (centre) si le domaine le demande
      this.desktopClick();
    });
  }

  /* ---------------------------------------------------------------- actions */
  toggleObject(id) {
    const it = this.objects.items.get(id);
    if (!it) return;
    const t = it.sel === this.me.id ? 'deselect' : 'select';
    if (!this.can(t)) { this.denied(); this.sfx?.play('deny'); return; }   // lot 2 : action non permise à mes rôles : rien n'est envoyé
    this.net.send({ t, id });
  }

  /** Téléportation : derrière un court fondu au noir (confort) ; la position est modifiée AU MILIEU du fondu. */
  teleportTo(x, z, via) {
    const go = () => this.teleportNow(x, z, via);
    if (this.fade) this.fade.run(go); else go();
  }

  teleportNow(x, z, via) {
    const head = this.camera.getWorldPosition(this.tmp.v3);
    this.rig.position.x += x - head.x;
    this.rig.position.z += z - head.z;
    this.clampToFloor();
    this.sfx?.play('teleport');
    log('info', 'locomotion', `Téléportation (${via}) → (${x.toFixed(1)}, ${z.toFixed(1)})`, { data: JSON.stringify({ x: +x.toFixed(2), z: +z.toFixed(2), via: String(via) }) });   // `data` : exploité par l'enregistrement
  }

  clampToFloor() {
    this.rig.updateMatrixWorld(true);
    const head = this.camera.getWorldPosition(this.tmp.v3);
    const r = Math.hypot(head.x, head.z);
    if (r > floor.half) {
      const k = floor.half / r;
      this.rig.position.x += head.x * k - head.x;
      this.rig.position.z += head.z * k - head.z;
    }
  }

  snapTurn(angle) {
    const head = this.camera.getWorldPosition(this.tmp.v3);
    const p = this.rig.position;
    const dx = p.x - head.x, dz = p.z - head.z;
    const c = Math.cos(angle), s = Math.sin(angle);
    p.x = head.x + dx * c + dz * s;
    p.z = head.z - dx * s + dz * c;
    this.rig.rotation.y += angle;
  }

  pulse(st, strength = 0.4, ms = 40) {
    const gp = st?.src?.gamepad;
    if (!gp) return;
    try {
      const act = gp.hapticActuators?.[0];
      // pulse()/playEffect() renvoient une promesse, parfois rejetée (ex. Pico) : on l'ignore
      let p;
      if (act?.pulse) p = act.pulse(strength, ms);
      else p = gp.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength });
      p?.catch?.(() => {});
    } catch { /* haptique indisponible */ }
  }

  /** Retour visuel/haptique d'un refus serveur. */
  denied() {
    this.pulse(this.lastActive, 0.9, 120);
  }

  confirmed() {
    this.pulse(this.lastActive, 0.5, 60);
  }

  onTrigger(st) {
    this.lastActive = st;
    if (st.aimStick || st.aimSqueeze) return;
    // un bouton du menu de manette : on l'actionne et on ne touche PAS aux objets situés derrière
    if (st.menuBtn) {
      if (st.menuBtn.enabled) { this.sfx?.play('ui'); st.menuBtn.action(); this.menu.dirty = true; this.pulse(st, 0.3, 30); }
      else this.pulse(st, 0.1, 20);
      return;
    }
    if (st.hoverUi) { this.pressUi(st.hoverUi); return; }              // un bouton du pupitre 3D
    if (st.hover) this.toggleObject(st.hover);
    else this.pulse(st, 0.1, 20);
  }

  /** Actionne un bouton 3D : chaque bouton porte sa fonction dans `userData.ui`. */
  pressUi(mesh) {
    this.sfx?.play('ui');
    mesh.userData.ui();
    this.ui?.pressed(mesh);
    this.pulse(this.lastActive, 0.4, 40);
  }

  /** Tout ce que le rayon peut toucher : objets sélectionnables, boutons du pupitre 3D, info-bulle interactive, autres joueurs. */
  pickables() {
    const l = [...this.objects.meshes];
    if (this.ui?.visible) l.push(...this.ui.meshes);
    if (this.tooltip?.interactive) l.push(this.tooltip.mesh);
    if (this.users) l.push(...this.users.pickMeshes());
    return l;
  }

  /**
   * Le rayon (déjà placé dans this.raycaster) ne TRAVERSE rien : le plus proche de tout ce qui est visable (objets, boutons, joueurs)
   * ET de tout le décor non sélectionnable l'emporte. @returns {{hit:object|null, blocked:{distance:number,point:THREE.Vector3}|null}}
   */
  cast(slot) {
    const hit = this.raycaster.intersectObjects(this.pickables(), false)[0] ?? null;
    const occ = this.occlusion(slot);
    if (occ && (!hit || occ.distance < hit.distance)) return { hit: null, blocked: occ };
    return { hit, blocked: null };
  }

  /**
   * Premier élément de décor touché par le rayon. Le décor peut être très lourd (une ville entière) : le résultat est gardé tant que le
   * rayon bouge à peine (au plus 120 ms). Un impact au ras du sol, venant d'en haut, est le SOL du décor, pas un obstacle : la
   * téléportation reste possible (sinon un modèle de ville avec son sol interdirait de se téléporter n'importe où).
   */
  occlusion(slot) {
    const list = this.objects.occluders();
    if (!list.length) return null;
    const r = this.raycaster.ray, now = performance.now();
    const c = (this.occCache[slot] ??= { t: 0, o: new THREE.Vector3(), d: new THREE.Vector3(), res: null });
    if (now - c.t > 120 || c.o.distanceToSquared(r.origin) > 4e-4 || c.d.dot(r.direction) < 0.9998) {
      c.t = now; c.o.copy(r.origin); c.d.copy(r.direction);
      const hits = this.raycaster.intersectObjects(list, false);
      const h = hits.find((x) => !(x.point.y < 0.25 && r.direction.y < 0));
      c.res = h ? { distance: h.distance, point: h.point.clone() } : null;
    }
    return c.res;
  }

  /** Envoie au serveur les objets que je pointe (seulement quand ça change) : les autres me voient les survoler. */
  reportHover() {
    const ids = this.cfg.hoverFeedback ? [...this.hoverIds].sort().slice(0, 3) : [];
    const key = ids.join('|');
    if (key === this.lastHoverSent) return;
    this.lastHoverSent = key;
    if (!this.can('hover')) return;   // lot 2
    this.net.send({ t: 'hover', ids });
  }

  desktopClick() {
    const d = this.d;
    if (d.hoverBtn) { this.sfx?.play('ui'); if (d.hoverBtn.enabled) d.hoverBtn.action(); }
    else if (d.hoverUi) this.pressUi(d.hoverUi);
    else if (d.hoverId) this.toggleObject(d.hoverId);
    else if (d.floor) this.teleportTo(d.floor.x, d.floor.z, 'souris');
  }

  /* ----------------------------------------------------------------- update */
  update(dt) {
    this.hoverIds.clear();
    this.hoverUis.clear();
    this.hoverUsers.clear();
    if (this.renderer.xr.isPresenting) this.updateXR(dt);
    else this.updateDesktop(dt);
    // lot C : `hoverFeedback: false` — pas de halo local, ni de survol du pupitre, ni de survol diffusé aux autres joueurs (au toucher, le « survol » reste collé au dernier doigt posé).
    // L'objet pointé (info-bulle) et la sélection restent inchangés : ce n'est que le RETOUR de survol.
    const feel = this.cfg.hoverFeedback;
    this.objects.setLocalHover(feel ? this.hoverIds : NONE);
    this.ui?.setHover(feel ? this.hoverUis : NONE, this.me.color);
    this.pointedId = [...this.hoverIds][0] ?? null;
    this.pointedUser = [...this.hoverUsers][0] ?? null;
    this.reportHover();
    this.reportPoint();
  }

  /** Dit au serveur quel joueur je pointe (seulement quand ça change) : il le prévient (teinte d'écran chez lui). */
  reportPoint() {
    if (this.pointedUser === this.lastPointSent) return;
    this.lastPointSent = this.pointedUser;
    if (!this.can('point')) return;   // lot 2
    this.net.send({ t: 'point', uid: this.pointedUser });
  }

  updateXR(dt) {
    const { v1, v2 } = this.tmp;
    let aimer = null;
    let mx = 0, my = 0;

    for (const st of this.xr) {
      if (!st.src) continue;
      const gp = st.src.gamepad;
      if (gp) {
        const [ax, ay] = stick(gp);
        if (st.hand === 'left') { mx = ax; my = ay; }
        else if (st.hand === 'right') {
          st.aimStick = st.aimStick ? ay < -0.35 : (ay < -0.75 && Math.abs(ax) < 0.6);
          if (!st.aimStick) {
            if (Math.abs(ax) > 0.7 && st.snapArmed) { this.snapTurn(ax > 0 ? -SNAP : SNAP); st.snapArmed = false; }
            else if (Math.abs(ax) < 0.3) st.snapArmed = true;
          }
        } else {
          // main inconnue : on s'en sert comme stick de déplacement si personne d'autre
          if (!mx && !my) { mx = ax; my = ay; }
        }
        if (st.hand === 'left') {
          for (const b of [4, 5]) {
            const pressed = !!gp.buttons[b]?.pressed;
            if (pressed && !st.prev[b]) this.onToggleHud?.();
            st.prev[b] = pressed;
          }
        } else if (st.hand === 'right') {
          // bouton B (index 5) : ouvre / ferme le menu (FRONT MONTANT : une seule fois par appui)
          const pressed = !!gp.buttons[5]?.pressed;
          if (pressed && !st.prev[5]) this.onToggleMenu?.();
          st.prev[5] = pressed;
        }
        if (gp.buttons[0]?.pressed || gp.buttons[1]?.pressed) this.lastActive = st;
      }
      const aiming = st.aimStick || st.aimSqueeze;
      if (aiming && !aimer) aimer = st;
      if (st.wasAiming && !aiming && st.target) {
        this.teleportTo(st.target.x, st.target.z, st.hand);
        this.pulse(st, 0.5, 50);
        st.target = null;
      }
      st.wasAiming = aiming;
    }

    // déplacement fluide (stick gauche), relatif à la direction du regard
    const mag = Math.hypot(mx, my);
    if (mag > DEADZONE) {
      const k = Math.min(1, (mag - DEADZONE) / (1 - DEADZONE)) / mag;
      this.camera.getWorldDirection(v1);
      v1.y = 0;
      if (v1.lengthSq() > 1e-4) {
        v1.normalize();
        v2.crossVectors(v1, UP);
        const f = -my * k * this.moveSpeed * dt, s = mx * k * this.moveSpeed * dt;
        this.rig.position.x += v1.x * f + v2.x * s;
        this.rig.position.z += v1.z * f + v2.z * s;
        this.clampToFloor();
      }
    }

    this.rig.updateMatrixWorld(true);
    let anyArc = false, menuPointed = false, panelPointed = false;
    for (const st of this.xr) {
      st.menuBtn = null; st.hoverUi = null; st.hoverUser = null;
      if (!st.src || !st.c.visible) { st.hover = null; continue; }
      if (st === aimer) {
        st.hover = null;
        st.ray.visible = false; st.tip.visible = false;
        this.computeArc(st);
        anyArc = true;
      } else {
        st.ray.visible = true; st.tip.visible = true;
        const origin = v1.setFromMatrixPosition(st.c.matrixWorld);
        const dir = v2.set(0, 0, -1).transformDirection(st.c.matrixWorld);
        this.raycaster.set(origin, dir);
        this.raycaster.far = 8;
        // le menu de manette est testé EN PREMIER (il est devant) ; la manette qui le porte ne le vise pas elle-même
        const menu = this.menu;
        const mh = menu?.mesh.visible && menu.mesh.parent !== st.c ? this.raycaster.intersectObject(menu.mesh, false)[0] : null;
        if (mh) {
          const btn = menu.buttonAt(mh.uv);
          const key = btn ? `${btn.x},${btn.y}` : null;
          if (btn?.enabled && key !== st.menuKey) this.pulse(st, 0.1, 10);
          st.menuKey = key; st.menuBtn = btn; menu.setHover(btn); menuPointed = true;
          st.hover = null; st.rayLen = mh.distance;
        } else {
          st.menuKey = null;
          // objets, boutons du pupitre, info-bulle, autres joueurs ET décor dans le même lancer : le plus proche l'emporte (rien n'est traversé)
          const { hit, blocked } = this.cast(st.i);
          const o = hit?.object.userData;
          const ui = o?.ui ? hit.object : null;
          const cui = o?.canvasUi ?? null;
          const uid = o?.uid ?? null;
          const id = hit && !ui && !cui && !uid ? o.id : null;
          if (this.cfg.hoverFeedback && ((id && id !== st.hover) || (ui && ui !== st.hoverUi))) this.pulse(st, 0.15, 12);
          if (cui) {                                              // bouton de l'info-bulle : même mécanique que le menu (st.menuBtn)
            const btn = cui.buttonAt(hit.uv);
            const key = btn ? `${btn.x},${btn.y}` : null;
            if (btn && key !== st.panelKey) this.pulse(st, 0.1, 10);
            st.panelKey = key; st.menuBtn = btn; cui.setHover(btn); panelPointed = true;
          } else st.panelKey = null;
          st.hover = id; st.hoverUi = ui; st.hoverUser = uid;
          st.rayLen = blocked ? blocked.distance : hit ? hit.distance : 2.5;
          if (id) this.hoverIds.add(id);
          if (ui) this.hoverUis.add(ui);
          if (uid) this.hoverUsers.add(uid);
        }
        st.ray.scale.z = st.rayLen;
        st.tip.position.z = -st.rayLen;
      }
    }
    if (this.menu && !menuPointed) this.menu.setHover(null);
    if (this.tooltip && !panelPointed) this.tooltip.setHover(null);
    if (!anyArc) { this.arc.visible = false; this.marker.visible = false; }
  }

  computeArc(st) {
    const { v1, v2 } = this.tmp;
    const o = v1.setFromMatrixPosition(st.c.matrixWorld).clone();
    const dir = v2.set(0, 0, -1).transformDirection(st.c.matrixWorld);
    const v = dir.multiplyScalar(ARC_SPEED);
    const disc = v.y * v.y + 19.6 * Math.max(o.y, 0.05);
    const T = Math.min(4, Math.max(0.05, (v.y + Math.sqrt(disc)) / 9.8));
    const pos = this.arc.geometry.attributes.position;
    for (let i = 0; i <= ARC_POINTS; i++) {
      const t = (T * i) / ARC_POINTS;
      pos.setXYZ(i, o.x + v.x * t, Math.max(0, o.y + v.y * t - 4.9 * t * t), o.z + v.z * t);
    }
    pos.needsUpdate = true;
    const tx = o.x + v.x * T, tz = o.z + v.z * T;
    const valid = Math.hypot(tx, tz) <= floor.half && Math.hypot(tx - o.x, tz - o.z) <= MAX_TELEPORT;
    this.arc.visible = true;
    this.arc.material.color.set(valid ? this.me.color : '#777777');
    this.marker.visible = valid;
    this.marker.position.set(tx, 0.01, tz);
    st.target = valid ? new THREE.Vector3(tx, 0, tz) : null;
    st.rayLen = 0.3;
  }

  updateDesktop(dt) {
    const d = this.d;
    const { v1, v2 } = this.tmp;
    // déplacement clavier
    const k = d.keys;
    const run = k.has('shift') ? 2 : 1;
    const fwd = (k.has('w') || k.has('z') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const side = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('q') ? 1 : 0);
    const turn = (k.has('e') ? 1 : 0) - (k.has('r') ? 1 : 0);
    d.yaw -= turn * 1.8 * dt;
    this.rig.rotation.y = d.yaw;
    if (fwd || side) {
      v1.set(-Math.sin(d.yaw), 0, -Math.cos(d.yaw));
      v2.set(Math.cos(d.yaw), 0, -Math.sin(d.yaw));
      const l = Math.hypot(fwd, side);
      this.rig.position.addScaledVector(v1, (fwd / l) * this.moveSpeed * 1.4 * run * dt);
      this.rig.position.addScaledVector(v2, (side / l) * this.moveSpeed * 1.4 * run * dt);
    }
    this.camera.position.set(0, EYE, 0);
    this.camera.rotation.set(d.pitch, 0, 0);
    this.clampToFloor();
    this.rig.updateMatrixWorld(true);

    this.arc.visible = false;
    this.pickDesktop(this.cfg.pointing === 'ray' ? CENTER : (d.ndc && !d.down?.btn ? d.ndc : null));   // lot C : `pointing: 'ray'` = visée au centre de l'écran
    if (d.hoverId) this.hoverIds.add(d.hoverId);
    if (d.hoverUi) this.hoverUis.add(d.hoverUi);
    if (d.hoverUser) this.hoverUsers.add(d.hoverUser);
    if (this.tooltip) this.tooltip.setHover(d.hoverBtn);
    this.canvas.style.cursor = this.cfg.pointing === 'ray' ? 'default' : !this.cfg.hoverFeedback ? 'default' : d.hoverId || d.hoverUi || d.hoverBtn ? 'pointer' : d.floor ? 'crosshair' : 'default';
  }

  /** Vise sous le curseur (objet prioritaire, sinon sol). Appelé à chaque frame et au moment du clic. */
  pickDesktop(ndc) {
    const d = this.d;
    const { v1, v2 } = this.tmp;
    d.hoverId = null; d.hoverUi = null; d.hoverBtn = null; d.hoverUser = null; d.floor = null;
    this.marker.visible = false;
    const origin = this.camera.getWorldPosition(v1).clone();
    if (ndc) {
      this.raycaster.setFromCamera(ndc, this.camera);
      this.raycaster.far = 40;
      const ray = this.raycaster.ray;
      const { hit, blocked } = this.cast('m');
      let tFloor = Infinity;
      if (ray.direction.y < -1e-4) tFloor = -ray.origin.y / ray.direction.y;
      // Le décor (blocked) arrête le rayon de visée : pas d'objet visé derrière. Mais il n'empêche JAMAIS de se déplacer : le clic au sol reste possible.
      if (hit && hit.distance < tFloor) {
        const o = hit.object.userData;
        if (o.ui) d.hoverUi = hit.object;
        else if (o.canvasUi) d.hoverBtn = o.canvasUi.buttonAt(hit.uv);
        else if (o.uid) d.hoverUser = o.uid;
        else d.hoverId = o.id;
        d.aim.copy(hit.point);
      } else if (tFloor < 60) {
        const p = ray.at(tFloor, new THREE.Vector3());
        if (Math.hypot(p.x, p.z) <= floor.half) {
          d.floor = p;
          this.marker.visible = true;
          this.marker.position.set(p.x, 0.01, p.z);
        }
        d.aim.copy(blocked ? blocked.point : p);       // la « main » des autres joueurs s'arrête sur le décor touché
      } else d.aim.copy(blocked ? blocked.point : ray.at(8, new THREE.Vector3()));
    } else {
      d.aim.copy(this.camera.getWorldDirection(v2).multiplyScalar(6).add(origin));
    }
  }

  /** Poses des mains/rayons à envoyer au serveur : [x,y,z,qx,qy,qz,qw,longueurRayon]. */
  getHands() {
    const out = [];
    const { v1, v2, q } = this.tmp;
    const r = (n) => Math.round(n * 1000) / 1000;
    if (this.renderer.xr.isPresenting) {
      for (const st of this.xr) {
        if (!st.src || !st.c.visible || !st.visual.visible) continue;
        st.c.matrixWorld.decompose(v1, q, v2);
        out.push([r(v1.x), r(v1.y), r(v1.z), r(q.x), r(q.y), r(q.z), r(q.w), r(st.rayLen)]);
      }
      return out;
    }
    // desktop : un « rayon » part de la main (sous la caméra, à droite) vers le point visé
    const cam = this.camera;
    cam.getWorldPosition(v1);
    v2.set(0.22, -0.28, -0.25).applyQuaternion(cam.getWorldQuaternion(q)).add(v1);
    const dir = v1.copy(this.d.aim).sub(v2);
    const len = dir.length();
    if (len > 0.01) {
      q.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir.divideScalar(len));
      out.push([r(v2.x), r(v2.y), r(v2.z), r(q.x), r(q.y), r(q.z), r(q.w), r(Math.min(len, 12))]);
    }
    return out;
  }

  /** Remet la caméra desktop dans un état propre au retour d'une session XR. */
  resetDesktopCamera() {
    this.d.yaw = this.rig.rotation.y;
    this.d.pitch = 0;
    this.camera.position.set(0, EYE, 0);
    this.camera.rotation.set(0, 0, 0);
    this.camera.quaternion.identity();
  }
}
