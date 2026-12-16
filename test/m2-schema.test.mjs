// Test du LOT G, partie 1 : le M2 exporté en JSON Schema (tools/m2-schema.mjs). Sans réseau ni serveur.
//   1. le schéma est du draft 2020-12, n’emploie que les mots-clés que vérifie tools/json-schema-lite.mjs, et ses $ref se résolvent ;
//   2. il est DÉRIVÉ du métamodèle : clés de chaque concept = M2_KEYS, vocabulaires = constantes de metamodel.js / system.js / shared.js ;
//   3. TOUS les domaines et scènes versionnés (domains/, docs/guide/exemples/) sont acceptés par le schéma ET par validateDomain / validateScene ;
//   4. bornes : une table de sondes (à la borne / juste au-delà) où le schéma et le validateur rendent le MÊME verdict ;
//   5. écarts documentés : ce que seul le validateur refuse (expressions, références croisées, règles entre champs) et ce que seul le schéma refuse
//      (clé inconnue, code GLSL, valeur de matériau hors bornes) ;
//   6. les bornes écrites dans le schéma (matériau, shader, animation, réglages) sont celles des fonctions d’assainissement de shared.js ;
//   7. les listes M2_KEYS sont bien celles que le validateur applique (clé inconnue avertie) ; M2_STRICT_ONLY : rien n’est averti (comportement d’avant) ;
//   8. la ligne de commande écrit les deux schémas.
// Usage : node test/m2-schema.test.mjs  (ou npm run test:m2-schema)
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDomain, validateScene, M2_KEYS, M2_STRICT_ONLY, M2_BOUNDS, M_LIMITS, EVENT_KINDS, ACTION_KINDS, PROPERTY_TYPES, GENERATOR_KINDS, DEVICE_KINDS, DEVICE_CAPS,
  INTERACTION_SETTINGS, REPRESENTATION_SETTINGS,
} from '../public/js/metamodel.js';
import { sanitizeMaterial, sanitizeShader, sanitizeAnim, sanitizeSettings, LIMITS, SHAPES } from '../public/js/shared.js';
import { buildSchemas, SCHEMA_DIALECT, SCHEMA_FILES, MATERIAL_BOUNDS, SHADER_BOUNDS, ANIM_BOUNDS, ANIM_CLIP_MAX, PANEL_H } from '../tools/m2-schema.mjs';
import { validateSchema, assertSupported } from '../tools/json-schema-lite.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0, total = 0;
const check = (ok, label, extra = '') => { total++; console.log(`${ok ? '  ok ' : ' FAIL'}  ${label}${ok ? '' : `  → ${extra}`}`); if (!ok) failures++; };
const section = (t) => console.log(`\n${t}`);
const J = (v) => JSON.stringify(v);
const read = (f) => JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const S = buildSchemas();

section('1. Forme du schéma');
check(S.domain.$schema === SCHEMA_DIALECT && S.scene.$schema === SCHEMA_DIALECT && SCHEMA_DIALECT === 'https://json-schema.org/draft/2020-12/schema', 'les deux schémas déclarent le draft 2020-12');
let supported = true;
try { assertSupported(S.domain); assertSupported(S.scene); } catch (e) { supported = e.message; }
check(supported === true, 'seuls des mots-clés vérifiés par json-schema-lite sont employés', supported);
const refs = (s) => [...JSON.stringify(s).matchAll(/"\$ref":"#\/\$defs\/([A-Za-z]+)"/g)].map((m) => m[1]);
check(refs(S.domain).every((r) => S.domain.$defs[r]) && refs(S.scene).every((r) => S.scene.$defs[r]), `toutes les références $ref se résolvent (${refs(S.domain).length + refs(S.scene).length})`);
check(J(buildSchemas()) === J(S), 'la construction est déterministe (même schéma à chaque appel)');

