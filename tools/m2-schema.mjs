#!/usr/bin/env node
// Lot G — le M2 (métamodèle XR-VEM) exporté en JSON Schema (draft 2020-12), DÉRIVÉ du métamodèle : clés permises (M2_KEYS), vocabulaires fermés
// (PROPERTY_TYPES, EVENT_KINDS, ACTION_KINDS, classes et capacités d’appareil…), bornes (M_LIMITS, M2_BOUNDS, LIMITS, tables de réglages) et motifs
// (ID, INSTANCE_ID, MODEL_ID, ARG_NAME, CARDINALITY) sont LUS dans public/js/metamodel.js, shared.js et system.js, jamais recopiés. Ce qui n’y est pas
// exporté (bornes des matériaux et des animations, que shared.js RAMÈNE dans l’intervalle au lieu de refuser) est écrit ici et vérifié par
// test/m2-schema.test.mjs contre les fonctions d’assainissement elles-mêmes.
//
//   npm run m2-schema                      → les deux schémas (domaine et scène) sur la sortie standard, dans un seul objet JSON
//   npm run m2-schema -- --out <dossier>   → xr-vem-domain.schema.json et xr-vem-scene.schema.json écrits dans le dossier
//
// Le schéma sert de DOCUMENTATION (la consigne de tools/llm-prompt.mjs en est tirée) et de CONTRÔLE DE FORME (tools/llm-check.mjs). Il ne remplace pas le
// validateur : les expressions (syntaxe, références), les références croisées (rôle, classe, machine, étape, générateur…), l’héritage et les règles qui
// dépendent d’un autre champ (valeur par défaut selon le type, énuméré d’au moins deux valeurs, machine active…) ne sont vérifiées que par validateDomain /
// validateScene. Les champs concernés portent l’annotation « x-xrvem » (expression, ref:…, voir docs/18-generation-assistee.md § 2).
//
// Écart VOULU : le schéma est un peu plus STRICT que le validateur. Clé inconnue partout refusée (le validateur l’ignore avec un avertissement, ou ne dit
// rien pour les concepts de M2_STRICT_ONLY) ; pas de code GLSL (shader.code, préréglage « custom ») ; valeurs de matériaux et d’animations hors bornes
// refusées (shared.js les ramène dans l’intervalle en silence). Tout document accepté par le schéma ET par le validateur se charge à l’identique.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORMAT_DOMAIN, FORMAT_SCENE, VERSION, PROPERTY_TYPES, RELATION_KINDS, EVENT_KINDS, ACTION_KINDS, ACTOR_KINDS, PROCEDURE_MODES, AGENT_MODES,
  AGENT_LOCOMOTIONS, GENERATOR_KINDS, REPRESENTATION_KINDS, PROPERTY_DISPLAYS, LEGACY_PATHS, M_LIMITS, M2_KEYS, M2_BOUNDS, ID, INSTANCE_ID, ARG_NAME,
  CARDINALITY, INTERACTION_SETTINGS, REPRESENTATION_SETTINGS, DEVICE_KINDS, DEVICE_CAPS, CONTROLLED_ACTIONS, IMPLEMENTED_ACTIONS,
} from '../public/js/metamodel.js';
import {
  SHAPES, CATEGORIES, MODEL_ID, LIMITS, MATERIAL_TYPES, SHADER_PRESETS, SELECTION_MODES, MIX_MODE_KEYS, defaultMaterial, defaultShader, defaultAnim, defaultSettings,
} from '../public/js/shared.js';

export const SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema';
export const SCHEMA_FILES = Object.freeze({ domain: 'xr-vem-domain.schema.json', scene: 'xr-vem-scene.schema.json' });

/** Bornes des matériaux, du shader et des animations : celles des fonctions sanitizeMaterial / sanitizeShader / sanitizeAnim (shared.js), vérifiées par le test. */
export const MATERIAL_BOUNDS = Object.freeze({ emissiveIntensity: [0, 5], metalness: [0, 1], roughness: [0, 1], clearcoat: [0, 1], opacity: [0.05, 1] });
export const SHADER_BOUNDS = Object.freeze({ speed: [0, 10], scale: [0.05, 30], intensity: [0, 5] });
export const ANIM_BOUNDS = Object.freeze({
  spin: { speed: [-720, 720] }, bob: { amp: [0, 3], freq: [0, 5] }, orbit: { radius: [0, 10], speed: [-720, 720] }, pulse: { amp: [0, 0.9], freq: [0, 5] },
});
export const ANIM_CLIP_MAX = 60;
export const PANEL_H = Object.freeze([0.3, 2.5]);
/** Préréglages de shader permis dans un document généré : tous sauf « custom » (code GLSL). */
export const SAFE_SHADER_PRESETS = Object.freeze(Object.keys(SHADER_PRESETS).filter((p) => p !== 'custom'));

