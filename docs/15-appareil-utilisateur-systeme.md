# 15 — L’appareil de l’utilisateur (lot A, étape 1 du stéréotype « utilisateur-système »)

Ce document décrit ce que le lot A livre : **savoir de quel système se sert l’utilisateur** (ordinateur, smartphone, tablette, casque XR, autre), l’**enregistrer** et l’**analyser**, pour pouvoir plus tard discriminer interactions et comportements et comparer ces conditions.
**L’étape 1 ne change aucun comportement** : elle détecte, normalise, enregistre et analyse. La conception d’ensemble (rôle, expressions, interaction par appareil…) est dans [todo/stereotype-utilisateur-systeme.md](../todo/stereotype-utilisateur-systeme.md).

## 1. Deux notions

| Notion | Valeurs (vocabulaire **fermé**) | Change en cours de session ? |
|---|---|---|
| **Classe d’appareil** (`kind`) | `computer`, `smartphone`, `tablet`, `xr-headset`, `other` | rarement (voir § 4.3) |
| **Mode** (`mode`) | `desktop` (page 2D), `vr`, `ar` | oui (déjà le cas avant le lot) |

Le champ historique `device` (`desktop` / `xr` / `agent`) est **inchangé** : le client continue de l’envoyer (`desktop`) et le serveur le calcule comme avant. `kind` et `mode` sont des champs **nouveaux, à côté**.

**Casques non distingués** (décision de l’utilisateur) : un casque est un `xr-headset`, quel qu’il soit ; **aucun modèle** (Quest, Pico…) n’est détecté pour être gardé, ni envoyé, ni enregistré.
**AR** : un smartphone, une tablette ou un casque en réalité augmentée **gardent leur classe**, le mode devient `ar` (le mode dit comment on s’en sert).

**Capacités** (`caps`, liste blanche) : `pointer:mouse`, `pointer:touch`, `pointer:ray6dof`, `locomotion:keyboard`, `locomotion:joystick`, `locomotion:teleport`, `locomotion:touch-joystick`, `hands:controllers`, `hands:tracking`, `display:2d`, `display:stereo`, `text-input`, `haptics`, `audio`.

## 2. Le module partagé `public/js/system.js`

Module pur (aucune dépendance au navigateur), importé par le client **et** le serveur : un seul vocabulaire.

| Export | Rôle |
|---|---|
| `KINDS`, `MODES`, `CAPS` | les listes fermées (gelées) |
| `normalizeSystem(raw)` | vocabulaire fermé : non-objet → `null` ; `kind` inconnu / mal typé / géant → `other` ; `caps` filtrées sur la liste blanche, dédoublonnées, en ordre canonique, **32 éléments lus au plus** ; ne lit que les propriétés **propres** `kind` et `caps` (`__proto__`, héritage, clés supplémentaires : ignorés) |
| `normalizeMode(m)` | inconnu → `desktop` (comme le serveur l’a toujours fait) |
| `capsFor(kind, mode)` | capacités **estimées** par défaut d’une classe dans un mode |
| `systemForMode(baseKind, mode)` | ce que le client déclare quand le mode change : **VR ⇒ `xr-headset`** ; AR ⇒ la classe de base ; 2D ⇒ la classe de base |
| `detectSystem(env)` | estimation `{ kind, caps }` d’après une **description** de l’environnement (injectable : testable sous Node) |
| `readEnv(window, xr?)` | construit cette description depuis une vraie fenêtre (ne plante jamais) |

### 2.1 Règles de détection (`detectSystem`)

Dans l’ordre (la première qui s’applique) :

1. agent utilisateur de **casque autonome** reconnaissable (`OculusBrowser`, `PicoBrowser`, `PICO 4`, `Quest`, `Oculus`, `Wolvic`, « VR », `Headset`, `Vive`) → `xr-headset` (même si l’agent dit « Mobile », comme celui du Quest) ;
2. `iPhone` / `iPod` → `smartphone` ; `iPad` → `tablet` ; **agent « Mac » avec écran tactile** (plus d’un point de contact : iPadOS en « site pour ordinateur ») → `tablet` ;
3. `Android` : avec « Mobile » → `smartphone`, sans → `tablet` ; `Tablet`, `Silk`, `Kindle` → `tablet` ;
4. `Mobile`, `Windows Phone`, ou `navigator.userAgentData.mobile === true` → `smartphone` ;
5. système de bureau connu (Windows, macOS, Linux, ChromeOS) → `computer` (un portable à écran tactile garde la souris : `computer` et capacité `pointer:touch` en plus) ; **sauf** écran tactile seul (`(pointer: coarse)` + `(hover: none)` + points de contact) → `smartphone` (petit côté < 600 px) ou `tablet` ;
6. agent inconnu, **sans toucher**, avec WebXR `immersive-vr` → `xr-headset` (casque d’un modèle non reconnu) ;
7. agent inconnu, écran tactile seul → `smartphone` / `tablet` selon la taille ;
8. sinon `other` (agent vide ou inconnu).