section('2. Dérivé du métamodèle');
const defsByConcept = {
  domain: S.domain, class: S.domain.$defs.class, property: S.domain.$defs.property, topological: S.domain.$defs.property.properties.topological,
  relation: S.domain.$defs.relation, representation: S.domain.$defs.representation, interaction: S.domain.$defs.interaction, machine: S.domain.$defs.machine,
  state: S.domain.$defs.state, transition: S.domain.$defs.transition, organisation: S.domain.$defs.organisation, role: S.domain.$defs.role, procedure: S.domain.$defs.procedure,
  step: S.domain.$defs.step, device: S.domain.$defs.device, agent: S.domain.$defs.agent, perception: S.domain.$defs.agent.properties.perception, generator: S.domain.$defs.generator,
  byDevice: S.domain.$defs.interactionByDevice, scene: S.scene, sceneMeta: S.scene.properties.meta, generate: S.scene.properties.generate.items, instance: S.scene.$defs.instance,
  overrides: S.scene.$defs.instance.properties.overrides, assignment: S.scene.properties.assignments.items, sceneAgent: S.scene.$defs.sceneAgent,
};
check(J(Object.keys(defsByConcept).sort()) === J(Object.keys(M2_KEYS).sort()), `chaque concept de M2_KEYS a sa définition (${Object.keys(M2_KEYS).length})`);
for (const [c, def] of Object.entries(defsByConcept)) {
  check(def.additionalProperties === false && J(Object.keys(def.properties)) === J([...M2_KEYS[c]]), `« ${c} » : clés = M2_KEYS.${c}, aucune autre permise`, J(Object.keys(def.properties ?? {})));
}
check(J(S.domain.$defs.transition.properties.on.enum) === J(EVENT_KINDS) && J(S.domain.$defs.action.properties.kind.enum) === J(ACTION_KINDS), 'événements et actions = EVENT_KINDS, ACTION_KINDS');
check(J(S.domain.$defs.property.properties.type.enum) === J(PROPERTY_TYPES) && J(S.domain.$defs.generator.properties.kind.enum) === J(GENERATOR_KINDS), 'types de propriétés et générateurs = PROPERTY_TYPES, GENERATOR_KINDS');
check(J(S.domain.$defs.device.properties.capabilities.items.enum) === J(DEVICE_CAPS) && J(S.domain.$defs.role.properties.deviceKinds.items.enum) === J(DEVICE_KINDS), 'capacités et classes d’appareil = system.js');
check(J(S.domain.$defs.representation.properties.shape.enum) === J(SHAPES) && S.domain.$defs.class.properties.properties.maxItems === M_LIMITS.properties && S.domain.properties.classes.maxItems === M_LIMITS.classes, 'formes = SHAPES ; bornes de listes = M_LIMITS');
check(J(Object.keys(S.domain.$defs.interactionSettings.properties)) === J(Object.keys(INTERACTION_SETTINGS)) && J(Object.keys(S.domain.$defs.representationSettings.properties)) === J(Object.keys(REPRESENTATION_SETTINGS)), 'réglages par appareil = INTERACTION_SETTINGS, REPRESENTATION_SETTINGS');
const exprFields = [...JSON.stringify(S.domain).matchAll(/"x-xrvem":"expression"/g)].length;
check(exprFields >= 6, `les expressions sont marquées « x-xrvem: expression » (${exprFields} emplacements : gardes, contraintes, pre/post, buts…)`);

section('3. Les domaines et scènes versionnés passent le schéma ET le validateur');
const files = [...readdirSync(path.join(ROOT, 'domains')).map((f) => `domains/${f}`), ...readdirSync(path.join(ROOT, 'docs/guide/exemples')).map((f) => `docs/guide/exemples/${f}`)].filter((f) => f.endsWith('.xrm.json'));
check(files.length >= 8, `${files.length} domaines versionnés trouvés`);
for (const f of files) {
  const d = read(f), s = read(f.replace(/\.xrm\.json$/, '.xrs.json'));
  const vd = validateDomain(d), vs = validateScene(s, vd.domain), sd = validateSchema(S.domain, d), ss = validateSchema(S.scene, s);
  check(vd.ok && vs.ok && sd.ok && ss.ok, `${f} (+ scène) : schéma ✔ validateur ✔`, J([...sd.errors, ...ss.errors, ...vd.errors, ...vs.errors].slice(0, 3)));
}

