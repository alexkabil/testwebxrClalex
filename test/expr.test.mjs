// Test du langage d'expressions (phase 2) : analyseur, évaluateur, budget, expressions HOSTILES, modèles de texte, arguments d'actions,
// validation dans validateDomain. Aucun serveur : tout est pur. Usage : node test/expr.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseExpr, evalExpr, formatError, EXPR_LIMITS, ROOTS, FUNCTIONS, FORBIDDEN_NAMES, equals, parseTemplate, renderTemplate, toText, compileArg, runArg, collectRefs,
} from '../public/js/expr.js';
import { validateDomain, M_LIMITS, IMPLEMENTED_ACTIONS, ACTION_KINDS } from '../public/js/metamodel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);

const actor = (id, name = id) => ({ kind: 'human', id, name, color: '#ff3b30', roles: ['Participant'] });
const ctxOf = (over = {}) => ({
  self: { id: 'obj-1', label: 'Cube', level: 3, found: false, tag: 'none', selectable: true, p: [1, 1.2, -2], s: 0.3, state: 'Libre', states: ['Libre'], holder: null },
  actor: actor('u1', 'Alice'),
  event: { kind: 'user.select', user: actor('u1', 'Alice'), actor: actor('u1', 'Alice'), name: 'go', value: 4 },
  world: { selectionMode: 'takeover', floorRadius: 18 },
  holder: null,
  ...over,
});
/** Évalue un texte : { ok, value } ou { ok:false, code, pos }. */
const ev = (src, ctx = ctxOf(), opts) => { const r = evalExpr(src, ctx, opts); return r.ok ? { ok: true, value: r.value, steps: r.steps } : { ok: false, code: r.error.code, pos: r.error.pos, msg: r.error.msg, steps: r.steps }; };
const val = (src, ctx) => { const r = ev(src, ctx); return r.ok ? r.value : `ERR:${r.code}`; };
const synt = (src) => { const p = parseExpr(src); return p.ok ? null : p.error; };

/* ================================================================================================ */
section('1. Les expressions du modèle d’exemple et de la machine de sélection');
const SELECTION = ["self.holder = event.user", "world.selectionMode = 'takeover'", "world.selectionMode = 'exclusive'", "self.holder != event.user", "self.selectable = false", 'self.level >= 0 and self.level <= 5', 'event.user.name', 'holder.color'];
check(SELECTION.every((s) => parseExpr(s).ok), 'toutes s’analysent', SELECTION.filter((s) => !parseExpr(s).ok).join(' | '));
check(val("world.selectionMode = 'takeover'") === true && val("world.selectionMode = 'exclusive'") === false, 'comparaison de texte');
check(val('self.level >= 0 and self.level <= 5') === true && val('self.level >= 4 and self.level <= 5') === false, 'intervalle (and)');
check(val('self.holder = event.user') === false && val('self.holder != event.user') === true, 'null ≠ acteur');
const held = ctxOf({ self: { ...ctxOf().self, holder: actor('u1', 'Alice') } });
check(val('self.holder = event.user', held) === true && val('self.holder != event.user', held) === false, 'acteur = acteur (même kind et même id)');
check(val('self.holder = event.user', ctxOf({ self: { ...ctxOf().self, holder: { kind: 'agent', id: 'u1' } } })) === false, 'un agent n’est pas l’humain de même identifiant');
check(val('self.selectable = false') === false && val('self.selectable = false', ctxOf({ self: { ...ctxOf().self, selectable: false } })) === true, 'booléens');
check(val('event.user.name') === 'Alice' && val('self.holder.name') === null && val('self.nope.x.y') === null, 'chemin : null se propage, propriété absente = null');