**Session WebXR entrante** : `immersive-vr` implique `xr-headset` (un ordinateur relié à un casque devient `xr-headset` le temps de la session, puis redevient `computer`) ; `immersive-ar` garde la classe.
La sonde WebXR (`isSessionSupported`) est asynchrone et part après la connexion ; si elle **change** la classe estimée (règle 6 seulement), le client la redéclare (un message `mode` en `desktop` avec `system`).

> **Honnêteté** : ces règles sont testées sur des agents utilisateurs **plausibles écrits à la main** (`test/system.test.mjs`), pas sur de vrais appareils. Elles ont été vues en vrai sur **deux** cas seulement : le navigateur de bureau (`computer`) et l’émulation mobile du navigateur intégré (Android / Pixel, points de contact, pointeur grossier → `smartphone`). **Jamais dans un casque, sur un iPhone, un iPad ou une tablette Android réels.**
> Les capacités par classe (`capsFor`) sont des **estimations raisonnables**, pas des mesures.

## 3. Protocole

### 3.1 Client → serveur

`hello` et `mode` portent un objet **optionnel** `system: { kind, caps }` ; `device` reste envoyé tel quel.

```json
{ "t": "hello", "name": "…", "device": "desktop", "ua": "…", "system": { "kind": "smartphone", "caps": ["pointer:touch", "display:2d", "…"] } }
{ "t": "mode", "mode": "vr", "system": { "kind": "xr-headset", "caps": ["pointer:ray6dof", "…"] } }
```

Un client **ancien** n’envoie pas `system` : rien ne change pour lui (ni dans le serveur, ni dans l’enregistrement, ni dans l’analyse).

### 3.2 Ce que le serveur mémorise

`user.system = { kind, mode, caps, declared: true }`, **seulement** si le client en a envoyé un valide (sinon `null`). `user.device` (`desktop` / `xr`) est calculé comme avant. Les agents ont `system: null` (ils n’ont pas d’appareil).
Le monitoring (`/api/state`) ajoute `system` aux clients **qui en ont un** (jamais pour les anciens clients ni les agents).

**Les messages diffusés aux autres joueurs ne changent pas** : `join`, `user`, `welcome` n’ont ni `system` ni `kind` (testé : mêmes clés qu’avant).

### 3.3 Règle de sécurité : jamais de privilège

L’appareil est **déclaré** : le serveur ne peut rien vérifier. Il ne sert **qu’à l’analyse** (et, aux étapes suivantes, à *adapter* ou *restreindre*). **Aucun code serveur ne décide d’un droit, d’un rôle, d’une limite de débit ou d’un refus d’après lui.** Vérifié de trois façons :

**Seule adaptation actuelle (lot « correctifs »)** : le **texte d’aide** de la page de jeu (`public/js/help.js`) suit la classe détectée côté client — « Toucher : sélectionner / se téléporter · glisser le doigt : regarder » sur `smartphone` et `tablet`, texte clavier / souris pour les autres classes, tableau « Commandes » et bouton « Continuer sur écran » assortis. C’est un texte : le serveur ne le connaît pas, aucun droit ni comportement n’en dépend.

- analyse statique (`test/system.test.mjs`, § 6) : l’appareil n’est lu que par `index.js` (mémoriser, enregistrer, monitoring), `agents.js`, `recorder.js` et `analysis.js` ; aucune ligne qui le lit ne parle de droit, de rôle ou de limite ; `world.js` (rôles, droit d’édition) ne le connaît pas ;
- bout en bout (`test/system-e2e.test.mjs`, § 3) : un client qui se dit casque, éditeur, administrateur (clés `canEdit`, `roles`, `isAdmin`, `__proto__`) a les **mêmes rôles** qu’un ordinateur, se voit **refuser** l’ajout d’objet (`not-editor`), et sa dernière déclaration est seulement retenue pour l’analyse ;
- aucun autre module du client n’importe `system.js` que `main.js` : aucune adaptation de l’interface dans ce lot.

## 4. Enregistrement

| Événement | Champs nouveaux |
|---|---|
| `join` | `kind`, `caps` (quand déclarés ; aussi pour les joueurs déjà connectés au démarrage) |
| `mode` | `kind`, `caps` (quand le joueur a une déclaration) |
| `system` (**nouveau**) | `{ ts, e: 'system', uid, kind, caps }` : la **classe** change en cours de session (pas quand seul le mode change) |

