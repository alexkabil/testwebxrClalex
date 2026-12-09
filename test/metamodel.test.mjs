// Test du métamodèle XR-VEM (phase 0) : validation précise, héritage, instanciation, rétro-modélisation avec boucle de vérification,
// documents hostiles, outil en ligne de commande. Aucun serveur : tout est pur. Usage : node test/metamodel.test.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDomain, validateScene, resolveClass, instantiate, buildWorld, checkValue, actorRef, isActorRef, merge, M_LIMITS, LEGACY_PATHS,
} from '../public/js/metamodel.js';
import { World } from '../server/world.js';
import { deriveFromWorld, verifyRoundTrip, canonicalWorld, pretty, diffJson } from '../tools/derive-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const hasErr = (res, p, frag = '') => res.errors.some((e) => e.path === p && e.msg.includes(frag));

const dom = (over = {}) => ({ format: 'xr-vem-domain', version: 1, id: 'test', classes: [], ...over });
const scn = (over = {}) => ({ format: 'xr-vem-scene', version: 1, domain: 'test', instances: [], ...over });

section('1. Validation d\'un domaine : erreurs précises (chemin JSON + cause)');
check(validateDomain(dom()).ok, 'domaine minimal accepté');
check(!validateDomain(null).ok && !validateDomain([]).ok && !validateDomain('x').ok, 'ni null, ni liste, ni texte');
let r = validateDomain({ format: 'autre', version: 2, id: '1x', classes: [] });
check(hasErr(r, 'format') && hasErr(r, 'version', '2') && hasErr(r, 'id', 'invalide'), 'format, version et identifiant fautifs : trois erreurs localisées', J(r.errors));
r = validateDomain(dom({ classes: [{ id: 'A', properties: [{ name: 'n', type: 'int', range: [5, 1] }] }] }));
check(hasErr(r, 'classes[0].properties[0].range', 'min supérieur à max'), 'intervalle inversé : chemin exact', J(r.errors));
r = validateDomain(dom({ classes: [{ id: 'A', properties: [{ name: 'n', type: 'int', range: [0, 5], default: 9 }] }] }));
check(hasErr(r, 'classes[0].properties[0].default', 'intervalle'), 'valeur par défaut hors intervalle');
r = validateDomain(dom({ classes: [{ id: 'A', properties: [{ name: 'c', type: 'enum', values: ['a'] }, { name: 'd', type: 'machin' }] }] }));
check(hasErr(r, 'classes[0].properties[0].values', '2 valeurs') && hasErr(r, 'classes[0].properties[1].type', 'inconnu'), 'énuméré à une valeur, type inconnu');
r = validateDomain(dom({ classes: [{ id: 'A' }, { id: 'A' }] }));
check(hasErr(r, 'classes[1].id', 'double'), 'identifiant de classe en double');
r = validateDomain(dom({ classes: [{ id: 'A', extends: 'B' }, { id: 'B', extends: 'C' }, { id: 'C', extends: 'A' }] }));
check(r.errors.some((e) => e.msg.includes('cycle d\'héritage')), 'cycle d\'héritage A → B → C → A détecté', J(r.errors));
r = validateDomain(dom({ classes: [{ id: 'A', extends: 'Absente' }] }));
check(hasErr(r, 'classes[0].extends', 'inconnue'), 'classe parente inconnue');
r = validateDomain(dom({ classes: [{ id: 'A', properties: [{ name: 'p', type: 'bool', writableBy: ['Fantome'] }] }] }));
check(hasErr(r, 'classes[0].properties[0].writableBy[0]', 'rôle inconnu'), 'rôle inconnu dans writableBy');
r = validateDomain(dom({ machines: [{ id: 'M', initial: 'Z', states: [{ name: 'A' }], transitions: [{ from: 'A', to: 'B', on: 'user.vole' }] }] }));
check(hasErr(r, 'machines[0].initial') && hasErr(r, 'machines[0].transitions[0].to', 'inconnu') && hasErr(r, 'machines[0].transitions[0].on', 'inconnu'), 'machine : état initial, état cible et événement inconnus');
r = validateDomain(dom({ machines: [{ id: 'M', initial: 'A', states: [{ name: 'A', onEnter: [{ kind: 'formatC' }] }], transitions: [] }] }));
check(hasErr(r, 'machines[0].states[0].onEnter[0].kind', 'inconnue'), 'action inconnue refusée');
r = validateDomain(dom({ classes: [{ id: 'A', constraints: ['x'.repeat(M_LIMITS.expr + 1)] }] }));
check(hasErr(r, 'classes[0].constraints[0]', 'trop long'), 'expression trop longue');
r = validateDomain(dom({ organisation: { roles: [{ id: 'R' }], procedures: [{ id: 'P', steps: [{ id: 'S', role: 'Autre', action: 'a', next: ['Z'] }] }] } }));
check(hasErr(r, 'organisation.procedures[0].steps[0].role', 'rôle inconnu') && hasErr(r, 'organisation.procedures[0].steps[0].next[0]', 'étape inconnue'), 'procédure : rôle et étape suivante inconnus');
r = validateDomain(dom({ classes: [{ id: 'A', relations: [{ kind: 'amitié', target: 'A' }] }] }));
check(hasErr(r, 'classes[0].relations[0].kind'), 'type de relation inconnu');
r = validateDomain(dom({ agents: [{ id: 'Bot', extends: 'A', perception: { radius: -3 } }], classes: [{ id: 'A' }] }));
check(hasErr(r, 'agents[0].perception.radius'), 'agent : rayon de perception hors bornes');
r = validateDomain(dom({ classes: [{ id: 'A', representation: { shape: 'dodecaedre', s: 9999 } }] }));
check(hasErr(r, 'classes[0].representation.shape', 'forme inconnue') && hasErr(r, 'classes[0].representation.s', 'échelle'), 'représentation : forme et échelle invalides');
r = validateDomain(dom({ classes: [{ id: 'A', surprise: 1 }] }));
check(r.ok && r.warnings.some((w) => w.path === 'classes[0].surprise'), 'clé inconnue : avertissement, pas erreur');

