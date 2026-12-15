// Langage d'expressions XR-VEM (gardes, contraintes, pré / post-conditions, buts) — l'équivalent minuscule de VRX-OCL.
// Voir docs/06-metamodele-mascaret.md § 3.4 et docs/09-comportements-et-contraintes.md.
//
// Module PUR (aucune dépendance Node ni navigateur, aucune importation) : partagé serveur / navigateur / outils, comme shared.js.
//
// SÛR PAR CONSTRUCTION — ni `eval`, ni `Function`, ni accès au prototype : un texte reçu est
//   1. ANALYSÉ (parseExpr) en arbre : longueur, profondeur, racines et fonctions en LISTE BLANCHE, noms interdits refusés,
//      erreurs de syntaxe avec leur POSITION ;
//   2. ÉVALUÉ (evalExpr) par un interpréteur à BUDGET BORNÉ (nombre de nœuds évalués), sur des données qu'on lui donne :
//      il ne lit que des propriétés PROPRES d'objets simples, ne modifie rien, n'appelle que des fonctions pures de la liste blanche,
//      et ne lève JAMAIS d'exception (résultat { ok:false, error } à la place). Les nombres non finis (NaN, Infinity) sont des erreurs.
//
// Grammaire (du plus lâche au plus serré) :
//   expr    := or ( 'implies' expr )?
//   or      := xor ( 'or' xor )*          xor := and ( 'xor' and )*          and := not ( 'and' not )*
//   not     := 'not' not | cmp            (« not a = b » signifie not (a = b))
//   cmp     := add ( ( = | != | <> | < | <= | > | >= ) add )?          (une seule comparaison : pas de chaînage)
//   add     := mul ( ( + | - ) mul )*     mul := unary ( ( * | / | % ) unary )*     unary := '-' unary | postfix
//   postfix := primary ( '.' nom | '[' expr ']' | '->' fonction '(' args ')' )*
//   primary := nombre | 'texte' | "texte" | true | false | null | racine | fonction '(' args ')' | '(' expr ')'
// Variables (racines) : self, actor, event, world, holder, other (phase 5 : générateurs). Fonctions : voir FUNCTIONS. « a->f(x) » est « f(a, x) » (écriture OCL).

/**
 * Lot B : les capacités d'appareil que `hasCap(acteur, 'capacité')` connaît. COPIE de `CAPS` (system.js) : ce module n'importe rien (un test vérifie l'égalité des deux listes).
 * Un nom écrit en toutes lettres hors de cette liste est une erreur d'analyse (une coquille ferait une garde toujours fausse, en silence).
 */
export const HASCAP_NAMES = Object.freeze([
  'pointer:mouse', 'pointer:touch', 'pointer:ray6dof',
  'locomotion:keyboard', 'locomotion:joystick', 'locomotion:teleport', 'locomotion:touch-joystick',
  'hands:controllers', 'hands:tracking',
  'display:2d', 'display:stereo',
  'text-input', 'haptics', 'audio',
]);

export const EXPR_LIMITS = {
  length: 300,      // caractères (M_LIMITS.expr de metamodel.js : un test vérifie l'égalité)
  nesting: 32,      // parenthèses / not / - imbriqués
  depth: 64,        // profondeur de l'arbre (une chaîne « a + a + a … » est profonde à gauche)
  steps: 2000,      // nœuds évalués par évaluation (budget par défaut)
  string: 2000,     // longueur d'un texte produit
  args: 4,
};

/** Racines autorisées : ce que le moteur met à disposition d'une expression. */
export const ROOTS = ['self', 'actor', 'event', 'world', 'holder', 'other'];   // « other » (phase 5) : l’autre objet d’une contrainte de placement d’un générateur ; ailleurs, null
/** Noms de membres qui n'ont jamais de sens ici et ouvrent la porte au prototype : refusés à l'analyse ET à l'évaluation. */
export const FORBIDDEN_NAMES = ['__proto__', 'constructor', 'prototype'];
const forbidden = (n) => FORBIDDEN_NAMES.includes(n) || n.startsWith('__');
const KEYWORDS = ['and', 'or', 'xor', 'not', 'implies', 'true', 'false', 'null'];

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/* --------------------------------------------------------------- erreurs */
class ExprError extends Error {
  constructor(code, msg, pos = 0) { super(msg); this.code = code; this.pos = pos; }
}
const err = (code, msg, pos) => { throw new ExprError(code, msg, pos); };
const toErr = (e) => (e instanceof ExprError ? { code: e.code, msg: e.message, pos: e.pos } : { code: 'internal', msg: 'erreur interne de l’évaluateur', pos: 0 });