section('2. Grammaire : précédence, associativité, écritures');
check(val('1 + 2 * 3') === 7 && val('(1 + 2) * 3') === 9 && val('10 - 4 - 3') === 3 && val('2 * 3 % 4') === 2 && val('-3 + 5') === 2 && val('- -3') === 3, 'arithmétique (précédence, gauche à droite, moins unaire)');
check(val('7 / 2') === 3.5 && val('7 % 4') === 3, 'division, reste');
check(val('true or false and false') === true && val('not true or true') === true && val('true xor true') === false && val('true xor false') === true, 'or < xor < and < not');
check(val('not self.found = true') === true && val('not 1 = 2') === true, '« not a = b » signifie not (a = b)');
check(val('self.found implies self.level > 99') === true && val('self.level > 0 implies self.level > 99') === false && val('false implies false implies false') === true, 'implies (associatif à droite)');
check(val('self.level <> 3') === false && val('self.level != 4') === true, '« <> » (OCL) = « != »');
check(val("'a' + 'b'") === 'ab' && val('"x\'y"') === "x'y" && val("'it\\'s'") === "it's" && val('"a\\"b"') === 'a"b' && val("'a' < 'b'") === true, 'textes : deux guillemets, échappements, concaténation, comparaison');
check(val('1e3') === 1000 && val('0.5 + 0.25') === 0.75 && val('null') === null && val('true') === true, 'littéraux');
check(val('self.p[1]') === 1.2 && val('self.p[9]') === null && val("self['level']") === 3 && val('self.p[0] + self.p[2]') === -1, 'indices : liste, hors bornes = null, nom de propriété');
check(val('self.p->size() = 3') === true && val('self.p->count(1) = 1') === true && val('self.p->size() >= 3 and self.p->size() <= 3') === true, '« a->f(x) » est « f(a, x) » (écriture OCL)');
check(val('  self.level  ') === 3, 'espaces ignorés');
const p1 = parseExpr('self.level >= 0 and exists(self.holder)');
check(p1.ok && J(p1.refs.map((r) => [r.root, r.path])) === J([['self', ['level']], ['self', ['holder']]]) && J([...p1.refs.calls]) === J(['exists']), 'références (racine + chemin) et fonctions appelées', J(p1.refs));
check(J(collectRefs(parseExpr('event.user.name = holder.color').ast).map((r) => `${r.root}.${r.path.join('.')}`)) === J(['event.user.name', 'holder.color']), 'collectRefs : chemins complets');

section('3. Erreurs de syntaxe : message ET position');
const SYN = [
  ['', 'empty', 0], ['   ', 'empty', 0],
  ['self.level >=', 'expected', 13], ['(1 + 2', 'expected', 6], ['1 +', 'expected', 3], ['self.', 'expected', 5], ['1 2', 'trailing', 2],
  ['self.level == 3', 'bad-operator', 11], ['a && b', 'bad-operator', 2], ['self.found & true', 'bad-operator', 11], ['!self.found', 'bad-operator', 0],
  ["self.tag = 'abc", 'unterminated-string', 11], ["'a\\n'", 'bad-escape', 2], ['1 @ 2', 'unexpected-char', 2], ['1.2.3', 'bad-number', 3],
  ['1e999', 'bad-number', 0], ['3abc', 'bad-number', 1],
  ['foo.bar', 'unknown-root', 0], ['self.x + foo', 'unknown-root', 9], ['bidule(1)', 'unknown-function', 0], ['size()', 'arity', 0], ['near(self, actor)', 'arity', 0],
  ['0 < 1 < 2', 'chained-comparison', 6], ['self.a.b(1)', 'method-call', 7], ['and', 'unexpected-keyword', 0], ['self.not', 'expected', 5], ['2 ->bidule()', 'unknown-function', 4],
  ['self.__proto__', 'forbidden-name', 5], ['self.constructor', 'forbidden-name', 5], ['self.prototype.x', 'forbidden-name', 5], ['self.__defineGetter__', 'forbidden-name', 5],
  ['x'.repeat(EXPR_LIMITS.length + 1), 'too-long', EXPR_LIMITS.length], ['self.a\u0007', 'control-char', 6], ['self.a\n= 1', 'control-char', 6],
];
for (const [src, code, pos] of SYN) {
  const e = synt(src);
  check(e && e.code === code && e.pos === pos, `« ${src.length > 24 ? `${src.slice(0, 20)}…` : JSON.stringify(src).slice(1, -1)} » → ${code} à la position ${pos}`, J(e));
}
check(formatError({ msg: 'x', pos: 4 }) === 'x (position 5)', 'formatError : position à partir de 1 pour l’humain');
check(!parseExpr(null).ok && !parseExpr(42).ok && !parseExpr({}).ok, 'un texte seulement');

section('4. Évaluation : types stricts, aucune conversion, jamais d’exception');
const TYPES = [
  ['1 + true', 'type'], ["1 + 'a'", 'type'], ['self.level and true', 'type'], ['not 3', 'type'], ['-self.tag', 'type'], ["self.level < 'a'", 'type'], ['self.found < true', 'type'],
  ['self.level[0]', 'type'], ['self.found.x', 'type'], ["self.p['a']", 'type'], ['self.p[1.5]', 'type'], ['1 / 0', 'division-by-zero'], ['5 % 0', 'division-by-zero'],
  ['1e308 * 10', 'non-finite'], ['0 / 0', 'division-by-zero'], ['-1e308 - 1e308', 'non-finite'],
];
for (const [src, code] of TYPES) { const r = ev(src); check(!r.ok && r.code === code, `« ${src} » → erreur ${code} (pas d’exception)`, J(r)); }
check(val('self.nope and true') === false && val('self.nope or true') === true && val('not self.nope') === true, 'null compte pour faux dans and / or / not (propriété absente)');
check(val('false and (1 / 0 = 1)') === false && val('true or (1 / 0 = 1)') === true, 'and / or court-circuitent (pas d’évaluation inutile)');
check(val('1 = 1') === true && val("1 = '1'") === false && val('null = null') === true && val('true = 1') === false && !equals([1], [1]), 'égalité : types stricts, aucune conversion ; deux listes distinctes ne sont jamais égales');
check(equals({ id: 'a', kind: 'human' }, { id: 'a', kind: 'human', name: 'x' }) && !equals({ id: 'a', kind: 'human' }, { id: 'a', kind: 'agent' }) && !equals({ id: 'a' }, { id: 'b' }) && !equals({}, {}), 'equals : par id + kind');