**Jamais enregistrés** : l’agent utilisateur complet (déjà non enregistré, inchangé), un modèle de casque, un numéro de série. Les clés supplémentaires d’une déclaration (`model`, `ua`, `serial`…) sont jetées par la normalisation (testé : aucune trace dans le fichier brut).

### 4.3 Quand la classe change-t-elle ?

Surtout dans le cas **ordinateur relié à un casque** : en entrant en VR le client déclare `xr-headset` ; au retour à la page 2D il redéclare `computer`. L’analyse attribue donc le temps passé en VR à la classe `xr-headset`, et le reste à `computer` (c’est voulu : « avec quel appareil joue-t-on à cet instant »).

## 5. Analyse et exports (`server/analysis.js`)

**Sans information d’appareil dans l’enregistrement, rien n’est ajouté** (testé : mêmes champs, mêmes colonnes ; un enregistrement avec appareil, privé de ces champs, donne la **même analyse au champ nouveau près**, `meta.events` compris).

Quand l’enregistrement contient au moins un `kind` :

- **par joueur** : `system { kind, caps, modes, declared }` (`kinds` si la classe a changé ; `null` pour un agent ou un joueur non déclaré), et `modeSec { desktop, vr, ar }` = temps passé par mode (somme = présence) ;
- **`byDevice`** : `{ source: 'declared', byKind: [ { kind, users, connectedSec, walkedM, teleportM, teleports, idleSec, idleRatio, selections, denied, params, procedures?, modes: [ { mode, …mêmes mesures } ] } ] }`. Classes dans l’ordre `computer`, `smartphone`, `tablet`, `xr-headset`, `other`, puis **`unknown`** (non déclaré : client ancien) et **`agent`** (un agent n’a pas d’appareil). `procedures` (seulement s’il y a des procédures) : `runs`, `success`, `successRate`, `durationSec` (n, moyenne, min, max d’une réussite), `detours`, `detoursPerRun` ;
- **CSV des joueurs** : colonnes `device_kind`, `mode_desktop_s`, `mode_vr_s`, `mode_ar_s` **ajoutées à la fin** (après `actor_kind` / `proc_*` s’il y en a), seulement si `byDevice` existe. `device_kind` vaut `agent` ou `unknown` quand il n’y a pas de déclaration.

**Comment les mesures sont attribuées** : chaque joueur est découpé en **périodes (classe, mode)** entre son arrivée et son départ (mêmes bornes que `connectedSec`). Marche, téléportations et immobilité sont calculées sur les positions de la période ; sélections, refus et réglages (`param`) sont attribués à la période qui les contient ; une **exécution de procédure** compte pour la période où elle **commence** (un acteur par exécution et par période). Aux frontières entre deux périodes, un pas de marche à cheval n’est compté dans aucune des deux (écart inférieur à une seconde de marche par changement ; la somme par appareil est donc proche, pas égale, de la marche totale).

## 6. Monitoring

- Tableau des clients : colonne **Appareil** (« ordinateur », « smartphone », « tablette », « casque XR », « autre » ; « – » sans déclaration) à côté du mode, mise à jour en temps réel ; l’infobulle montre les capacités déclarées.
- Analyse d’un enregistrement : section **« Par appareil et par mode »** (une ligne par classe, avec ses modes en dessous ; colonnes de procédures s’il y en a). Absente d’un ancien enregistrement.
- **Rien n’est modifié ni affiché dans l’interface des joueurs.**

## 7. Tests

| Suite | Vérifie |
|---|---|
| `test/system.test.mjs` (92) | vocabulaire fermé ; détection sur 12 agents utilisateurs plausibles + cas limites ; `readEnv` ; `normalizeSystem` hostile (types faux, 1 Mo, caractères de contrôle, 5 millions de capacités, `__proto__`, héritage, getter piégé) ; `capsFor`, `systemForMode` ; règle « pas de privilège » (analyse statique) |
| `test/system-e2e.test.mjs` (72) | serveur éphémère : ordinateur, smartphone, casque (2D → vr → 2D), ordinateur qui passe en VR (événements `system`), client ancien, menteur, hostile, agent ; messages diffusés inchangés ; aucun privilège ; enregistrement brut (pas d’agent utilisateur ni de modèle) ; analyse (`system`, `modeSec`, `byDevice`) ; CSV ; équivalence avec l’analyse sans appareil ; enregistrement démarré en cours de session ; serveur sans client à appareil |

## 8. Hors périmètre (étapes suivantes)

Appareil lisible par les expressions (`actor.device`, `hasCap`), `Role.deviceKinds`, import XMI du stéréotype `«systemUser»`, interaction ou représentation par appareil, agents qui simulent un appareil (`simulates`), banc d’essai « jouer en tant que casque XR » (lot 3). Distinction entre casques : volontairement absente.