section('2. Documents hostiles');
const evil = JSON.parse('{"format":"xr-vem-domain","version":1,"id":"h","__proto__":{"polluted":true},"classes":[{"id":"A","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}]}');
r = validateDomain(evil);
check(({}).polluted === undefined && !('polluted' in (r.domain?.classes?.[0] ?? {})), '__proto__ / constructor ignorés : aucune pollution de prototype');
r = validateDomain(dom({ classes: Array.from({ length: M_LIMITS.classes + 5 }, (_, i) => ({ id: `C${i}` })) }));
check(hasErr(r, 'classes', 'trop d\'éléments'), `plus de ${M_LIMITS.classes} classes refusé`);
r = validateDomain(dom({ generators: [{ id: 'G', kind: 'ring', params: { a: { b: { c: { d: { e: { f: 1 } } } } } } }] }));
check(r.errors.some((e) => e.path.startsWith('generators[0].params') && e.msg.includes('profond')), 'paramètres de générateur trop profonds');
r = validateDomain(dom({ generators: [{ id: 'G', kind: 'ring', params: { 'a b': 1, f: () => 1 } }] }));
check(!r.ok, 'clé de paramètre invalide refusée');
const big = dom({ description: 'x'.repeat(5000) });
check(hasErr(validateDomain(big), 'description', 'trop long'), 'description de 5000 caractères refusée');
check(!validateDomain(dom({ name: 'a<script>' })).ok, 'balises « < > » refusées dans les textes');
check(Object.keys(validateDomain(dom({ classes: [{ id: 'A' }] })).domain.classes[0]).every((k) => ['id', 'name', 'abstract', 'stereotypes', 'properties', 'relations', 'constraints'].includes(k)), 'le domaine normalisé est un NOUVEL objet (clés connues seulement)');
const input = dom({ classes: [{ id: 'A' }] }); validateDomain(input);
check(J(input) === J(dom({ classes: [{ id: 'A' }] })), 'le document reçu n\'est jamais modifié');