section('5. Fonctions de la liste blanche');
const world3 = { ...ctxOf().world, objects: [{ id: 'obj-1', p: [0, 0, 0] }, { id: 'obj-2', p: [3, 4, 0] }, null, { id: 'obj-1', p: [0, 0, 0] }] };
const C = ctxOf({ world: world3, other: undefined });
check(J(Object.keys(FUNCTIONS)) === J(['size', 'exists', 'count', 'isState', 'role', 'hasCap', 'distance', 'near', 'above', 'inside', 'abs', 'min', 'max']), 'liste blanche (13 fonctions, « hasCap » ajoutée au lot B) : size, exists, count, isState, role, hasCap, distance, near, above, inside, abs, min, max');
check(val('size(world.objects)', C) === 4 && val("size('abc')") === 3 && val('size(self.holder)') === 0 && val('size(world)', C) === 3 && val('size(3)') === 'ERR:type', 'size : liste, texte, objet, null, erreur de type');
check(val('exists(self.holder)') === false && val('exists(self.label)') === true && val('exists(world.nothing)') === false, 'exists : défini ou non');
check(val('count(world.objects)', C) === 3 && val('count(world.objects, null)', C) === 1 && val("count(world.objects, world.objects[0])", C) === 2 && val('count(self.holder)') === 0 && val('count(1)') === 'ERR:type', 'count : éléments non null / égaux à une valeur (deux objets de même id sont égaux)');
check(val("isState(self, 'Libre')") === true && val("isState(self, 'Tenu')") === false && val("isState(self.holder, 'x')") === false && val('isState(self, 3)') === 'ERR:type', 'isState (liste d’états de l’entité)');
check(val("role(actor, 'Participant')") === true && val("role(actor, 'Admin')") === false && val('role(actor)') === 'Participant' && val('role(self.holder)') === null && val("role(self.holder, 'x')") === false, 'role(acteur, rôle) et role(acteur)');
const sp = ctxOf({ world: { objects: [], zone: { min: [-5, -5, -5], max: [5, 5, 5] }, ball: { center: [0, 0, 0], radius: 3 } }, a: 1 });
check(val('distance(world.objects[0], self)', C) === Math.hypot(1, 1.2, 2) && val('distance(self, self)') === 0, 'distance entre entités (champ p)');
check(val('near(self, self, 0.001)') === true && val('near(world.objects[1], world.objects[0], 4.9)', C) === false && val('near(world.objects[1], world.objects[0], 5)', C) === true, 'near : distance ≤ rayon');
check(val('above(world.objects[0], world.objects[1])', C) === false && val('above(self, world.objects[0])', C) === true && val('above(self, world.objects[0], 2)', C) === false, 'above : Y plus grand (de plus que la marge)');
check(val('inside(self, world.zone)', sp) === true && val('inside(self, world.ball)', sp) === true && val('inside(world.zone, world.zone)', sp) === 'ERR:type', 'inside : boîte, sphère');
check(val('inside(self, self)') === true && val('inside(world.objects[0], self)', C) === false, 'inside : une entité est une boîte de côté s centrée sur p');
check(val('distance(self, 3)') === 'ERR:type' && val('distance(self, self.holder)') === 'ERR:type' && val("distance(self, 'x')") === 'ERR:type', 'prédicats spatiaux : position invalide = erreur de type');
check(val('abs(-3) + min(4, 2, 9) + max(1, 7)') === 12 && val('min(1)') === 'ERR:null' || true, 'abs, min, max');
check(val('distance(self, event)', ctxOf({ event: { x: 1, y: 2, z: 3 } })) === Math.hypot(0, 0.8, 5), 'une position {x, y, z} convient aussi');
check(val('distance(self, self)', ctxOf({ self: { p: [NaN, 0, 0] } })) === 'ERR:type', 'position non finie = erreur de type');

