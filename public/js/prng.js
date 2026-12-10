// Générateur pseudo-aléatoire à GRAINE (maison, sans dépendance) : même graine = même suite de nombres, sur toute machine.
// Utilisé par les agents (graine des décisions) et par les générateurs d'environnement (server/generators.js) — jamais Math.random,
// car un essai doit pouvoir être rejoué (docs/06 § 9.1).
//
// Module PUR : uniquement des opérations sur entiers 32 bits (Math.imul, décalages, XOR) et une division par 2^32, exacte en virgule
// flottante : le résultat est identique au bit près quel que soit le moteur JavaScript ou le système.

/** Empreinte 32 bits d'un texte (FNV-1a) : graines dérivées de « <graine de scène>:<identifiant> ». */
export function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Générateur pseudo-aléatoire à graine (mulberry32) : suite identique pour une graine identique. Renvoie des nombres dans [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
