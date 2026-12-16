// Fabrique les matériaux three.js à partir de la DESCRIPTION envoyée par le serveur (voir defaultMaterial() dans shared.js).
// Utilisé par les clients (casques, navigateurs) ET par l'aperçu de l'interface d'administration.
import * as THREE from 'three';

/** Temps partagé par TOUS les shaders : un seul uniform, mis à jour une fois par image (voir SceneObjects.update). */
const timeUniform = { value: 0 };
export function setShaderTime(t) { timeUniform.value = t; }

const VERTEX = /* glsl */ `
varying vec3 vPos;
varying vec3 vNormalV;
varying vec3 vViewDir;
varying vec2 vUv;
void main() {
  vPos = position;
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const HEADER = /* glsl */ `
uniform float uTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uSpeed;
uniform float uScale;
uniform float uIntensity;
varying vec3 vPos;
varying vec3 vNormalV;
varying vec3 vViewDir;
varying vec2 vUv;
`;

/** Tous les presets partagent la même signature que le code personnalisé : shade(pos, normal, viewDir, uv, time). */
const PRESETS = {
  gradient: /* glsl */ `
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) {
  float t = smoothstep(-1.0, 1.0, pos.y * uScale * 0.5);
  float l = 0.55 + 0.45 * dot(normal, normalize(vec3(0.4, 0.8, 0.6)));
  return vec4(mix(uColorA, uColorB, t) * l, 1.0);
}`,
  fresnel: /* glsl */ `
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) {
  float f = pow(1.0 - max(dot(normal, viewDir), 0.0), max(uScale, 0.1));
  return vec4(mix(uColorA, uColorB, f) * (0.35 + f * uIntensity * 1.6), 1.0);
}`,
  stripes: /* glsl */ `
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) {
  float w = sin(pos.y * uScale * 6.0 + time * uSpeed * 3.0);
  float l = 0.6 + 0.4 * dot(normal, normalize(vec3(0.4, 0.8, 0.6)));
  return vec4(mix(uColorA, uColorB, smoothstep(-0.1, 0.1, w)) * l, 1.0);
}`,
  plasma: /* glsl */ `
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) {
  float v = sin(pos.x * uScale * 3.0 + time * uSpeed)
          + sin(pos.y * uScale * 3.0 + time * uSpeed * 1.3)
          + sin((pos.x + pos.y + pos.z) * uScale * 2.0 + time * uSpeed * 0.7);
  v = v / 3.0 * 0.5 + 0.5;
  return vec4(mix(uColorA, uColorB, v) * (0.6 + 0.4 * uIntensity), 1.0);
}`,
  hologram: /* glsl */ `
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) {
  float f = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.0);
  float scan = 0.5 + 0.5 * sin(pos.y * uScale * 20.0 - time * uSpeed * 4.0);
  float a = clamp((0.25 + f * 0.9) * (0.55 + 0.45 * scan) * uIntensity, 0.0, 1.0);
  return vec4(mix(uColorA, uColorB, f) * (0.8 + f), a);
}`,
};

/** Le programme complet : en-tête fixe + fonction shade (preset ou code de l'admin) + main(). */
export function fragmentSource(shader) {
  const body = shader.preset === 'custom' ? shader.code : PRESETS[shader.preset] ?? PRESETS.fresnel;
  return `${HEADER}\n${body}\nvoid main() {\n  gl_FragColor = shade(vPos, normalize(vNormalV), normalize(vViewDir), vUv, uTime);\n  #include <colorspace_fragment>\n}\n`;
}

function shaderMaterial(def) {
  const sh = def.shader;
  const holo = sh.preset === 'hologram';
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,   // PARTAGÉ (même objet) : une seule mise à jour pour tous les matériaux
      uColorA: { value: new THREE.Color(sh.colorA) },
      uColorB: { value: new THREE.Color(sh.colorB) },
      uSpeed: { value: sh.speed },
      uScale: { value: sh.scale },
      uIntensity: { value: sh.intensity },
    },
    vertexShader: VERTEX,
    fragmentShader: fragmentSource(sh),
    transparent: holo,
    depthWrite: !holo,
    blending: holo ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: def.side === 'double' || holo ? THREE.DoubleSide : THREE.FrontSide,
    wireframe: def.wireframe,
  });
  return m;
}

