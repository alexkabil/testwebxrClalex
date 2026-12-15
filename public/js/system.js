// Utilisateur-système (lot A, étape 1) : de quel appareil se sert l’utilisateur ? Module PUR, partagé par le client (détection) et le serveur (normalisation).
// Aucune dépendance au navigateur : `detectSystem` reçoit une description de l’environnement (voir `readEnv` pour la construire depuis une vraie fenêtre).
//
// Deux notions séparées (docs/15-appareil-utilisateur-systeme.md) :
//   - la CLASSE d’appareil (`kind`) : le matériel, vocabulaire FERMÉ : computer, smartphone, tablet, xr-headset, other ;
//   - le MODE (`mode`) : comment on s’en sert à l’instant, dynamique : desktop (page 2D), vr, ar.
// Les CAPACITÉS (`caps`) sont une liste blanche fermée.
//
// Règle de sécurité : tout ce qui est ici est DÉCLARÉ par le client (rien n’est vérifiable depuis le serveur). L’appareil sert à analyser et, plus tard,
// à adapter l’interface ; il ne donne JAMAIS aucun privilège (aucun code serveur ne décide d’un droit d’après lui). Pas de modèle de casque : un casque est
// un `xr-headset`, quel qu’il soit.

export const KINDS = Object.freeze(['computer', 'smartphone', 'tablet', 'xr-headset', 'other']);
export const MODES = Object.freeze(['desktop', 'vr', 'ar']);
export const CAPS = Object.freeze([
  'pointer:mouse', 'pointer:touch', 'pointer:ray6dof',
  'locomotion:keyboard', 'locomotion:joystick', 'locomotion:teleport', 'locomotion:touch-joystick',
  'hands:controllers', 'hands:tracking',
  'display:2d', 'display:stereo',
  'text-input', 'haptics', 'audio',
]);
export const MAX_CAPS = 32;          // au plus ce nombre d’éléments LUS dans la liste d’un client (le reste est ignoré avant tout filtrage)
const MAX_TOKEN = 40;                // une chaîne plus longue ne peut pas appartenir au vocabulaire : inutile de la comparer

const KIND_SET = new Set(KINDS);
const CAP_SET = new Set(CAPS);
const CAP_ORDER = new Map(CAPS.map((c, i) => [c, i]));
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Capacités ESTIMÉES d’une classe d’appareil dans un mode. Estimation, pas mesure : ce sont des valeurs par défaut raisonnables (voir docs/15 § 3.3).
 * @returns {string[]} nouvelle liste, dans l’ordre canonique de `CAPS`
 */
export function capsFor(kind, mode) {
  const k = KIND_SET.has(kind) ? kind : 'other';
  const m = MODES.includes(mode) ? mode : 'desktop';
  const c = new Set(['audio']);
  if (m === 'desktop') {
    c.add('display:2d');
    if (k === 'computer') ['pointer:mouse', 'locomotion:keyboard', 'text-input'].forEach((x) => c.add(x));
    else if (k === 'smartphone' || k === 'tablet') ['pointer:touch', 'locomotion:touch-joystick', 'text-input', 'haptics'].forEach((x) => c.add(x));
    else if (k === 'xr-headset') ['pointer:ray6dof', 'hands:controllers', 'text-input', 'haptics'].forEach((x) => c.add(x));   // page 2D dans le navigateur du casque
  } else {
    // VR ou AR : un appareil immersif. Un smartphone ou une tablette en AR gardent l’écran 2D et le toucher (la caméra sert de fond).
    if ((k === 'smartphone' || k === 'tablet') && m === 'ar') {
      c.add('display:2d'); ['pointer:touch', 'locomotion:touch-joystick', 'haptics'].forEach((x) => c.add(x));
    } else {
      c.add('display:stereo'); ['pointer:ray6dof', 'locomotion:teleport', 'locomotion:joystick', 'hands:controllers', 'haptics'].forEach((x) => c.add(x));
    }
  }
  return [...c].sort((a, b) => CAP_ORDER.get(a) - CAP_ORDER.get(b));
}

/**
 * Normalise ce qu’un client déclare (`system` de `hello` ou de `mode`) : vocabulaire fermé, jamais de texte libre.
 * - absent ou pas un objet → `null` (l’appelant ne change rien : un client ancien n’envoie rien) ;
 * - `kind` inconnu, absent ou d’un autre type → `other` ;
 * - `caps` : seuls les éléments de la liste blanche sont gardés, dédoublonnés, en ordre canonique ; au plus MAX_CAPS éléments sont lus.
 * Ne lit que les propriétés propres `kind` et `caps` (une clé piégée comme `__proto__` ne sert à rien).
 * @returns {{kind:string, caps:string[]}|null}
 */
