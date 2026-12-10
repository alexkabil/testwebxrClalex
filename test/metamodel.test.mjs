// Test du métamodèle XR-VEM (phase 0) : validation précise, héritage, instanciation, rétro-modélisation avec boucle de vérification,
// documents hostiles, outil en ligne de commande. Aucun serveur : tout est pur. Usage : node test/metamodel.test.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDomain, validateScene, resolveClass, instantiate, buildWorld, checkValue, actorRef, isActorRef, merge, M_LIMITS, LEGACY_PATHS,
  legacyClass, getPropValue, setPropValue, coerceValue, stepOf, rolesForSession, effectiveRoles, canWriteProp,
} from '../public/js/metamodel.js';
import { sanitizeObject, defaultObject, classIdOf } from '../public/js/shared.js';
import { normalizeParams, parseNameParams, parseValueFor } from '../public/js/sceneparams.js';
import { World } from '../server/world.js';
import { Domain, DomainError, loadDomainDocs, loadDomainFiles, sceneFileFor } from '../server/domain.js';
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

/* ============================================================== PHASE 1 : le serveur lit le modèle */
section('11. Classe implicite « Legacy », valeurs de propriétés, rôles et acteurs');
const LC = legacyClass();
check(LC.id === 'Legacy' && LC.lenient && J(LC.properties.map((p) => p.name)) === J(['found', 'level', 'tag']) && LC.properties.every((p) => p.legacyPath && p.label), 'Legacy : les trois paramètres d’expérimentation d’avant, avec libellés');
const objV = { exp: { found: true, level: 3, tag: 'target' }, values: { temp: 12 } };
const pLevel = LC.properties[1], pTemp = { name: 'temp', type: 'float', default: 20, range: [-10, 40] };
check(getPropValue(objV, pLevel) === 3 && getPropValue(objV, pTemp) === 12 && getPropValue({}, pTemp) === 20, 'getPropValue : champ historique (exp.level) ou values.<nom>, sinon valeur par défaut');
const objW = {}; setPropValue(objW, pLevel, 4); setPropValue(objW, pTemp, 5);
check(J(objW) === J({ exp: { level: 4 }, values: { temp: 5 } }), 'setPropValue : même rangement');
check(coerceValue(pLevel, 99) === 5 && coerceValue(pLevel, -3) === 0 && coerceValue(pLevel, 2.6) === 3 && coerceValue(pLevel, 'x') === 0 && coerceValue(LC.properties[2], 'zzz') === 'none', 'coerceValue : borné, arrondi, sinon valeur par défaut');
check(stepOf(pLevel) === 1 && stepOf(pTemp) === 5 && stepOf({ type: 'float' }) === 0.1 && stepOf({ type: 'float', range: [0, 1] }) === 0.05, 'stepOf : pas des boutons − / +', J([stepOf(pTemp), stepOf({ type: 'float', range: [0, 1] })]));
check(!checkValue({ type: 'string' }, 'a<b').ok && !checkValue({ type: 'string' }, 'a\u0007').ok && checkValue({ type: 'string' }, 'S-001').ok, 'string : caractères de contrôle et « < > » refusés');
check(J(rolesForSession({ iface: 'player' })) === J(['Participant']) && J(rolesForSession({ iface: 'player', editor: true })) === J(['Participant', 'Editeur']) && J(rolesForSession({ iface: 'admin' })) === J(['Admin']) && J(rolesForSession({ iface: 'monitor' })) === J(['Moniteur']), 'rôles actuels (player / éditeur / admin / monitor) → rôles du modèle');
const roleDefs = [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }];
check(J(effectiveRoles({ kind: 'human', id: 'u1', roles: ['Participant', 'Editeur'] }, roleDefs)) === J(['Participant', 'Editeur']) && J(effectiveRoles({ kind: 'agent', id: 'bot', roles: ['Participant', 'Editeur'] }, roleDefs)) === J(['Participant']), 'un agent ne tient jamais un rôle réservé aux humains (actorKind)');
check(canWriteProp({ writableBy: ['Admin'] }, ['Admin']) && !canWriteProp({ writableBy: ['Admin'] }, ['Participant']) && !canWriteProp({ writableBy: [] }, ['Admin', 'Participant']), 'writableBy : intersection avec les rôles ; liste vide = personne');
r = validateDomain(dom({ classes: [{ id: 'A', properties: [{ name: 'e', type: 'enum', values: ['a', 'b'], valueLabels: { a: 'Aa', z: 'Zz' }, label: 'É', display: 'planète' }] }] }));
check(hasErr(r, 'classes[0].properties[0].valueLabels.z', 'pas une valeur') && hasErr(r, 'classes[0].properties[0].display'), 'libellés : valeur inconnue et présentation inconnue refusées');

