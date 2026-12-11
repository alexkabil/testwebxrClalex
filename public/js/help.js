// Texte d’aide de la page de jeu selon la CLASSE d’appareil déclarée (lot A : voir system.js). Module PUR (testable sous Node).
// Ne change JAMAIS un droit ni un comportement : seul le TEXTE affiché en bas de l’écran (et les lignes du tableau « Commandes ») s’adapte.
// Une page 2D sur un smartphone ou une tablette se pilote au doigt : toucher = sélectionner ou se téléporter, glisser = regarder ; il n’y a ni clavier ni journal « L ».
// Pour toutes les autres classes (ordinateur, casque, autre) le texte reste celui d’avant.

const HINT_KEYBOARD = 'Clic : sélectionner / se téléporter · glisser : regarder · ZQSD/WASD : marcher · L : journal';
const HINT_TOUCH = 'Toucher : sélectionner / se téléporter · glisser le doigt : regarder';
const DESKTOP_KEYBOARD = 'Continuer sur écran (clavier / souris)';
const DESKTOP_TOUCH = 'Continuer sur écran (toucher)';

/** @param {string} [kind] classe d’appareil (`computer`, `smartphone`, `tablet`, `xr-headset`, `other`) @returns {{hint:string, touch:boolean, desktopButton:string}} */
export function helpFor(kind) {
  const touch = kind === 'smartphone' || kind === 'tablet';
  return { hint: touch ? HINT_TOUCH : HINT_KEYBOARD, touch, desktopButton: touch ? DESKTOP_TOUCH : DESKTOP_KEYBOARD };
}