section('3. Propriétés : contrôle des valeurs');
const P = (type, extra = {}) => ({ type, ...extra });
check(checkValue(P('bool'), true).ok && !checkValue(P('bool'), 1).ok, 'bool');
check(checkValue(P('int', { range: [0, 5] }), 3).ok && !checkValue(P('int', { range: [0, 5] }), 6).ok && !checkValue(P('int'), 1.5).ok, 'int : entier et intervalle');
check(checkValue(P('float'), 1.5).ok && !checkValue(P('float'), NaN).ok && !checkValue(P('float'), Infinity).ok, 'float : NaN et Infinity refusés');
check(checkValue(P('enum', { values: ['a', 'b'] }), 'a').ok && !checkValue(P('enum', { values: ['a', 'b'] }), 'c').ok, 'enum');
check(checkValue(P('color'), '#AABBCC').value === '#aabbcc' && !checkValue(P('color'), 'rouge').ok, 'color normalisée en minuscules');
check(checkValue(P('ref'), null).ok && checkValue(P('ref'), 'obj').ok && !checkValue(P('ref'), '../x').ok, 'ref');
check(!checkValue(P('string'), 'x'.repeat(500)).ok, 'string : longueur bornée');

section('4. Héritage et instanciation');
const d1 = validateDomain(dom({
  machines: [{ id: 'M', initial: 'A', states: [{ name: 'A' }], transitions: [] }],
  classes: [
    { id: 'Racine', abstract: true, interaction: { selectable: true, blocksRay: true }, machine: 'M',
      properties: [{ name: 'found', type: 'bool', legacyPath: 'exp.found', default: false }, { name: 'level', type: 'int', range: [0, 5], legacyPath: 'exp.level' }],
      representation: { shape: 'cone', s: 0.5, material: { color: '#ff0000', metalness: 0.9 } }, constraints: ['self.level >= 0'] },
    { id: 'Fille', extends: 'Racine', representation: { shape: 'torus', material: { color: '#00ff00' } }, interaction: { blocksRay: false },
      properties: [{ name: 'level', type: 'int', range: [0, 3], default: 2, legacyPath: 'exp.level' }], constraints: ['self.found'] },
    { id: 'PetiteFille', extends: 'Fille' },
  ],
}));
check(d1.ok, 'domaine à trois niveaux valide', J(d1.errors));
const rf = resolveClass(d1.domain, 'PetiteFille');
check(J(rf.chain) === J(['Racine', 'Fille', 'PetiteFille']), 'chaîne d\'héritage racine → feuille');
check(rf.properties.find((p) => p.name === 'level').range[1] === 3 && rf.properties.find((p) => p.name === 'level').default === 2, 'une propriété redéclarée remplace celle du parent');
check(rf.representation.shape === 'torus' && rf.representation.s === 0.5 && rf.representation.material.color === '#00ff00' && rf.representation.material.metalness === 0.9, 'représentation fusionnée en profondeur (l\'enfant l\'emporte, le reste est hérité)', J(rf.representation));
check(rf.interaction.selectable === true && rf.interaction.blocksRay === false, 'interaction fusionnée');
check(rf.machine === 'M' && J(rf.constraints) === J(['self.level >= 0', 'self.found']), 'machine héritée, contraintes cumulées');
check(resolveClass(d1.domain, 'Inconnue') === null, 'classe inconnue → null');
let s1 = validateScene(scn({ instances: [{ id: 'obj-0', class: 'Racine' }] }), d1.domain);
check(hasErr(s1, 'instances[0].class', 'abstraite'), 'une classe abstraite ne s\'instancie pas');
s1 = validateScene(scn({ instances: [{ id: 'obj-0', class: 'Fille', values: { level: 9, found: 'oui', inconnue: 1 } }] }), d1.domain);
check(hasErr(s1, 'instances[0].values.level', 'intervalle [0, 3]') && hasErr(s1, 'instances[0].values.found', 'booléen') && hasErr(s1, 'instances[0].values.inconnue', 'inconnue'), 'valeurs d\'instance contrôlées contre la CLASSE (intervalle hérité et redéclaré)', J(s1.errors));
s1 = validateScene(scn({ domain: 'autre', instances: [{ id: 'obj-0', class: 'Absente' }, { id: 'x', class: 'Fille' }, { id: 'obj-0', class: 'Fille' }] }), d1.domain);
check(hasErr(s1, 'domain', 'autre') && hasErr(s1, 'instances[0].class', 'inconnue') && hasErr(s1, 'instances[1].id') && hasErr(s1, 'instances[2].id', 'double'), 'scène : domaine, classe, identifiants');
s1 = validateScene(scn({ instances: [{ id: 'obj-0', class: 'Fille', p: [1, 2], s: 9999, overrides: { representation: { shape: 'x' } } }] }), d1.domain);
check(hasErr(s1, 'instances[0].p') && hasErr(s1, 'instances[0].s') && hasErr(s1, 'instances[0].overrides.representation.shape'), 'scène : position, échelle, surcharge');
s1 = validateScene(scn({ instances: Array.from({ length: M_LIMITS.instances + 1 }, (_, i) => ({ id: `obj-${i}`, class: 'Fille' })) }), d1.domain);
check(hasErr(s1, 'instances', 'trop d\'éléments'), `plus de ${M_LIMITS.instances} instances refusé`);
s1 = validateScene(scn({ instances: [{ id: 'obj-4', class: 'PetiteFille', label: 'A', p: [1, 2, 3], values: { found: true }, overrides: { representation: { material: { color: '#0000ff' } }, interaction: { selectable: false } } }] }), d1.domain);
check(s1.ok, 'instance complète valide', J(s1.errors));
const w1 = buildWorld(d1.domain, s1.scene);
const o1 = w1.objects[0];
check(o1.shape === 'torus' && o1.s === 0.5 && o1.material.color === '#0000ff' && o1.material.metalness === 0.9 && o1.selectable === false && o1.blocksRay === false && o1.exp.found === true && o1.exp.level === 2, 'instanciation : défauts < classe < surcharges d\'instance', J(o1));
check(w1.nextObj === 5 && J(Object.keys(w1)) === J(['version', 'nextObj', 'settings', 'editors', 'objects']), 'monde produit au format de world.json (nextObj ≥ plus grand identifiant + 1)');
check(new World().loadJSON(w1), 'le serveur (World.loadJSON) accepte le monde produit');