section('12. Chargement du domaine par le serveur (server/domain.js)');
const okDom = loadDomainDocs(JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8')), JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), 'utf8')));
check(okDom.active && okDom.id === 'monde-initial' && okDom.instantiable().length === 7 && okDom.has('Cube') && okDom.has('Legacy') && !okDom.has('Absente'), 'monde-initial chargé : 7 classes instanciables, Legacy toujours présente');
check(okDom.pickClass('Interactable').reason === 'abstract-class' && okDom.pickClass('Absente').reason === 'unknown-class' && okDom.pickClass('Cube').ok, 'pickClass : abstraite et inconnue refusées');
const desc = okDom.describe();
check(desc.id === 'monde-initial' && desc.classes.Cube.properties.length === 3 && !('representation' in desc.classes.Cube) && desc.classes.Legacy.lenient && desc.classes.Cube.chain.join() === 'Entite,Interactable,Cube', 'description pour les clients : propriétés et interaction, jamais la représentation', J(Object.keys(desc.classes.Cube)));
check(!Domain.legacy().active && Domain.legacy().id === null && Domain.legacy().instantiable().length === 0 && Domain.legacy().classOf('Cube').id === 'Legacy', 'Domain.legacy() : aucune classe sauf Legacy');
const throwsDomain = (fn) => { try { fn(); return null; } catch (e) { return e instanceof DomainError ? e : (() => { throw e; })(); } };
const mdoc = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrm.json'), 'utf8')), sdoc = JSON.parse(readFileSync(path.join(ROOT, 'domains', 'monde-initial.xrs.json'), 'utf8'));
let bad = JSON.parse(J(mdoc)); bad.classes[0].properties[1].range = [5, 1];
let de = throwsDomain(() => loadDomainDocs(bad, sdoc, { model: 'm.xrm.json', scene: 'm.xrs.json' }));
check(de && de.errors[0].file === 'm.xrm.json' && de.errors[0].path === 'classes[0].properties[1].range' && /min supérieur à max/.test(de.message), 'modèle invalide : DomainError avec fichier, chemin JSON et cause', de?.message);
let badS = JSON.parse(J(sdoc)); badS.instances[2].class = 'Fantome'; badS.instances[3].values = { level: 12 };
de = throwsDomain(() => loadDomainDocs(mdoc, badS));
check(de && de.errors.some((e) => e.path === 'instances[2].class' && /inconnue/.test(e.msg)) && de.errors.some((e) => e.path === 'instances[3].values.level' && /intervalle/.test(e.msg)), 'scène invalide : classe inconnue et valeur hors intervalle, toutes les erreurs rapportées', de?.message);
bad = JSON.parse(J(mdoc)); bad.classes.push({ id: 'Legacy' });
de = throwsDomain(() => loadDomainDocs(bad, sdoc));
check(de && de.errors.some((e) => /classe implicite/.test(e.msg)), 'l’identifiant « Legacy » est réservé');
badS = JSON.parse(J(sdoc)); badS.domain = 'autre';
check(throwsDomain(() => loadDomainDocs(mdoc, badS))?.errors.some((e) => e.path === 'domain'), 'scène d’un autre domaine refusée');
check(sceneFileFor('a/b/monde.xrm.json') === 'a/b/monde.xrs.json' && sceneFileFor('x.json') === 'x.xrs.json' && sceneFileFor('x') === 'x.xrs.json', 'sceneFileFor : même nom de base');
const tmp1 = mkdtempSync(path.join(tmpdir(), 'xr-domain-'));
try {
  writeFileSync(path.join(tmp1, 'a.xrm.json'), J(mdoc)); writeFileSync(path.join(tmp1, 'a.xrs.json'), J(sdoc));
  check(loadDomainFiles(path.join(tmp1, 'a.xrm.json')).id === 'monde-initial', 'loadDomainFiles : modèle et scène du même nom de base');
  de = throwsDomain(() => loadDomainFiles(path.join(tmp1, 'absent.xrm.json')));
  check(de && /introuvable/.test(de.message), 'fichier absent : message clair', de?.message);
  writeFileSync(path.join(tmp1, 'b.xrm.json'), '{ pas du json'); de = throwsDomain(() => loadDomainFiles(path.join(tmp1, 'b.xrm.json')));
  check(de && /JSON invalide/.test(de.message), 'JSON invalide : message clair', de?.message);
  writeFileSync(path.join(tmp1, 'c.xrm.json'), J(mdoc)); de = throwsDomain(() => loadDomainFiles(path.join(tmp1, 'c.xrm.json')));
  check(de && /scène \(M0\) introuvable/.test(de.message), 'scène associée absente : arrêt');
} finally { rmSync(tmp1, { recursive: true, force: true }); }

section('13. Le monde piloté par le modèle (World + domaine)');
const same = (a, b) => J(sortKeys(a)) === J(sortKeys(b));
function sortKeys(v) { if (Array.isArray(v)) return v.map(sortKeys); if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])); return v; }
const noClass = (o) => { const { classId, ...rest } = o; return rest; };
const wLegacy = new World(), wDom = new World({ domain: okDom });
check(wDom.objects.size === 24 && [...wDom.objects.values()].every((o) => o.classId), 'avec le domaine : 24 objets, chacun de sa classe');
check(same([...wLegacy.objects.values()], [...wDom.objects.values()].map(noClass)) && same(wLegacy.settings, wDom.settings) && wLegacy.nextObj === wDom.nextObj, 'MONDE IDENTIQUE (champ à champ, hors classId) avec et sans domaine');
const jl = J(wLegacy.toJSON());
check(!/classId|"values"|"domain"/.test(jl) && wDom.toJSON().domain === 'monde-initial', 'sans domaine, world.json ne gagne aucun champ (ni classId, ni values, ni domain)');
const wl2 = new World(); wl2.loadJSON(JSON.parse(J(wDom.toJSON())));
check(same([...wl2.objects.values()], [...wLegacy.objects.values()]) && wl2.notes.length === 24, 'un world.json écrit avec un domaine se relit SANS domaine : objets de classe Legacy, rien de perdu');
const wOld = new World({ domain: okDom }); wOld.loadJSON(JSON.parse(J(wLegacy.toJSON())));
check([...wOld.objects.values()].every((o) => o.classId === undefined) && same([...wOld.objects.values()], [...wLegacy.objects.values()]), 'un ancien world.json (sans classId) se relit AVEC un domaine : objets de classe Legacy');
const wUnk = new World({ domain: okDom });
wUnk.loadJSON({ nextObj: 2, objects: [{ id: 'obj-0', classId: 'Fantome', p: [0, 1, 0] }, { id: 'obj-1', classId: 'Cube', exp: { level: 99, tag: 'zzz' } }] });
check(wUnk.objects.get('obj-0').classId === undefined && wUnk.notes.some((n) => /Fantome/.test(n)), 'classe inconnue → Legacy, avec une remarque');
check(wUnk.objects.get('obj-1').classId === 'Cube' && wUnk.objects.get('obj-1').exp.level === 5 && wUnk.objects.get('obj-1').exp.tag === 'none', 'valeurs stockées hors intervalle : ramenées dans la classe au chargement');