/** « message (position 14) » : pour les rapports et les journaux. */
export const formatError = (e) => `${e.msg}${Number.isInteger(e.pos) ? ` (position ${e.pos + 1})` : ''}`;

/* ------------------------------------------------------------ analyseur */
const OPS3 = ['->'];
const OPS2 = ['<=', '>=', '!=', '<>'];
const OPS1 = ['(', ')', '[', ']', ',', '.', '+', '-', '*', '/', '%', '=', '<', '>'];
const HINTS = { '==': 'utilisez « = » pour comparer', '&&': 'utilisez « and »', '||': 'utilisez « or »', '&': 'utilisez « and »', '|': 'utilisez « or »', '!': 'utilisez « not » (ou « != »)' };

function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(src.slice(i));
      const n = Number(m[0]);
      if (!Number.isFinite(n)) err('bad-number', `nombre trop grand : ${m[0].slice(0, 20)}`, i);
      toks.push({ t: 'num', v: n, pos: i });
      i += m[0].length;
      if (/[A-Za-z_0-9.]/.test(src[i] ?? '')) err('bad-number', 'nombre mal formé', i);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      toks.push({ t: KEYWORDS.includes(m[0]) ? 'kw' : 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1, s = '';
      for (;;) {
        if (j >= src.length) err('unterminated-string', 'texte non terminé (guillemet fermant manquant)', i);
        const d = src[j];
        if (d === c) break;
        if (d === '\\') {
          const e = src[j + 1];
          if (e === undefined) err('unterminated-string', 'texte non terminé', i);
          if (e !== '\\' && e !== "'" && e !== '"') err('bad-escape', `échappement « \\${e} » inconnu (seuls \\\\, \\' et \\" existent)`, j);
          s += e; j += 2; continue;
        }
        s += d; j++;
      }
      toks.push({ t: 'str', v: s, pos: i });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (HINTS[two]) err('bad-operator', `opérateur « ${two} » inconnu : ${HINTS[two]}`, i);
    if (OPS3.includes(two) || OPS2.includes(two)) { toks.push({ t: 'op', v: two, pos: i }); i += 2; continue; }
    if (HINTS[c]) err('bad-operator', `opérateur « ${c} » inconnu : ${HINTS[c]}`, i);
    if (OPS1.includes(c)) { toks.push({ t: 'op', v: c, pos: i }); i++; continue; }
    err('unexpected-char', `caractère inattendu « ${c} »`, i);
  }
  toks.push({ t: 'end', v: '', pos: src.length });
  return toks;
}

/** Profondeur d'un nœud : 1 + celle de ses fils. */
const depthOf = (n) => n.d;
function node(type, pos, fields, kids = []) {
  const d = 1 + kids.reduce((m, k) => Math.max(m, depthOf(k)), 0);
  if (d > EXPR_LIMITS.depth) err('too-deep', `expression trop profonde (plus de ${EXPR_LIMITS.depth} niveaux)`, pos);
  return { type, pos, d, ...fields };
}

class Parser {
  constructor(src) { this.toks = tokenize(src); this.i = 0; this.nest = 0; }
  get cur() { return this.toks[this.i]; }
  next() { return this.toks[this.i++]; }
  isOp(v) { return this.cur.t === 'op' && this.cur.v === v; }
  isKw(v) { return this.cur.t === 'kw' && this.cur.v === v; }
  expectOp(v, what = `« ${v} »`) {
    if (!this.isOp(v)) err('expected', `${what} attendu${this.cur.t === 'end' ? ' (fin de l’expression)' : ` avant « ${this.cur.v} »`}`, this.cur.pos);
    return this.next();
  }
  enter() { if (++this.nest > EXPR_LIMITS.nesting) err('too-deep', `imbrication trop profonde (plus de ${EXPR_LIMITS.nesting} niveaux)`, this.cur.pos); }
  leave() { this.nest--; }

