// Test des GÉNÉRATEURS d'environnement (phase 5) : déterminisme (mêmes graines → mêmes objets, au bit près ; graines différentes → résultats
// différents), les trois types (anneaux, grille, semis), contraintes de placement (expressions), échec propre quand c'est impossible, paramètres
// hostiles, non-collision d'identifiants, intégration au chargement d'un domaine, reproduction EXACTE des 24 objets d'origine, outil en ligne de
// commande. Aucun serveur : tout est pur. Usage : node test/generators.test.mjs
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDomain, validateScene, buildWorld, instanceToObject } from '../public/js/metamodel.js';
import { LIMITS } from '../public/js/shared.js';
import { mulberry32, hash32 } from '../public/js/prng.js';
import { hash32 as agentsHash, mulberry32 as agentsRng } from '../server/agents.js';
import { World } from '../server/world.js';
import { Domain, DomainError, loadDomainDocs, loadDomainFiles } from '../server/domain.js';
import { runGenerator, expandScene, expandedScene, validateGeneratorDecl, describeGenerators, seedFor, GEN_LIMITS } from '../server/generators.js';
import { deriveFromWorld, canonicalWorld } from '../tools/derive-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = mkdtempSync(path.join(tmpdir(), 'xr-gen-'));
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const sha = (v) => createHash('sha256').update(J(v)).digest('hex');
const has = (r, frag, p = '') => !r.ok && r.errors.some((e) => e.msg.includes(frag) && e.path.includes(p));