const holder = (w, id = 'obj-3') => { w.users.set('u1', { id: 'u1', name: 'A', hash: 'aaaaaaaaaaaa', hover: [], conn: null }); w.objects.get(id).sel = 'u1'; return w.actorOf('u1'); };
const wS = new World({ domain: okDom }); let act = holder(wS);
check(act.kind === 'human' && act.id === 'u1' && J(act.roles) === J(['Participant']), 'actorOf : ActorRef + rôles du joueur');
check(wS.setParam('u1', 'obj-3', 'level', 4).ok && wS.objects.get('obj-3').exp.level === 4, 'setParam : valeur valide acceptée (par identifiant de joueur)');
let sp = wS.setParam(act, 'obj-3', 'level', 9);
check(!sp.ok && sp.reason === 'invalid' && /intervalle/.test(sp.detail) && wS.objects.get('obj-3').exp.level === 4, 'PROPRIÉTÉ HORS INTERVALLE REFUSÉE (classe du domaine : plus de correction silencieuse)', J(sp));
check(wS.setParam(act, 'obj-3', 'level', 2.5).reason === 'invalid' && wS.setParam(act, 'obj-3', 'tag', 'zzz').reason === 'invalid' && wS.setParam(act, 'obj-3', 'found', 1).reason === 'invalid' && wS.setParam(act, 'obj-3', 'label', 'x').reason === 'invalid', 'décimal pour un entier, énuméré inconnu, 1 pour un booléen, champ étranger : refusés');
check(wS.setParam(act, 'obj-3', 'level', 4).reason === 'unchanged' && wS.setParam('u2', 'obj-3', 'level', 1).reason === 'not-owner' && wS.setParam(act, 'obj-99', 'level', 1).reason === 'unknown-object', 'inchangé, pas le propriétaire, objet inconnu');
const wLeg = new World(); holder(wLeg);
check(wLeg.setParam('u1', 'obj-3', 'level', 99).ok && wLeg.objects.get('obj-3').exp.level === 5 && wLeg.setParam('u1', 'obj-3', 'tag', 'zzz').reason === 'unchanged', 'classe Legacy : comportement d’avant (valeur bornée, énuméré inconnu ignoré)');