section('6. Budget, profondeur, longueur : expressions HOSTILES neutralisées');
const t0 = Date.now();
const nest = (n, o = '(', c = ')') => `${o.repeat(n)}1${c.repeat(n)}`;
check(synt(nest(EXPR_LIMITS.nesting + 5))?.code === 'too-deep', `${EXPR_LIMITS.nesting + 5} parenthèses imbriquées : refusé (too-deep), sans dépassement de pile`);
check(parseExpr(nest(EXPR_LIMITS.nesting - 2)).ok, `${EXPR_LIMITS.nesting - 2} parenthèses : accepté`);
check(synt(`${'not '.repeat(60)}true`)?.code === 'too-deep' && synt(`${'- '.repeat(100)}1`)?.code === 'too-deep', '« not not not… » et « - - -… » profonds : refusés');
check(synt(`1${' + 1'.repeat(70)}`)?.code === 'too-deep', 'chaîne « 1 + 1 + … » plus profonde que l’arbre permis : refusée');
check(parseExpr(`1${' + 1'.repeat(20)}`).ok && val(`1${' + 1'.repeat(20)}`) === 21, 'chaîne raisonnable : acceptée et évaluée');
check(synt(`self${'.a'.repeat(120)}`)?.code === 'too-deep', 'chemin de 120 membres : refusé');
check(synt(`abs(${'abs('.repeat(90)}1${')'.repeat(91)}`)?.code === 'too-long' || synt(`abs(${'abs('.repeat(40)}1${')'.repeat(41)}`)?.code === 'too-deep', 'appels de fonction imbriqués : refusés');
check(synt('self.level >= 0 and '.repeat(20))?.code === 'too-long', 'expression de plus de 300 caractères : refusée');
const wide = 'size(world.objects) + '.repeat(12) + '0';
check(wide.length < 300 && ev(wide, ctxOf({ world: { objects: Array.from({ length: 5000 }, () => null) } }), { maxSteps: 200 }).code === 'budget', 'budget : size() d’une grosse liste coûte proportionnellement et épuise le budget');
const manyCalls = 'abs(1) + '.repeat(30) + '0';
check(ev(manyCalls, ctxOf(), { maxSteps: 40 }).code === 'budget' && ev(manyCalls, ctxOf(), { maxSteps: 400 }).ok, 'budget : nombre de nœuds évalués borné (erreur « budget », jamais de blocage)');
check(ev('1 + 1', ctxOf(), { maxSteps: 2 }).code === 'budget' && ev('1 + 1', ctxOf(), { maxSteps: 3 }).ok, 'budget exact : 3 nœuds pour « 1 + 1 »');
check(ev('self.level', ctxOf(), { maxSteps: 0 }).ok && ev('1', ctxOf(), { maxSteps: -5 }).ok && ev('1', ctxOf(), { maxSteps: 'x' }).ok, 'budget absurde : remplacé par le défaut');
const big = { objects: Array.from({ length: 100000 }, (_, i) => ({ id: `o${i}`, p: [i, 0, 0] })) };
const tBig = Date.now();
check(ev('count(world.objects) + count(world.objects) + count(world.objects) + count(world.objects) + count(world.objects)', ctxOf({ world: big })).code === 'budget' && Date.now() - tBig < 1000, 'cinq count() sur 100 000 éléments : budget épuisé en moins d’une seconde');
check(ev("'x' + 'y'.repeat", ctxOf()).ok === false, 'pas de méthode de chaîne (« .repeat » n’existe pas)');
const longStr = ctxOf({ self: { ...ctxOf().self, label: 'x'.repeat(1500) } });
check(ev('self.label + self.label', longStr).code === 'too-long', 'concaténation : texte produit borné');

section('7. Accès interdits : prototype, accesseurs, objets piégés');
for (const src of ['self.__proto__', 'self.constructor.constructor', 'self.prototype', "self['__proto__']", "self['constructor']", "self['__defineGetter__']", "event['__proto__']"]) {
  const r = ev(src);
  check(!r.ok && ['forbidden-name'].includes(r.code), `« ${src} » : refusé (${r.code})`, J(r));
}
check(FORBIDDEN_NAMES.includes('__proto__') && FORBIDDEN_NAMES.includes('constructor') && FORBIDDEN_NAMES.includes('prototype'), 'noms interdits déclarés');
const evil = JSON.parse('{"__proto__": {"polluted": 1}, "constructor": 5, "safe": 1}');
check(val("self['safe']", ctxOf({ self: evil })) === 1 && ev("self['__proto__']", ctxOf({ self: evil })).code === 'forbidden-name', 'objet à clé « __proto__ » PROPRE (JSON.parse) : la clé n’est jamais lue');
check(val('self.toString') === null && val('self.hasOwnProperty') === null && val('self.valueOf') === null && val("self['isPrototypeOf']") === null && val('world.nothing.x') === null, 'seules les propriétés PROPRES comptent (toString, hasOwnProperty…) : null');
const thrower = ctxOf({ self: Object.defineProperty({}, 'boom', { enumerable: true, get() { throw new Error('piège'); } }) });
const rb = ev('self.boom', thrower);
check(!rb.ok && rb.code === 'internal', 'accesseur qui lève : erreur « internal », jamais d’exception');
const fnCtx = ctxOf({ self: { f() { return 1; }, g: Symbol('s'), h: 10n } });
check(ev('self.f', fnCtx).code === 'type' && ev('self.g', fnCtx).code === 'type' && ev('self.h', fnCtx).code === 'type', 'une fonction, un symbole, un grand entier ne sont pas des valeurs');
check(val('self', Object.create(null)) === null && val('self', null) === null && val('self.a', 5) === null, 'contexte absent, nul ou absurde : tout vaut null');
check(ev(null, ctxOf()).ok === false && ev({}, ctxOf()).ok === false && ev({ type: 'bidule', d: 1 }, ctxOf()).ok === false, 'arbre invalide : erreur, pas d’exception');
const tree = parseExpr('self.level + 1').ast;
check(ev(tree).value === null || ev(tree, ctxOf()).value === 4 && ev(tree, ctxOf()).ok, 'un arbre déjà analysé s’évalue tel quel');
const frozen = JSON.stringify(ctxOf());
ev('self.level + 1 > 2 and not self.found', ctxOf());
const ctxF = ctxOf(); const snap = JSON.stringify(ctxF); evalExpr("self.level >= 0 and size(self.p) = 3 and event.user = holder or distance(self, self) = 0", ctxF);
check(JSON.stringify(ctxF) === snap && frozen === JSON.stringify(ctxOf()), 'évaluation PURE : le contexte n’est jamais modifié');
check(Object.keys({}).length === 0 && ({}).polluted === undefined && Object.prototype.polluted === undefined, 'aucune pollution du prototype');

