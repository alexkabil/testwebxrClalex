// Mélange de couleurs quand plusieurs joueurs sélectionnent / survolent le MÊME objet. Module pur (aucune dépendance) :
// utilisé par les clients pour le rendu et par les tests. Le calcul se fait en lumière LINÉAIRE (comme three.js) : additionner
// des valeurs sRGB brutes donnerait des couleurs trop sombres.

export const MIX_MODES = {
  additive: 'Additif (rouge + vert = jaune)',
  average: 'Moyenne',
  rings: 'Anneaux (un halo par joueur)',
  fixed: 'Couleur fixe de conflit',
};

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function hexToLinear(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
}

export function linearToHex(rgb) {
  return `#${rgb.map((v) => Math.round(clamp01(toSrgb(clamp01(v))) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * @param {string[]} hexes  couleurs '#rrggbb' des joueurs concernés
 * @param {'additive'|'average'|'rings'|'fixed'} mode
 * @param {string} conflictColor  couleur du mode 'fixed' (utilisée dès que 2 joueurs ou plus sont concernés)
 * @returns {string} '#rrggbb'. Une seule couleur est rendue telle quelle ; 'rings' rend la première (les anneaux sont dessinés à part).
 */
export function mixColors(hexes, mode = 'additive', conflictColor = '#ffffff') {
  if (!hexes.length) return '#000000';
  if (hexes.length === 1 || mode === 'rings') return hexes[0].toLowerCase();
  if (mode === 'fixed') return conflictColor.toLowerCase();
  const sum = [0, 0, 0];
  for (const h of hexes) hexToLinear(h).forEach((v, i) => { sum[i] += v; });
  return linearToHex(mode === 'average' ? sum.map((v) => v / hexes.length) : sum);   // additif : plafonné à 1 par linearToHex
}
