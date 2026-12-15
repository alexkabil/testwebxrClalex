// Texte d’aide de la page de jeu selon la CLASSE d’appareil déclarée (lot A : voir system.js) ET le MODE d’interaction (lot C). Module PUR (testable sous Node).
// Ne change JAMAIS un droit ni un comportement : seul le TEXTE affiché en bas de l’écran (et les lignes du tableau « Commandes ») s’adapte.
//   - page 2D sur ordinateur (et autre, et casque en page 2D) : clavier / souris — le texte d’avant, inchangé ;
//   - page 2D sur smartphone ou tablette : toucher = sélectionner ou se téléporter, glisser = regarder ; ni clavier ni journal « L » ;
//   - VR (un casque) : les manettes — gâchette, sticks, B (menu), X / Y (journal) ;
//   - AR : un smartphone ou une tablette se pilotent au toucher (déplacer l’appareil pour regarder), un casque aux manettes.
// Le réglage `pointing: 'ray'` du domaine (visée au centre de l’écran, réticule) change la phrase de visée en 2D.

const HINT_KEYBOARD = 'Clic : sélectionner / se téléporter · glisser : regarder · ZQSD/WASD : marcher · L : journal';
const HINT_TOUCH = 'Toucher : sélectionner / se téléporter · glisser le doigt : regarder';
const HINT_KEYBOARD_RAY = 'Clic : sélectionner / se téléporter vers le réticule (au centre) · glisser : regarder · ZQSD/WASD : marcher · L : journal';
const HINT_TOUCH_RAY = 'Toucher : sélectionner / se téléporter vers le réticule (au centre) · glisser le doigt : regarder';
const HINT_VR = 'Manettes : gâchette = sélectionner · stick gauche = marcher · stick droit = tourner ou se téléporter · B = menu · X / Y = journal';
const HINT_AR_PAD = 'AR : gâchette = sélectionner · stick gauche = marcher · stick droit = tourner ou se téléporter · B = menu · X / Y = journal';
const HINT_AR_TOUCH = 'AR : toucher l’écran = sélectionner · bouger l’appareil = regarder';
const DESKTOP_KEYBOARD = 'Continuer sur écran (clavier / souris)';
const DESKTOP_TOUCH = 'Continuer sur écran (toucher)';

/**
 * @param {string} [kind] classe d’appareil (`computer`, `smartphone`, `tablet`, `xr-headset`, `other`)
 * @param {string} [mode] mode d’interaction (`desktop` = page 2D, `vr`, `ar`) ; inconnu → `desktop`
 * @param {{pointing?:string}} [opts] `pointing` : réglage d’interaction du domaine (`cursor` | `ray`)
 * @returns {{hint:string, touch:boolean, controllers:boolean, desktopButton:string}} `touch` : lignes « toucher » du tableau Commandes ; `controllers` : lignes « manettes » (cachées sur smartphone / tablette en page 2D)
 */
export function helpFor(kind, mode = 'desktop', opts = {}) {
  const touchKind = kind === 'smartphone' || kind === 'tablet';
  const m = mode === 'vr' || mode === 'ar' ? mode : 'desktop';
  const ray = opts?.pointing === 'ray';
  let hint;
  if (m === 'vr') hint = HINT_VR;
  else if (m === 'ar') hint = touchKind ? HINT_AR_TOUCH : HINT_AR_PAD;
  else if (touchKind) hint = ray ? HINT_TOUCH_RAY : HINT_TOUCH;
  else hint = ray ? HINT_KEYBOARD_RAY : HINT_KEYBOARD;
  return { hint, touch: touchKind, controllers: !touchKind || m === 'vr', desktopButton: touchKind ? DESKTOP_TOUCH : DESKTOP_KEYBOARD };
}