/**
 * Lot E : version PLUS LÉGÈRE d'une description (`representation.byDevice.materials: 'light'`) : pas de reflets (Lambert au lieu de standard / verni / phong), un shader personnalisé
 * (GLSL de l'administrateur : coût imprévisible) devient une couleur unie. Même couleur, même opacité, même émission : l'objet reste reconnaissable, il est seulement moins brillant.
 */
function lightMaterial(def) {
  const common = { color: new THREE.Color(def.type === 'shader' ? def.shader.colorA : def.color), transparent: def.type === 'shader' ? def.shader.preset === 'hologram' : def.opacity < 1, opacity: def.type === 'shader' ? (def.shader.preset === 'hologram' ? 0.5 : 1) : def.opacity, wireframe: def.wireframe, side: def.side === 'double' ? THREE.DoubleSide : THREE.FrontSide };
  if (def.type === 'shader' || def.type === 'basic' || def.type === 'normal') return def.type === 'normal' ? createMaterial(def) : new THREE.MeshBasicMaterial(common);
  if (def.type === 'toon') return createMaterial(def);   // déjà sans reflets
  return new THREE.MeshLambertMaterial({ ...common, emissive: new THREE.Color(def.emissive), emissiveIntensity: def.emissiveIntensity, flatShading: def.flat });
}

/** Matériaux d'ORIGINE d'un modèle (fichier glTF) en version légère : Lambert, même couleur / texture / opacité / émission. Mis en cache par matériau d'origine (jamais deux fois le même). */
const lightOf = new WeakMap();
export function lightenOriginal(orig) {
  if (Array.isArray(orig)) return orig.map(lightenOriginal);
  if (!orig || !orig.isMaterial || !(orig.isMeshStandardMaterial || orig.isMeshPhongMaterial)) return orig;   // physique est une sous-classe de standard ; les autres types (basic, lambert, toon…) restent tels quels
  let l = lightOf.get(orig);
  if (!l) {
    l = new THREE.MeshLambertMaterial({ color: orig.color.clone(), map: orig.map ?? null, emissive: orig.emissive.clone(), emissiveMap: orig.emissiveMap ?? null, emissiveIntensity: orig.emissiveIntensity ?? 1, transparent: orig.transparent, opacity: orig.opacity, side: orig.side, alphaTest: orig.alphaTest, vertexColors: orig.vertexColors });
    lightOf.set(orig, l);
  }
  return l;
}

/** @param {object} def description (shared.js) — retourne un NOUVEAU matériau (à libérer avec dispose()). `quality` : 'light' (lot E) ; absent ou 'full' : comme avant. */
export function createMaterial(def, quality = 'full') {
  if (quality === 'light') return lightMaterial(def);
  if (def.type === 'shader') return shaderMaterial(def);
  const common = {
    color: new THREE.Color(def.color),
    transparent: def.opacity < 1, opacity: def.opacity,
    wireframe: def.wireframe, side: def.side === 'double' ? THREE.DoubleSide : THREE.FrontSide,
  };
  const lit = { emissive: new THREE.Color(def.emissive), emissiveIntensity: def.emissiveIntensity, flatShading: def.flat };
  switch (def.type) {
    case 'physical': return new THREE.MeshPhysicalMaterial({ ...common, ...lit, metalness: def.metalness, roughness: def.roughness, clearcoat: def.clearcoat, clearcoatRoughness: 0.1 });
    case 'phong': return new THREE.MeshPhongMaterial({ ...common, ...lit, shininess: 10 + (1 - def.roughness) * 120 });
    case 'toon': return new THREE.MeshToonMaterial({ ...common, emissive: lit.emissive, emissiveIntensity: lit.emissiveIntensity });
    case 'basic': return new THREE.MeshBasicMaterial(common);
    case 'normal': return new THREE.MeshNormalMaterial({ opacity: def.opacity, transparent: def.opacity < 1, wireframe: def.wireframe, flatShading: def.flat, side: common.side });
    default: return new THREE.MeshStandardMaterial({ ...common, ...lit, metalness: def.metalness, roughness: def.roughness });
  }
}