/* ----------------------------------------------------------------------------------------- briques */
const PLAIN_TEXT = '^[^\\u0000-\\u001f\\u007f<>]*$';           // texte affichable : ni caractère de contrôle, ni « < > » (readText)
const EXPR_TEXT = '^[^\\u0000-\\u001f\\u007f]*$';               // expression : « < > » permis (comparaisons)
const COLOR = '^#[0-9a-fA-F]{6}$';
const text = (max, extra = {}) => ({ type: 'string', maxLength: max, pattern: PLAIN_TEXT, ...extra });
const id = (extra = {}) => ({ type: 'string', pattern: ID.source, ...extra });
const idOrNull = (extra = {}) => ({ type: ['string', 'null'], pattern: ID.source, ...extra });
const ref = (what) => ({ 'x-xrvem': `ref:${what}` });
const idList = (max, extra = {}) => ({ type: 'array', maxItems: max, items: id(extra) });
const enumOf = (list, extra = {}) => ({ enum: [...list], ...extra });
const enumList = (list, max = list.length + 2) => ({ type: 'array', maxItems: max, items: enumOf(list) });
const num = ([lo, hi], extra = {}) => ({ type: 'number', minimum: lo, maximum: hi, ...extra });
const seed = () => ({ type: 'integer', minimum: 0, exclusiveMaximum: M2_BOUNDS.seedMax });
const expr = (extra = {}) => ({ type: 'string', maxLength: M_LIMITS.expr, pattern: EXPR_TEXT, 'x-xrvem': 'expression', ...extra });
const exprList = (description) => ({ type: 'array', maxItems: M_LIMITS.constraints, items: expr(), description });
const listOf = (max, defName) => ({ type: 'array', maxItems: max, items: { $ref: `#/$defs/${defName}` } });
const vec = (n, extra = {}) => ({ type: 'array', minItems: n, maxItems: n, items: { type: 'number' }, ...extra });

/** Un objet aux clés EXACTEMENT celles de M2_KEYS[concept] : une clé du métamodèle sans définition ici, ou l’inverse, est une erreur de construction. */
function object(concept, props, { required = [], description } = {}) {
  const keys = M2_KEYS[concept];
  if (!keys) throw new Error(`concept inconnu de M2_KEYS : ${concept}`);
  const missing = keys.filter((k) => !Object.hasOwn(props, k));
  const extra = Object.keys(props).filter((k) => !keys.includes(k));
  if (missing.length || extra.length) throw new Error(`schéma « ${concept} » incohérent avec M2_KEYS : manquent ${missing.join(', ') || '—'} ; en trop ${extra.join(', ') || '—'}`);
  return { type: 'object', ...(description ? { description } : {}), properties: props, ...(required.length ? { required } : {}), additionalProperties: false };
}

/** Un bloc de réglages par appareil (interaction du lot C, représentation du lot E) : DÉRIVÉ de la table de réglages (type, bornes, valeurs). */
function settingsFrom(table) {
  const props = {};
  for (const [k, spec] of Object.entries(table)) {
    if (spec.type === 'bool') props[k] = { type: 'boolean', description: spec.doc };
    else if (spec.type === 'enum') props[k] = { enum: [...spec.values], description: spec.doc };
    else props[k] = { type: 'number', minimum: spec.min, maximum: spec.max, description: spec.doc };
  }
  return { type: 'object', properties: props, additionalProperties: false };
}
function byDevice(settingsDef, description) {
  return object('byDevice', {
    byDevice: {
      type: 'object', maxProperties: DEVICE_KINDS.length + M_LIMITS.devices,
      propertyNames: { type: 'string', pattern: ID.source },
      additionalProperties: { $ref: `#/$defs/${settingsDef}` },
      'x-xrvem': `ref:classe d’appareil (${DEVICE_KINDS.join(', ')}) ou identifiant de devices[]`,
    },
  }, { description });
}

