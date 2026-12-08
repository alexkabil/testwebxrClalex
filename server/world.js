// État partagé : objets interactifs, utilisateurs, couleurs, sélection (autorité serveur).
import { SHAPES, defaultObject, defaultMaterial, defaultAnim, sanitizeObject } from '../public/js/shared.js';

export { SHAPES };

// Couleurs triées pour que les premiers utilisateurs soient le plus distincts possible.
export const PALETTE = [
  '#ff3b30', // rouge
  '#19d3da', // cyan
  '#ffd60a', // jaune
  '#b45cff', // violet
  '#34d058', // vert
  '#ff9500', // orange
  '#2f80ff', // bleu
  '#ff5fb7', // rose
  '#b6f03c', // citron vert
  '#00b894', // émeraude
  '#c8a2ff', // lavande
  '#ff7a59', // corail
];

export function colorFor(index) {
  if (index < PALETTE.length) return PALETTE[index];
  // Au-delà : angle d'or en HSL
  const h = (index * 137.508) % 360;
  return hslToHex(h, 85, 58);
}

function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

export const MAX_OBJECTS = 200;   // limite dure : l'administrateur aussi peut se tromper (ou un script)

/** Les 24 objets d'origine : 3 anneaux, TOUS animés (rotation lente + léger flottement), comme avant l'ajout de l'admin. */
function buildObjects() {
  const objs = [];
  let n = 0;
  const ring = (count, radius, y0, size, phase) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * Math.PI * 2;
      const anim = defaultAnim();
      anim.spin = { on: true, axis: 'y', speed: 9 + ((n * 5) % 15) };
      anim.bob = { on: true, amp: 0.04, freq: 0.13 };
      anim.phase = +(((n * 2.399963) % (Math.PI * 2)).toFixed(3));
      objs.push({
        ...defaultObject(),
        id: `obj-${n}`,
        label: `Objet ${n + 1}`,
        shape: SHAPES[n % SHAPES.length],
        p: [+(Math.cos(a) * radius).toFixed(2), +(y0 + (i % 3) * 0.25).toFixed(2), +(Math.sin(a) * radius).toFixed(2)],
        s: size,
        category: 'animated',
        material: defaultMaterial(),
        anim,
      });
      n++;
    }
  };
  ring(8, 3.2, 1.0, 0.28, 0.2);
  ring(10, 6.0, 1.1, 0.36, 0.0);
  ring(6, 9.0, 1.3, 0.5, 0.5);
  return objs;
}

export class World {
  constructor() {
    this.users = new Map(); // id -> user
    this.nextId = 1;
    this.tokenColor = new Map(); // token -> couleur (reconnexion = même couleur si libre)
    this.resetObjects();
  }

  /* ------------------------------------------------------------- objets */
  /** Revient aux 24 objets d'origine. Le compteur d'ids ne redescend JAMAIS (un id n'est jamais réutilisé). */
  resetObjects() {
    const keep = this.nextObj ?? 0;
    this.objects = new Map(buildObjects().map((o) => [o.id, { ...o, sel: null }]));
    this.nextObj = Math.max(keep, this.objects.size);
  }

  /** Vue envoyée aux clients : l'objet complet (forme, matériau, animation…) + qui le tient. */
  publicObject(o) {
    return JSON.parse(JSON.stringify(o));
  }

  publicObjects() {
    return [...this.objects.values()].map((o) => this.publicObject(o));
  }

  /** Vue légère pour le monitoring (instantané toutes les 500 ms) : pas de code GLSL ni de matériaux. */
  liteObjects() {
    return [...this.objects.values()].map(({ id, label, shape, kind, category, p, s, sel }) => ({ id, label, shape, kind, category, p, s, sel }));
  }

  /** @returns {{ok:boolean, reason?:string, obj?:object}} `partial` est assaini champ par champ. */
  addObject(partial) {
    if (this.objects.size >= MAX_OBJECTS) return { ok: false, reason: 'too-many' };
    const n = this.nextObj++;
    const base = { ...defaultObject(), id: `obj-${n}`, label: `Objet ${n + 1}` };
    const o = { ...sanitizeObject(partial, base), id: base.id, sel: null };
    if (o.kind === 'model' && !o.model) return { ok: false, reason: 'invalid-model' };
    if (o.kind === 'model' && o.material.type === 'standard' && !(partial?.material?.type)) o.material.type = 'original';
    this.objects.set(o.id, o);
    return { ok: true, obj: this.publicObject(o) };
  }