section('4. Bornes : même verdict pour le schéma et le validateur');
const base = () => read('docs/guide/exemples/labo.xrm.json');
const baseScene = () => read('docs/guide/exemples/labo.xrs.json');
const both = (label, mutate, expectOk, { scene = false, noDomain = false } = {}) => {
  if (scene) {
    const d = noDomain ? null : validateDomain(base()).domain;
    const s = baseScene(); mutate(s);
    const v = validateScene(s, d).ok, sc = validateSchema(S.scene, s).ok;
    check(v === expectOk && sc === expectOk, `${label} : ${expectOk ? 'accepté' : 'refusé'} par les deux`, `validateur ${v}, schéma ${sc}`);
    return;
  }
  const d = base(); mutate(d);
  const v = validateDomain(d).ok, sc = validateSchema(S.domain, d).ok;
  check(v === expectOk && sc === expectOk, `${label} : ${expectOk ? 'accepté' : 'refusé'} par les deux`, `validateur ${v}, schéma ${sc}`);
};
const x = (n) => 'x'.repeat(n);
const prop0 = (d) => d.classes[0].properties[0];
const step1 = (d) => d.organisation.procedures[0].steps[1];
for (const [n, ok] of [[M2_BOUNDS.name, true], [M2_BOUNDS.name + 1, false]]) both(`nom du domaine de ${n} caractères`, (d) => { d.name = x(n); }, ok);
for (const [n, ok] of [[M2_BOUNDS.domainDescription, true], [M2_BOUNDS.domainDescription + 1, false]]) both(`description du domaine de ${n} caractères`, (d) => { d.description = x(n); }, ok);
for (const [n, ok] of [[M2_BOUNDS.unit, true], [M2_BOUNDS.unit + 1, false]]) both(`unité de ${n} caractères`, (d) => { prop0(d).unit = x(n); }, ok);
for (const [n, ok] of [[M2_BOUNDS.label, true], [M2_BOUNDS.label + 1, false]]) both(`libellé de propriété de ${n} caractères`, (d) => { prop0(d).label = x(n); }, ok);
for (const [n, ok] of [[M2_BOUNDS.preText, true], [M2_BOUNDS.preText + 1, false]]) both(`preText de ${n} caractères`, (d) => { step1(d).preText = [x(n)]; }, ok);
for (const [n, ok] of [[M2_BOUNDS.actionName, true], [M2_BOUNDS.actionName + 1, false]]) both(`action d’étape de ${n} caractères`, (d) => { step1(d).action = x(n); }, ok);
for (const [n, ok] of [[M_LIMITS.expr, true], [M_LIMITS.expr + 1, false]]) both(`expression de ${n} caractères`, (d) => { step1(d).pre = [`true${' '.repeat(n - 4)}`]; }, ok);
for (const [v, ok] of [[M2_BOUNDS.agentSpeed[1], true], [M2_BOUNDS.agentSpeed[1] + 0.01, false], [M2_BOUNDS.agentSpeed[0], true], [M2_BOUNDS.agentSpeed[0] - 0.01, false]]) both(`vitesse d’agent ${v}`, (d) => { d.agents = [{ id: 'A', speed: v }]; }, ok);
for (const [v, ok] of [[M2_BOUNDS.perceptionRadius[1], true], [M2_BOUNDS.perceptionRadius[1] + 0.1, false]]) both(`rayon de perception ${v}`, (d) => { d.agents = [{ id: 'A', perception: { radius: v } }]; }, ok);
for (const [v, ok] of [[M2_BOUNDS.perceptionFov[1], true], [M2_BOUNDS.perceptionFov[1] + 1, false]]) both(`champ de vision ${v}`, (d) => { d.agents = [{ id: 'A', perception: { fov: v } }]; }, ok);
for (const [v, ok] of [[M2_BOUNDS.timeLimitSec[1], true], [M2_BOUNDS.timeLimitSec[1] + 1, false]]) both(`timeLimitSec ${v}`, (d) => { d.organisation.procedures[0].timeLimitSec = v; }, ok);
for (const [v, ok] of [[M2_BOUNDS.seedMax - 1, true], [M2_BOUNDS.seedMax, false], [1.5, false]]) both(`graine de générateur ${v}`, (d) => { d.generators = [{ id: 'g', kind: 'grid', produces: 'Lentille', seed: v, params: { cols: 1, rows: 1 } }]; }, ok);
for (const [v, ok] of [['0..*', true], ['1', true], ['1..n', false]]) both(`cardinalité « ${v} »`, (d) => { d.classes[1].relations = [{ kind: 'relatedTo', target: 'Miroir', cardinality: v }]; }, ok);
both('type de propriété inconnu', (d) => { prop0(d).type = 'texte'; }, false);
both('identifiant avec espace', (d) => { d.classes[1].id = 'Ma lentille'; d.classes[1].extends = 'Entite'; }, false);
both('événement inconnu', (d) => { d.machines = [{ id: 'M', initial: 'A', states: [{ name: 'A' }], transitions: [{ from: 'A', to: 'A', on: 'click' }] }]; }, false);
both('action inconnue', (d) => { d.machines = [{ id: 'M', initial: 'A', states: [{ name: 'A', onEnter: [{ kind: 'exec' }] }] }]; }, false);
both(`${M_LIMITS.classes} classes`, (d) => { d.classes.push(...Array.from({ length: M_LIMITS.classes - d.classes.length }, (_, i) => ({ id: `C${i}` }))); }, true);
both(`${M_LIMITS.classes + 1} classes`, (d) => { d.classes.push(...Array.from({ length: M_LIMITS.classes + 1 - d.classes.length }, (_, i) => ({ id: `C${i}` }))); }, false);
for (const [v, ok] of [[3, true], [3.1, false]]) both(`interaction.byDevice tooltipScale ${v}`, (d) => { d.interaction = { byDevice: { smartphone: { tooltipScale: v } } }; }, ok);
for (const [v, ok] of [['light', true], ['lourd', false]]) both(`representation.byDevice materials « ${v} »`, (d) => { d.representation = { byDevice: { tablet: { materials: v } } }; }, ok);
both('classe d’appareil inconnue', (d) => { d.devices = [{ id: 'montre', kind: 'watch' }]; }, false);
both('capacité inconnue dans editableOn', (d) => { prop0(d).editableOn = ['pointer:laser']; }, false);
for (const [v, ok] of [[LIMITS.scale[1], true], [LIMITS.scale[1] + 1, false]]) both(`échelle de représentation ${v}`, (d) => { d.classes[1].representation.s = v; }, ok);
for (const [v, ok] of [['obj-7', true], ['o7', false]]) both(`identifiant d’instance « ${v} »`, (s) => { s.instances[0].id = v; }, ok, { scene: true });
for (const [v, ok] of [[M2_BOUNDS.agentAt, true], [M2_BOUNDS.agentAt + 1, false]]) both(`agent de scène placé à x = ${v}`, (s) => { s.agents = [{ id: 'a1', class: 'X', at: [v, 0] }]; }, ok, { scene: true, noDomain: true });
for (const [n, ok] of [[M2_BOUNDS.who, true], [M2_BOUNDS.who + 1, false]]) both(`affectation « who » de ${n} caractères`, (s) => { s.assignments[0].who = x(n); }, ok, { scene: true });
for (const [v, ok] of [[M2_BOUNDS.nextObjMax - 1, true], [M2_BOUNDS.nextObjMax, false]]) both(`meta.nextObj ${v}`, (s) => { s.meta = { nextObj: v }; }, ok, { scene: true });
for (const [v, ok] of [[LIMITS.scale[1], true], [LIMITS.scale[1] + 1, false]]) both(`échelle d’instance ${v}`, (s) => { s.instances[0].s = v; }, ok, { scene: true });