export function normalizeSystem(raw) {
  if (!isPlain(raw)) return null;
  const kind = Object.hasOwn(raw, 'kind') ? raw.kind : undefined;
  const caps = Object.hasOwn(raw, 'caps') ? raw.caps : undefined;
  const found = new Set();
  if (Array.isArray(caps)) {
    const n = Math.min(caps.length, MAX_CAPS);
    for (let i = 0; i < n; i++) {
      const c = caps[i];
      if (typeof c === 'string' && c.length <= MAX_TOKEN && CAP_SET.has(c)) found.add(c);
    }
  }
  return {
    kind: typeof kind === 'string' && kind.length <= MAX_TOKEN && KIND_SET.has(kind) ? kind : 'other',
    caps: [...found].sort((a, b) => CAP_ORDER.get(a) - CAP_ORDER.get(b)),
  };
}

/** Le mode d’une valeur quelconque (vocabulaire fermé ; inconnu → desktop, comme le serveur l’a toujours fait). */
export const normalizeMode = (m) => (MODES.includes(m) ? m : 'desktop');

/**
 * Ce que le client déclare quand le MODE change. Une session immersive-vr entrante implique un casque (`xr-headset`) ; immersive-ar garde la classe
 * de l’appareil (un smartphone ou un casque en AR restent ce qu’ils sont : le mode dit comment on s’en sert) ; la page 2D (desktop) revient à la
 * classe de base détectée (un ordinateur relié à un casque redevient `computer` quand la session VR se termine).
 * @param {string} baseKind classe détectée au chargement de la page
 * @returns {{kind:string, caps:string[]}}
 */
export function systemForMode(baseKind, mode) {
  const m = normalizeMode(mode);
  const kind = m === 'vr' ? 'xr-headset' : (KIND_SET.has(baseKind) ? baseKind : 'other');
  return { kind, caps: capsFor(kind, m) };
}

/* ------------------------------------------------------------------ détection */
// Marques de casques autonomes reconnaissables : le navigateur du casque se présente lui-même. On NE retient PAS le modèle (décision : vie privée).
const HEADSET_RE = /OculusBrowser|PicoBrowser|\bPICO ?\d|\bQuest(?: ?\d| Pro)?\b|\bOculus\b|\bWolvic\b|\bVR\b|\bHeadset\b|\bVive\b/i;
const TABLET_RE = /iPad|\bTablet\b|\bSilk\/|\bKindle\b|PlayBook/;
const PHONE_RE = /iPhone|iPod|Windows Phone|\bMobile\b|\bBlackBerry\b|\bOpera Mini\b/;
const DESKTOP_OS_RE = /Windows NT|Macintosh|Mac OS X|X11|\bLinux\b|\bCrOS\b|\bFreeBSD\b/;

/**
 * Estime la classe d’appareil et les capacités à partir d’une description de l’environnement. Fonction pure.
 * @param {object} env
 *   userAgent : string ; maxTouchPoints : number ; userAgentDataMobile : boolean|undefined (navigator.userAgentData?.mobile)
 *   coarsePointer : boolean ((pointer: coarse)) ; hoverNone : boolean ((hover: none)) ; vibrate : boolean (navigator.vibrate existe)
 *   screen : { width, height } en pixels CSS ; xr : { vr?: boolean, ar?: boolean } (isSessionSupported ; absent tant que la sonde n’a pas répondu)
 * @returns {{kind:string, caps:string[]}}  (estimation : « déclarée », jamais vérifiée)
 */