/* ----------------------------------------------------------------------------------------- $defs communs */
function commonDefs() {
  const mat = defaultMaterial();
  const materialProps = {};
  for (const k of Object.keys(mat)) {
    if (k === 'type') materialProps.type = enumOf(MATERIAL_TYPES.map((t) => t[0]));
    else if (k === 'color' || k === 'emissive') materialProps[k] = { type: 'string', pattern: COLOR };
    else if (MATERIAL_BOUNDS[k]) materialProps[k] = num(MATERIAL_BOUNDS[k]);
    else if (k === 'wireframe' || k === 'flat') materialProps[k] = { type: 'boolean' };
    else if (k === 'side') materialProps.side = enumOf(['front', 'double']);
    else if (k === 'shader') materialProps.shader = { $ref: '#/$defs/shader' };
    else throw new Error(`clé de matériau non décrite par le schéma : ${k}`);
  }
  const shaderProps = {};
  for (const k of Object.keys(defaultShader())) {
    if (k === 'code') continue;   // PAS de code GLSL dans un document généré (écart voulu, voir l’en-tête)
    if (k === 'preset') shaderProps.preset = enumOf(SAFE_SHADER_PRESETS);
    else if (k === 'colorA' || k === 'colorB') shaderProps[k] = { type: 'string', pattern: COLOR };
    else if (SHADER_BOUNDS[k]) shaderProps[k] = num(SHADER_BOUNDS[k]);
    else throw new Error(`clé de shader non décrite par le schéma : ${k}`);
  }
  const anim = defaultAnim();
  const animProps = {};
  for (const k of Object.keys(anim)) {
    if (k === 'clip') animProps.clip = text(ANIM_CLIP_MAX, { description: 'nom d’un clip d’animation du modèle .glb' });
    else if (k === 'phase') animProps.phase = num([0, Math.PI * 2]);
    else if (ANIM_BOUNDS[k]) {
      const p = { on: { type: 'boolean' } };
      for (const [f, b] of Object.entries(ANIM_BOUNDS[k])) p[f] = num(b);
      if (k === 'spin') p.axis = enumOf(['x', 'y', 'z']);
      const known = Object.keys(anim[k]);
      if (known.some((f) => !p[f]) || Object.keys(p).some((f) => !known.includes(f))) throw new Error(`animation « ${k} » incohérente avec defaultAnim()`);
      animProps[k] = { type: 'object', properties: p, additionalProperties: false };
    } else throw new Error(`clé d’animation non décrite par le schéma : ${k}`);
  }
  return {
    representation: object('representation', {
      kind: enumOf(REPRESENTATION_KINDS), shape: enumOf(SHAPES), model: { type: ['string', 'null'], pattern: MODEL_ID.source, description: 'modèle importé (m-xxxxxxxx) ou null' },
      category: enumOf(CATEGORIES), s: num(LIMITS.scale, { description: 'échelle : la plus grande dimension mesure 2·s mètres' }),
      material: { $ref: '#/$defs/material' }, anim: { $ref: '#/$defs/anim' },
    }, { description: 'représentation PARTIELLE : seuls les champs déclarés comptent (héritage et instance complètent le reste)' }),
    material: { type: 'object', properties: materialProps, additionalProperties: false, description: 'matériau (shared.js ramène toute valeur dans ses bornes ; le schéma les exige)' },
    shader: { type: 'object', properties: shaderProps, additionalProperties: false, description: 'paramètres d’un shader prédéfini (pas de code GLSL)' },
    anim: { type: 'object', properties: animProps, additionalProperties: false },
    interaction: object('interaction', Object.fromEntries(M2_KEYS.interaction.map((k) => [k, { type: 'boolean' }]))),
  };
}