section('5. Écarts documentés (docs/18 § 2) : le schéma ne remplace pas le validateur');
const onlyValidator = (label, mutate, { scene = false } = {}) => {
  let v, sc;
  if (scene) { const d = validateDomain(base()).domain; const s = baseScene(); mutate(s); v = validateScene(s, d); sc = validateSchema(S.scene, s); }
  else { const d = base(); mutate(d); v = validateDomain(d); sc = validateSchema(S.domain, d); }
  check(!v.ok && sc.ok, `${label} : refusé par le validateur (« ${v.errors[0]?.msg.slice(0, 60)} »), forme acceptée par le schéma`, `validateur ${v.ok}, schéma ${sc.ok} ${J(sc.errors.slice(0, 2))}`);
};
onlyValidator('expression mal écrite « self.holder == actor »', (d) => { step1(d).pre = ['self.holder == actor']; });
onlyValidator('rôle inconnu dans writableBy', (d) => { prop0(d).writableBy = ['Fantome']; });
onlyValidator('intervalle [5, 1]', (d) => { d.classes[0].properties[1].range = [5, 1]; d.classes[0].properties[1].default = 3; });
onlyValidator('énuméré d’une seule valeur', (d) => { d.classes[0].properties.push({ name: 'etat', type: 'enum', values: ['seul'] }); });
onlyValidator('valeur par défaut « abc » pour un entier', (d) => { d.classes[0].properties.push({ name: 'n', type: 'int', default: 'abc' }); });
onlyValidator('cycle d’héritage', (d) => { d.classes[0].extends = 'Lentille'; });
onlyValidator('transition vers un état inconnu', (d) => { d.machines = [{ id: 'M', initial: 'A', states: [{ name: 'A' }], transitions: [{ from: 'A', to: 'B', on: 'user.select' }] }]; });
onlyValidator('étape « next » inconnue', (d) => { d.organisation.procedures[0].steps[0].next = ['Nulle'] ; });
onlyValidator('instance d’une classe abstraite', (s) => { s.instances[0].class = 'Entite'; }, { scene: true });
onlyValidator('valeur hors de l’intervalle', (s) => { s.instances[0].values.temperature = 99; }, { scene: true });
const onlySchema = (label, mutate, warnRe = null) => {
  const d = base(); mutate(d);
  const v = validateDomain(d), sc = validateSchema(S.domain, d);
  const warned = warnRe ? v.warnings.some((w) => warnRe.test(w.msg)) : v.warnings.length === 0;
  check(v.ok && warned && !sc.ok, `${label} : le validateur l’accepte${warnRe ? ' (avertissement)' : ''}, le schéma le refuse (« ${sc.errors[0]?.msg} »)`, `validateur ${v.ok} ${J(v.warnings.slice(0, 2))}, schéma ${sc.ok}`);
};
onlySchema('clé inconnue sur une classe', (d) => { d.classes[1].couleur = 'rouge'; }, /clé inconnue/);
onlySchema('clé inconnue sur un rôle (M2_STRICT_ONLY)', (d) => { d.organisation.roles[0].pouvoirs = ['tout']; });
onlySchema('code GLSL dans un shader', (d) => { d.classes[1].representation.material.shader = { preset: 'fresnel', code: 'vec4 shade(vec3 p, vec3 n, vec3 v, vec2 uv, float t) { return vec4(1.0); }' }; });
onlySchema('opacité 2 (shared.js la ramène à 1)', (d) => { d.classes[1].representation.material.opacity = 2; });