section('5. Acteurs : humain OU agent');
check(isActorRef(actorRef('human', 'u1')) && isActorRef(actorRef('agent', 'bot-1')) && actorRef('martien', 'x').kind === 'human', 'ActorRef : humain, agent ; genre inconnu → humain');
check(!isActorRef({ kind: 'agent' }) && !isActorRef(null) && !isActorRef({ kind: 'dieu', id: 'x' }), 'ActorRef invalides refusés');
check(LEGACY_PATHS.length === 3 && J(merge({ a: { b: 1, c: 2 } }, { a: { b: 9 }, d: [1] })) === J({ a: { b: 9, c: 2 }, d: [1] }), 'merge : objets fusionnés, tableaux remplacés');

section('6. Rétro-modélisation : le monde d\'origine (24 objets)');
const worldA = new World().toJSON();
const dA = deriveFromWorld(worldA, { id: 'monde-initial', name: 'monde-initial' });
check(validateDomain(dA.domain).ok && validateScene(dA.scene, validateDomain(dA.domain).domain).ok, 'M1 et M0 dérivés valides', J(validateDomain(dA.domain).errors));
check(dA.report.objects === 24 && dA.report.classes === 7 && dA.report.parentClasses === 2 && dA.report.generators === 1, '24 objets → 7 classes (une par forme), 2 classes mères, le générateur « anneaux »', J(dA.report));
const vA = verifyRoundTrip(worldA, dA.domain, dA.scene);
check(vA.ok, 'BOUCLE DE VÉRIFICATION : M1 + M0 reconstruisent exactement le monde d\'origine', J(vA.diffs?.slice(0, 3) ?? vA.errors));
check(J(vA.world.objects.map((o) => o.id)) === J(canonicalWorld(worldA).objects.map((o) => o.id)), 'même ordre d\'objets');