/* ----------------------------------------------------------------------------------------- domaine (M1) */
export function buildDomainSchema() {
  const action = {
    type: 'object', required: ['kind'],
    properties: { kind: enumOf(ACTION_KINDS, { description: `actions exécutables par une machine active : ${IMPLEMENTED_ACTIONS.join(', ')}` }) },
    propertyNames: { pattern: ARG_NAME.source },
    additionalProperties: { type: ['string', 'number', 'boolean', 'null'], maxLength: M_LIMITS.text, 'x-xrvem': 'argument (littéral, expression ou gabarit {{…}} selon l’action)' },
    description: 'action : « kind » + arguments simples ; « opaque » nomme une action enregistrée (server/actions.js), jamais du code',
  };
  return {
    $schema: SCHEMA_DIALECT,
    $id: 'urn:xr-multi:schema:xr-vem-domain:1',
    title: 'Domaine XR-VEM (M1)',
    description: 'Domaine d’environnement virtuel (classes, machines, organisation, agents, générateurs, appareils). DÉRIVÉ de public/js/metamodel.js par tools/m2-schema.mjs. Contrôle de forme seulement : validateDomain reste l’autorité (expressions, références croisées, héritage).',
    ...object('domain', {
      format: { const: FORMAT_DOMAIN }, version: { const: VERSION }, id: id(), name: text(M2_BOUNDS.name), description: text(M2_BOUNDS.domainDescription),
      imports: idList(M_LIMITS.imports, { description: 'non résolus (réservé)' }),
      classes: listOf(M_LIMITS.classes, 'class'), machines: listOf(M_LIMITS.machines, 'machine'), organisation: { $ref: '#/$defs/organisation' },
      agents: listOf(M_LIMITS.agents, 'agent'), generators: listOf(M_LIMITS.generators, 'generator'), devices: listOf(M_LIMITS.devices, 'device'),
      interaction: { $ref: '#/$defs/interactionByDevice' }, representation: { $ref: '#/$defs/representationByDevice' },
    }, { required: ['format', 'version', 'id'] }),
    $defs: {
      ...commonDefs(),
      class: object('class', {
        id: id(), name: text(M2_BOUNDS.name), extends: idOrNull(ref('classe')), abstract: { type: 'boolean' }, stereotypes: idList(M_LIMITS.stereotypes),
        properties: listOf(M_LIMITS.properties, 'property'), relations: listOf(M_LIMITS.relations, 'relation'),
        representation: { $ref: '#/$defs/representation' }, interaction: { $ref: '#/$defs/interaction' }, machine: idOrNull(ref('machine')),
        constraints: exprList('invariants (self = l’instance)'),
        enforceConstraints: { type: 'boolean', description: 'lot M1 : le moteur IMPOSE les contraintes déclarées par cette classe (refus de tout changement qui en violerait une) ; absent = observées seulement' },
        description: text(M_LIMITS.text),
      }, { required: ['id'] }),
      property: object('property', {
        name: id(), type: enumOf(PROPERTY_TYPES),
        default: { type: ['boolean', 'number', 'string', 'null'], 'x-xrvem': 'valeur conforme au type, à l’intervalle et aux valeurs, vérifiée par le validateur' },
        range: vec(2, { description: '[min, max], int et float seulement, min ≤ max' }), values: idList(M_LIMITS.enumValues, { description: 'enum : au moins 2 valeurs' }),
        valueLabels: { type: 'object', propertyNames: { pattern: ID.source }, additionalProperties: text(M2_BOUNDS.valueLabel), 'x-xrvem': 'ref:valeur de « values »' },
        unit: text(M2_BOUNDS.unit), label: text(M2_BOUNDS.label), display: enumOf(PROPERTY_DISPLAYS), observable: { type: 'boolean' },
        writableBy: idList(M_LIMITS.listed, ref('rôle de organisation.roles')), editableOn: enumList(DEVICE_CAPS),
        topological: object('topological', { axis: text(M2_BOUNDS.axis) }), legacyPath: enumOf(LEGACY_PATHS),
      }, { required: ['name', 'type'] }),
      relation: object('relation', {
        kind: enumOf(RELATION_KINDS), target: id(ref('classe')), cardinality: { type: 'string', pattern: CARDINALITY.source }, role: id(),
      }, { required: ['kind', 'target'] }),
      machine: object('machine', {
        id: id(), initial: id(ref('état de states')), states: listOf(M_LIMITS.states, 'state'), transitions: listOf(M_LIMITS.transitions, 'transition'),
        status: enumOf(['declared', 'active'], { description: `active : exécutée, actions permises ${IMPLEMENTED_ACTIONS.join(', ')}` }), description: text(M_LIMITS.text),
      }, { required: ['id', 'initial'] }),
      state: object('state', { name: id(), onEnter: listOf(M_LIMITS.actions, 'action'), onExit: listOf(M_LIMITS.actions, 'action') }, { required: ['name'] }),
      transition: object('transition', {
        from: id(ref('état')), to: id(ref('état')), on: enumOf(EVENT_KINDS), guard: expr(), effect: listOf(M_LIMITS.actions, 'action'),
      }, { required: ['from', 'to', 'on'] }),
      action,
      organisation: object('organisation', { roles: listOf(M_LIMITS.roles, 'role'), procedures: listOf(M_LIMITS.procedures, 'procedure') }),
      role: object('role', {
        id: id(), actorKind: enumOf([...ACTOR_KINDS, 'any']),
        allowedActions: { type: 'array', maxItems: M_LIMITS.listed, items: text(M2_BOUNDS.actionName), 'x-xrvem': `vocabulaire : ${CONTROLLED_ACTIONS.join(', ')} (un autre nom est seulement averti)` },
        description: text(M_LIMITS.text), deviceKinds: enumList(DEVICE_KINDS),
      }, { required: ['id'] }),
      procedure: object('procedure', {
        id: id(), description: text(M_LIMITS.text), mode: enumOf(PROCEDURE_MODES), autoStart: { type: 'boolean' },
        timeLimitSec: { type: ['number', 'null'], minimum: M2_BOUNDS.timeLimitSec[0], maximum: M2_BOUNDS.timeLimitSec[1] }, entry: idOrNull(ref('étape')),
        preconditions: exprList(), postconditions: exprList(), steps: listOf(M_LIMITS.steps, 'step'), deviceKinds: enumList(DEVICE_KINDS), requiresCaps: enumList(DEVICE_CAPS),
        enforceSteps: { type: 'boolean', description: 'lot M2 : procédure IMPOSÉE ; pendant une exécution, une sélection, une désélection ou un réglage d’un participant que n’attend aucune étape active est refusé (absent ou false : observée seulement)' },
      }, { required: ['id'] }),
      step: object('step', {
        id: id(), role: id(ref('rôle')),
        action: text(M2_BOUNDS.actionName, { 'x-xrvem': 'événement observé : user.select, user.deselect, user.param, user.leave… ou setProperty:<propriété>' }),
        on: id(ref('classe')), description: text(M_LIMITS.text), pre: exprList(), preText: { type: 'array', maxItems: M_LIMITS.constraints, items: text(M2_BOUNDS.preText) },
        post: exprList(), next: idList(M_LIMITS.listed, ref('étape')), deviceKinds: enumList(DEVICE_KINDS), requiresCaps: enumList(DEVICE_CAPS),
      }, { required: ['id', 'role', 'action'] }),
      device: object('device', {
        id: id(), kind: { enum: [...DEVICE_KINDS, null] }, extends: idOrNull(ref('classe d’appareil')), capabilities: enumList(DEVICE_CAPS),
        tags: idList(M_LIMITS.stereotypes), description: text(M_LIMITS.text),
      }, { required: ['id'] }),
      agent: object('agent', {
        id: id(), extends: idOrNull(ref('classe')), perception: object('perception', { radius: num(M2_BOUNDS.perceptionRadius), fov: num(M2_BOUNDS.perceptionFov) }),
        goals: exprList('buts (self = l’agent)'), behavior: idOrNull(ref('machine')), languages: { type: 'array', maxItems: M2_BOUNDS.languages, items: { const: 'fipa-acl' } },
        description: text(M_LIMITS.text), mode: enumOf(AGENT_MODES), speed: num(M2_BOUNDS.agentSpeed), locomotion: enumOf(AGENT_LOCOMOTIONS),
        simulates: { enum: [...DEVICE_KINDS, null] },
      }, { required: ['id'] }),
      generator: object('generator', {
        id: id(), kind: enumOf(GENERATOR_KINDS), params: { type: 'object', propertyNames: { pattern: ARG_NAME.source }, 'x-xrvem': 'paramètres propres au générateur, vérifiés par server/generators.js' },
        produces: id(ref('classe')), seed: seed(), description: text(M_LIMITS.text),
      }, { required: ['id', 'kind'] }),
      interactionSettings: settingsFrom(INTERACTION_SETTINGS),
      representationSettings: settingsFrom(REPRESENTATION_SETTINGS),
      interactionByDevice: byDevice('interactionSettings', 'réglages d’interaction par classe d’appareil (lot C)'),
      representationByDevice: byDevice('representationSettings', 'qualité du rendu par classe d’appareil (lot E)'),
    },
  };
}