  parse() {
    const n = this.expr();
    if (this.cur.t !== 'end') err('trailing', `« ${this.cur.v} » inattendu : l’expression devrait être terminée`, this.cur.pos);
    return n;
  }
  expr() {
    this.enter();
    const l = this.or();
    let out = l;
    if (this.isKw('implies')) { const p = this.next().pos; const r = this.expr(); out = node('bin', p, { op: 'implies', l, r }, [l, r]); }
    this.leave();
    return out;
  }
  binLeft(sub, ops, kw = false) {
    let l = this[sub]();
    while (kw ? (this.cur.t === 'kw' && ops.includes(this.cur.v)) : (this.cur.t === 'op' && ops.includes(this.cur.v))) {
      const op = this.next();
      const r = this[sub]();
      l = node('bin', op.pos, { op: op.v, l, r }, [l, r]);
    }
    return l;
  }
  or() { return this.binLeft('xor', ['or'], true); }
  xor() { return this.binLeft('and', ['xor'], true); }
  and() { return this.binLeft('not', ['and'], true); }
  not() {
    if (this.isKw('not')) {
      const p = this.next().pos;
      this.enter();
      const x = this.not();
      this.leave();
      return node('un', p, { op: 'not', x }, [x]);
    }
    return this.cmp();
  }
  cmp() {
    const l = this.add();
    if (this.cur.t === 'op' && ['=', '!=', '<>', '<', '<=', '>', '>='].includes(this.cur.v)) {
      const op = this.next();
      const r = this.add();
      if (this.cur.t === 'op' && ['=', '!=', '<>', '<', '<=', '>', '>='].includes(this.cur.v)) err('chained-comparison', 'comparaison chaînée interdite : écrivez « a >= 0 and a <= 5 »', this.cur.pos);
      return node('bin', op.pos, { op: op.v === '<>' ? '!=' : op.v, l, r }, [l, r]);
    }
    return l;
  }
  add() { return this.binLeft('mul', ['+', '-']); }
  mul() { return this.binLeft('unary', ['*', '/', '%']); }
  unary() {
    if (this.isOp('-')) {
      const p = this.next().pos;
      this.enter();
      const x = this.unary();
      this.leave();
      return node('un', p, { op: '-', x }, [x]);
    }
    return this.postfix();
  }
  postfix() {
    let n = this.primary();
    for (;;) {
      if (this.isOp('.')) {
        const dot = this.next();
        if (this.cur.t !== 'id') err('expected', 'nom de propriété attendu après « . »', this.cur.pos);
        const name = this.next();
        if (forbidden(name.v)) err('forbidden-name', `accès interdit : « ${name.v} »`, name.pos);
        if (this.isOp('(')) err('method-call', `« ${name.v}(…) » : pas d’appel de méthode ; écrivez « ${name.v}(${n.type === 'root' ? n.name : '…'}, … ) » ou « ->${name.v}(…) »`, name.pos);
        n = node('member', dot.pos, { obj: n, name: name.v }, [n]);
      } else if (this.isOp('[')) {
        const p = this.next().pos;
        const idx = this.expr();
        this.expectOp(']');
        n = node('index', p, { obj: n, index: idx }, [n, idx]);
      } else if (this.isOp('->')) {
        const arrow = this.next();
        if (this.cur.t !== 'id') err('expected', 'nom de fonction attendu après « -> »', this.cur.pos);
        const name = this.next();
        n = this.call(name, n, arrow.pos);
      } else return n;
    }
  }
  /** Appel `f(args)` ou `receveur->f(args)` (le receveur devient le premier argument). */
  call(nameTok, receiver, pos) {
    const f = FUNCTIONS[nameTok.v];
    if (!f || !hasOwn(FUNCTIONS, nameTok.v)) err('unknown-function', `fonction inconnue : « ${nameTok.v} » (disponibles : ${Object.keys(FUNCTIONS).join(', ')})`, nameTok.pos);
    this.expectOp('(', `« ( » après ${nameTok.v}`);
    const args = receiver ? [receiver] : [];
    if (!this.isOp(')')) {
      for (;;) {
        args.push(this.expr());
        if (this.isOp(',')) { this.next(); continue; }
        break;
      }
    }
    this.expectOp(')');
    if (args.length < f.min || args.length > f.max) err('arity', `${nameTok.v} attend ${f.min === f.max ? f.min : `${f.min} à ${f.max}`} argument(s), reçu ${args.length}`, nameTok.pos);
    // lot B : un nom de capacité écrit en toutes lettres doit appartenir à la liste blanche (une coquille ferait une garde toujours fausse, en silence)
    if (nameTok.v === 'hasCap' && args[1]?.type === 'lit' && typeof args[1].value === 'string' && !HASCAP_NAMES.includes(args[1].value)) err('unknown-capability', `capacité inconnue : « ${args[1].value.slice(0, 40)} » (disponibles : ${HASCAP_NAMES.join(', ')})`, args[1].pos);
    return node('call', pos ?? nameTok.pos, { name: nameTok.v, args }, args);
  }
  primary() {
    const t = this.cur;
    if (t.t === 'num') { this.next(); return node('lit', t.pos, { value: t.v }); }
    if (t.t === 'str') { this.next(); return node('lit', t.pos, { value: t.v }); }
    if (t.t === 'kw' && (t.v === 'true' || t.v === 'false')) { this.next(); return node('lit', t.pos, { value: t.v === 'true' }); }
    if (t.t === 'kw' && t.v === 'null') { this.next(); return node('lit', t.pos, { value: null }); }
    if (t.t === 'id') {
      this.next();
      if (this.isOp('(')) return this.call(t, null, t.pos);
      if (!ROOTS.includes(t.v)) err('unknown-root', `variable inconnue : « ${t.v} » (disponibles : ${ROOTS.join(', ')} ; une fonction s’écrit « ${t.v}(… ) »)`, t.pos);
      return node('root', t.pos, { name: t.v });
    }
    if (t.t === 'op' && t.v === '(') {
      this.next();
      const e = this.expr();      // expr() compte déjà l'imbrication
      this.expectOp(')');
      return e;
    }
    if (t.t === 'kw') err('unexpected-keyword', `« ${t.v} » inattendu ici`, t.pos);
    err('expected', t.t === 'end' ? 'expression incomplète (une valeur est attendue à la fin)' : `« ${t.v} » inattendu : une valeur est attendue`, t.pos);
    return null;
  }
}