section('7. Rétro-modélisation : un monde complexe');
const wc = new World();
wc.addObject({ kind: 'primitive', shape: 'sphere', label: 'Mur', selectable: false, blocksRay: true, p: [4, 1, 4], s: 3 });
wc.addObject({ kind: 'primitive', shape: 'sphere', label: 'Sol creux', selectable: false, blocksRay: false, p: [0, 0, 0], s: 20 });
wc.addObject({ kind: 'model', model: 'm-aabbccdd', label: 'Ville', selectable: false, blocksRay: false, p: [-1, 15, 2.75], s: 24.5, material: { type: 'original' } });
wc.addObject({ kind: 'model', model: 'm-11223344', label: 'Renard', p: [3, 0, -2], r: [0, 90, 0], s: 1.9, category: 'animated', anim: { clip: 'Run' }, material: { type: 'original' } });
wc.addObject({ kind: 'primitive', shape: 'cone', label: 'Cible rouge', p: [1, 1.2, 1], exp: { found: true, level: 4, tag: 'target' }, material: { color: '#ff0000', metalness: 0.7 }, morph: false });
wc.addObject({ kind: 'primitive', shape: 'torus', label: 'Shader', p: [2, 1.2, 1], material: { type: 'shader', shader: { preset: 'hologram', colorA: '#102030' } } });
wc.removeObject('obj-3'); wc.removeObject('obj-10');   // trous dans la numérotation
wc.setSettings({ floorRadius: 40, selectionMode: 'exclusive', colorMix: 'rings', conflictColor: '#123456', panel: { enabled: false, x: 2, z: -3, h: 1.6 } });
const worldC = wc.toJSON();
const dC = deriveFromWorld(worldC, { id: 'complexe', models: [{ id: 'm-aabbccdd', name: 'VirtualCity.glb' }, { id: 'm-11223344', name: 'Fox.glb' }] });
const vC = verifyRoundTrip(worldC, dC.domain, dC.scene);
check(vC.ok, 'monde complexe (modèles, décors, animations, exp, matériaux, shader, trous d\'ids, réglages) : round-trip exact', J(vC.diffs?.slice(0, 4) ?? vC.errors));
const names = dC.domain.classes.map((k) => k.id);
check(names.includes('Decor-VirtualCity') && names.includes('Fox') && names.includes('Decor-Sphere') && names.includes('Decor-Sphere-2'), 'classes nommées d\'après les modèles et le type d\'objet ; décors préfixés', J(names));
check(dC.report.generators === 0, 'le générateur « anneaux » n\'est déclaré que si les 24 objets d\'origine sont intacts');
const inst = dC.scene.instances.find((i) => i.label === 'Cible rouge');
check(J(inst.values) === J({ found: true, level: 4, tag: 'target' }), 'les paramètres d\'expérimentation deviennent des valeurs d\'instance', J(inst));
const dC2 = deriveFromWorld(vC.world, { id: 'complexe', models: [{ id: 'm-aabbccdd', name: 'VirtualCity.glb' }, { id: 'm-11223344', name: 'Fox.glb' }] });
check(J(dC2.domain) === J(dC.domain) && J(dC2.scene) === J(dC.scene), 'IDEMPOTENCE : dériver le monde reconstruit redonne exactement le même modèle');
const dC3 = deriveFromWorld(worldC, { id: 'complexe', models: [{ id: 'm-aabbccdd', name: 'VirtualCity.glb' }, { id: 'm-11223344', name: 'Fox.glb' }] });
check(J(dC3) === J(dC), 'DÉTERMINISME : deux dérivations successives sont identiques');