/* ----------------------------------------------------------------------------------------- scène (M0) */
export function buildSceneSchema() {
  const st = defaultSettings();
  const settings = {
    type: 'object', additionalProperties: false, description: 'réglages de la scène (shared.js ramène toute valeur dans ses bornes ; le schéma les exige)',
    properties: {
      floorRadius: num(LIMITS.floorRadius), selectionMode: enumOf(Object.keys(SELECTION_MODES)), colorMix: enumOf(MIX_MODE_KEYS), conflictColor: { type: 'string', pattern: COLOR },
      panel: { type: 'object', additionalProperties: false, properties: { enabled: { type: 'boolean' }, x: num([-LIMITS.xz, LIMITS.xz]), z: num([-LIMITS.xz, LIMITS.xz]), h: num(PANEL_H) } },
    },
  };
  if (Object.keys(st).join() !== Object.keys(settings.properties).join() || Object.keys(st.panel).join() !== Object.keys(settings.properties.panel.properties).join()) throw new Error('réglages de scène incohérents avec defaultSettings()');
  const common = commonDefs();
  return {
    $schema: SCHEMA_DIALECT,
    $id: 'urn:xr-multi:schema:xr-vem-scene:1',
    title: 'Scène XR-VEM (M0)',
    description: 'Scène : instances d’un domaine, affectations de rôles, générateurs à exécuter, agents. DÉRIVÉ de public/js/metamodel.js par tools/m2-schema.mjs. Classes, rôles, générateurs et valeurs des propriétés sont vérifiés contre le domaine par validateScene seulement.',
    ...object('scene', {
      format: { const: FORMAT_SCENE }, version: { const: VERSION }, domain: id(ref('id du domaine')), name: text(M2_BOUNDS.name),
      meta: object('sceneMeta', { nextObj: { type: 'integer', minimum: 0, exclusiveMaximum: M2_BOUNDS.nextObjMax } }),
      settings,
      generate: { type: 'array', maxItems: M_LIMITS.generators, items: object('generate', { generator: id(ref('générateur du domaine')), seed: seed() }, { required: ['generator'] }) },
      instances: listOf(M_LIMITS.instances, 'instance'),
      assignments: { type: 'array', maxItems: M_LIMITS.assignments, items: object('assignment', { role: id(ref('rôle')), who: text(M2_BOUNDS.who, { description: 'any-player, any-agent, admin, monitor, ou un identifiant' }) }, { required: ['role', 'who'] }) },
      agents: listOf(M_LIMITS.agents, 'sceneAgent'), seed: seed(),
    }, { required: ['format', 'version', 'domain'] }),
    $defs: {
      representation: common.representation, material: common.material, shader: common.shader, anim: common.anim, interaction: common.interaction,
      instance: object('instance', {
        id: { type: 'string', pattern: INSTANCE_ID.source }, class: id(ref('classe concrète du domaine')), label: text(LIMITS.label), p: vec(3, { description: '[x, y, z] en mètres' }),
        r: vec(3, { description: 'rotation [x, y, z]' }), s: num(LIMITS.scale),
        values: { type: 'object', propertyNames: { pattern: ID.source }, additionalProperties: { type: ['boolean', 'number', 'string', 'null'] }, 'x-xrvem': 'ref:propriétés de la classe, valeurs vérifiées par le validateur' },
        overrides: object('overrides', { representation: { $ref: '#/$defs/representation' }, interaction: { $ref: '#/$defs/interaction' } }),
      }, { required: ['id', 'class'] }),
      sceneAgent: object('sceneAgent', {
        id: id(), class: id(ref('agent du domaine')), name: text(M2_BOUNDS.agentName), seed: seed(), role: idOrNull(ref('rôle')),
        at: { type: 'array', minItems: 2, maxItems: 2, items: num([-M2_BOUNDS.agentAt, M2_BOUNDS.agentAt]) }, autoStart: { type: 'boolean' },
      }, { required: ['id', 'class'] }),
    },
  };
}

export const buildSchemas = () => ({ domain: buildDomainSchema(), scene: buildSceneSchema() });

/* ----------------------------------------------------------------------------------------- ligne de commande */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--help')) { console.error('usage : npm run m2-schema [-- --out <dossier>]'); process.exit(2); }
  const i = args.indexOf('--out');
  const s = buildSchemas();
  if (i < 0) { process.stdout.write(`${JSON.stringify(s, null, 2)}\n`); process.exit(0); }
  const dir = args[i + 1];
  if (!dir || dir.startsWith('--')) { console.error('--out : dossier attendu'); process.exit(2); }
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, f] of Object.entries(SCHEMA_FILES)) {
    const p = path.join(dir, f);
    fs.writeFileSync(p, `${JSON.stringify(s[k], null, 2)}\n`);
    console.error(`✔ ${p} (${fs.statSync(p).size} octets)`);
  }
}
