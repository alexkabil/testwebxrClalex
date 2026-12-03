// État partagé : objets interactifs, utilisateurs, couleurs, sélection (autorité serveur).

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

const SHAPES = ['box', 'sphere', 'icosa', 'cylinder', 'torus', 'cone', 'octa'];

function buildObjects() {
  const objs = [];
  let n = 0;
  const ring = (count, radius, y0, size, phase) => {
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * Math.PI * 2;
      objs.push({
        id: `obj-${n}`,
        label: `Objet ${n + 1}`,
        shape: SHAPES[n % SHAPES.length],
        p: [+(Math.cos(a) * radius).toFixed(2), +(y0 + (i % 3) * 0.25).toFixed(2), +(Math.sin(a) * radius).toFixed(2)],
        s: size,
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
    // EXERCICE 2 : `sel` est désormais un TABLEAU d'ids de joueurs ([] = libre), dans l'ordre des sélections.
    this.objects = new Map(buildObjects().map((o) => [o.id, { ...o, sel: [] }]));
    this.users = new Map(); // id -> user
    this.nextId = 1;
    this.tokenColor = new Map(); // token -> couleur (reconnexion = même couleur si libre)
  }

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
      const i = o.sel.indexOf(id);
      if (i >= 0) { o.sel.splice(i, 1); released.push(o.id); }   // les AUTRES sélectionneurs restent
    }
    this.users.delete(id);
    return released;
  }

  publicUser(u) {
    return { id: u.id, name: u.name, color: u.color, device: u.device };
  }

  publicObjects() {
    // COPIE du tableau `sel` : ne jamais exposer l'état interne (le JSON la copie de toute façon, mais pas un appelant local)
    return [...this.objects.values()].map(({ id, label, shape, p, s, sel }) => ({ id, label, shape, p, s, sel: [...sel] }));
  }

  /** Plusieurs joueurs peuvent tenir le même objet : plus de refus « busy ».
   *  @returns {{ok:boolean, reason?:string, sel?:string[]}} `sel` = état final de l'objet */
  select(userId, objId) {
    const o = this.objects.get(objId);
    if (!o) return { ok: false, reason: 'unknown-object' };
    if (o.sel.includes(userId)) return { ok: false, reason: 'already-selected' };
    o.sel.push(userId);
    return { ok: true, sel: [...o.sel] };
  }

  deselect(userId, objId) {
    const o = this.objects.get(objId);
    if (!o) return { ok: false, reason: 'unknown-object' };
    const i = o.sel.indexOf(userId);
    if (i < 0) return { ok: false, reason: 'not-selected' };   // on ne peut retirer que SA sélection
    o.sel.splice(i, 1);
    return { ok: true, sel: [...o.sel] };
  }
}