/** Un domaine de test : classes A (sphère animée) et B (cube) concrètes, Base abstraite (propriétés « level » et « tag »), + générateurs donnés. */
const model = (generators, extra = {}) => {
  const d = validateDomain({
    format: 'xr-vem-domain', version: 1, id: 't', name: 't',
    classes: [
      { id: 'Base', abstract: true, interaction: { selectable: true }, properties: [
        { name: 'level', type: 'int', range: [0, 5], default: 0, writableBy: [] },
        { name: 'tag', type: 'enum', values: ['none', 'a', 'b'], default: 'none', writableBy: [] },
        { name: 'mass', type: 'float', range: [0, 100], default: 1, writableBy: [] }] },
      { id: 'A', extends: 'Base', representation: { shape: 'sphere', category: 'animated', s: 0.3 } },
      { id: 'B', extends: 'Base', representation: { shape: 'box', s: 0.4 } },
      ...(extra.classes ?? []),
    ],
    generators,
  });
  if (!d.ok) throw new Error(`domaine de test invalide : ${J(d.errors)}`);
  return d.domain;
};
const gen = (id, kind, params, more = {}) => ({ id, kind, params, produces: 'A', ...more });
const run = (m, id, opts = {}) => runGenerator(m, m.generators.find((g) => g.id === id), { floorRadius: 18, ...opts });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/* =========================================================================================================== 1. PRNG */
section('1. Générateur pseudo-aléatoire maison : suite fixe, jamais Math.random');
{
  const r = mulberry32(42);
  const first = [r(), r(), r()];
  check(J(first) === J([0.6011037519201636, 0.44829055899754167, 0.8524657934904099]), 'mulberry32(42) : les trois premiers tirages sont ceux de la suite de référence (identiques sur toute machine)', J(first));
  check(hash32('0:anneaux') === 3390519053 && hash32('') === 2166136261, 'hash32 (FNV-1a) : valeurs de référence');
  const a = mulberry32(7), b = mulberry32(7), c = mulberry32(8);
  const sa = Array.from({ length: 50 }, a), sb = Array.from({ length: 50 }, b), sc2 = Array.from({ length: 50 }, c);
  check(J(sa) === J(sb) && J(sa) !== J(sc2) && sa.every((v) => v >= 0 && v < 1), 'même graine = même suite ; graine différente = suite différente ; tirages dans [0, 1[');
  check(agentsHash === hash32 && agentsRng === mulberry32, 'les agents (phase 4) utilisent le même module : aucune régression de leurs graines');
  const src = readFileSync(path.join(ROOT, 'server', 'generators.js'), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  check(!/Math\.random|Date\.now|performance\.now|new Date/.test(src), 'generators.js n’utilise ni Math.random ni l’horloge (tout vient de la graine)');
  check(!/\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/.test(src), 'generators.js n’évalue jamais de texte (ni eval ni Function)');
}

/* =========================================================================================================== 2. déterminisme */
section('2. Déterminisme : même graine = mêmes objets, au bit près ; graines différentes = résultats différents');
const ringP = { classes: ['A', 'B'], rings: [{ count: 6, radius: 4, y: 1, size: 0.3 }, { count: 8, radius: 8, y: 1.5, size: { min: 0.2, max: 0.6, round: 2 } }], jitter: 0.5, values: { level: { min: 0, max: 5, round: 0 }, tag: { oneOf: ['none', 'a', 'b'], mode: 'random' } } };
const gens2 = [gen('r', 'ring', ringP), gen('g', 'grid', { cols: 4, rows: 3, layers: 2, spacing: [1.5, 2], jitter: 0.3, classes: ['A', 'B'], classMode: 'random' }), gen('s', 'scatter', { count: 20, minDistance: 1, classes: ['A', 'B'], classMode: 'random', y: { min: 0.5, max: 2.5, round: 2 } })];
const M2 = model(gens2);
for (const id of ['r', 'g', 's']) {
  const a = run(M2, id, { seed: 42 }), b = run(M2, id, { seed: 42 }), c = run(M2, id, { seed: 43 });
  check(a.ok && b.ok && c.ok, `« ${id} » : s’exécute`, J(a.errors ?? b.errors ?? c.errors));
  check(J(a.instances) === J(b.instances) && J(a.report) === J(b.report), `« ${id} » : deux exécutions de la graine 42 → exactement les mêmes instances (et le même rapport)`);
  check(J(a.instances) !== J(c.instances), `« ${id} » : la graine 43 donne un autre environnement`);
  const p1 = a.instances.map((i) => i.p), p2 = c.instances.map((i) => i.p);
  check(J(p1) !== J(p2), `« ${id} » : les POSITIONS diffèrent aussi`);
}
{
  // l'ordre des clés du JSON des paramètres ne change pas le résultat
  const shuffled = { values: ringP.values, jitter: ringP.jitter, rings: ringP.rings, classes: ringP.classes };
  const a = run(M2, 'r', { seed: 5 }), b = run(model([gen('r', 'ring', shuffled)]), 'r', { seed: 5 });
  check(a.ok && b.ok && J(a.instances) === J(b.instances), 'l’ordre des clés des paramètres n’a pas d’effet (lecture dans un ordre fixe)');
  const withSeed = run(model([gen('r', 'ring', ringP, { seed: 11 })]), 'r'), same11 = run(model([gen('r', 'ring', ringP)]), 'r', { seed: 11 });
  check(J(withSeed.instances) === J(same11.instances) && withSeed.report.seed === 11, 'la graine du générateur (modèle) est utilisée sans option ; `seed` (appelant) la remplace');
  const d0 = run(M2, 'r'), d1 = run(M2, 'r');
  check(d0.ok && J(d0.instances) === J(d1.instances) && d0.report.seed === hash32('0:r'), 'sans aucune graine : une graine dérivée de l’identifiant du générateur (toujours la même)', String(d0.report?.seed));
  check(run(M2, 'r', { seed: 'x' }).report.seed === hash32('0:r') && run(M2, 'r', { seed: -3 }).report.seed === hash32('0:r') && run(M2, 'r', { seed: 1.5 }).report.seed === hash32('0:r') && run(M2, 'r', { seed: NaN }).report.seed === hash32('0:r'), 'une graine invalide (texte, négative, décimale, NaN) est ignorée : repli déterministe');
  check(seedFor({ seed: 9 }, { id: 'x', seed: 4 }, { seed: 2 }) === 9 && seedFor(null, { id: 'x', seed: 4 }, { seed: 2 }) === 4 && seedFor(null, { id: 'x' }, { seed: 2 }) === hash32('2:x') && seedFor(undefined, { id: 'x' }, null) === hash32('0:x'), 'priorité des graines : entrée de scène > générateur > scène + identifiant');
}
{
  const a = run(M2, 's', { seed: 3 });
  const s1 = J(a.instances);
  Math.random = () => 0.123;   // si le générateur utilisait Math.random, ce changement le trahirait
  const b = run(M2, 's', { seed: 3 });
  delete Math.random; Math.random = (() => { const r = mulberry32(1); return r; })();
  check(J(b.instances) === s1, 'le résultat ne dépend pas de Math.random (remplacé par un tirage constant : aucun effet)');
}

/* =========================================================================================================== 3. les trois types */
section('3. Anneaux, grille, semis : nombre d’objets, positions, classes, valeurs');
{
  const r = run(M2, 'r', { seed: 1 });
  check(r.ok && r.instances.length === 14 && r.report.count === 14 && r.report.requested === 14, 'anneaux : 6 + 8 = 14 objets');
  check(r.instances.every((i, k) => i.class === ['A', 'B'][k % 2]), 'les classes alternent à tour de rôle (A, B, A, B…)');
  check(r.instances.every((i) => i.id === `obj-${r.instances.indexOf(i)}`) && r.instances[0].id === 'obj-0', 'identifiants consécutifs à partir de obj-0');
  const ring1 = r.instances.slice(0, 6);
  check(ring1.every((i) => Math.abs(Math.hypot(i.p[0], i.p[2]) - 4) <= 0.5 * Math.SQRT2 + 0.02), 'anneau 1 : à 4 m du centre, au décalage aléatoire (± 0,5 m) près');
  check(r.instances.slice(6).every((i) => i.s >= 0.2 && i.s <= 0.6), 'anneau 2 : tailles tirées dans [0,2 ; 0,6]');
  check(r.instances.every((i) => Number.isInteger(i.values.level) && i.values.level >= 0 && i.values.level <= 5 && ['none', 'a', 'b'].includes(i.values.tag)), 'valeurs de propriétés : entier tiré dans [0, 5], énuméré tiré dans la liste');
  check(r.instances.every((i) => /^Objet \d+$/.test(i.label) && Number(i.label.slice(6)) === Number(i.id.slice(4)) + 1), 'étiquettes « Objet n+1 » (comme les 24 objets d’origine)');
  const w = buildWorld(M2, { meta: {}, settings: {}, instances: r.instances });
  check(w.objects.length === 14 && w.objects.every((o) => o.classId && o.exp.level >= 0), 'les instances produisent un monde valide (instanciation par le modèle)');
}
{
  const g = run(model([gen('g', 'grid', { cols: 3, rows: 2, layers: 2, spacing: [2, 3], spacingY: 0.5, y: 1, center: [1, -1] })]), 'g', { seed: 1 });
  check(g.ok && g.instances.length === 12, 'grille 3 × 2 × 2 = 12 objets', J(g.errors));
  const pos = g.instances.map((i) => i.p);
  check(J(pos[0]) === J([-1, 1, -2.5]) && J(pos[1]) === J([1, 1, -2.5]) && J(pos[2]) === J([3, 1, -2.5]) && J(pos[3]) === J([-1, 1, 0.5]) && J(pos[6]) === J([-1, 1.5, -2.5]), 'grille : positions exactes (centrée sur [1, -1], pas 2 × 3 m, étage à 0,5 m)', J(pos.slice(0, 7)));
  check(J(g.instances) === J(run(model([gen('g', 'grid', { cols: 3, rows: 2, layers: 2, spacing: [2, 3], spacingY: 0.5, y: 1, center: [1, -1] })]), 'g', { seed: 99 }).instances), 'une grille sans aléa ne dépend pas de la graine');
}
{
  const s = run(model([gen('s', 'scatter', { count: 40, area: { shape: 'rect', min: [-4, 2], max: [4, 6] }, y: 1 })]), 's', { seed: 1 });
  check(s.ok && s.instances.length === 40 && s.instances.every((i) => i.p[0] >= -4 && i.p[0] <= 4 && i.p[2] >= 2 && i.p[2] <= 6 && i.p[1] === 1), 'semis en rectangle : 40 points dans [-4 ; 4] × [2 ; 6]', J(s.errors));
  const c = run(model([gen('s', 'scatter', { count: 60, area: { shape: 'disc', center: [3, 0], radius: 5, innerRadius: 3 } })]), 's', { seed: 2 });
  check(c.ok && c.instances.every((i) => { const d = Math.hypot(i.p[0] - 3, i.p[2]); return d >= 3 - 0.01 && d <= 5 + 0.01; }), 'semis en couronne : tous les points entre 3 et 5 m du centre');
  const z = run(model([gen('s', 'scatter', { count: 100 })]), 's', { seed: 3, floorRadius: 10 });
  check(z.ok && z.instances.every((i) => Math.hypot(i.p[0], i.p[2]) <= 10), 'sans zone indiquée : le disque de la zone navigable (rayon 10 m)');
  const d = z.instances.filter((i) => Math.hypot(i.p[0], i.p[2]) < 5).length;
  check(d > 12 && d < 40, `répartition uniforme sur la surface : ${d}/100 points dans le disque de rayon moitié (≈ 25 attendus)`);
}
{
  const o = run(model([gen('o', 'ring', { rings: [{ count: 4, radius: 3 }], interaction: { selectable: false, blocksRay: false }, representation: { shape: 'cone', material: { color: '#ff0000' }, anim: { phase: { oneOf: [1, 2] } } }, label: 'Pion' })]), 'o', { seed: 1 });
  check(o.ok, 'surcharges de représentation et d’interaction acceptées', J(o.errors));
  const mdl = model([]);
  const w = o.ok ? o.instances.map((i) => instanceToObject(model([gen('o', 'ring', { rings: [{ count: 4, radius: 3 }] })]), i)) : [];
  check(w.every((x) => x.shape === 'cone' && x.material.color === '#ff0000' && x.selectable === false && x.blocksRay === false) && J(w.map((x) => x.anim.phase)) === J([1, 2, 1, 2]) && w[0].label === 'Pion 1', 'les surcharges arrivent dans l’objet (forme, couleur, interaction, phase d’animation en alternance, étiquette « Pion n »)', J(w[0]));
  check(mdl.generators.length === 0, '(témoin) un domaine sans générateur');
}

/* =========================================================================================================== 4. les 24 objets d'origine */
section('4. Reproduction EXACTE des 24 objets d’origine par un générateur configuré');
{
  const dom = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8'));
  const sc = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), 'utf8'));
  check(dom.generators.length === 1 && dom.generators[0].id === 'anneaux' && dom.generators[0].kind === 'ring' && dom.generators[0].params.classes.length === 7, 'domains/monde-initial déclare le générateur « anneaux » (7 classes en alternance)');
  const v = validateDomain(dom);
  check(v.ok && validateGeneratorDecl(v.domain, v.domain.generators[0]).ok, 'le générateur déclaré est valide (paramètres, classes, formules)', J(v.errors));
  const r = runGenerator(v.domain, v.domain.generators[0], { seed: 0, floorRadius: 18 });
  check(r.ok && r.instances.length === 24 && r.instances[23].id === 'obj-23', 'il produit 24 objets obj-0 … obj-23', J(r.errors));
  const original = canonicalWorld(new World().toJSON());
  const made = canonicalWorld({ objects: r.instances.map((i) => instanceToObject(v.domain, i)) });
  check(J(made.objects) === J(original.objects), 'les 24 objets générés sont IDENTIQUES, champ à champ, à ceux de World.buildObjects() (positions, tailles, formes, animations, phases, matériaux, étiquettes)', J(made.objects.find((o, i) => J(o) !== J(original.objects[i]))));
  // un domaine dont la scène GÉNÈRE les 24 objets (au lieu de les lister) donne le même monde que la scène explicite
  const s2 = { ...sc, generate: [{ generator: 'anneaux' }], instances: [] };
  const scV = validateScene(s2, v.domain);
  const x = expandScene(v.domain, scV.scene);
  const gw = buildWorld(v.domain, expandedScene(scV.scene, x.instances));
  const explicit = buildWorld(v.domain, validateScene(sc, v.domain).scene);
  check(x.ok && J(canonicalWorld(gw).objects) === J(canonicalWorld(explicit).objects) && J(canonicalWorld(gw).objects) === J(original.objects), 'scène « generate: anneaux » ≡ scène aux 24 instances listées ≡ monde d’origine');
  check(J(gw.objects) === J(explicit.objects), 'et même avec les classes (classId) : le monde construit est identique octet pour octet');
  check(!r.report.seed || r.report.seed === 0, 'aucune graine nécessaire (aucun tirage) : la graine ne change rien', J(run(v.domain, 'anneaux', { seed: 5 }).instances) === J(r.instances) ? '' : 'différent');
  check(J(run(v.domain, 'anneaux', { seed: 12345 }).instances) === J(r.instances), 'la graine n’a aucun effet sur les anneaux d’origine (formules déterministes)');
  // dérivation
  const d = deriveFromWorld(new World().toJSON(), { id: 'monde-initial', name: 'monde-initial' });
  check(d.report.generators === 1 && J(d.domain.generators[0].params.classes) === J(dom.generators[0].params.classes), 'derive-lib : le générateur est déclaré parce qu’il reproduit les 24 objets (vérifié en l’exécutant)');
  const w2 = new World(); w2.updateObject('obj-4', { p: [0.5, 1, 0.5] });
  check(deriveFromWorld(w2.toJSON(), { id: 'monde-initial' }).report.generators === 0, 'un monde dont un objet a été déplacé n’obtient PAS de générateur (il mentirait)');
  const w3 = new World(); w3.updateObject('obj-10', { s: 0.9 });
  check(deriveFromWorld(w3.toJSON(), { id: 'x' }).report.generators === 0, 'ni un monde dont un objet a changé de taille');
}