// domaine « labo » : propriétés propres, rôles, héritage, agents
const LABO = {
  format: 'xr-vem-domain', version: 1, id: 'labo', name: 'Laboratoire',
  organisation: { roles: [{ id: 'Participant', actorKind: 'any' }, { id: 'Editeur', actorKind: 'human' }, { id: 'Admin', actorKind: 'human' }, { id: 'Moniteur', actorKind: 'human' }] },
  classes: [
    { id: 'Mesurable', abstract: true, interaction: { selectable: true, blocksRay: true, morph: false }, properties: [
      { name: 'note', type: 'int', label: 'Note', range: [0, 10], default: 2, writableBy: ['Participant', 'Admin'] },
      { name: 'temperature', type: 'float', label: 'Température', unit: '°C', range: [-10, 40], default: 20, writableBy: ['Participant', 'Admin'] },
      { name: 'etat', type: 'enum', label: 'État', values: ['repos', 'actif', 'alerte'], valueLabels: { repos: 'Repos', actif: 'Actif', alerte: 'Alerte' }, default: 'repos', writableBy: ['Participant', 'Admin'] },
      { name: 'valide', type: 'bool', label: 'Validé', default: false, writableBy: ['Editeur', 'Admin'] },
      { name: 'serie', type: 'string', label: 'N° de série', default: 'S-000', writableBy: [] },
    ] },
    { id: 'Lentille', extends: 'Mesurable', representation: { shape: 'sphere', s: 0.25, material: { color: '#9fd8ff' } } },
    { id: 'Prisme', extends: 'Mesurable', representation: { shape: 'cone', s: 0.3 }, properties: [{ name: 'note', type: 'int', range: [0, 3], default: 1, writableBy: ['Participant', 'Admin'] }] },
    { id: 'Table', interaction: { selectable: false, blocksRay: true }, representation: { shape: 'box', s: 1.2, category: 'static' } },
  ],
};
const LABO_SCENE = { format: 'xr-vem-scene', version: 1, domain: 'labo', meta: { nextObj: 3 }, instances: [
  { id: 'obj-0', class: 'Lentille', label: 'Lentille A', p: [1, 1.2, -2], values: { note: 5, temperature: 25.5 } },
  { id: 'obj-1', class: 'Prisme', label: 'Prisme B', p: [-1, 1.2, -2] },
  { id: 'obj-2', class: 'Table', label: 'Table', p: [0, 0.6, 0] },
] };
const labo = loadDomainDocs(LABO, LABO_SCENE);
const wL = new World({ domain: labo });
const lo0 = wL.objects.get('obj-0'), lo1 = wL.objects.get('obj-1');
check(wL.objects.size === 3 && lo0.classId === 'Lentille' && lo0.shape === 'sphere' && lo0.s === 0.25 && lo0.morph === false && wL.objects.get('obj-2').selectable === false, 'domaine « labo » : instances construites depuis les classes (représentation, interaction)');
check(J(lo0.values) === J({ note: 5, temperature: 25.5, etat: 'repos', valide: false, serie: 'S-000' }) && lo1.values.note === 1, 'valeurs propres : celles de l’instance, sinon les défauts de la classe (note redéclarée par Prisme : défaut 1)', J(lo0.values));
let humanA = { kind: 'human', id: 'u1', roles: ['Participant'] };
wL.users.set('u1', { id: 'u1', hover: [] }); lo0.sel = 'u1'; lo1.sel = 'u1';
check(wL.setParam(humanA, 'obj-0', 'note', 7).ok && lo0.values.note === 7 && wL.setParam(humanA, 'obj-0', 'temperature', 30.5).ok && lo0.values.temperature === 30.5 && wL.setParam(humanA, 'obj-0', 'etat', 'actif').ok, 'propriétés sans champ historique : écrites dans values (entier, décimal, énuméré)');
check(wL.setParam(humanA, 'obj-0', 'note', 11).reason === 'invalid' && wL.setParam(humanA, 'obj-0', 'temperature', 99).reason === 'invalid' && wL.setParam(humanA, 'obj-1', 'note', 5).reason === 'invalid' && wL.setParam(humanA, 'obj-1', 'note', 3).ok, 'intervalles : celui de la classe, y compris redéclaré par une classe fille (Prisme : 0 à 3)');
check(wL.setParam(humanA, 'obj-0', 'valide', true).reason === 'forbidden' && wL.setParam(humanA, 'obj-0', 'serie', 'X').reason === 'forbidden', 'WRITABLEBY APPLIQUÉ : un Participant ne règle ni « valide » (Editeur / Admin) ni « serie » (personne)');
check(wL.setParam({ ...humanA, roles: ['Participant', 'Editeur'] }, 'obj-0', 'valide', true).ok, 'avec le rôle Editeur : « valide » accepté');
const agent = { kind: 'agent', id: 'bot-1', roles: ['Participant', 'Editeur'] };
wL.users.set('bot-1', { id: 'bot-1', hover: [] }); wL.objects.get('obj-0').sel = 'bot-1';
check(wL.setParam(agent, 'obj-0', 'note', 4).ok && wL.setParam(agent, 'obj-0', 'valide', false).reason === 'forbidden', 'ACTEUR AGENT : peut régler ce que Participant permet ; son rôle Editeur (réservé aux humains) ne compte pas');
check(wL.updateObject('obj-0', { values: { note: 9 } }).ok && lo0.values.note === 9 && wL.updateObject('obj-0', { values: { valide: true } }).ok, 'administrateur (rôle Admin) : écrit les propriétés qui le nomment');
let up = wL.updateObject('obj-0', { values: { note: 99 } });
check(!up.ok && up.reason === 'invalid' && lo0.values.note === 9, 'administrateur : valeur hors intervalle refusée, objet intact', J(up));
up = wL.updateObject('obj-0', { values: { serie: 'Z' } });
check(!up.ok && up.reason === 'forbidden' && wL.updateObject('obj-0', { values: { absente: 1 } }).reason === 'unknown-property' && wL.updateObject('obj-0', { exp: { found: true } }).reason === 'unknown-property', 'administrateur : propriété en lecture seule, inconnue, ou champ historique que la classe n’a pas : refusés');
check(wL.updateObject('obj-0', { label: 'Renommée', classId: 'Absente' }).reason === 'unknown-class' && wL.updateObject('obj-0', { classId: 'Mesurable' }).reason === 'abstract-class', 'changement de classe : inconnue ou abstraite refusées');
check(wL.updateObject('obj-0', { classId: 'Prisme' }).ok && lo0.classId === 'Prisme' && lo0.values.note === 3 && lo0.values.temperature === 30.5, 'changement de classe : les valeurs sont ramenées dans la nouvelle classe (note 9 → 3, le reste est gardé)', J(lo0.values));
check(wL.updateObject('obj-0', { classId: 'Legacy' }).ok && lo0.classId === undefined && lo0.values === undefined, 'retour à Legacy : classe et valeurs retirées');
let ad = wL.addObject({ classId: 'Lentille', p: [0, 1, 0] });
check(ad.ok && ad.obj.classId === 'Lentille' && ad.obj.shape === 'sphere' && ad.obj.s === 0.25 && ad.obj.values.note === 2 && ad.obj.label === 'Objet 4', 'addObject(classe) : valeurs de la classe, complétées par la demande');
check(wL.addObject({ classId: 'Mesurable' }).reason === 'abstract-class' && wL.addObject({ classId: 'Inconnue' }).reason === 'unknown-class' && new World().addObject({ classId: 'Cube' }).reason === 'unknown-class', 'addObject : classe abstraite ou inconnue refusée (sans domaine, toute classe est inconnue)');
ad = wL.addObject({ classId: 'Prisme', shape: 'torus', s: 1, values: { note: 3, etat: 'alerte', inconnue: 1 } });
check(ad.ok && ad.obj.shape === 'torus' && ad.obj.s === 1 && ad.obj.values.etat === 'alerte' && !('inconnue' in ad.obj.values), 'addObject : la demande l’emporte sur la classe ; propriété inconnue écartée');
const dup = wL.addObject(JSON.parse(J(ad.obj)));
check(dup.ok && dup.obj.classId === 'Prisme' && J(dup.obj.values) === J(ad.obj.values), 'dupliquer (addObject d’une copie) garde classe et valeurs');
const wLoad = new World({ domain: labo }); wLoad.loadJSON(JSON.parse(J(wL.toJSON())));
check(same(wLoad.toJSON().objects, wL.toJSON().objects) && wLoad.toJSON().domain === 'labo', 'sauvegarde puis relecture : monde identique (classes et valeurs comprises)');

