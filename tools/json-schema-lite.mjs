// Validateur JSON Schema MINIMAL (lot G) : le sous-ensemble du draft 2020-12 qu’emploie le schéma du M2 (tools/m2-schema.mjs), rien de plus.
//
// Pourquoi pas une bibliothèque : le projet n’ajoute pas de dépendance d’exécution pour un contrôle de FORME ; et un mot-clé que ce module ne connaît
// pas est une ERREUR (SchemaError) plutôt qu’un mot-clé silencieusement ignoré : le schéma ne peut pas promettre un contrôle que personne ne fait.
// Le schéma ne remplace pas validateDomain / validateScene (public/js/metamodel.js) : expressions, références croisées et règles qui dépendent d’un autre
// champ ne sont vérifiées que par le validateur (voir docs/18-generation-assistee.md § 2).
//
// Messages en français, chemins au format du validateur : « classes[2].properties[0].range » (racine = '').
// Module pur, aucune dépendance. Borné : 60 erreurs au plus, profondeur de récursion 64.

export const SUPPORTED_KEYWORDS = Object.freeze([
  '$schema', '$id', '$defs', '$ref', '$comment', 'title', 'description', 'default', 'examples', 'x-xrvem',
  'type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'propertyNames', 'maxProperties',
  'items', 'prefixItems', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'exclusiveMaximum', 'anyOf',
]);
const MAX_ERRORS = 60;
const MAX_DEPTH = 64;

export class SchemaError extends Error {}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v);
const matchesType = (v, t) => { const k = typeOf(v); return k === t || (t === 'number' && k === 'integer'); };
const keyPath = (base, k) => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? (base ? `${base}.${k}` : k) : `${base}[${JSON.stringify(k.slice(0, 40))}]`);
const show = (v) => JSON.stringify(v);

/** Vérifie que le schéma n’emploie que des mots-clés connus (récursivement). @throws {SchemaError} */
export function assertSupported(schema, where = '#') {
  if (typeof schema === 'boolean') return;
  if (!isObj(schema)) throw new SchemaError(`${where} : un schéma doit être un objet ou un booléen`);
  for (const k of Object.keys(schema)) if (!SUPPORTED_KEYWORDS.includes(k)) throw new SchemaError(`${where} : mot-clé non pris en charge « ${k} »`);
  for (const k of ['properties', '$defs']) if (schema[k]) for (const [n, s] of Object.entries(schema[k])) assertSupported(s, `${where}/${k}/${n}`);
  for (const k of ['items', 'additionalProperties', 'propertyNames']) if (schema[k] !== undefined) assertSupported(schema[k], `${where}/${k}`);
  for (const k of ['prefixItems', 'anyOf']) if (schema[k]) schema[k].forEach((s, i) => assertSupported(s, `${where}/${k}/${i}`));
}

/**
 * Valide `value` contre `schema` (racine portant ses `$defs`). @returns {{ ok: boolean, errors: { path: string, msg: string }[] }}
 */