/* =========================================================================================================== 5. contraintes */
section('5. Contraintes de placement : expressions de expr.js, budget borné, échec propre');
{
  const base = { count: 30, minDistance: 0 };
  const c1 = run(model([gen('s', 'scatter', { ...base, constraints: ['self.p[1] >= 1.5', 'distance(self, other) > 0.9'], y: { min: 1, max: 2 } })]), 's', { seed: 4 });
  check(c1.ok && c1.instances.every((i) => i.p[1] >= 1.5), 'contrainte sur `self` : hauteur ≥ 1,5', J(c1.errors));
  let minD = Infinity; if (c1.ok) for (let i = 0; i < c1.instances.length; i++) for (let j = i + 1; j < c1.instances.length; j++) minD = Math.min(minD, dist(c1.instances[i].p, c1.instances[j].p));
  check(c1.ok && minD > 0.9, `contrainte à deux objets (\`other\`) : distance(self, other) > 0,9 — plus petite distance obtenue : ${minD.toFixed(3)} m`);
  check(c1.ok && Object.keys(c1.report.rejected).length > 0 && c1.report.evals > 0, 'le rapport compte les essais rejetés et les évaluations', J(c1.report));
  const c2 = run(model([gen('s', 'scatter', { count: 50, constraints: ['self.x > 0 and self.z > 0'] })]), 's', { seed: 4 });
  check(c2.ok && c2.instances.every((i) => i.p[0] > 0 && i.p[2] > 0), 'self.x / self.z : un quart de disque');
  const c3 = run(model([gen('s', 'scatter', { count: 40, constraints: ['self.level >= 3'], values: { level: { min: 0, max: 5, round: 0 } } })]), 's', { seed: 4 });
  check(c3.ok && c3.instances.every((i) => i.values.level >= 3), 'les propriétés de la classe sont visibles : self.level');
  const c4 = run(model([gen('s', 'scatter', { count: 30, constraints: ["inside(self, world.zone) and world.floorRadius = 12 and event.kind = 'generate' and self.classId = 'A'"] })]), 's', { seed: 4, floorRadius: 12 });
  check(c4.ok, 'contexte : inside(self, world.zone), world.floorRadius, event.kind, self.classId', J(c4.errors));
  // les objets déjà présents comptent
  const ex = [{ id: 'obj-0', classId: 'A', label: 'x', p: [0, 1.2, 0], s: 0.3 }];
  const c5 = run(model([gen('s', 'scatter', { count: 40, constraints: ["other.id = 'obj-0' implies distance(self, other) > 6"] })]), 's', { seed: 4, existing: ex, startId: 1, takenIds: new Set(['obj-0']) });
  check(c5.ok && c5.instances.every((i) => Math.hypot(i.p[0], i.p[2]) > 6) && c5.instances[0].id === 'obj-1', 'les objets déjà présents (`existing`) comptent comme `other` ; ids à partir de startId', J(c5.errors));
  // impossible : erreur claire
  const imp = run(model([gen('s', 'scatter', { count: 50, minDistance: 5, area: { shape: 'disc', radius: 3 } })]), 's', { seed: 1 });
  check(!imp.ok && imp.errors[0].msg.includes('impossible de placer l’objet n°') && imp.errors[0].msg.includes('trop près') && imp.errors[0].msg.includes('essai'), 'zone trop petite : erreur claire (jamais de boucle infinie ni de résultat tronqué)', J(imp.errors));
  const imp2 = run(model([gen('s', 'scatter', { count: 5, constraints: ['self.p[1] > 1000'] })]), 's', { seed: 1 });
  check(has(imp2, 'impossible de placer') && has(imp2, 'contrainte « self.p[1] > 1000 » non satisfaite'), 'contrainte jamais satisfaite : l’erreur nomme la contrainte', J(imp2.errors));
  const imp3 = run(model([gen('r', 'ring', { rings: [{ count: 4, radius: 25, y: 1 }] })]), 'r', { seed: 1 });
  check(has(imp3, 'hors de la zone navigable') && has(imp3, 'anneau n°1'), 'un anneau plus grand que la zone navigable : erreur (anneau n°1, hors de la zone navigable)', J(imp3.errors));
  const sk = run(model([gen('r', 'ring', { rings: [{ count: 10, radius: 25, y: 1 }, { count: 6, radius: 5, y: 1 }], onReject: 'skip' })]), 'r', { seed: 1 });
  check(sk.ok && sk.instances.length === 6 && sk.report.skipped === 10 && sk.report.requested === 16, 'onReject: "skip" : les emplacements impossibles sont abandonnés ET comptés dans le rapport (jamais silencieux)', J(sk.report));
  const limit = run(model([gen('r', 'ring', { rings: [{ count: 4, radius: 5, y: 1 }], maxAttempts: 1 })]), 'r', { seed: 1, existing: [{ id: 'obj-0', p: [5, 1, 0], s: 1 }], startId: 1, takenIds: new Set(['obj-0']) });
  check(limit.ok, 'maxAttempts: 1 sans contrainte : accepté');
  const mind = run(model([gen('r', 'ring', { rings: [{ count: 4, radius: 5, y: 1 }], maxAttempts: 3, minDistance: 2 })]), 'r', { seed: 1, existing: [{ id: 'obj-0', p: [5, 1, 0], s: 1 }], startId: 1, takenIds: new Set(['obj-0']) });
  check(has(mind, 'trop près de obj-0'), 'distance minimale avec un objet existant : refus nommant l’objet gênant', J(mind.errors));
  // erreurs d'évaluation
  const e1 = run(model([gen('s', 'scatter', { count: 3, constraints: ['self.nothing > 1'] })]), 's', { seed: 1 });
  check(has(e1, 'contrainte « self.nothing > 1 »') && has(e1, 'compare deux nombres'), 'propriété inconnue (null > 1) : erreur de type avec le texte de la contrainte', J(e1.errors));
  const e2 = run(model([gen('s', 'scatter', { count: 3, constraints: ['self.x + 1'] })]), 's', { seed: 1 });
  check(has(e2, 'doit être vraie ou fausse'), 'une contrainte non booléenne est refusée', J(e2.errors));
  const e3 = run(model([gen('s', 'scatter', { count: 3, constraints: ['1 / (self.x - self.x) > 0'] })]), 's', { seed: 1 });
  check(has(e3, 'division par zéro'), 'division par zéro : erreur, pas d’exception');
  // budget
  const hog = Array(8).fill('distance(self, other) >= 0');
  const manyEx = Array.from({ length: 150 }, (_, i) => ({ id: `obj-${i}`, p: [0, 1, 0], s: 0.3 }));
  const bud = run(model([gen('s', 'scatter', { count: 50, constraints: hog })]), 's', { seed: 1, existing: manyEx, startId: 150, takenIds: new Set(manyEx.map((x) => x.id)) });
  check(has(bud, 'budget de contraintes dépassé'), `budget d’évaluations (${GEN_LIMITS.evals}) : erreur claire plutôt qu’un calcul interminable`, J(bud.errors));
}

