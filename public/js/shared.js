// Schéma des objets, valeurs par défaut et VALIDATION — module sans dépendance, utilisé par :
//   - le serveur (autorité : tout ce qui vient du réseau passe par sanitizeObject)
//   - l'interface d'administration (libellés, bornes des curseurs, validation GLSL avant envoi)
//   - le client (valeurs par défaut)

export const SHAPES = ['box', 'sphere', 'icosa', 'cylinder', 'torus', 'cone', 'octa'];
export const CATEGORIES = ['static', 'animated'];
export const CATEGORY_LABELS = { static: 'Statique', animated: 'Animé' };

export const MATERIAL_TYPES = [
  ['standard', 'Standard (PBR)'],
  ['physical', 'Physique (vernis)'],
  ['phong', 'Phong (brillant)'],
  ['toon', 'Toon (cartoon)'],
  ['basic', 'Sans éclairage'],
  ['normal', 'Normales (débogage)'],
  ['shader', 'Shader'],
  ['original', 'Matériaux du modèle (.glb)'],
];

export const SHADER_PRESETS = {
  gradient: { label: 'Dégradé vertical', params: ['colorA', 'colorB', 'scale'] },
  fresnel: { label: 'Contour lumineux (fresnel)', params: ['colorA', 'colorB', 'intensity', 'scale'] },
  stripes: { label: 'Rayures animées', params: ['colorA', 'colorB', 'scale', 'speed'] },
  plasma: { label: 'Plasma', params: ['colorA', 'colorB', 'scale', 'speed', 'intensity'] },
  hologram: { label: 'Hologramme', params: ['colorA', 'colorB', 'intensity', 'speed', 'scale'] },
  custom: { label: 'GLSL personnalisé', params: ['colorA', 'colorB', 'scale', 'speed', 'intensity'] },
};

export const LIMITS = {
  label: 40,
  code: 4000,        // taille max du code GLSL personnalisé
  maxLoops: 3,       // boucles `for` autorisées dans le code personnalisé
  maxLoopCount: 32,  // itérations max par boucle
  xz: 300, yMin: -5, yMax: 100,   // position des objets (m)
  scale: [0.02, 200],            // échelle : un modèle mesure 2·s mètres dans sa plus grande dimension (jusqu'à 400 m)
  floorRadius: [6, 300],         // rayon de la zone navigable (m)
};

export const MODEL_ID = /^m-[a-f0-9]{8}$/;

/** Gabarit proposé dans l'éditeur GLSL : seul le corps de `shade` est à écrire. */
export const CUSTOM_TEMPLATE = `// Uniforms: uColorA, uColorB (vec3), uScale, uSpeed, uIntensity (float)
// pos: local position, normal / viewDir: view space, uv, time: seconds (synchronized)
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) {
  float rim = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.0);
  float wave = 0.5 + 0.5 * sin(pos.y * uScale * 4.0 + time * uSpeed * 2.0);
  vec3 col = mix(uColorA, uColorB, wave);
  return vec4(col + rim * uIntensity, 1.0);
}`;

/* ------------------------------------------------------------------ helpers */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const clampNum = (v, min, max, def) => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
export const hexColor = (v, def) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : def);
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
const vec3 = (v, def, min, max) => (Array.isArray(v) && v.length === 3
  ? v.map((x, i) => clampNum(x, min[i], max[i], def[i])) : [...def]);

/* ----------------------------------------------------------------- GLSL */
/**
 * Validation STATIQUE du code GLSL personnalisé (le serveur la refait : on ne croit pas l'interface).
 * But : empêcher qu'un shader fasse « geler » le GPU (boucle infinie) ou casse la compilation de tout le programme.
 * Règles : pas de `#` (directives), pas de `while` / `do`, pas de `gl_`, pas de déclarations globales d'interface,
 * boucles `for (int i = 0; i < N; i++)` uniquement, N ≤ 32, 3 boucles au plus ; une fonction `vec4 shade(...)` obligatoire.
 */