/**
 * Analyse un texte. @returns {{ok:true, ast:object, refs:object[]}|{ok:false, error:{code:string,msg:string,pos:number}}}
 * `refs` : les références (racine + chemin de propriétés) de l'expression, pour la validation sémantique (voir collectRefs).
 */
export function parseExpr(src) {
  try {
    if (typeof src !== 'string') err('type', 'une expression est un texte', 0);
    if (src.length > EXPR_LIMITS.length) err('too-long', `expression trop longue (${src.length} > ${EXPR_LIMITS.length} caractères)`, EXPR_LIMITS.length);
    if (/[\u0000-\u001f\u007f]/.test(src)) err('control-char', 'caractères de contrôle interdits', src.search(/[\u0000-\u001f\u007f]/));
    if (!src.trim()) err('empty', 'expression vide', 0);
    const ast = new Parser(src).parse();
    return { ok: true, ast, refs: collectRefs(ast) };
  } catch (e) {
    return { ok: false, error: toErr(e) };
  }
}

/**
 * Références d'une expression : `self.a.b` → { root:'self', path:['a','b'], pos } ; un accès dynamique (`x[i]`) ou un appel arrête le chemin.
 * Sert à signaler les propriétés inconnues (validateDomain). Itératif : l'arbre est borné, mais on ne se fie pas à la récursion.
 */
export function collectRefs(ast) {
  const refs = [], calls = [], stack = [ast];
  const seen = new Set();
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    switch (n.type) {
      case 'member': case 'root': {
        // on ne rapporte une chaîne qu'une fois (par son nœud le plus externe)
        if (seen.has(n)) break;
        const path = [];
        let cur = n;
        while (cur.type === 'member') { seen.add(cur); path.unshift(cur.name); cur = cur.obj; }
        if (cur.type === 'root') { seen.add(cur); refs.push({ root: cur.name, path, pos: cur.pos }); }
        else stack.push(cur);
        break;
      }
      case 'index': stack.push(n.obj, n.index); break;
      case 'call': calls.push(n.name); stack.push(...n.args); break;
      case 'bin': stack.push(n.l, n.r); break;
      case 'un': stack.push(n.x); break;
      default: break;
    }
  }
  refs.sort((a, b) => a.pos - b.pos);
  refs.calls = calls;
  return refs;
}

/* ------------------------------------------------------------ valeurs */
/** Égalité : types stricts (aucune conversion) ; deux objets portant un `id` sont égaux s'ils ont le même `id` et le même `kind` (acteurs, entités). */
export function equals(a, b) {
  if (a === b) return true;
  if (isPlain(a) && isPlain(b) && typeof a.id === 'string' && typeof b.id === 'string') return a.id === b.id && a.kind === b.kind;
  return false;
}

/** Valeur lue dans le contexte : seuls null, booléens, nombres FINIS, textes, listes et objets simples passent. */
function clean(v, pos) {
  if (v === undefined || v === null) return null;
  switch (typeof v) {
    case 'boolean': case 'string': return v;
    case 'number': if (!Number.isFinite(v)) err('non-finite', 'nombre non fini (NaN ou infini)', pos); return v;
    case 'object': return v;
    default: return err('type', 'valeur de ce type non utilisable dans une expression', pos);
  }
}

const num = (v, what, pos) => { if (typeof v !== 'number') err('type', `${what} : un nombre est attendu`, pos); return v; };