/* =========================================================================================================== 6. limites */
section('6. Bornes : nombre d’objets, positions, zone');
{
  const big = run(model([gen('r', 'ring', { rings: [{ count: 150, radius: 5 }] })]), 'r', { seed: 1, existing: Array.from({ length: 100 }, (_, i) => ({ id: `obj-${i}`, p: [50 + i, 1, 0], s: 1 })), startId: 100, takenIds: new Set(Array.from({ length: 100 }, (_, i) => `obj-${i}`)) });
  check(has(big, 'au plus 200 objets au total'), '150 objets + 100 déjà présents : refusés (200 au plus)', J(big.errors));
  check(has(run(model([gen('r', 'ring', { rings: [{ count: 150, radius: 5 }, { count: 60, radius: 9 }] })]), 'r'), 'au plus 200'), 'deux anneaux de 150 + 60 objets : refusé (200 au plus)');
  check(has(run(model([gen('g', 'grid', { cols: 20, rows: 20 })]), 'g'), 'au plus 200'), 'grille 20 × 20 = 400 : refusée');
  const ok200 = run(model([gen('g', 'grid', { cols: 20, rows: 10, spacing: 1 })]), 'g', { floorRadius: 30 });
  check(ok200.ok && ok200.instances.length === 200, 'grille 20 × 10 = 200 : acceptée (la limite exacte)', J(ok200.errors));
  const hi = run(model([gen('r', 'ring', { rings: [{ count: 3, radius: 5, y: 500 }] })]), 'r');
  check(has(hi, 'entre -5 et 100'), 'hauteur hors des limites (500 m) : refusée par le paramètre y');
  const sc2 = run(model([gen('s', 'scatter', { count: 30, y: { min: 90, max: 200 } })]), 's');
  check(has(sc2, 'entre -5 et 100', 'y.max'), 'spec de hauteur dépassant les limites : erreur localisée (y.max)', J(sc2.errors));
  const wide = run(model([gen('s', 'scatter', { count: 10, area: { shape: 'rect', min: [-50, -50], max: [50, 50] } })]), 's', { floorRadius: 18 });
  check(has(wide, 'impossible de placer') || (wide.ok && wide.instances.every((i) => Math.hypot(i.p[0], i.p[2]) <= 18)), 'un rectangle plus grand que la zone : jamais d’objet hors zone');
  const everyIn = run(model([gen('s', 'scatter', { count: 20, area: { shape: 'rect', min: [-30, -30], max: [30, 30] }, maxAttempts: 200 })]), 's', { floorRadius: 18, seed: 3 });
  check(everyIn.ok && everyIn.instances.every((i) => Math.hypot(i.p[0], i.p[2]) <= 18), 'rectangle débordant : seuls les points dans la zone navigable sont gardés (les autres rejetés)', J(everyIn.errors));
  check(everyIn.ok && everyIn.report.rejected[`hors de la zone navigable (rayon 18 m)`] > 0, 'et les rejets « hors de la zone navigable » sont comptés dans le rapport');
}