section('14. Import 3D lié aux classes (clé « class= »)');
const pn = parseNameParams('Chaise__class=Siege__found=1__temp_max=30__Etat:Actif__selectable=0');
check(pn.name === 'Chaise' && pn.params.class === 'Siege' && pn.params.temp_max === '30', 'parseNameParams : « class=Siege » et clés avec chiffres ou « _ »', J(pn));
const nq = normalizeParams(pn.params);
check(nq.classId === 'Siege' && nq.exp.found === true && nq.selectable === false && nq.extra.temp_max === '30' && nq.extra.Etat === 'Actif', 'normalizeParams : classId, paramètres connus, et clés inconnues gardées dans « extra »', J(nq));
check(normalizeParams({ class: '../x' }).classId === undefined && normalizeParams({ Classe: 'A-1' }).classId === 'A-1' && !('classId' in normalizeParams({ found: 1 })), 'identifiant de classe invalide ignoré ; « classe » accepté');
check(!('extra' in normalizeParams({ found: 1, inconnu: { a: 1 } })) && Object.keys(normalizeParams(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i]))).extra).length === 40, '« extra » : valeurs simples seulement, 40 clés au plus');
const cp = labo.classOf('Lentille').properties;
const pr = (n) => cp.find((p) => p.name === n);
check(parseValueFor(pr('note'), '12') === 10 && parseValueFor(pr('note'), 'x') === undefined && parseValueFor(pr('temperature'), '21.5') === 21.5 && parseValueFor(pr('etat'), 'actif') === 'actif' && parseValueFor(pr('etat'), 'ALERTE') === 'alerte' && parseValueFor(pr('etat'), 'inconnu') === undefined && parseValueFor(pr('valide'), 'oui') === true, 'parseValueFor : texte → valeur typée de la propriété (bornée, énuméré par valeur ou libellé)');
check(parseValueFor({ type: 'enum', values: ['target'], valueLabels: { target: 'Cible' } }, 'cible') === 'target' && parseValueFor({ type: 'string' }, ' <b>x</b> ') === 'bx/b' && parseValueFor({ type: 'color' }, '#FFAA00') === '#ffaa00', 'libellé d’énuméré, texte nettoyé, couleur');