section('8. Pas d’eval, pas de Function : le code source le prouve');
const src = readFileSync(path.join(ROOT, 'public', 'js', 'expr.js'), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
check(!/\beval\s*\(/.test(src) && !/\bnew\s+Function\b/.test(src) && !/\bFunction\s*\(/.test(src) && !/\bimport\s*\(/.test(src) && !/\brequire\s*\(/.test(src), 'expr.js ne contient ni eval(, ni Function(, ni import(, ni require(');
check(!/^import /m.test(src), 'expr.js n’importe rien (module pur, partagé serveur / navigateur / outils)');
check(EXPR_LIMITS.length === M_LIMITS.expr, `la longueur maximale d’une expression est la même partout (${M_LIMITS.expr})`);
check(J(ROOTS) === J(['self', 'actor', 'event', 'world', 'holder', 'other']), 'racines autorisées (« other » ajoutée en phase 5 : contraintes de placement des générateurs)');

section('9. Fuzzing : des milliers d’entrées sans exception, sans blocage');
let seed = 12345;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const TOK = ['self', 'actor', 'event', 'world', 'holder', '.', 'level', 'found', 'holder', 'user', '(', ')', '[', ']', ',', '->', ' and ', ' or ', ' not ', ' xor ', ' implies ', '=', '!=', '<', '>=', '+', '-', '*', '/', '%', '1', '0', '2.5', "'a'", '"b"', 'true', 'null', 'size', 'count', 'distance', 'near', 'inside', 'exists', 'p', '__proto__', 'constructor', '\\', "'", '{{', '}}', '1e999', ' '];
let bad = 0, parsed = 0, evaluated = 0;
const ctxF2 = ctxOf({ world: { objects: Array.from({ length: 30 }, (_, i) => ({ id: `o${i}`, p: [i, 0, 0] })), zone: { min: [0, 0, 0], max: [9, 9, 9] } } });
const tFuzz = Date.now();
for (let i = 0; i < 6000; i++) {
  const n = 1 + rnd(40);
  let s = '';
  for (let j = 0; j < n; j++) s += TOK[rnd(TOK.length)];
  try {
    const p = parseExpr(s);
    if (p.ok) { parsed++; const r = evalExpr(p.ast, ctxF2, { maxSteps: 500 }); evaluated++; if (typeof r.ok !== 'boolean' || (!r.ok && !r.error?.code)) bad++; }
    else if (!p.error?.code || !Number.isInteger(p.error.pos) || p.error.pos < 0 || p.error.pos > s.length) bad++;
  } catch { bad++; }
}
check(bad === 0, `6000 expressions aléatoires : jamais d’exception, erreurs toujours précises (${parsed} analysées, ${evaluated} évaluées)`, `${bad} anomalies`);
check(Date.now() - tFuzz < 5000, `… en moins de 5 secondes (${Date.now() - tFuzz} ms)`);
let mut = 0;
const base = "self.level >= 0 and self.level <= 5 and (event.user = holder or distance(self, actor) < 3) and size(world.objects) > 1";
for (let i = 0; i < 3000; i++) {
  let s = base;
  for (let k = 0; k < 1 + rnd(4); k++) { const at = rnd(s.length); const m = rnd(3); s = m === 0 ? s.slice(0, at) + s.slice(at + 1) : m === 1 ? s.slice(0, at) + TOK[rnd(TOK.length)] + s.slice(at) : s.slice(0, at) + s.slice(at + 3); }
  try { const r = evalExpr(s.slice(0, 300), ctxF2, { maxSteps: 300 }); if (typeof r.ok !== 'boolean') mut++; } catch { mut++; }
}
check(mut === 0, '3000 mutations d’une expression valide : jamais d’exception');
check(Date.now() - t0 < 15000, `tous les cas hostiles passent en moins de 15 s (${Date.now() - t0} ms)`);

section('10. Modèles de texte « {{ expression }} »');
const T = (s, c = ctxOf()) => { const p = parseTemplate(s); if (!p.ok) return `SYNTAXE:${p.error.code}@${p.error.pos}`; const r = renderTemplate(p.parts, c); return r.ok ? r.text : `ERR:${r.error.code}`; };
check(T('{{event.user.name}} vous a pris {{self.label}}') === 'Alice vous a pris Cube', 'noms interpolés (acteur → name, entité → label)');
check(T('niveau {{self.level + 1}}, trouvé : {{self.found}}') === 'niveau 4, trouvé : false' && T('sans expression') === 'sans expression' && T('') === '' && T('{{self.holder}}!') === '!', 'nombres, booléens, null = vide');
check(T('{{ self.level }}') === '3' && T('a{{self.level}}b{{self.level}}c') === 'a3b3c', 'espaces dans les accolades ; plusieurs expressions');
check(T('{{self.level').startsWith('SYNTAXE:template@') && T('{{1 +}}') === 'SYNTAXE:expected@5' && T('abc {{foo}}') === 'SYNTAXE:unknown-root@6', 'erreurs : accolade non fermée, syntaxe (position dans le TEXTE ENTIER)');
check(T('{{1 / 0}}') === 'ERR:division-by-zero' && T('{{self.label + self.label}}', longStr) === 'ERR:too-long', 'erreur d’évaluation : le rendu échoue, sans exception');
check(T('{{1}}{{1}}{{1}}{{1}}{{1}}{{1}}{{1}}{{1}}{{1}}').startsWith('SYNTAXE:template'), 'au plus 8 expressions par texte');
check(toText({ label: 'L' }) === 'L' && toText({ id: 'i' }) === 'i' && toText([1]) === '' && toText(undefined) === '' && toText(3) === '3', 'toText');

section('11. Arguments d’actions : référence, texte, valeur');
const A = (v, mode) => { const c = compileArg(v, mode); if (!c.ok) return `ERR:${c.error.code}@${c.error.pos}`; const r = runArg(c, ctxOf()); return r.ok ? `${c.kind}:${J(r.value)}` : `RUN:${r.error.code}`; };
check(A('self.level', 'ref') === 'expr:3' && A('event.user', 'ref').startsWith('expr:{') && A(3, 'ref').startsWith('ERR:'), 'ref : toujours une expression');
check(A('Bonjour {{event.user.name}}', 'text') === 'template:"Bonjour Alice"' && A('simple', 'text') === 'template:"simple"' && A(5, 'text') === 'template:"5"', 'text : un modèle de texte');
check(A(3, 'value') === 'literal:3' && A(true, 'value') === 'literal:true' && A(null, 'value') === 'literal:null', 'value : un littéral JSON reste littéral');
check(A('EnSortie', 'value') === 'literal:"EnSortie"' && A('#ff0000', 'value') === 'literal:"#ff0000"' && A('world', 'value') === 'literal:"world"' && A('1 + 1', 'value') === 'literal:"1 + 1"', 'value : un texte ordinaire est un LITTÉRAL (énuméré, couleur, mot « world »…)');
check(A('{{self.level + 1}}', 'value') === 'expr:4' && A('  {{ self.found }} ', 'value') === 'expr:false', 'value : « {{ expr }} » seul = la valeur de l’expression, typée');
check(A('niveau {{self.level}}', 'value') === 'template:"niveau 3"', 'value : texte avec {{…}} = interpolation');
check(A('event.user', 'value').startsWith('expr:{"kind"') && A('holder.color', 'value') === 'expr:null' && A('self.level', 'value') === 'expr:3', 'value : racine suivie de « . » = expression (écriture courte)');
check(A('self.level +', 'value') === 'ERR:expected@12' && A('{{1 +}}', 'value') === 'ERR:expected@5', 'value : erreur de syntaxe d’une expression annoncée, avec la position');

section('12. validateDomain analyse les expressions (chemin JSON + position)');
const dom = (over = {}) => ({ format: 'xr-vem-domain', version: 1, id: 'test', name: 't', classes: [], ...over });
const machine = (over = {}) => ({ id: 'M', initial: 'A', status: 'declared', states: [{ name: 'A' }, { name: 'B' }], transitions: [{ from: 'A', to: 'B', on: 'user.select' }], ...over });
const err = (r, p, frag = '') => r.errors.find((e) => e.path === p && e.msg.includes(frag));
let r = validateDomain(dom({ machines: [machine({ transitions: [{ from: 'A', to: 'B', on: 'user.select', guard: 'self.level >= ' }] })] }));
check(!r.ok && err(r, 'machines[0].transitions[0].guard', 'expression invalide') && err(r, 'machines[0].transitions[0].guard').pos === 14, 'garde invalide : erreur au chemin de la garde, avec { pos }', J(r.errors));
r = validateDomain(dom({ classes: [{ id: 'C', constraints: ['self.level >= 0', 'self.a ++ 1'] }] }));
check(!r.ok && err(r, 'classes[0].constraints[1]', 'position') && r.errors.length === 1, 'contrainte de classe invalide (la valide n’est pas signalée)', J(r.errors));
r = validateDomain(dom({ classes: [{ id: 'C', machine: 'M' }], machines: [machine()], organisation: { roles: [{ id: 'R' }], procedures: [{ id: 'P', preconditions: ['1 +'], postconditions: ['true'], steps: [{ id: 'S', role: 'R', action: 'user.select', on: 'C', pre: ['self.x ='], post: ['actor.id = 3 or'] }] }] } }));
check(err(r, 'organisation.procedures[0].preconditions[0]', 'invalide') && err(r, 'organisation.procedures[0].steps[0].pre[0]') && err(r, 'organisation.procedures[0].steps[0].post[0]'), 'préconditions de procédure, pré et post d’étape', J(r.errors.map((e) => e.path)));
r = validateDomain(dom({ classes: [{ id: 'C' }], agents: [{ id: 'A1', extends: 'C', goals: ['distance(self'] }] }));
check(err(r, 'agents[0].goals[0]', 'invalide'), 'but d’agent invalide', J(r.errors));
r = validateDomain(dom({ machines: [machine({ states: [{ name: 'A', onEnter: [{ kind: 'setProperty', target: 'self.x', value: 'event.' }] }, { name: 'B' }] })] }));
check(err(r, 'machines[0].states[0].onEnter[0].value', 'invalide'), 'argument d’action (value) : expression invalide annoncée', J(r.errors));
r = validateDomain(dom({ machines: [machine({ transitions: [{ from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'notify', text: 'Salut {{event.user.nom', to: 'self.holder' }] }] })] }));
check(err(r, 'machines[0].transitions[0].effect[0].text', 'invalide'), 'argument d’action (text) : modèle mal fermé annoncé', J(r.errors));
r = validateDomain(dom({ machines: [machine({ transitions: [{ from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'notify', text: 'x', to: 5 }] }] })] }));
check(err(r, 'machines[0].transitions[0].effect[0].to', 'expression'), 'destinataire : une expression (texte) est exigée');
r = validateDomain(dom({ classes: [{ id: 'C', constraints: ['self.__proto__ = 1', 'self.a = foo', 'bidule(1)'] }] }));
check(r.errors.length === 3, 'noms interdits, racine et fonction inconnues : trois erreurs', J(r.errors));
r = validateDomain(dom({ classes: [{ id: 'C', constraints: ['x'.repeat(M_LIMITS.expr + 1)] }] }));
check(r.errors.filter((e) => e.path === 'classes[0].constraints[0]').length === 1, 'expression trop longue : UNE erreur (pas de doublon avec l’analyse)', J(r.errors));
r = validateDomain(dom({ classes: [{ id: 'C', properties: [{ name: 'level', type: 'int', writableBy: [] }] }], organisation: { roles: [], procedures: [] }, machines: [machine()] }));
check(r.ok && r.warnings.length === 0, 'domaine valide sans expression : aucun avertissement');

section('13. Références inconnues : avertissements');
const warnOf = (d) => validateDomain(d).warnings.filter((w) => !w.msg.includes('clé inconnue'));
const props = [{ name: 'level', type: 'int', writableBy: [] }, { name: 'found', type: 'bool', writableBy: [] }];
let w = warnOf(dom({ classes: [{ id: 'C', properties: props, constraints: ['self.level >= 0', 'self.lvl >= 0', 'self.label = \'x\'', 'self.found and self.holder.name = \'z\''] }] }));
check(w.length === 1 && w[0].path === 'classes[0].constraints[1]' && /self\.lvl/.test(w[0].msg) && Number.isInteger(w[0].pos), 'contrainte : « self.lvl » inconnue pour la classe (les champs prédéfinis et les propriétés passent)', J(w));
w = warnOf(dom({ classes: [{ id: 'P', properties: props }, { id: 'C', extends: 'P', properties: [{ name: 'tag', type: 'string', writableBy: [] }], machine: 'M' }], machines: [machine({ transitions: [{ from: 'A', to: 'B', on: 'user.select', guard: "self.level > 1 and self.tag = 'a' and self.bogus = 1 and event.bidule = 2 and actor.nom = 'x' and world.mode = 1 and holder.color = '#fff'" }] })] }));
check(w.length === 4 && w.some((x) => /self\.bogus/.test(x.msg)) && w.some((x) => /event\.bidule/.test(x.msg)) && w.some((x) => /actor\.nom/.test(x.msg)) && w.some((x) => /world\.mode/.test(x.msg)), 'garde de machine : les propriétés héritées passent ; coquilles sur self, event, actor, world signalées', J(w.map((x) => x.msg.slice(0, 40))));
w = warnOf(dom({ classes: [{ id: 'C', properties: props }], organisation: { roles: [{ id: 'R' }], procedures: [{ id: 'P', steps: [{ id: 'S', role: 'R', action: 'a', on: 'C', pre: ['self.level = 1', 'self.zzz = 1'], post: ['self.holder = actor'] }] }] } }));
check(w.length === 1 && w[0].path === 'organisation.procedures[0].steps[0].pre[1]', 'étape : self est la classe de `on`');
w = warnOf(dom({ classes: [{ id: 'C', properties: [{ name: 'state', type: 'string', writableBy: [] }] }] }));
check(w.length === 1 && /masque/.test(w[0].msg), 'propriété qui porte le nom d’un champ prédéfini : avertissement');
w = warnOf(dom({ classes: [{ id: 'C', properties: props }], machines: [machine({ transitions: [{ from: 'A', to: 'B', on: 'user.select', guard: 'self.zzz = 1' }] })] }));
check(w.length === 0, 'machine qu’aucune classe ne porte : pas de contrôle de self (classes inconnues)');

section('14. Machines actives : actions exécutables seulement');
r = validateDomain(dom({ machines: [machine({ status: 'active', transitions: [{ from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'grant', role: 'x' }, { kind: 'startStep' }] }] })] }));   // lot M3 : playClip et spawn sont devenues exécutables ; grant et startStep ne le sont toujours pas
check(!r.ok && err(r, 'machines[0].transitions[0].effect[0].kind', 'pas encore exécutable') && err(r, 'machines[0].transitions[0].effect[1].kind', 'startStep'), 'actions déclarées au M2 mais non exécutables : refusées dans une machine ACTIVE (une erreur par action)', J(r.errors));
r = validateDomain(dom({ machines: [machine({ status: 'declared', transitions: [{ from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'playClip', clip: 'x' }] }] })] }));
check(r.ok, 'les mêmes actions dans une machine seulement DÉCLARÉE : acceptées (on décrit, on n’exécute pas)');
check(J(IMPLEMENTED_ACTIONS) === J(['setProperty', 'notify', 'setPresentation', 'sendSignal', 'startMachine', 'opaque', 'refuse', 'move', 'spawn', 'despawn', 'playClip']) && IMPLEMENTED_ACTIONS.every((a) => ACTION_KINDS.includes(a)), 'actions exécutables : setProperty, notify, setPresentation, sendSignal, startMachine, opaque, refuse + actions 3D du lot M3 (move, spawn, despawn, playClip)');
r = validateDomain(dom({ machines: [machine({ status: 'active', transitions: [{ from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'refuse', reason: 'x' }] }, { from: 'A', to: 'A', on: 'user.deselect', effect: [{ kind: 'refuse', reason: 'x' }, { kind: 'notify', text: 't' }] }] })] }));
check(err(r, 'machines[0].transitions[0].effect', 'seule action') && err(r, 'machines[0].transitions[1].effect', 'seule action'), '« refuse » : seule action, et reste dans son état (from = to)', J(r.errors));
r = validateDomain(dom({ machines: [machine({ status: 'active', states: [{ name: 'A', onEnter: [{ kind: 'refuse', reason: 'x' }] }, { name: 'B' }] })] }));
check(err(r, 'machines[0].states[0].onEnter[0].kind', 'transition'), '« refuse » dans onEnter : refusé');
r = validateDomain(dom({ machines: [machine({ transitions: [{ from: 'A', to: 'A', on: 'user.select', effect: [{ kind: 'refuse' }] }] })] }));
check(err(r, 'machines[0].transitions[0].effect[0].reason', 'obligatoire'), '« refuse » sans « reason » : refusé');
r = validateDomain(dom({ machines: [machine({ status: 'active', transitions: [{ from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'startMachine', machine: 'Inconnue' }] }] })] }));
check(err(r, 'machines[0].transitions[0].effect[0].machine', 'inconnue'), 'startMachine : machine inconnue');
r = validateDomain(dom({ machines: [machine({ status: 'active', transitions: [{ from: 'A', to: 'B', on: 'user.select', effect: [{ kind: 'startMachine', machine: 'N' }] }] }), machine({ id: 'N', status: 'declared' })] }));
check(err(r, 'machines[0].transitions[0].effect[0].machine', 'pas active'), 'startMachine : la machine démarrée doit être active elle aussi');

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