export function validateGlsl(code) {
  if (typeof code !== 'string') return { ok: false, error: 'le code doit être du texte' };
  if (code.length > LIMITS.code) return { ok: false, error: `code trop long (${code.length} > ${LIMITS.code} caractères)` };
  if (/[^\t\n\r\x20-\x7e]/.test(code)) return { ok: false, error: 'caractères non ASCII interdits (accents compris, même dans les commentaires)' };
  const bare = code.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');   // sans commentaires
  if (bare.includes('#')) return { ok: false, error: 'les directives « # » sont interdites' };
  if (/\bgl_/.test(bare)) return { ok: false, error: 'les variables « gl_… » sont interdites' };
  if (/\b(while|do)\b/.test(bare)) return { ok: false, error: '« while » et « do » sont interdits (risque de boucle infinie) ; utilisez for (int i = 0; i < 16; i++)' };
  if (/\b(uniform|varying|attribute|layout|precision)\b/.test(bare)) {
    return { ok: false, error: 'déclarations uniform / varying / attribute / layout / precision interdites' };
  }
  const forCount = (bare.match(/\bfor\b/g) || []).length;
  const goodLoops = [...bare.matchAll(/\bfor\s*\(\s*int\s+(\w+)\s*=\s*0\s*;\s*\1\s*<\s*(\d{1,3})\s*;\s*\1\s*\+\+\s*\)/g)];
  if (forCount !== goodLoops.length) return { ok: false, error: 'boucle non conforme : seule la forme for (int i = 0; i < N; i++) est acceptée' };
  if (forCount > LIMITS.maxLoops) return { ok: false, error: `${LIMITS.maxLoops} boucles au maximum` };
  if (goodLoops.some((m) => Number(m[2]) > LIMITS.maxLoopCount)) return { ok: false, error: `boucle de plus de ${LIMITS.maxLoopCount} itérations` };
  if (!/\bvec4\s+shade\s*\(\s*vec3\s+\w+\s*,\s*vec3\s+\w+\s*,\s*vec3\s+\w+\s*,\s*vec2\s+\w+\s*,\s*float\s+\w+\s*\)/.test(bare)) {
    return { ok: false, error: 'il faut définir : vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time)' };
  }
  const open = (bare.match(/{/g) || []).length, close = (bare.match(/}/g) || []).length;
  if (open !== close) return { ok: false, error: 'accolades { } non équilibrées' };
  return { ok: true };
}

/* ------------------------------------------------------------- matériaux */
export function defaultShader() {
  return { preset: 'fresnel', colorA: '#1b2a6b', colorB: '#4dd2ff', speed: 1, scale: 3, intensity: 1.2, code: CUSTOM_TEMPLATE };
}

export function defaultMaterial() {
  return {
    type: 'standard', color: '#e6e8ef', emissive: '#000000', emissiveIntensity: 1,
    metalness: 0.1, roughness: 0.45, clearcoat: 0, opacity: 1, wireframe: false, flat: false, side: 'front',
    shader: defaultShader(),
  };
}

export function sanitizeShader(input, base = defaultShader()) {
  const m = { ...base, ...(isObj(input) ? input : {}) };
  let code = typeof m.code === 'string' ? m.code : base.code;
  if (!validateGlsl(code).ok) code = base.code;   // jamais de code invalide en circulation
  return {
    preset: oneOf(m.preset, Object.keys(SHADER_PRESETS), base.preset),
    colorA: hexColor(m.colorA, base.colorA), colorB: hexColor(m.colorB, base.colorB),
    speed: clampNum(m.speed, 0, 10, base.speed), scale: clampNum(m.scale, 0.05, 30, base.scale),
    intensity: clampNum(m.intensity, 0, 5, base.intensity), code,
  };
}