section('15. Objets : classId et values dans sanitizeObject');
const so = sanitizeObject({ classId: 'Cube', values: { a: 1, b: 'x<y', c: { d: 1 }, __proto__: { polluted: 1 }, 'mauvais nom': 1, n: NaN } });
check(so.classId === 'Cube' && J(so.values) === J({ a: 1, b: 'xy' }) && ({}).polluted === undefined, 'classId et values assainis (forme seulement : le serveur vérifie le sens)', J(so));
check(!('classId' in sanitizeObject({ classId: 'Legacy' })) && !('classId' in sanitizeObject({ classId: '../x' })) && !('values' in sanitizeObject({ values: {} })) && J(Object.keys(sanitizeObject({})).sort()) === J(Object.keys(defaultObject()).sort()), 'Legacy, identifiant invalide ou valeurs vides : aucun champ en plus (l’objet reste identique à celui d’avant)');
check(sanitizeObject({ values: { b: 2 } }, { ...defaultObject(), classId: 'Cube', values: { a: 1 } }).values.a === 1 && classIdOf({}) === 'Legacy' && classIdOf({ classId: 'Cube' }) === 'Cube', 'mise à jour partielle : les valeurs et la classe existantes sont gardées');

console.log(`\n${failures ? `${failures} échec(s) sur ${total} vérifications` : `Tout est OK (${total} vérifications)`}`);
process.exit(failures ? 1 : 0);
