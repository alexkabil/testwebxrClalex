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

/** Paramètres bruts (clé → valeur, de n'importe quelle source) → champs d'un objet XR. Tout ce qui n'est pas reconnu est ignoré. */
export function normalizeParams(raw) {
  const out = {}, exp = {};
  for (const [k0, v] of Object.entries(raw || {})) {
    const k = k0.toLowerCase().replace(/[^a-z]/g, '');
    if (k === 'selectable' || k === 'selectionnable') { const b = toBool(v); if (b !== undefined) out.selectable = b; }
    else if (k === 'blocksray' || k === 'ray' || k === 'rayon') { const b = toBool(v); if (b !== undefined) out.blocksRay = b; }
    else if (k === 'morph' || k === 'forme') { const b = toBool(v); if (b !== undefined) out.morph = b; }
    else if (k === 'found' || k === 'trouve') { const b = toBool(v); if (b !== undefined) exp.found = b; }
    else if (k === 'level' || k === 'niveau' || k === 'confiance') { const n = Number(v); if (Number.isFinite(n)) exp.level = Math.max(0, Math.min(5, Math.round(n))); }
    else if (k === 'tag' || k === 'etiquette') { const t = TAGS[plain(v)]; if (t) exp.tag = t; }
    else if (k === 'label' || k === 'nom') { if (typeof v === 'string' && v.trim()) out.label = v.trim().slice(0, 40); }
    else if (k === 'category' || k === 'categorie') { const s = plain(v); if (s === 'static' || s === 'statique') out.category = 'static'; else if (s === 'animated' || s === 'anime') out.category = 'animated'; }
  }
  if (Object.keys(exp).length) out.exp = exp;
  return out;
}

/**
 * « Chaise__selectable=0__found=1__tag=cible » → { name: 'Chaise', params: {selectable:'0', found:'1', tag:'cible'} }.
 * (Un nom de nœud FBX survit à tous les logiciels, contrairement aux propriétés personnalisées que le chargeur FBX ne transmet pas.)
 */
export function parseNameParams(rawName) {
  const parts = String(rawName ?? '').split('__');
  const keep = [parts[0]], params = {};
  for (const p of parts.slice(1)) {
    const m = /^([A-Za-zÀ-ÿ]+)[=:](.+)$/.exec(p);
    if (m) params[m[1]] = m[2]; else keep.push(p);
  }
  return { name: keep.join('__').replace(/_/g, ' ').trim() || 'Objet', params };
}

