// Calcul PUR des animations (aucune dépendance) : mêmes formules pour les clients, l'aperçu de l'admin et les tests.
// `t` est un temps en secondes ; les clients utilisent l'horloge du SERVEUR, donc tout le monde voit le même mouvement.

const TAU = Math.PI * 2;
const rad = (deg) => (deg * Math.PI) / 180;

export const NO_ANIM = Object.freeze({ dx: 0, dy: 0, dz: 0, spinAxis: 'y', spinAngle: 0, scale: 1 });

/**
 * @param {object} anim  voir defaultAnim() dans shared.js
 * @param {number} t     secondes
 * @returns {{dx:number, dy:number, dz:number, spinAxis:string, spinAngle:number, scale:number}}
 */
export function computeAnim(anim, t) {
  const ph = anim.phase || 0;
  let dx = 0, dy = 0, dz = 0, scale = 1, spinAngle = 0;
  const { spin, bob, orbit, pulse } = anim;
  if (spin.on) spinAngle = rad(spin.speed) * t + ph;
  if (bob.on) dy = bob.amp * Math.sin(TAU * bob.freq * t + ph);
  if (orbit.on) {
    const a = rad(orbit.speed) * t + ph;
    dx = orbit.radius * Math.cos(a);
    dz = orbit.radius * Math.sin(a);
  }
  if (pulse.on) scale = 1 + pulse.amp * Math.sin(TAU * pulse.freq * t + ph);
  return { dx, dy, dz, spinAxis: spin.axis, spinAngle, scale };
}

/** Vrai si l'animation fait réellement quelque chose (pour l'affichage d'un badge, par exemple). */
export function isMoving(anim) {
  return !!(anim.spin.on || anim.bob.on || anim.orbit.on || anim.pulse.on || anim.clip);
}