/* =========================================================================================================== 7. hostiles */
section('7. Paramètres hostiles : nombres négatifs / NaN / énormes, listes géantes, clés piégées, expressions hostiles');
{
  const bad = (params, frag, label, kind = 'ring') => {
    const m = model([{ id: 'x', kind, params: {}, produces: 'A' }]);
    const r = runGenerator(m, { id: 'x', kind, params, produces: 'A' }, { floorRadius: 18, seed: 1 });
    check(!r.ok && r.errors.length > 0 && (frag ? r.errors.some((e) => e.msg.includes(frag)) : true), label, J(r.errors ?? r.report));
    return r;
  };
  bad({ rings: [{ count: -3, radius: 5 }] }, 'entier entre 1 et 200', 'count négatif');
  bad({ rings: [{ count: 0, radius: 5 }] }, 'entre 1 et 200', 'count nul');
  bad({ rings: [{ count: 1e9, radius: 5 }] }, 'entre 1 et 200', 'count énorme (10⁹)');
  bad({ rings: [{ count: 3, radius: -5 }] }, 'entre 0.1 et 300', 'rayon négatif');
  bad({ rings: [{ count: 3, radius: 1e12 }] }, 'entre 0.1 et 300', 'rayon énorme');
  bad({ rings: [{ count: NaN, radius: 5 }] }, 'nombre attendu', 'count NaN');
  bad({ rings: [{ count: 3, radius: Infinity }] }, 'nombre attendu', 'rayon infini');
  bad({ rings: [{ count: 3, radius: -Infinity }] }, 'nombre attendu', 'rayon −∞');
  bad({ rings: [{ count: 3, radius: '5' }] }, 'nombre attendu', 'rayon en texte');
  bad({ rings: [{ count: 3, radius: null }] }, 'nombre attendu', 'rayon null');
  bad({ rings: [{ count: 3, radius: [5] }] }, 'nombre attendu', 'rayon liste');
  bad({ rings: [{ count: 2.5, radius: 5 }] }, 'entier attendu', 'count décimal');
  bad({ rings: Array.from({ length: 100000 }, () => ({ count: 1, radius: 5 })) }, '', 'liste géante d’anneaux (100 000 éléments)');
  bad({ rings: Array.from({ length: 21 }, () => ({ count: 1, radius: 5 })) }, '1 à 20 anneaux', '21 anneaux');
  bad({ rings: 'beaucoup' }, '1 à 20 anneaux', 'rings : un texte');
  bad({ rings: [] }, '1 à 20 anneaux', 'rings : liste vide');
  bad({ rings: [3] }, 'un anneau est un objet', 'un anneau qui n’est pas un objet');
  bad({ rings: [{ count: 3 }] }, 'obligatoire', 'rayon absent');
  bad({ rings: [{ count: 3, radius: 5, bogus: 1 }] }, 'clé inconnue', 'clé inconnue dans un anneau');
  bad({ rings: [{ count: 3, radius: 5 }], bogus: 1 }, 'clé inconnue', 'clé inconnue');
  bad({ rings: [{ count: 3, radius: 5 }], classes: Array.from({ length: 1000 }, () => 'A') }, 'trop longue', 'liste de classes géante');
  bad({ rings: [{ count: 3, radius: 5 }], classes: ['Inconnue'] }, 'classe inconnue', 'classe inconnue');
  bad({ rings: [{ count: 3, radius: 5 }], classes: ['Base'] }, 'abstraite', 'classe abstraite');
  bad({ rings: [{ count: 3, radius: 5 }], classes: [3] }, 'identifiant de classe', 'classe : un nombre');
  bad({ rings: [{ count: 3, radius: 5 }], size: -1 }, 'entre 0.02 et 200', 'taille négative');
  bad({ rings: [{ count: 3, radius: 5 }], size: { min: 5, max: 1 } }, 'supérieur à max', 'taille : min > max');
  bad({ rings: [{ count: 3, radius: 5 }], size: { min: 1 } }, 'tous deux obligatoires', 'taille : max absent');
  bad({ rings: [{ count: 3, radius: 5 }], size: { step: 1, oneOf: [1] } }, 'clé inconnue', 'taille : spec mixte');
  bad({ rings: [{ count: 3, radius: 5 }], size: {} }, '', 'taille : spec vide');
  bad({ rings: [{ count: 3, radius: 5 }], size: { oneOf: [] } }, '1 à 20', 'oneOf vide');
  bad({ rings: [{ count: 3, radius: 5 }], size: { oneOf: Array.from({ length: 500 }, () => 1) } }, '1 à 20', 'oneOf géant');
  bad({ rings: [{ count: 3, radius: 5 }], size: { base: 1, step: 1, mod: -4 } }, 'entre 1e-9', 'mod négatif');
  bad({ rings: [{ count: 3, radius: 5 }], size: { base: 1, step: 1, mod: 'abc' } }, 'nombre attendu', 'mod texte');
  bad({ rings: [{ count: 3, radius: 5 }], size: { min: 1, max: 2, round: 99 } }, 'entre 0 et 6', 'round énorme');
  bad({ rings: [{ count: 3, radius: 5 }], values: { inconnue: 1 } }, 'propriété inconnue', 'propriété inconnue');
  bad({ rings: [{ count: 3, radius: 5 }], values: { 'a b': 1 } }, 'nom de propriété invalide', 'nom de propriété invalide');
  bad({ rings: [{ count: 3, radius: 5 }], values: { level: 99 } }, 'objet généré n°1', 'valeur hors intervalle (détectée sur le premier objet généré)');
  bad({ rings: [{ count: 3, radius: 5 }], values: { tag: 'zzz' } }, 'valeur parmi', 'énuméré inconnu');
  bad({ rings: [{ count: 3, radius: 5 }], values: { level: {} } }, 'spécification vide', 'valeur : spec vide');
  bad({ rings: [{ count: 3, radius: 5 }], values: { level: { min: 0, max: 5, round: 0, extra: 1 } } }, 'clé inconnue', 'valeur : spec avec clé en trop');
  bad({ rings: [{ count: 3, radius: 5 }], values: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`p${i}`, 1])) }, 'trop de propriétés', 'valeurs : 60 propriétés');
  bad({ rings: [{ count: 3, radius: 5 }], interaction: { selectable: 'oui' } }, 'vrai ou faux', 'interaction : texte au lieu d’un booléen');
  bad({ rings: [{ count: 3, radius: 5 }], interaction: { evil: true } }, 'clé inconnue', 'interaction : clé inconnue');
  bad({ rings: [{ count: 3, radius: 5 }], representation: { shape: 'dragon' } }, 'forme inconnue', 'représentation : forme inconnue');
  bad({ rings: [{ count: 3, radius: 5 }], representation: { anim: { spin: { speed: { base: 1, step: 1, mod: 1 }, extra: { deep: { deeper: { deepest: { x: 1 } } } } } } } }, 'trop profond', 'représentation : trop profonde');
  bad({ rings: [{ count: 3, radius: 5 }], representation: 5 }, 'doit être un objet', 'représentation : un nombre');
  bad({ rings: [{ count: 3, radius: 5 }], label: '<script>' }, 'sans caractère de contrôle', 'étiquette avec « < »');
  bad({ rings: [{ count: 3, radius: 5 }], label: 'x'.repeat(200) }, '1 à 28', 'étiquette trop longue');
  bad({ rings: [{ count: 3, radius: 5 }], minDistance: -1 }, 'entre 0 et 1000', 'distance minimale négative');
  bad({ rings: [{ count: 3, radius: 5 }], maxAttempts: 1e9 }, 'entre 1 et 200', 'essais énormes');
  bad({ rings: [{ count: 3, radius: 5 }], maxAttempts: 0 }, 'entre 1 et 200', 'zéro essai');
  bad({ rings: [{ count: 3, radius: 5 }], onReject: 'ignore' }, 'error ou skip', 'onReject inconnu');
  bad({ rings: [{ count: 3, radius: 5 }], classMode: 'x' }, 'cycle ou random', 'classMode inconnu');
  bad({ rings: [{ count: 3, radius: 5, center: [1e9, 0] }] }, 'attendu : [x, z]', 'centre hors limites');
  bad({ rings: [{ count: 3, radius: 5, center: 'x' }] }, 'attendu : [x, z]', 'centre : texte');
  bad({ cols: 0, rows: 3 }, 'entre 1 et 200', 'grille : 0 colonne', 'grid');
  bad({ cols: 3 }, 'obligatoire', 'grille : lignes absentes', 'grid');
  bad({ cols: 3, rows: 3, spacing: 0 }, 'entre 0.05 et 100', 'pas nul', 'grid');
  bad({ cols: 3, rows: 3, spacing: [1, 'x'] }, 'un nombre, ou [x, z]', 'pas : texte', 'grid');
  bad({ count: 5, area: { shape: 'sphere' } }, 'disc ou rect', 'zone de forme inconnue', 'scatter');
  bad({ count: 5, area: { shape: 'rect', min: [5, 5], max: [1, 1] } }, 'rectangle vide', 'rectangle vide', 'scatter');
  bad({ count: 5, area: { shape: 'disc', radius: 5, innerRadius: 9 } }, 'rayon intérieur', 'couronne : rayon intérieur > rayon', 'scatter');
  bad({ count: 5, area: { shape: 'disc', radius: 1e9 } }, 'entre 0.1 et 300', 'disque énorme', 'scatter');
  bad({ count: 5, area: 'partout' }, 'doit être un objet', 'zone : texte', 'scatter');
  bad({}, 'obligatoire', 'semis sans count', 'scatter');
  bad('texte', 'doivent être un objet', 'paramètres : un texte');
  bad([1, 2], 'doivent être un objet', 'paramètres : une liste');
  // clés piégées venues d'un JSON réel
  const evil = JSON.parse('{"rings":[{"count":3,"radius":5,"__proto__":{"polluted":true}}],"__proto__":{"polluted":true},"constructor":{"x":1}}');
  const rEvil = bad(evil, 'clé inconnue', 'clés « __proto__ » et « constructor » : refusées comme clés inconnues');
  check(({}).polluted === undefined && Object.prototype.polluted === undefined, 'aucune pollution de Object.prototype');
  const evil2 = JSON.parse('{"rings":[{"count":3,"radius":5}],"values":{"__proto__":1,"constructor":2,"level":1}}');
  bad(evil2, 'nom de propriété invalide', 'values : « __proto__ » / « constructor » refusés');
  const evil3 = JSON.parse('{"rings":[{"count":3,"radius":5}],"representation":{"__proto__":{"polluted":1},"anim":{"constructor":{"x":1}}}}');
  bad(evil3, 'nom de champ invalide', 'representation : clés piégées refusées');
  check(({}).polluted === undefined && rEvil.ok === false, 'toujours aucune pollution');
  const cyc = { rings: [{ count: 3, radius: 5 }] }; cyc.self = cyc;
  bad(cyc, '', 'paramètres circulaires : refus (pas de boucle infinie, pas d’exception)');
  let deep = {}; for (let i = 0; i < 5000; i++) deep = { a: deep };
  bad({ rings: [{ count: 3, radius: 5 }], representation: deep }, '', 'imbrication de 5000 niveaux : refus sans dépassement de pile');
  bad({ rings: [{ count: 3, radius: 5 }], label: 'x'.repeat(100000) }, 'texte trop long', 'texte de 100 000 caractères');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: Array.from({ length: 100 }, () => 'true') }, 'au plus 8', '100 contraintes');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: [5] }, 'expression (texte)', 'contrainte : un nombre');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['self.p['] }, 'expression invalide', 'contrainte : syntaxe');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['eval("1")'] }, 'fonction inconnue', 'contrainte : appel de fonction non autorisée');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['self.constructor = 1'] }, 'accès interdit', 'contrainte : self.constructor');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['self.__proto__.x = 1'] }, 'accès interdit', 'contrainte : self.__proto__');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['process.exit()'] }, '', 'contrainte : process.exit()');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['x'.repeat(5000)] }, 'trop long', 'contrainte de 5 000 caractères');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['('.repeat(500) + '1' + ')'.repeat(500)] }, '', 'contrainte : 500 parenthèses imbriquées');
  bad({ rings: [{ count: 3, radius: 5 }], constraints: ['unknown.x > 1'] }, 'variable inconnue', 'contrainte : racine inconnue');
  const pos = run(model([gen('r', 'ring', { rings: [{ count: 3, radius: 5 }], constraints: ['self.__proto__'] })]), 'r');
  check(!pos.ok, 'self.__proto__ : refusé');
  const noClass = runGenerator(model([]), { id: 'x', kind: 'ring', params: { rings: [{ count: 3, radius: 5 }] } }, {});
  check(has(noClass, 'aucune classe à produire'), 'ni `produces` ni `classes` : erreur claire', J(noClass.errors));
  const wrongKind = runGenerator(model([]), { id: 'x', kind: 'fromTemplate', params: {}, produces: 'A' }, {});
  check(has(wrongKind, 'type de générateur inconnu'), 'type fromTemplate (non réalisé) : refusé', J(wrongKind.errors));
  const manyErr = runGenerator(model([]), { id: 'x', kind: 'ring', produces: 'A', params: { rings: Array.from({ length: 20 }, () => ({ count: -1, radius: -1, y: 'z', bogus: 1 })) } }, {});
  check(!manyErr.ok && manyErr.errors.length <= GEN_LIMITS.errors, `au plus ${GEN_LIMITS.errors} erreurs rapportées (pas de rapport géant)`, String(manyErr.errors?.length));
  check(J(runGenerator(model([]), { id: 'x', kind: 'ring', produces: 'A', params: { rings: [{ count: 3, radius: 5 }] } }, { seed: 1 }).instances.length) === '3', '(témoin) des paramètres sains passent');
  check(!(globalThis.polluted || Object.prototype.polluted), 'aucune pollution globale à la fin');
}