section('8. La vérification détecte les écarts');
const tam = JSON.parse(J(dA.scene)); tam.instances[5].p[0] += 0.5;
let v = verifyRoundTrip(worldA, dA.domain, tam);
check(!v.ok && v.diffs.some((d) => d.path === 'objects[5].p[0]'), 'position modifiée → écart localisé (objects[5].p[0])', J(v.diffs?.slice(0, 2)));
const tam2 = JSON.parse(J(dA.scene)); tam2.instances.splice(3, 1);
v = verifyRoundTrip(worldA, dA.domain, tam2);
check(!v.ok, 'instance supprimée → écart');
const tam3 = JSON.parse(J(dA.scene)); [tam3.instances[0], tam3.instances[1]] = [tam3.instances[1], tam3.instances[0]];
v = verifyRoundTrip(worldA, dA.domain, tam3);
check(!v.ok && v.diffs.some((d) => d.path.includes('id')), 'ordre des objets modifié → écart');
const tam4 = JSON.parse(J(dA.domain)); tam4.classes.find((k) => k.id === 'Cube').representation.shape = 'cone';
v = verifyRoundTrip(worldA, tam4, dA.scene);
check(!v.ok && v.diffs.length > 0, 'classe modifiée → tous ses objets diffèrent');
const tam5 = JSON.parse(J(dA.domain)); tam5.classes[0].extends = 'Entite';
v = verifyRoundTrip(worldA, tam5, dA.scene);
check(!v.ok && v.stage === 'domaine' && v.errors.some((e) => e.msg.includes('cycle')), 'domaine invalide : arrêt à l\'étape « domaine » avec l\'erreur précise');
check(diffJson({ a: [1, 2] }, { a: [1, 3] })[0].path === 'a[1]', 'diffJson : chemin d\'un écart');

section('9. Fichiers d\'exemple versionnés (domains/)');
const wantM1 = `${pretty(dA.domain)}\n`, wantM0 = `${pretty(dA.scene)}\n`;
const fileM1 = readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8').replace(/\r\n/g, '\n');
const fileM0 = readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), 'utf8').replace(/\r\n/g, '\n');
check(fileM1 === wantM1 && fileM0 === wantM0, 'domains/monde-initial.* sont à jour avec le monde d\'origine du serveur (sinon : npm run derive:example)');
const vFile = verifyRoundTrip(worldA, JSON.parse(fileM1), JSON.parse(fileM0));
check(vFile.ok, 'les fichiers d\'exemple, relus depuis le disque, reconstruisent le monde d\'origine');

section('10. Outil en ligne de commande');
const tmp = mkdtempSync(path.join(tmpdir(), 'xr-derive-'));
const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'derive-domain.mjs'), ...a], { cwd: ROOT, encoding: 'utf8' });
try {
  const wf = path.join(tmp, 'world.json'); writeFileSync(wf, J(worldC));
  let c = run(wf, '--name', 'cli', '--out', tmp);
  check(c.status === 0 && /vérification : M1 \+ M0 reconstruisent/.test(c.stdout), 'dérivation d\'un fichier world.json : succès', c.stdout + c.stderr);
  c = run('--verify', path.join(tmp, 'cli.xrm.json'), path.join(tmp, 'cli.xrs.json'), wf);
  check(c.status === 0, '--verify avec le monde d\'origine : succès', c.stderr);
  c = run('--verify', path.join(tmp, 'cli.xrm.json'), path.join(tmp, 'cli.xrs.json'));
  check(c.status === 0 && /valides/.test(c.stdout), '--verify sans monde : validation seule');
  const bad = JSON.parse(readFileSync(path.join(tmp, 'cli.xrs.json'), 'utf8')); bad.instances[0].p[1] += 1;
  writeFileSync(path.join(tmp, 'bad.xrs.json'), J(bad));
  c = run('--verify', path.join(tmp, 'cli.xrm.json'), path.join(tmp, 'bad.xrs.json'), wf);
  check(c.status === 1 && /objects\[0\]\.p\[1\]/.test(c.stderr), '--verify d\'une scène modifiée : échec (code 1) avec le chemin de l\'écart', c.stderr);
  writeFileSync(path.join(tmp, 'garbage.xrm.json'), '{"format":"xr-vem-domain","version":1,"id":"g","classes":[{"id":"A","extends":"A"}]}');
  c = run('--verify', path.join(tmp, 'garbage.xrm.json'), path.join(tmp, 'cli.xrs.json'));
  check(c.status === 1 && /cycle/.test(c.stderr), '--verify d\'un domaine invalide : message précis', c.stderr);
  c = run('--default', '--name', '1mauvais', '--dry');
  check(c.status === 2, 'nom invalide refusé');
  c = run(path.join(tmp, 'absent.json'));
  check(c.status === 2, 'fichier absent : code 2');
  c = run('--default', '--dry');
  check(c.status === 0 && !/Écrit/.test(c.stdout), '--dry : n\'écrit rien');
} finally { rmSync(tmp, { recursive: true, force: true }); }

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
