// Paramètres d'objets lus dans un fichier 3D importé (module PUR, sans dépendance : testable sous Node).
export const MODEL_EXTENSIONS = /\.(glb|fbx)$/i;

/** Unités de longueur proposées → mètres. */
export const UNITS = { m: ['mètres', 1], cm: ['centimètres', 0.01], mm: ['millimètres', 0.001], in: ['pouces', 0.0254] };

const BOOL_T = new Set(['1', 'true', 'oui', 'yes', 'vrai', 'on', 'y', 'o']);
const BOOL_F = new Set(['0', 'false', 'non', 'no', 'faux', 'off', 'n']);
const plain = (v) => String(v).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');   // sans accents ni majuscules
const toBool = (v) => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = plain(v);
  return BOOL_T.has(s) ? true : BOOL_F.has(s) ? false : undefined;
};
const TAGS = { none: 'none', aucune: 'none', aucun: 'none', target: 'target', cible: 'target', decoy: 'decoy', leurre: 'decoy', neutral: 'neutral', neutre: 'neutral' };

const CLASS_ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const PROP_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** Clés posées par les CHARGEURS (FBX : `originalName` sur chaque nœud…), jamais par une personne : ce ne sont pas des paramètres, elles ne sont pas non plus « ignorées ». */
const LOADER_KEYS = new Set(['originalname', 'transformdata', 'unitscalefactor', 'gltfextensions', 'gltfextras']);
/** Les trois réglages d'interaction que la classe donne en valeurs de départ à une ligne d'import. */
export const CLASS_INTERACTION_KEYS = ['selectable', 'blocksRay', 'morph'];

/**
 * Paramètres bruts (clé → valeur, de n'importe quelle source) → champs d'un objet XR.
 * - `class=Siege` (ou `classe=`) : la CLASSE du domaine à laquelle le nœud se rattache → `classId` (la casse est conservée) ;
 * - une clé inconnue qui a la forme d'un nom de propriété (`temperature=20`) est gardée dans `extra` (texte brut), pour que l'assistant
 *   la rattache à une propriété de la classe choisie (voir parseValueFor) ; le reste est ignoré.
 */
export function normalizeParams(raw) {
  const out = {}, exp = {}, extra = {};
  for (const [k0, v] of Object.entries(raw || {})) {
    if (LOADER_KEYS.has(k0.toLowerCase())) continue;
    const k = k0.toLowerCase().replace(/[^a-z]/g, '');
    if (k === 'class' || k === 'classe') { const c = String(v).trim(); if (CLASS_ID.test(c)) out.classId = c; }
    else if (k === 'selectable' || k === 'selectionnable') { const b = toBool(v); if (b !== undefined) out.selectable = b; }
    else if (k === 'blocksray' || k === 'ray' || k === 'rayon') { const b = toBool(v); if (b !== undefined) out.blocksRay = b; }
    else if (k === 'morph' || k === 'forme') { const b = toBool(v); if (b !== undefined) out.morph = b; }
    else if (k === 'found' || k === 'trouve') { const b = toBool(v); if (b !== undefined) exp.found = b; }
    else if (k === 'level' || k === 'niveau' || k === 'confiance') { const n = Number(v); if (Number.isFinite(n)) exp.level = Math.max(0, Math.min(5, Math.round(n))); }
    else if (k === 'tag' || k === 'etiquette') { const t = TAGS[plain(v)]; if (t) exp.tag = t; }
    else if (k === 'label' || k === 'nom') { if (typeof v === 'string' && v.trim()) out.label = v.trim().slice(0, 40); }
    else if (k === 'category' || k === 'categorie') { const s = plain(v); if (s === 'static' || s === 'statique') out.category = 'static'; else if (s === 'animated' || s === 'anime') out.category = 'animated'; }
    else if (PROP_KEY.test(k0) && ['string', 'number', 'boolean'].includes(typeof v) && Object.keys(extra).length < 40) extra[k0] = v;
  }
  if (Object.keys(exp).length) out.exp = exp;
  if (Object.keys(extra).length) out.extra = extra;
  return out;
}

/**
 * Donne à une ligne d'import les valeurs de départ de sa classe (Sélect. / Rayon / Forme), SAUF celles que la personne ou le fichier a posées
 * explicitement (`row.explicit`, un Set de clés) : l'ordre est toujours « la classe d'abord, les paramètres explicites par-dessus », que la classe
 * vienne de `class=` dans le nom du nœud ou de la liste déroulante. @param {{explicit?:Set<string>}} row @param {object} [interaction] `interaction` de la classe
 */
export function applyClassDefaults(row, interaction) {
  for (const key of CLASS_INTERACTION_KEYS) if (!row.explicit?.has(key)) row[key] = interaction?.[key] ?? true;
  return row;
}

/**
 * Lit la valeur TEXTE d'un paramètre (« 20 », « oui », « cible ») pour une propriété de classe ; undefined si elle ne convient pas.
 * @param {{type:string, range?:number[], values?:string[], valueLabels?:object}} prop
 */
export function parseValueFor(prop, raw) {
  switch (prop.type) {
    case 'bool': return toBool(raw);
    case 'int': case 'float': {
      const n = Number(raw);
      if (!Number.isFinite(n)) return undefined;
      const v = prop.type === 'int' ? Math.round(n) : n;
      return Array.isArray(prop.range) ? Math.min(prop.range[1], Math.max(prop.range[0], v)) : v;
    }
    case 'enum': {
      const want = plain(raw);
      return (prop.values ?? []).find((x) => plain(x) === want || plain(prop.valueLabels?.[x] ?? '') === want);
    }
    case 'string': { const t = String(raw).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 200); return t || undefined; }
    case 'color': return /^#[0-9a-f]{6}$/i.test(String(raw)) ? String(raw).toLowerCase() : undefined;
    default: return undefined;
  }
}

/**
 * « Chaise__selectable=0__found=1__tag=cible » → { name: 'Chaise', params: {selectable:'0', found:'1', tag:'cible'} }.
 * (Un nom de nœud FBX survit à tous les logiciels, contrairement aux propriétés personnalisées que le chargeur FBX ne transmet pas.)
 */
export function parseNameParams(rawName) {
  const parts = String(rawName ?? '').split('__');
  const keep = [parts[0]], params = {};
  for (const p of parts.slice(1)) {
    const m = /^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9_-]*)[=:](.+)$/.exec(p);
    if (m) params[m[1]] = m[2]; else keep.push(p);
  }
  return { name: keep.join('__').replace(/_/g, ' ').trim() || 'Objet', params };
}