export function sanitizeMaterial(input, base = defaultMaterial()) {
  const m = { ...base, ...(isObj(input) ? input : {}) };
  return {
    type: oneOf(m.type, MATERIAL_TYPES.map((t) => t[0]), base.type),
    color: hexColor(m.color, base.color), emissive: hexColor(m.emissive, base.emissive),
    emissiveIntensity: clampNum(m.emissiveIntensity, 0, 5, base.emissiveIntensity),
    metalness: clampNum(m.metalness, 0, 1, base.metalness), roughness: clampNum(m.roughness, 0, 1, base.roughness),
    clearcoat: clampNum(m.clearcoat, 0, 1, base.clearcoat), opacity: clampNum(m.opacity, 0.05, 1, base.opacity),
    wireframe: !!m.wireframe, flat: !!m.flat, side: m.side === 'double' ? 'double' : 'front',
    shader: sanitizeShader(isObj(input) ? input.shader : undefined, base.shader),
  };
}

/* ------------------------------------------------------------- animation */
export function defaultAnim() {
  return {
    spin: { on: false, axis: 'y', speed: 30 },        // °/s
    bob: { on: false, amp: 0.1, freq: 0.4 },          // m, Hz
    orbit: { on: false, radius: 0.5, speed: 40 },     // m, °/s
    pulse: { on: false, amp: 0.1, freq: 0.5 },        // fraction de l'échelle, Hz
    clip: '',                                          // nom d'un clip d'animation du modèle .glb ('' = aucun)
    phase: 0,                                          // décalage (rad) : évite que tous les objets bougent en même temps
  };
}

export function sanitizeAnim(input, base = defaultAnim()) {
  const i = isObj(input) ? input : {};
  const part = (k, fields) => {
    const src = { ...base[k], ...(isObj(i[k]) ? i[k] : {}) };
    const out = { on: !!src.on };
    for (const [name, [min, max]] of Object.entries(fields)) out[name] = clampNum(src[name], min, max, base[k][name]);
    return out;
  };
  return {
    spin: { ...part('spin', { speed: [-720, 720] }), axis: oneOf((i.spin ?? {}).axis ?? base.spin.axis, ['x', 'y', 'z'], 'y') },
    bob: part('bob', { amp: [0, 3], freq: [0, 5] }),
    orbit: part('orbit', { radius: [0, 10], speed: [-720, 720] }),
    pulse: part('pulse', { amp: [0, 0.9], freq: [0, 5] }),
    clip: str(i.clip ?? base.clip, 60),
    phase: clampNum(i.phase ?? base.phase, 0, Math.PI * 2, base.phase),
    // lot M3 (playClip once) : clip joué UNE fois depuis `clipAt` (ms, horloge du serveur) ; champs présents seulement dans ce cas (format d'avant inchangé)
    ...(i.once === true && typeof i.clip === 'string' && i.clip && Number.isFinite(i.clipAt) && i.clipAt > 0 && i.clipAt < 1e14 ? { once: true, clipAt: Math.round(i.clipAt) } : {}),
  };
}

/** Animations « prêtes à l'emploi » proposées dans l'interface. */
export const ANIM_PRESETS = {
  rotation: { label: 'Rotation douce', anim: { spin: { on: true, axis: 'y', speed: 30 } } },
  flottement: { label: 'Flottement', anim: { bob: { on: true, amp: 0.12, freq: 0.35 } } },
  orbite: { label: 'Orbite', anim: { orbit: { on: true, radius: 0.8, speed: 45 } } },
  battement: { label: 'Battement', anim: { pulse: { on: true, amp: 0.15, freq: 0.8 } } },
  vitrine: { label: 'Vitrine (rotation + flottement)', anim: { spin: { on: true, axis: 'y', speed: 25 }, bob: { on: true, amp: 0.06, freq: 0.3 } } },
};