section('6. Bornes du schéma = bornes des fonctions d’assainissement (shared.js)');
const clampOk = (label, f, lo, hi) => check(f(hi) === hi && f(lo) === lo && f(hi + 1) === hi && f(lo - 1) === lo, `${label} : [${lo}, ${hi}]`, `${f(hi)} ${f(lo)} ${f(hi + 1)} ${f(lo - 1)}`);
for (const [k, [lo, hi]] of Object.entries(MATERIAL_BOUNDS)) clampOk(`matériau.${k}`, (v) => sanitizeMaterial({ [k]: v })[k], lo, hi);
for (const [k, [lo, hi]] of Object.entries(SHADER_BOUNDS)) clampOk(`shader.${k}`, (v) => sanitizeShader({ [k]: v })[k], lo, hi);
for (const [part, fields] of Object.entries(ANIM_BOUNDS)) for (const [k, [lo, hi]] of Object.entries(fields)) clampOk(`anim.${part}.${k}`, (v) => sanitizeAnim({ [part]: { [k]: v } })[part][k], lo, hi);
clampOk('anim.phase', (v) => sanitizeAnim({ phase: v }).phase, 0, Math.PI * 2);
check(sanitizeAnim({ clip: x(ANIM_CLIP_MAX + 5) }).clip.length === ANIM_CLIP_MAX, `anim.clip : ${ANIM_CLIP_MAX} caractères au plus`);
clampOk('réglages.panel.h', (v) => sanitizeSettings({ panel: { h: v } }).panel.h, PANEL_H[0], PANEL_H[1]);
clampOk('réglages.floorRadius', (v) => sanitizeSettings({ floorRadius: v }).floorRadius, LIMITS.floorRadius[0], LIMITS.floorRadius[1]);