/** Position (3 nombres) d'une valeur : liste [x,y,z], entité (champ `p`) ou objet {x,y,z}. */
function posOf(v, pos) {
  const a = Array.isArray(v) ? v : isPlain(v) && hasOwn(v, 'p') ? v.p : isPlain(v) && hasOwn(v, 'x') && hasOwn(v, 'y') && hasOwn(v, 'z') ? [v.x, v.y, v.z] : null;
  if (!Array.isArray(a) || a.length !== 3 || !a.every((n) => typeof n === 'number' && Number.isFinite(n))) err('type', 'une position (entité, [x, y, z]) est attendue', pos);
  return a;
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Fonctions de la liste BLANCHE : pures, sans accès au monde (tout passe par leurs arguments). `cost` : nœuds de budget en plus de 1.
 * Prédicats spatiaux de base sur les positions des entités (champ `p` = [x, y, z], en mètres, Y vers le haut).
 */
export const FUNCTIONS = Object.freeze({
  size: { min: 1, max: 1, doc: 'size(x) : longueur d’une liste ou d’un texte, nombre de champs d’un objet ; 0 pour null',
    fn: (a, c) => { const x = a[0]; if (x === null) return 0; if (typeof x === 'string' || Array.isArray(x)) { c.cost(Math.ceil(x.length / 16)); return x.length; } if (isPlain(x)) { const n = Object.keys(x).length; c.cost(Math.ceil(n / 8)); return n; } return err('type', 'size : liste, texte ou objet attendu', c.pos); } },
  exists: { min: 1, max: 1, doc: 'exists(x) : vrai si x est défini (différent de null)', fn: (a) => a[0] !== null },
  count: { min: 1, max: 2, doc: 'count(liste) : éléments non null ; count(liste, v) : éléments égaux à v',
    fn: (a, c) => { const l = a[0]; if (l === null) return 0; if (!Array.isArray(l)) err('type', 'count : une liste est attendue', c.pos); c.cost(Math.ceil(l.length / 8)); return l.filter((x) => (a.length === 2 ? equals(x, a[1]) : x !== null)).length; } },
  isState: { min: 2, max: 2, doc: 'isState(entité, \'État\') : l’entité est dans cet état (d’une de ses machines)',
    fn: (a, c) => { if (a[0] === null) return false; if (!isPlain(a[0])) err('type', 'isState : une entité est attendue', c.pos); if (typeof a[1] !== 'string') err('type', 'isState : nom d’état (texte) attendu', c.pos); return Array.isArray(a[0].states) ? a[0].states.includes(a[1]) : a[0].state === a[1]; } },
  role: { min: 1, max: 2, doc: 'role(acteur, \'Rôle\') : l’acteur tient ce rôle ; role(acteur) : son premier rôle (ou null)',
    fn: (a, c) => { if (a[0] === null) return a.length === 2 ? false : null; if (!isPlain(a[0])) err('type', 'role : un acteur est attendu', c.pos); const roles = Array.isArray(a[0].roles) ? a[0].roles : []; return a.length === 2 ? roles.includes(a[1]) : (roles[0] ?? null); } },
  hasCap: { min: 2, max: 2, doc: 'hasCap(acteur, \'capacité\') : l’appareil DÉCLARÉ de l’acteur (ou de event.device) a cette capacité (pointer:mouse, text-input…) ; faux sans appareil déclaré',
    fn: (a, c) => {
      if (a[0] === null) return false;
      if (!isPlain(a[0])) err('type', 'hasCap : un acteur (ou un appareil) est attendu', c.pos);
      if (typeof a[1] !== 'string') err('type', 'hasCap : nom de capacité (texte) attendu', c.pos);
      const dev = hasOwn(a[0], 'device') ? a[0].device : hasOwn(a[0], 'caps') ? a[0] : null;      // un acteur (avec `device`) ou directement un appareil (`event.device`)
      if (dev === null || !isPlain(dev) || !hasOwn(dev, 'caps') || !Array.isArray(dev.caps)) return false;
      c.cost(Math.ceil(dev.caps.length / 16));
      return dev.caps.includes(a[1]);
    } },
  distance: { min: 2, max: 2, doc: 'distance(a, b) : distance en mètres entre deux positions / entités', fn: (a, c) => dist(posOf(a[0], c.pos), posOf(a[1], c.pos)) },
  near: { min: 3, max: 3, doc: 'near(a, b, r) : distance(a, b) <= r', fn: (a, c) => dist(posOf(a[0], c.pos), posOf(a[1], c.pos)) <= num(a[2], 'near', c.pos) },
  above: { min: 2, max: 3, doc: 'above(a, b[, marge]) : a est au-dessus de b (Y plus grand, de plus que la marge)', fn: (a, c) => posOf(a[0], c.pos)[1] - posOf(a[1], c.pos)[1] > (a.length === 3 ? num(a[2], 'above', c.pos) : 0) },
  inside: { min: 2, max: 2, doc: 'inside(a, zone) : la position a est dans la zone : { min:[x,y,z], max:[x,y,z] }, { center:[x,y,z], radius } ou une entité (boîte de côté s)',
    fn: (a, c) => {
      const p = posOf(a[0], c.pos), z = a[1];
      if (!isPlain(z)) err('type', 'inside : une zone (objet) est attendue', c.pos);
      if (hasOwn(z, 'min') && hasOwn(z, 'max')) { const lo = posOf(z.min, c.pos), hi = posOf(z.max, c.pos); return [0, 1, 2].every((i) => p[i] >= lo[i] && p[i] <= hi[i]); }
      if (hasOwn(z, 'center') && hasOwn(z, 'radius')) return dist(p, posOf(z.center, c.pos)) <= num(z.radius, 'inside', c.pos);
      const ctr = posOf(z, c.pos), h = (typeof z.s === 'number' && Number.isFinite(z.s) ? z.s : 1) / 2;
      return [0, 1, 2].every((i) => Math.abs(p[i] - ctr[i]) <= h);
    } },
  abs: { min: 1, max: 1, doc: 'abs(x)', fn: (a, c) => Math.abs(num(a[0], 'abs', c.pos)) },
  min: { min: 2, max: 4, doc: 'min(a, b…)', fn: (a, c) => Math.min(...a.map((x) => num(x, 'min', c.pos))) },
  max: { min: 2, max: 4, doc: 'max(a, b…)', fn: (a, c) => Math.max(...a.map((x) => num(x, 'max', c.pos))) },
});

/* ---------------------------------------------------------- évaluateur */
/**
 * Évalue un arbre (ou un texte) sur `ctx` = { self, actor, event, world, holder } (valeurs simples).
 * @param {string|object} src texte ou arbre issu de parseExpr
 * @param {object} ctx
 * @param {{maxSteps?:number}} [opts] budget de nœuds évalués (défaut EXPR_LIMITS.steps)
 * @returns {{ok:true, value:any, steps:number}|{ok:false, error:{code,msg,pos}, steps:number}}
 */
export function evalExpr(src, ctx, opts = {}) {
  const st = { steps: 0, max: Number.isInteger(opts.maxSteps) && opts.maxSteps > 0 ? opts.maxSteps : EXPR_LIMITS.steps };
  try {
    let ast = src;
    if (typeof src === 'string') { const p = parseExpr(src); if (!p.ok) return { ok: false, error: p.error, steps: 0 }; ast = p.ast; }
    else if (!isPlain(ast) || typeof ast.type !== 'string') return { ok: false, error: { code: 'type', msg: 'arbre d’expression invalide', pos: 0 }, steps: 0 };
    const c = isPlain(ctx) ? ctx : {};
    const value = run(ast, c, st);
    return { ok: true, value, steps: st.steps };
  } catch (e) {
    return { ok: false, error: toErr(e), steps: st.steps };
  }
}

/** Raccourci : analyse puis évalue (évaluation « une fois »). */
export const evaluate = (src, ctx, opts) => evalExpr(src, ctx, opts);

function member(obj, name, pos) {
  if (obj === null) return null;                                   // null se propage : « self.holder.name » vaut null quand rien n'est tenu
  if (!isPlain(obj)) err('type', `« ${name} » : un objet est attendu avant « . »`, pos);
  if (forbidden(name)) err('forbidden-name', `accès interdit : « ${name} »`, pos);
  if (!hasOwn(obj, name)) return null;
  return clean(obj[name], pos);
}

function run(n, ctx, st) {
  if (++st.steps > st.max) err('budget', `budget d’évaluation dépassé (plus de ${st.max} nœuds)`, n.pos);
  switch (n.type) {
    case 'lit': return n.value;
    case 'root': return hasOwn(ctx, n.name) ? clean(ctx[n.name], n.pos) : null;
    case 'member': return member(run(n.obj, ctx, st), n.name, n.pos);
    case 'index': {
      const o = run(n.obj, ctx, st), i = run(n.index, ctx, st);
      if (o === null) return null;
      if (Array.isArray(o)) { if (typeof i !== 'number' || !Number.isInteger(i)) err('type', 'indice entier attendu', n.pos); return i >= 0 && i < o.length ? clean(o[i], n.pos) : null; }
      if (isPlain(o)) { if (typeof i !== 'string') err('type', 'nom de propriété (texte) attendu entre crochets', n.pos); return member(o, i, n.pos); }
      return err('type', 'une liste ou un objet est attendu avant « [ »', n.pos);
    }
    case 'un': {
      const x = run(n.x, ctx, st);
      if (n.op === 'not') return !bool(x, 'not', n.pos);
      return -num(x, 'moins unaire', n.pos);
    }
    case 'call': {
      const f = FUNCTIONS[n.name];
      const args = n.args.map((a) => run(a, ctx, st));
      const helper = { pos: n.pos, cost: (k) => { st.steps += k; if (st.steps > st.max) err('budget', `budget d’évaluation dépassé (plus de ${st.max} nœuds)`, n.pos); } };
      const out = f.fn(args, helper);
      if (typeof out === 'number' && !Number.isFinite(out)) err('non-finite', `${n.name} : résultat non fini`, n.pos);
      return out;
    }
    case 'bin': return runBin(n, ctx, st);
    default: return err('type', 'nœud inconnu', n.pos);
  }
}

/** Booléen strict : null compte pour « faux » (propriété absente) ; tout autre type est une erreur. */
function bool(v, what, pos) {
  if (typeof v === 'boolean') return v;
  if (v === null) return false;
  return err('type', `${what} : un booléen est attendu`, pos);
}

function runBin(n, ctx, st) {
  const { op } = n;
  if (op === 'and') { const l = bool(run(n.l, ctx, st), 'and', n.pos); return l ? bool(run(n.r, ctx, st), 'and', n.pos) : false; }
  if (op === 'or') { const l = bool(run(n.l, ctx, st), 'or', n.pos); return l ? true : bool(run(n.r, ctx, st), 'or', n.pos); }
  if (op === 'implies') { const l = bool(run(n.l, ctx, st), 'implies', n.pos); return l ? bool(run(n.r, ctx, st), 'implies', n.pos) : true; }
  const l = run(n.l, ctx, st), r = run(n.r, ctx, st);
  switch (op) {
    case 'xor': return bool(l, 'xor', n.pos) !== bool(r, 'xor', n.pos);
    case '=': return equals(l, r);
    case '!=': return !equals(l, r);
    case '<': case '<=': case '>': case '>=': {
      if (typeof l === 'number' && typeof r === 'number') return op === '<' ? l < r : op === '<=' ? l <= r : op === '>' ? l > r : l >= r;
      if (typeof l === 'string' && typeof r === 'string') return op === '<' ? l < r : op === '<=' ? l <= r : op === '>' ? l > r : l >= r;
      return err('type', `« ${op} » compare deux nombres ou deux textes`, n.pos);
    }
    case '+': {
      if (typeof l === 'string' && typeof r === 'string') { if (l.length + r.length > EXPR_LIMITS.string) err('too-long', `texte trop long (plus de ${EXPR_LIMITS.string} caractères)`, n.pos); return l + r; }
      return arith(op, num(l, '+', n.pos), num(r, '+', n.pos), n.pos);
    }
    default: return arith(op, num(l, op, n.pos), num(r, op, n.pos), n.pos);
  }
}

function arith(op, a, b, pos) {
  let v;
  switch (op) {
    case '+': v = a + b; break;
    case '-': v = a - b; break;
    case '*': v = a * b; break;
    case '/': if (b === 0) err('division-by-zero', 'division par zéro', pos); v = a / b; break;
    case '%': if (b === 0) err('division-by-zero', 'modulo par zéro', pos); v = a % b; break;
    default: err('type', 'opérateur inconnu', pos);
  }
  if (!Number.isFinite(v)) err('non-finite', 'résultat non fini (NaN ou infini)', pos);
  return v;
}

/* --------------------------------------------- modèles de texte {{expr}} */
export const TEMPLATE_LIMITS = { parts: 8 };

/** Découpe un texte « Bonjour {{event.user.name}} » en morceaux { text } | { ast, src }. @returns {{ok:true, parts:object[]}|{ok:false, error}} */
export function parseTemplate(str) {
  if (typeof str !== 'string') return { ok: false, error: { code: 'type', msg: 'un texte est attendu', pos: 0 } };
  const parts = [];
  let i = 0, exprs = 0;
  while (i < str.length) {
    const open = str.indexOf('{{', i);
    if (open < 0) { parts.push({ text: str.slice(i) }); break; }
    if (open > i) parts.push({ text: str.slice(i, open) });
    const close = str.indexOf('}}', open + 2);
    if (close < 0) return { ok: false, error: { code: 'template', msg: 'modèle « {{ » sans « }} » fermant', pos: open } };
    if (++exprs > TEMPLATE_LIMITS.parts) return { ok: false, error: { code: 'template', msg: `trop d’expressions {{…}} (plus de ${TEMPLATE_LIMITS.parts})`, pos: open } };
    const src = str.slice(open + 2, close);
    const p = parseExpr(src);
    if (!p.ok) return { ok: false, error: { ...p.error, pos: open + 2 + p.error.pos } };   // position dans le texte entier
    parts.push({ ast: p.ast, src, refs: p.refs });
    i = close + 2;
  }
  return { ok: true, parts };
}

/** Texte d'une valeur : acteur / entité → son nom (`name`, sinon `label`, sinon `id`) ; null → vide. */
export function toText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (isPlain(v)) { for (const k of ['name', 'label', 'id']) if (hasOwn(v, k) && typeof v[k] === 'string') return v[k]; }
  return '';
}