/* ---------------------------------------------------------------- réglages de la scène */
export const SELECTION_MODES = { takeover: 'Le dernier qui sélectionne prend l’objet', exclusive: 'Un seul propriétaire (refus si déjà pris)' };
export const MIX_MODE_KEYS = ['additive', 'average', 'rings', 'fixed'];

export function defaultSettings() {
  return {
    floorRadius: 18,              // zone où les joueurs peuvent marcher / se téléporter (m)
    selectionMode: 'takeover',    // takeover : le dernier qui sélectionne prend l'objet ; exclusive : refus si déjà pris
    colorMix: 'additive',         // rendu quand plusieurs joueurs sélectionnent / survolent le même objet (colormix.js)
    conflictColor: '#ffffff',     // couleur du mode 'fixed'
    panel: { enabled: true, x: 0, z: 0, h: 1.12 },   // pupitre 3D (ajout / retrait d'objets), réservé aux « éditeurs » : position au sol, hauteur de la tablette (m)
  };
}

export function sanitizeSettings(input, base = defaultSettings()) {
  const i = isObj(input) ? input : {};
  const bp = base.panel ?? defaultSettings().panel, ip = isObj(i.panel) ? i.panel : {};
  return {
    floorRadius: clampNum(i.floorRadius ?? base.floorRadius, LIMITS.floorRadius[0], LIMITS.floorRadius[1], base.floorRadius),
    selectionMode: oneOf(i.selectionMode, Object.keys(SELECTION_MODES), base.selectionMode ?? 'takeover'),
    colorMix: oneOf(i.colorMix, MIX_MODE_KEYS, base.colorMix ?? 'additive'),
    conflictColor: hexColor(i.conflictColor, base.conflictColor ?? '#ffffff'),
    panel: {
      enabled: ip.enabled === undefined ? bp.enabled !== false : !!ip.enabled,
      x: clampNum(ip.x ?? bp.x, -LIMITS.xz, LIMITS.xz, bp.x), z: clampNum(ip.z ?? bp.z, -LIMITS.xz, LIMITS.xz, bp.z),
      h: clampNum(ip.h ?? bp.h ?? 1.12, 0.3, 2.5, bp.h ?? 1.12),
    },
  };
}

/* ------------------------------------------------- paramètres d'expérimentation (fictifs pour l'instant) */
// Trois champs par objet, modifiables par le joueur qui TIENT l'objet (via son info-bulle) et par l'administrateur (inspecteur).
// Ils servent de support à de futures sessions d'expérimentation : « le participant a-t-il trouvé la cible ? », « quelle confiance ? »…
export const EXP_TAGS = { none: '—', target: 'Cible', decoy: 'Leurre', neutral: 'Neutre' };
export const EXP_LEVEL_MAX = 5;
export const defaultExp = () => ({ found: false, level: 0, tag: 'none' });
export function sanitizeExp(input, base = defaultExp()) {
  const i = isObj(input) ? input : {};
  return {
    found: i.found === undefined ? !!base.found : !!i.found,
    level: Math.round(clampNum(i.level ?? base.level, 0, EXP_LEVEL_MAX, base.level ?? 0)),
    tag: oneOf(i.tag, Object.keys(EXP_TAGS), base.tag ?? 'none'),
  };
}

/* ---------------------------------------------------------------- objets */
/** Classe implicite des objets sans `classId` (monde d'avant le métamodèle) : voir metamodel.js (legacyClass) et docs/06 § 11. */
export const LEGACY_CLASS = 'Legacy';
export const CLASS_ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
export const PROP_NAME = CLASS_ID;
/** La classe d'un objet : `classId` ABSENT = classe implicite « Legacy » (l'objet reste alors identique à celui d'avant la phase 1). */
export const classIdOf = (o) => (typeof o?.classId === 'string' && o.classId ? o.classId : LEGACY_CLASS);