  updateObject(id, patch) {
    const o = this.objects.get(id);
    if (!o) return { ok: false, reason: 'unknown-object' };
    const clean = sanitizeObject(patch, o);
    if (clean.kind === 'model' && !clean.model) return { ok: false, reason: 'invalid-model' };
    Object.assign(o, clean, { id: o.id });
    return { ok: true, obj: this.publicObject(o) };
  }

  removeObject(id) {
    const o = this.objects.get(id);
    if (!o) return { ok: false, reason: 'unknown-object' };
    this.objects.delete(id);
    return { ok: true, label: o.label, selectedBy: o.sel };
  }

  /** Remplace tous les objets (import de scène). Les sélections en cours sont perdues.
   *  Les ids de la scène importée sont CONSERVÉS quand ils sont valides et uniques (un export puis un import redonne la même
   *  scène) ; le compteur reste au-dessus du plus grand id : un id n'est jamais réutilisé pour un autre objet. */
  replaceObjects(list) {
    this.objects = new Map();
    let max = this.nextObj;
    for (const raw of list) {
      const m = /^obj-(\d{1,9})$/.exec(typeof raw?.id === 'string' ? raw.id : '');
      let id;
      if (m && !this.objects.has(raw.id)) { id = raw.id; max = Math.max(max, Number(m[1]) + 1); } else id = `obj-${max++}`;
      const base = { ...defaultObject(), id, label: `Objet ${Number(id.slice(4)) + 1}` };
      const o = { ...sanitizeObject(raw, base), id, sel: null };
      if (o.kind === 'model' && !o.model) continue;
      this.objects.set(id, o);
      if (this.objects.size >= MAX_OBJECTS) break;
    }
    this.nextObj = max;
  }

  /** Sérialisation pour la sauvegarde : sans les sélections (état de session). */
  toJSON() {
    return { version: 1, nextObj: this.nextObj, objects: [...this.objects.values()].map(({ sel, ...o }) => o) };
  }

  loadJSON(data) {
    if (!data || !Array.isArray(data.objects)) return false;
    this.objects = new Map();
    let max = 0;
    for (const raw of data.objects) {
      const m = /^obj-(\d+)$/.exec(raw?.id ?? '');
      if (!m) continue;
      const base = { ...defaultObject(), id: raw.id, label: raw.label ?? raw.id };
      const o = { ...sanitizeObject(raw, base), id: raw.id, sel: null };
      if (o.kind === 'model' && !o.model) continue;
      this.objects.set(o.id, o);
      max = Math.max(max, Number(m[1]) + 1);
    }
    this.nextObj = Math.max(Number(data.nextObj) || 0, max);
    return true;
  }

  /* ----------------------------------------------------------- joueurs */
  allocColor(token) {
    const used = new Set([...this.users.values()].map((u) => u.color));
    const prev = token && this.tokenColor.get(token);
    if (prev && !used.has(prev)) return prev;
    let i = 0;
    while (used.has(colorFor(i))) i++;
    const c = colorFor(i);
    if (token) this.tokenColor.set(token, c);
    return c;
  }

  addUser(user) {
    user.id = `u${this.nextId++}`;
    user.color = this.allocColor(user.token);
    this.users.set(user.id, user);
    return user;
  }

  removeUser(id) {
    const released = [];
    for (const o of this.objects.values()) {
      if (o.sel === id) { o.sel = null; released.push(o.id); }
    }
    this.users.delete(id);
    return released;
  }

  publicUser(u) {
    return { id: u.id, name: u.name, color: u.color, device: u.device };
  }

  /* --------------------------------------------------------- sélection */
  /** @returns {{ok:boolean, reason?:string, owner?:string}} */
  select(userId, objId) {
    const o = this.objects.get(objId);
    if (!o) return { ok: false, reason: 'unknown-object' };
    if (o.sel === userId) return { ok: false, reason: 'already-selected' };
    if (o.sel) return { ok: false, reason: 'busy', owner: o.sel };
    o.sel = userId;
    return { ok: true };
  }

  deselect(userId, objId) {
    const o = this.objects.get(objId);
    if (!o) return { ok: false, reason: 'unknown-object' };
    if (o.sel !== userId) return { ok: false, reason: o.sel ? 'not-owner' : 'not-selected', owner: o.sel };
    o.sel = null;
    return { ok: true };
  }
}