export function detectSystem(env = {}) {
  const ua = typeof env.userAgent === 'string' ? env.userAgent.slice(0, 512) : '';
  const touchPoints = Number.isFinite(env.maxTouchPoints) ? env.maxTouchPoints : 0;
  const touch = touchPoints > 0;
  const coarse = env.coarsePointer === true, hoverNone = env.hoverNone === true;
  const w = Number.isFinite(env.screen?.width) ? env.screen.width : 0, h = Number.isFinite(env.screen?.height) ? env.screen.height : 0;
  const minSide = w && h ? Math.min(w, h) : 0;
  const touchOnly = touch && coarse && hoverNone;                 // pas de souris : un écran tactile seul
  const bySize = () => (minSide && minSide < 600 ? 'smartphone' : 'tablet');

  let kind;
  if (HEADSET_RE.test(ua)) kind = 'xr-headset';
  else if (/iPhone|iPod/.test(ua)) kind = 'smartphone';
  else if (/iPad/.test(ua)) kind = 'tablet';
  else if (/Macintosh/.test(ua) && touchPoints > 1) kind = 'tablet';           // iPadOS demande le « site pour ordinateur » : l’agent se dit Mac, mais un Mac n’a pas d’écran tactile
  else if (/Android/.test(ua)) kind = /Mobile/.test(ua) ? 'smartphone' : 'tablet';   // Android sans « Mobile » : tablette
  else if (TABLET_RE.test(ua)) kind = 'tablet';
  else if (PHONE_RE.test(ua) || env.userAgentDataMobile === true) kind = 'smartphone';
  else if (DESKTOP_OS_RE.test(ua)) kind = touchOnly ? bySize() : 'computer';   // un portable à écran tactile garde la souris (pointeur fin) : c’est un ordinateur
  else if (env.xr?.vr === true && !touch) kind = 'xr-headset';                  // agent inconnu, pas de toucher, WebXR immersif : un casque d’un modèle non reconnu
  else if (touchOnly) kind = bySize();
  else kind = 'other';

  const caps = new Set(capsFor(kind, 'desktop'));
  if (kind === 'computer' && touch) caps.add('pointer:touch');                  // portable tactile
  if ((kind === 'smartphone' || kind === 'tablet') && env.vibrate !== true) caps.delete('haptics');   // pas de vibration : pas de retour haptique
  return { kind, caps: [...caps].sort((a, b) => CAP_ORDER.get(a) - CAP_ORDER.get(b)) };
}

/**
 * Construit la description de l’environnement depuis une vraie fenêtre (navigateur). Seule fonction de ce module qui touche aux API du navigateur,
 * et elle ne plante jamais : une API absente donne une valeur absente.
 * @param {Window} win @param {{vr?:boolean, ar?:boolean}} [xr] résultat de `isSessionSupported` quand on le connaît
 */
/**
 * Lot 3 (banc d'essai, sessions de test) : les gestes qui MANIPULENT une déclaration d'appareil sans jamais la lire pour décider. Gardés ici, dans le module de l'appareil,
 * pour que le serveur n'ait aucune ligne qui lise `user.system` en dehors de la mémorisation (règle de sécurité du lot A, testée par system.test.mjs).
 */
/** Les champs d'un message `hello` ou `mode` qui DÉCLARENT cet appareil (utilisé par les clients simulés du banc d'essai). */
export const declarationFields = (kind, mode) => ({ system: { kind, caps: capsFor(kind, mode) } });
/** Un message sans déclaration d'appareil (un appareil FORCÉ par un billet de test ne se redéclare pas). */
export const withoutDeclaration = (msg) => { const { system, ...rest } = msg; void system; return rest; };
/** Met l'appareil FORCÉ d'un billet de test dans la fiche d'un joueur (écriture : la fiche mémorise, rien n'en décide). */
export function forceDevice(user, device) {
  user.forcedSystem = true;
  user.system = { kind: device.kind, mode: device.mode, caps: [...device.caps], declared: true };
}
/** `{ kind, mode }` de l'appareil forcé d'un joueur (pour le badge « test » et le monitoring), ou rien. */
export function forcedDeviceView(user) {
  if (!user.forcedSystem) return {};
  return { kind: user.system.kind, mode: user.system.mode };
}
/** « classe/mode » tel que le monitoring le montre pour un joueur, ou null. */
export function recordedDevice(userView) {
  if (!userView.system) return null;
  return `${userView.system.kind}/${userView.system.mode}`;
}
/** Texte du journal pour une session de test : `, appareil <classe> / <mode>` ou rien. */
export function describeForcedDevice(user) {
  const d = forcedDeviceView(user);
  if (!d.kind) return '';
  return `, appareil ${d.kind} / ${d.mode}`;
}

/**
 * Lot B (étape 2) : l'appareil d'un JOUEUR tel que le serveur le lit pour RESTREINDRE un rôle (`Role.deviceKinds`) et pour les expressions
 * (`actor.device`, `event.device`, `hasCap`). C'est LA SEULE fonction par laquelle un droit lit `user.system` : elle rend une copie NORMALISÉE
 * (classe du vocabulaire fermé, mode connu, capacités de la liste blanche) ou `null` quand le joueur n'a rien déclaré (client ancien).
 * Règle de sécurité inchangée : cette valeur est DÉCLARÉE par le client, donc falsifiable ; elle ne sert qu'à retirer ou adapter, jamais à accorder.
 * @returns {{kind:string, mode:string, caps:string[]}|null}
 */