/** Rend un modèle déjà analysé. @returns {{ok:true, text:string}|{ok:false, error}} */
export function renderTemplate(parts, ctx, opts = {}) {
  let text = '', steps = 0;
  const max = Number.isInteger(opts.maxSteps) ? opts.maxSteps : EXPR_LIMITS.steps;
  for (const p of parts) {
    if ('text' in p) text += p.text;
    else {
      const r = evalExpr(p.ast, ctx, { maxSteps: Math.max(1, max - steps) });
      steps += r.steps;
      if (!r.ok) return { ok: false, error: r.error, steps };
      text += toText(r.value);
    }
    if (text.length > EXPR_LIMITS.string) return { ok: false, error: { code: 'too-long', msg: 'texte produit trop long', pos: 0 }, steps };
  }
  return { ok: true, text, steps };
}

/* ------------------------------------------ arguments d'actions (M2) */
/**
 * Un argument d'action est un LITTÉRAL JSON (nombre, booléen, null), un TEXTE, ou une EXPRESSION. Selon le rôle de l'argument (`mode`) :
 *   - 'ref'   : toujours une expression (cible `self.holder`, destinataire `event.user`)                                 → { kind:'expr' }
 *   - 'text'  : un texte avec des {{expressions}} éventuelles (message affiché)                                       → { kind:'template' }
 *   - 'value' : un littéral ; un texte « {{ expr }} » (la valeur de l'expression, typée) ; un texte avec des {{…}} (interpolé) ;
 *               un texte qui COMMENCE par une racine suivie de « . » ou « [ » (`event.user`, `holder.color`) : expression ;
 *               tout autre texte (`EnSortie`, `world`, `#ff0000`) : littéral → { kind:'literal' | 'expr' | 'template' }
 * @returns {{ok:true, kind:string, value?:any, ast?:object, parts?:object[], refs?:object[]}|{ok:false, error:{code,msg,pos}}}
 */