/* =========================================================================================================== 8. ids */
section('8. Non-collision d’identifiants : les ids générés ne reprennent jamais un id existant');
{
  const m = model([gen('r', 'ring', { rings: [{ count: 8, radius: 4 }] }), gen('g', 'grid', { cols: 3, rows: 2 })]);
  const sc = validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'r', seed: 1 }, { generator: 'g' }], instances: [
    { id: 'obj-0', class: 'B', p: [10, 1, 0] }, { id: 'obj-3', class: 'B', p: [0, 1, 10] }, { id: 'obj-5', class: 'A', p: [-10, 1, 0] }, { id: 'obj-40', class: 'A', p: [0, 1, -10] }] }, m);
  check(sc.ok, 'scène avec instances explicites obj-0, obj-3, obj-5, obj-40 et deux entrées generate[]', J(sc.errors));
  const x = expandScene(m, sc.scene);
  const ids = x.instances.map((i) => i.id);
  check(x.ok && ids.length === 14 && new Set(ids).size === 14, '14 objets générés, tous distincts', J(x.errors));
  check(ids.every((id) => !['obj-0', 'obj-3', 'obj-5', 'obj-40'].includes(id)), 'aucun id généré ne reprend un id explicite');
  check(J(ids.slice(0, 5)) === J(['obj-1', 'obj-2', 'obj-4', 'obj-6', 'obj-7']), 'les ids libres sont utilisés dans l’ordre (les ids pris sont sautés)', J(ids));
  check(x.reports.length === 2 && x.reports[0].entry === 0 && x.reports[1].entry === 1 && ids.slice(8).every((id) => Number(id.slice(4)) > Number(ids[7].slice(4))), 'la deuxième entrée continue après la première (jamais de recouvrement)');
  const w = buildWorld(m, expandedScene(sc.scene, x.instances));
  check(w.objects.length === 18 && new Set(w.objects.map((o) => o.id)).size === 18 && w.nextObj === 41, 'le monde construit : 18 objets, ids uniques, nextObj = 41 (plus grand id + 1)', `${w.objects.length} ${w.nextObj}`);
  check(J(w.objects.slice(0, 14).map((o) => o.id)) === J(ids) && J(w.objects.slice(14).map((o) => o.id)) === J(['obj-0', 'obj-3', 'obj-5', 'obj-40']), 'ordre : objets générés d’abord, puis instances explicites');
  const sc2 = validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', meta: { nextObj: 500 }, generate: [{ generator: 'g' }], instances: [] }, m);
  const w2 = buildWorld(m, expandedScene(sc2.scene, expandScene(m, sc2.scene).instances));
  check(w2.nextObj === 500 && w2.objects.every((o) => Number(o.id.slice(4)) < 6), 'meta.nextObj plus grand que les ids : le compteur du monde ne redescend pas (500)');
  // entre deux entrées, la seconde voit les objets de la première (distance minimale)
  const m3 = model([gen('a', 'scatter', { count: 10, area: { shape: 'disc', radius: 6 } }), gen('b', 'scatter', { count: 10, area: { shape: 'disc', radius: 6 }, minDistance: 1.5 })]);
  const s3 = validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'a', seed: 1 }, { generator: 'b', seed: 1 }], instances: [] }, m3);
  const x3 = expandScene(m3, s3.scene);
  const second = x3.instances.slice(10), first = x3.instances.slice(0, 10);
  check(x3.ok && second.every((q) => first.every((p) => dist(p.p, q.p) >= 1.5)), 'une entrée tient compte des objets déjà générés par la précédente (distance minimale)', J(x3.errors));
  // mêmes graines mais deux entrées du même générateur : ids distincts
  const x4 = expandScene(m3, validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'a', seed: 5 }, { generator: 'a', seed: 5 }], instances: [] }, m3).scene);
  check(x4.ok && new Set(x4.instances.map((i) => i.id)).size === 20, 'deux entrées du même générateur et de la même graine : 20 ids distincts');
  // dépassement de la limite avec des instances explicites
  const m5 = model([gen('r', 'ring', { rings: [{ count: 100, radius: 8 }] })]);
  const many = Array.from({ length: 210 }, (_, i) => ({ id: `obj-${100 + i}`, class: 'A', p: [i % 10, 1, Math.floor(i / 10)] }));
  const s5 = validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'r' }], instances: many }, m5);
  check(!s5.ok && s5.errors.some((e) => e.msg.includes('trop d')), 'plus de 200 instances explicites (210) : refusé par la scène (avant les générateurs)');
  const s6 = validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'r' }], instances: many.slice(0, 120) }, m5);
  const x6 = expandScene(m5, s6.scene);
  check(s6.ok && !x6.ok && x6.errors[0].msg.includes('au plus 200'), '100 générés + 120 explicites : refusé (200 objets au plus au total)', J(x6.errors));
  const bad = validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'inconnu' }], instances: [] }, m5);
  check(!bad.ok && bad.errors.some((e) => e.path === 'generate[0].generator' && e.msg.includes('générateur inconnu')), 'generate[] vers un générateur inexistant : erreur localisée (generate[0].generator)');
  check(!validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'r', seed: -1 }], instances: [] }, m5).ok && !validateScene({ format: 'xr-vem-scene', version: 1, domain: 't', name: 'x', generate: [{ generator: 'r', seed: 'x' }], instances: [] }, m5).ok, 'graine d’entrée invalide (négative, texte) : refusée');
  const huge = expandScene(m5, { settings: {}, instances: [], generate: Array.from({ length: 100 }, () => ({ generator: 'r' })) });
  check(!huge.ok && huge.errors[0].msg.includes('trop d’entrées'), '100 entrées generate[] : refusées');
}