section('7. M2_KEYS est la liste qu’applique le validateur');
const unknownWarned = (doc, scene = false) => { const r = scene ? validateScene(doc, validateDomain(base()).domain) : validateDomain(doc); return r.warnings.filter((w) => /clé inconnue/.test(w.msg)).map((w) => w.path); };
const placements = {
  domain: (d) => d, class: (d) => d.classes[1], property: (d) => prop0(d), relation: (d) => { d.classes[1].relations = [{ kind: 'relatedTo', target: 'Miroir' }]; return d.classes[1].relations[0]; },
  representation: (d) => d.classes[1].representation, interaction: (d) => { d.classes[1].interaction = {}; return d.classes[1].interaction; }, organisation: (d) => d.organisation,
  machine: (d) => { d.machines = [{ id: 'M', initial: 'A', states: [{ name: 'A' }] }]; return d.machines[0]; }, procedure: (d) => d.organisation.procedures[0], step: (d) => step1(d),
  device: (d) => { d.devices = [{ id: 'poste', kind: 'computer' }]; return d.devices[0]; }, agent: (d) => { d.agents = [{ id: 'A' }]; return d.agents[0]; },
  generator: (d) => { d.generators = [{ id: 'g', kind: 'grid', produces: 'Lentille', params: { cols: 1, rows: 1 } }]; return d.generators[0]; },
  byDevice: (d) => { d.interaction = {}; return d.interaction; },
};
for (const [c, place] of Object.entries(placements)) {
  const d = base(); place(d).zzz = 1;
  check(unknownWarned(d).some((p) => p.endsWith('zzz')), `${c} : une clé hors de M2_KEYS.${c} est avertie par le validateur`, J(unknownWarned(d)));
}
const scenePlacements = { scene: (s) => s, instance: (s) => s.instances[0], overrides: (s) => { s.instances[0].overrides = {}; return s.instances[0].overrides; }, sceneAgent: (s) => { s.agents = [{ id: 'a', class: 'X' }]; return s.agents[0]; } };
for (const [c, place] of Object.entries(scenePlacements)) { const s = baseScene(); place(s).zzz = 1; check(unknownWarned(s, true).some((p) => p.endsWith('zzz')), `${c} : une clé hors de M2_KEYS.${c} est avertie par le validateur`); }
const strict = { role: (d) => d.organisation.roles[0], state: (d) => { d.machines = [{ id: 'M', initial: 'A', states: [{ name: 'A' }] }]; return d.machines[0].states[0]; }, transition: (d) => { d.machines = [{ id: 'M', initial: 'A', states: [{ name: 'A' }], transitions: [{ from: 'A', to: 'A', on: 'user.select' }] }]; return d.machines[0].transitions[0]; }, perception: (d) => { d.agents = [{ id: 'A', perception: {} }]; return d.agents[0].perception; }, topological: (d) => { prop0(d).topological = { axis: 'x' }; return prop0(d).topological; } };
for (const [c, place] of Object.entries(strict)) {
  const d = base(); place(d).zzz = 1;
  check(M2_STRICT_ONLY.includes(c) && validateDomain(d).ok && unknownWarned(d).length === 0 && !validateSchema(S.domain, d).ok, `${c} (M2_STRICT_ONLY) : le validateur ne dit rien (comme avant), le schéma refuse la clé`);
}
check(J([...M2_STRICT_ONLY].sort()) === J(['assignment', 'generate', 'perception', 'role', 'sceneMeta', 'state', 'topological', 'transition']), 'M2_STRICT_ONLY : la liste documentée');

section('8. Ligne de commande');
const out = mkdtempSync(path.join(os.tmpdir(), 'xr-m2-schema-'));
try {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/m2-schema.mjs'), '--out', out], { encoding: 'utf8' });
  const ok = r.status === 0 && Object.values(SCHEMA_FILES).every((f) => existsSync(path.join(out, f)));
  check(ok, `npm run m2-schema -- --out <dossier> écrit ${Object.values(SCHEMA_FILES).join(' et ')}`, r.stderr);
  if (ok) check(J(JSON.parse(readFileSync(path.join(out, SCHEMA_FILES.domain), 'utf8'))) === J(S.domain) && J(JSON.parse(readFileSync(path.join(out, SCHEMA_FILES.scene), 'utf8'))) === J(S.scene), '… et ce sont les schémas construits');
  const r2 = spawnSync(process.execPath, [path.join(ROOT, 'tools/m2-schema.mjs')], { encoding: 'utf8' });
  check(r2.status === 0 && J(JSON.parse(r2.stdout)) === J(S), 'sans --out : les deux schémas sur la sortie standard');
} finally { rmSync(out, { recursive: true, force: true }); }

console.log(`\n${failures ? `${failures} ÉCHEC(S)` : 'Tout est OK'} (${total} vérifications)`);
process.exit(failures ? 1 : 0);