export function compileArg(v, mode) {
  if (mode === 'ref') {
    if (typeof v !== 'string') return { ok: false, error: { code: 'type', msg: 'une expression (texte) est attendue', pos: 0 } };
    const p = parseExpr(v);
    return p.ok ? { ok: true, kind: 'expr', ast: p.ast, refs: p.refs } : p;
  }
  if (mode === 'text') {
    const t = parseTemplate(typeof v === 'string' ? v : String(v ?? ''));
    return t.ok ? { ok: true, kind: 'template', parts: t.parts, refs: t.parts.flatMap((x) => x.refs ?? []) } : t;
  }
  if (typeof v !== 'string') return { ok: true, kind: 'literal', value: v };
  const whole = /^\s*\{\{([^{}]*)\}\}\s*$/.exec(v);
  if (whole) {
    const off = v.indexOf('{{') + 2;
    const p = parseExpr(whole[1]);
    return p.ok ? { ok: true, kind: 'expr', ast: p.ast, refs: p.refs } : { ok: false, error: { ...p.error, pos: off + p.error.pos } };
  }
  if (v.includes('{{')) { const t = parseTemplate(v); return t.ok ? { ok: true, kind: 'template', parts: t.parts, refs: t.parts.flatMap((x) => x.refs ?? []) } : t; }
  if (new RegExp(`^(${ROOTS.join('|')})[.[]`).test(v)) { const p = parseExpr(v); return p.ok ? { ok: true, kind: 'expr', ast: p.ast, refs: p.refs } : p; }
  return { ok: true, kind: 'literal', value: v };
}

/** Valeur d'un argument compilé. @returns {{ok:true, value:any}|{ok:false, error}} */
export function runArg(c, ctx, opts) {
  if (c.kind === 'literal') return { ok: true, value: c.value };
  if (c.kind === 'expr') { const r = evalExpr(c.ast, ctx, opts); return r.ok ? { ok: true, value: r.value } : r; }
  const t = renderTemplate(c.parts, ctx, opts);
  return t.ok ? { ok: true, value: t.text } : t;
}