/**
 * Valeurs des propriétés de classe qui n'ont PAS de champ historique (`exp`) : { nom: valeur simple }. Assainies ici seulement
 * quant à la FORME (noms, types simples, tailles) ; leur sens (type, intervalle, énuméré) est contrôlé par le serveur contre la classe.
 */
function sanitizeValues(input, base) {
  const out = {};
  for (const src of [base, input]) {
    if (!isObj(src)) continue;
    for (const [k, v] of Object.entries(src)) {
      if (!PROP_NAME.test(k) || (Object.keys(out).length >= 40 && !Object.prototype.hasOwnProperty.call(out, k))) continue;
      if (typeof v === 'boolean' || v === null) out[k] = v;
      else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
      else if (typeof v === 'string') out[k] = str(v, 200);
    }
  }
  return out;
}

export function defaultObject() {
  // NB : ni `classId` ni `values` ici : absents = classe « Legacy » sans valeurs (le JSON d'un monde sans domaine ne change pas d'un octet).
  return {
    id: '', label: 'Objet', kind: 'primitive', shape: 'box', model: null,
    p: [0, 1.2, 0], r: [0, 0, 0], s: 0.3, category: 'static',
    selectable: true,            // false : les joueurs ne peuvent ni le survoler ni le sélectionner (décor, grand modèle…)
    blocksRay: true,             // le rayon de pointage s'arrête sur cet objet (il ne le traverse pas) ; décocher pour un sol, un grand décor…
    morph: true,                 // sélectionné, l'objet prend la forme de son propriétaire et grossit (formes simples seulement)
    exp: defaultExp(),           // paramètres d'expérimentation
    material: defaultMaterial(), anim: defaultAnim(),
  };
}

/**
 * Normalise un objet venant du réseau (ou d'un fichier importé) : AUCUN champ n'est cru tel quel.
 * `base` = l'objet existant (mise à jour partielle) ou defaultObject().
 */
export function sanitizeObject(input, base = defaultObject()) {
  const i = isObj(input) ? input : {};
  const kind = oneOf(i.kind, ['primitive', 'model'], base.kind);
  const model = kind === 'model' ? (MODEL_ID.test(i.model ?? '') ? i.model : (MODEL_ID.test(base.model ?? '') ? base.model : null)) : null;
  const o = {
    id: base.id,
    label: str(i.label ?? base.label, LIMITS.label) || base.label,
    kind, model,
    shape: oneOf(i.shape, SHAPES, base.shape),
    p: vec3(i.p, base.p, [-LIMITS.xz, LIMITS.yMin, -LIMITS.xz], [LIMITS.xz, LIMITS.yMax, LIMITS.xz]),
    r: vec3(i.r, base.r, [-360, -360, -360], [360, 360, 360]),
    s: clampNum(i.s ?? base.s, LIMITS.scale[0], LIMITS.scale[1], base.s),
    category: oneOf(i.category, CATEGORIES, base.category),
    selectable: i.selectable === undefined ? base.selectable !== false : !!i.selectable,
    blocksRay: i.blocksRay === undefined ? base.blocksRay !== false : !!i.blocksRay,
    morph: i.morph === undefined ? base.morph !== false : !!i.morph,
    exp: sanitizeExp(i.exp, base.exp ?? defaultExp()),
    material: sanitizeMaterial(i.material, base.material),
    anim: sanitizeAnim(i.anim, base.anim),
  };
  if (kind !== 'model' && o.material.type === 'original') o.material.type = 'standard';   // « original » n'a de sens que pour un modèle
  // classe et valeurs : seulement si présentes (le serveur vérifie que la classe existe et que les valeurs lui conviennent)
  const classId = typeof i.classId === 'string' && CLASS_ID.test(i.classId) ? i.classId : base.classId;
  if (classId && classId !== LEGACY_CLASS) o.classId = classId;
  const values = sanitizeValues(i.values, base.values);
  if (Object.keys(values).length) o.values = values;
  return o;
}