export function deviceOf(user) {
  const s = user?.system;
  if (!isPlain(s) || typeof s.kind !== 'string') return null;
  const caps = Array.isArray(s.caps) ? s.caps.filter((c) => typeof c === 'string' && CAP_SET.has(c)).slice(0, MAX_CAPS) : [];
  return { kind: KIND_SET.has(s.kind) ? s.kind : 'other', mode: normalizeMode(s.mode), caps: [...new Set(caps)].sort((a, b) => CAP_ORDER.get(a) - CAP_ORDER.get(b)) };
}

/* ------------------------------------------------------------------ lot D : l'appareil que SIMULE un agent (AgentClass.simulates) */
/** Étiquettes françaises des classes d'appareil (messages du moteur de procédures, journal, banc d'essai). */
export const KIND_LABEL = Object.freeze({ computer: 'ordinateur', smartphone: 'smartphone', tablet: 'tablette', 'xr-headset': 'casque XR', other: 'autre appareil' });
export const kindLabel = (k) => KIND_LABEL[k] ?? String(k).slice(0, 30);

/**
 * Lot D : l'appareil qu'un agent SIMULE (`AgentClass.simulates`, une classe du vocabulaire fermé) : `{ kind, mode, caps }` — un casque simule la VR (`vr`), les autres la page 2D
 * (`desktop`) ; capacités = les estimations de `capsFor` (comme pour un client qui déclare sa classe). Classe inconnue ou absente : `null` (pas d'appareil). Un appareil SIMULÉ
 * n'est pas déclaré par un client : il est fixé par le MODÈLE (le domaine) et ne donne jamais de privilège, il ne fait que restreindre ou adapter l'agent.
 */
export function simulatedDevice(kind) {
  if (typeof kind !== 'string' || !KIND_SET.has(kind)) return null;
  const mode = kind === 'xr-headset' ? 'vr' : 'desktop';
  return { kind, mode, caps: capsFor(kind, mode) };
}

/**
 * Lot D : la locomotion d'un agent qui simule un appareil de capacités `caps`. `declared` = celle de sa classe d'agent (`walk` ou `teleport`), si elle en déclare une.
 *   - sans locomotion déclarée : `teleport` si l'appareil sait se téléporter (un casque), sinon `walk` ;
 *   - avec une locomotion déclarée : gardée si l'appareil la permet (téléportation : `locomotion:teleport` ; marche : clavier, manette ou joystick tactile) ; sinon l'appareil
 *     RESTREINT : l'autre locomotion, ou `walk` si l'appareil n'en offre aucune (autre appareil).
 * Fonction pure. @returns {'walk'|'teleport'}
 */
export function simulatedLocomotion(caps, declared) {
  const list = Array.isArray(caps) ? caps : [];
  const tele = list.includes('locomotion:teleport');
  const walk = ['locomotion:keyboard', 'locomotion:joystick', 'locomotion:touch-joystick'].some((c) => list.includes(c));
  if (declared === 'teleport') return tele ? 'teleport' : 'walk';
  if (declared === 'walk') return walk || !tele ? 'walk' : 'teleport';
  return tele ? 'teleport' : 'walk';
}

/** Lot D : cet utilisateur du monde a-t-il un APPAREIL (clé `device` de son acteur) ? Un humain : toujours (déclaré ou `null`) ; un agent : seulement s'il en simule un. */
export const hasDevice = (user) => !!user && (user.actorKind !== 'agent' || typeof user.simulates === 'string');

export function readEnv(win, xr) {
  const nav = win?.navigator ?? {};
  const mq = (q) => { try { return !!win.matchMedia?.(q).matches; } catch { return false; } };
  return {
    userAgent: String(nav.userAgent ?? ''),
    maxTouchPoints: Number(nav.maxTouchPoints) || 0,
    userAgentDataMobile: typeof nav.userAgentData?.mobile === 'boolean' ? nav.userAgentData.mobile : undefined,
    coarsePointer: mq('(pointer: coarse)'),
    hoverNone: mq('(hover: none)'),
    vibrate: typeof nav.vibrate === 'function',
    screen: { width: Number(win?.screen?.width) || 0, height: Number(win?.screen?.height) || 0 },
    ...(xr ? { xr } : {}),
  };
}