/* =========================================================================================================== 9. intégration domaine / monde */
section('9. Intégration : chargement d’un domaine, monde du serveur, administration');
{
  const dir = path.join(ROOT, 'domains');
  const ex = loadDomainFiles(path.join(dir, 'anneaux-genere.xrm.json'));
  check(ex.generated.instances.length === 24 && ex.scene.generate.length === 1 && ex.scene.instances.length === 0, 'domains/anneaux-genere : la scène GÉNÈRE 24 objets (aucune instance explicite)');
  const w = ex.initialWorld();
  check(w.objects.length === 24 && w.nextObj === 24 && w.objects[0].id === 'obj-0' && w.objects[0].classId === 'Balise', 'le monde initial contient les 24 objets générés', J(w.objects[0]));
  check(sha(w) === '373d3d303f1c06624c47391aaf480d4be81df0db21b24c9e6c56782dccc65200', 'EMPREINTE de référence du monde (graine 42) : identique sur toute machine (sinon le déterminisme est rompu)', sha(w));
  check(sha(loadDomainFiles(path.join(dir, 'anneaux-genere.xrm.json')).initialWorld()) === sha(w), 'deux chargements successifs donnent exactement le même monde');
  const world = new World({ domain: ex });
  check(world.objects.size === 24 && world.nextObj === 24 && world.objects.get('obj-7').classId, 'World({ domain }) : 24 objets, compteur à 24');
  const j1 = J(world.toJSON().objects);
  world.nextObj = 200; world.resetObjects();
  check(J(world.toJSON().objects) === j1 && world.nextObj === 200, 'resetObjects : même monde, et le compteur d’ids ne redescend pas (200)');
  const classes = new Set([...world.objects.values()].map((o) => o.classId));
  check(classes.size === 3 && [...world.objects.values()].every((o) => ['none', 'target', 'decoy'].includes(o.exp.tag)), 'trois classes en alternance, étiquettes tirées dans la graine');
  // a:generate côté monde : restoreObjects
  const snap = [...world.objects.values()].slice(0, 3).map(({ sel, ...o }) => JSON.parse(J(o)));
  for (const o of snap) world.removeObject(o.id);
  const back = world.restoreObjects([...snap, { id: 'obj-5' }, { id: 'zzz' }, null, 3]);
  check(back.length === 3 && world.objects.size === 24 && J(back.map((o) => o.id)) === J(snap.map((o) => o.id)) && world.nextObj === 200, 'restoreObjects : remet les objets avec leur id (ignore ceux qui existent déjà et les ids invalides)');
  // erreurs au chargement
  const mod = JSON.parse(readFileSync(path.join(dir, 'anneaux-genere.xrm.json'), 'utf8'));
  const sce = JSON.parse(readFileSync(path.join(dir, 'anneaux-genere.xrs.json'), 'utf8'));
  const tryLoad = (m2, s2) => { try { loadDomainDocs(m2, s2); return null; } catch (e) { return e instanceof DomainError ? e : e; } };
  let m2 = JSON.parse(J(mod)); m2.generators[0].params.rings[1].radius = -4;
  let e = tryLoad(m2, sce);
  check(e instanceof DomainError && e.errors.some((x) => x.path === 'generators[0].params.rings[1].radius' && /entre 0.1 et 300/.test(x.msg) && x.file === 'M1'), 'générateur invalide : le chargement échoue avec le CHEMIN exact (generators[0].params.rings[1].radius)', e?.message);
  m2 = JSON.parse(J(mod)); m2.generators[0].params.classes = ['Balise', 'Fantome'];
  e = tryLoad(m2, sce);
  check(e instanceof DomainError && e.errors.some((x) => x.path === 'generators[0].params.classes[1]' && x.msg.includes('classe inconnue')), 'classe inconnue dans les paramètres : chemin generators[0].params.classes[1]', e?.message);
  m2 = JSON.parse(J(mod)); m2.generators[0].params.constraints = ['distance(self, other) >'];
  e = tryLoad(m2, sce);
  check(e instanceof DomainError && e.errors.some((x) => x.path === 'generators[0].params.constraints[0]' && x.msg.includes('expression invalide') && x.msg.includes('position')), 'contrainte mal écrite : chemin et position dans l’expression', e?.message);
  m2 = JSON.parse(J(mod)); m2.generators.push({ id: 'jamais-utilise', kind: 'grid', produces: 'Borne', params: { cols: -1, rows: 2 } });
  e = tryLoad(m2, sce);
  check(e instanceof DomainError && e.errors.some((x) => x.path === 'generators[1].params.cols'), 'un générateur déclaré mais jamais lancé est quand même validé au chargement');
  let s2 = JSON.parse(J(sce)); s2.settings.floorRadius = 7;
  e = tryLoad(mod, s2);
  check(e instanceof DomainError && e.errors.some((x) => x.file === 'M0' && x.path === 'generate[0]' && x.msg.includes('hors de la zone navigable') && x.msg.includes('generate[0]')), 'scène à zone trop petite (7 m) : le placement impossible arrête le chargement avec un message clair', e?.message);
  s2 = JSON.parse(J(sce)); s2.generate = [{ generator: 'fantome' }];
  e = tryLoad(mod, s2);
  check(e instanceof DomainError && e.errors.some((x) => x.path === 'generate[0].generator'), 'generate[] inconnu : chemin generate[0].generator', e?.message);
  s2 = JSON.parse(J(sce)); s2.instances = Array.from({ length: 190 }, (_, i) => ({ id: `obj-${100 + i}`, class: 'Borne', p: [(i % 20) * 0.9 - 9, 1, Math.floor(i / 20) - 4] }));
  e = tryLoad(mod, s2);
  check(e instanceof DomainError && e.errors.some((x) => /au plus 200/.test(x.msg)), '190 explicites + 24 générés : refusé (200 au plus)', e?.message);
  check(Domain.legacy().generators().length === 0 && describeGenerators(null).length === 0, 'sans domaine : aucun générateur');
  const dg = ex.generators();
  check(dg.length === 1 && dg[0].id === 'anneaux' && dg[0].defaultSeed === 42 && dg[0].inScene === true && dg[0].classes.length === 3 && J(dg[0].params) === J(ex.model.generators[0].params), 'describeGenerators : identité, graine par défaut (celle de la scène : 42), classes, paramètres', J(dg[0]));
  check(!J(dg).includes('constraintsAst') && !J(dg).includes('"ast"'), 'la vue pour les interfaces ne contient aucun arbre interne');
}