export function validateSchema(schema, value) {
  assertSupported(schema);
  const errors = [];
  const regex = new Map();
  const re = (p) => { if (!regex.has(p)) regex.set(p, new RegExp(p, 'u')); return regex.get(p); };
  const resolve = (ref) => {
    const m = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(ref);
    if (!m || !isObj(schema.$defs) || !Object.hasOwn(schema.$defs, m[1])) throw new SchemaError(`référence inconnue : ${ref}`);
    return schema.$defs[m[1]];
  };

  function check(s, v, path, out, depth) {
    if (out.length >= MAX_ERRORS) return;
    if (depth > MAX_DEPTH) { out.push({ path, msg: 'document trop profond' }); return; }
    if (s === true) return;
    if (s === false) { out.push({ path, msg: 'valeur non permise ici' }); return; }
    if (s.$ref) { check(resolve(s.$ref), v, path, out, depth + 1); }
    if (s.anyOf) {
      const tries = s.anyOf.map((alt) => { const e = []; check(alt, v, path, e, depth + 1); return e; });
      if (!tries.some((e) => e.length === 0)) {
        const best = tries.reduce((a, b) => (b.length < a.length ? b : a));
        out.push(...(best.length ? best : [{ path, msg: 'ne correspond à aucune des formes permises' }]).slice(0, MAX_ERRORS - out.length));
      }
    }
    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => matchesType(v, t))) { out.push({ path, msg: `type attendu : ${types.join(' ou ')} (reçu : ${typeOf(v)})` }); return; }
    }
    if (s.const !== undefined && show(v) !== show(s.const)) out.push({ path, msg: `valeur attendue : ${show(s.const)}` });
    if (s.enum && !s.enum.some((e) => show(e) === show(v))) out.push({ path, msg: `valeur parmi : ${s.enum.map((e) => (e === null ? 'null' : String(e))).join(', ')} (reçu : ${show(v)?.slice(0, 40)})` });
    if (typeof v === 'string') {
      if (s.maxLength !== undefined && v.length > s.maxLength) out.push({ path, msg: `texte trop long (${v.length} > ${s.maxLength} caractères)` });
      if (s.minLength !== undefined && v.length < s.minLength) out.push({ path, msg: `texte trop court (au moins ${s.minLength} caractère(s))` });
      if (s.pattern !== undefined && !re(s.pattern).test(v)) out.push({ path, msg: `forme invalide (motif ${s.pattern})` });
    }
    if (typeof v === 'number') {
      if (s.minimum !== undefined && v < s.minimum) out.push({ path, msg: `nombre trop petit (minimum ${s.minimum})` });
      if (s.maximum !== undefined && v > s.maximum) out.push({ path, msg: `nombre trop grand (maximum ${s.maximum})` });
      if (s.exclusiveMaximum !== undefined && v >= s.exclusiveMaximum) out.push({ path, msg: `nombre trop grand (strictement inférieur à ${s.exclusiveMaximum})` });
    }
    if (Array.isArray(v)) {
      if (s.maxItems !== undefined && v.length > s.maxItems) out.push({ path, msg: `trop d’éléments (${v.length} > ${s.maxItems})` });
      if (s.minItems !== undefined && v.length < s.minItems) out.push({ path, msg: `pas assez d’éléments (au moins ${s.minItems})` });
      const pre = s.prefixItems ?? [];
      v.slice(0, 1000).forEach((x, i) => {
        if (i < pre.length) check(pre[i], x, `${path}[${i}]`, out, depth + 1);
        else if (s.items !== undefined) check(s.items, x, `${path}[${i}]`, out, depth + 1);
      });
    }
    if (isObj(v)) {
      const keys = Object.keys(v);
      if (s.maxProperties !== undefined && keys.length > s.maxProperties) out.push({ path, msg: `trop d’entrées (${keys.length} > ${s.maxProperties})` });
      for (const r of s.required ?? []) if (!Object.hasOwn(v, r)) out.push({ path: keyPath(path, r), msg: 'obligatoire' });
      for (const k of keys.slice(0, 1000)) {
        const p = keyPath(path, k);
        if (s.propertyNames !== undefined) { const e = []; check(s.propertyNames, k, p, e, depth + 1); if (e.length) { out.push({ path: p, msg: `nom de clé invalide : ${e[0].msg}` }); continue; } }
        if (isObj(s.properties) && Object.hasOwn(s.properties, k)) check(s.properties[k], v[k], p, out, depth + 1);
        else if (s.additionalProperties === false) out.push({ path: p, msg: 'clé inconnue (non permise par le schéma)' });
        else if (s.additionalProperties !== undefined) check(s.additionalProperties, v[k], p, out, depth + 1);
      }
    }
  }

  check(schema, value, '', errors, 0);
  return { ok: errors.length === 0, errors: errors.slice(0, MAX_ERRORS) };
}