/* =========================================================================================================== 10. outil */
section('10. tools/generate.mjs (npm run generate)');
{
  const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'generate.mjs'), ...args], { cwd: ROOT, encoding: 'utf8' });
  const M = 'domains/anneaux-genere.xrm.json', S = 'domains/anneaux-genere.xrs.json';
  const a = cli(M, S, '--dry', '--json'), b = cli(M, S, '--dry', '--json');
  const ja = a.status === 0 ? JSON.parse(a.stdout) : null;
  check(a.status === 0 && ja && ja.objects === 24 && ja.generated === 24 && ja.fingerprint === '373d3d303f1c06624c47391aaf480d4be81df0db21b24c9e6c56782dccc65200', '--dry --json : 24 objets, empreinte de référence', a.stderr + a.stdout.slice(0, 300));
  check(a.stdout === b.stdout, 'deux exécutions : sortie strictement identique (reproductible)');
  const c = cli(M, S, '--dry', '--json', '--seed', '43'), jc = c.status === 0 ? JSON.parse(c.stdout) : null;
  check(jc && jc.fingerprint !== ja.fingerprint && jc.reports[0].seed === 43 && jc.objects === 24, '--seed 43 : un autre monde (autre empreinte), même nombre d’objets');
  check(cli(M, S, '--dry', '--json', '--seed', '43').stdout === c.stdout, 'et --seed 43 est lui-même reproductible');
  const t = cli(M, '--dry');
  check(t.status === 0 && /Balise 8, Relais 8, Borne 8/.test(t.stdout) && /positions : x \[/.test(t.stdout) && /Empreinte du monde/.test(t.stdout) && /obj-0 … obj-23/.test(t.stdout), 'résumé lisible : objets par classe, plage des positions, empreinte (scène déduite du nom du modèle)', t.stdout);
  const one = cli(M, S, '--dry', '--generator', 'anneaux');
  check(one.status === 0, '--generator anneaux accepté');
  const unk = cli(M, S, '--dry', '--generator', 'fantome');
  check(unk.status === 2 && /n’existe pas/.test(unk.stderr), '--generator inconnu : code 2');
  check(cli(M, S, '--seed', 'abc', '--dry').status === 2 && cli(M, S, '--seed', '-1', '--dry').status === 2 && cli(M, S, '--seed', '1e99', '--dry').status === 2, '--seed invalide (texte, négatif, énorme) : code 2');
  check(cli(M, S, '--bogus').status === 2 && cli().status === 2 && cli(M, S, '--seed').status === 2, 'option inconnue, aucun argument, valeur manquante : code 2');
  check(cli(M, S).status === 2 && /rien à écrire/.test(cli(M, S).stderr), 'sans --dry ni --out : refuse (rien à écrire)');
  check(cli('domains/nexiste-pas.xrm.json', '--dry').status === 2, 'modèle introuvable : code 2');
  const out = path.join(TMP, 'monde.json'), frozen = path.join(TMP, 'fige.xrs.json');
  const w = cli(M, S, '--seed', '42', '--out', out, '--scene-out', frozen);
  check(w.status === 0 && existsSync(out) && existsSync(frozen), '--out et --scene-out écrivent les fichiers', w.stderr);
  const wj = JSON.parse(readFileSync(out, 'utf8'));
  check(new World().loadJSON(wj) && wj.objects.length === 24 && sha(wj) === ja.fingerprint, 'le monde écrit est lisible par World.loadJSON et a l’empreinte annoncée');
  const fz = validateScene(JSON.parse(readFileSync(frozen, 'utf8')), validateDomain(JSON.parse(readFileSync(path.join(ROOT, M), 'utf8'))).domain);
  check(fz.ok && fz.scene.instances.length === 24 && fz.scene.generate.length === 0, 'la scène figée (generate vide, 24 instances explicites) est valide', J(fz.errors));
  const m3 = validateDomain(JSON.parse(readFileSync(path.join(ROOT, M), 'utf8'))).domain;
  check(sha(buildWorld(m3, fz.scene)) === ja.fingerprint, 'et reconstruit exactement le même monde que la génération');
  // modèle / scène invalides
  const badM = path.join(TMP, 'mauvais.xrm.json'), badS = path.join(TMP, 'mauvais.xrs.json');
  const dm = JSON.parse(readFileSync(path.join(ROOT, M), 'utf8')); dm.generators[0].params.rings[0].count = 99999;
  writeFileSync(badM, J(dm)); writeFileSync(badS, readFileSync(path.join(ROOT, S)));
  const bad = cli(badM, badS, '--dry');
  check(bad.status === 1 && /generators\[0\]\.params\.rings\[0\]\.count/.test(bad.stderr), 'générateur invalide : code 1 et chemin JSON précis', bad.stderr);
  const dm2 = JSON.parse(readFileSync(path.join(ROOT, M), 'utf8'));
  writeFileSync(badM, J(dm2)); const ds = JSON.parse(readFileSync(path.join(ROOT, S), 'utf8')); ds.settings.floorRadius = 7; writeFileSync(badS, J(ds));
  const imp = cli(badM, badS, '--dry');
  check(imp.status === 1 && /génération impossible/.test(imp.stderr) && /hors de la zone navigable/.test(imp.stderr), 'zone trop petite : code 1, « génération impossible »', imp.stderr);
  const mi = cli('domains/monde-initial.xrm.json', '--dry', '--json'), jm = mi.status === 0 ? JSON.parse(mi.stdout) : null;
  check(jm && jm.generated === 0 && jm.explicit === 24 && jm.objects === 24, 'monde-initial (aucune entrée generate[]) : 24 objets explicites, rien généré');
}

rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\n${failures} échec(s) sur ${total} vérifications` : `\nTout est OK (${total} vérifications)`);
process.exit(failures ? 1 : 0);
