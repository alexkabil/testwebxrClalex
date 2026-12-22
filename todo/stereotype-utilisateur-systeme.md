# Stéréotype « utilisateur-système » (appareil : ordinateur, smartphone, casque XR, autre)

**Statut : proposition validée en partie le 2026-12-10. L'ÉTAPE 1 (lot A) est RÉALISÉE sur la branche `lot-a-appareil` (voir [docs/15](../docs/15-appareil-utilisateur-systeme.md) et docs/06 § 19). L'ÉTAPE 2 (lot B) est RÉALISÉE sur la branche `lot-b-appareil-modele` (docs/15 § 9, docs/06 § 22, § 9 ci-dessous) ; L’ÉTAPE 3 (lot C) est RÉALISÉE sur la branche `lot-c-interaction-appareil` (docs/15 § 10, docs/06 § 23, § 10 ci-dessous) ; L’ÉTAPE 4 (lot D) est RÉALISÉE sur la branche `lot-d-procedures-agents-appareil` (docs/15 § 11, docs/06 § 24, § 11 ci-dessous). ÉTAPES 1 À 4 FAITES : l’appareil est complet ; reste la vérification sur de vrais appareils.** Décisions de l'utilisateur : (1) on commence par l'**étape 1** du § 5 ;
(2) **on ne distingue pas les casques** entre eux (pas de casque autonome / relié à un PC, pas de modèle Quest / Pico : un seul `xr-headset`) ; (3) l'appareil est **à la fois un attribut et un rôle**, introduits **par étapes**
(attribut lisible par les expressions d'abord, `Role.deviceKinds` ensuite). But : pouvoir **discriminer les interactions et les comportements** selon le système que l'utilisateur tient en main
(navigateur sur ordinateur, smartphone, casque XR, autre à ajouter), et **comparer** ces conditions dans l'analyse.

Ancrage dans MASCARET : l'étape 3 du processus (article de 2012, fig. 3) « établit le lien entre les **périphériques de réalité virtuelle** utilisés par l'utilisateur final et l'environnement ».
Le métamodèle n'a pas encore de concept pour ce lien : c'est ce que propose ce document.

## 1. Ce qui existe déjà dans le code

| Fait | Où |
|---|---|
| Le client déclare `device: 'desktop'` à la connexion, **toujours** (même sur un casque ou un smartphone) | `public/js/main.js:406` (`hello`) |
| Le serveur passe `device` à `'xr'` et `xr` à vrai quand il reçoit `mode` ≠ `desktop` ; `mode` ∈ `desktop`, `vr`, `ar` | `server/index.js:538-542` |
| Le navigateur est stocké (`ua`, 160 caractères) mais **non enregistré** dans les sessions | `server/index.js:333`, monitoring |
| `join` et `mode` sont enregistrés ; l'analyse garde `device` et la liste des `modes` par joueur ; colonne `device` du CSV | `server/recorder.js`, `server/analysis.js` |
| Aucune détection ni adaptation **tactile** : un smartphone est traité comme un ordinateur | `public/js/controls.js` |
| Dans les propriétés d'une classe, `string`, `color`, `ref` ne se modifient pas dans l'info-bulle « faute de clavier en VR » : c'est déjà une **règle par appareil**, codée en dur | docs/06 § 11 |

Deux limites : (1) tout est **déclaré par le client** (WebXR s'exécute dans le navigateur : le serveur ne peut rien vérifier) ; (2) `device` mélange deux idées distinctes, voir § 2.

## 2. Deux notions à séparer

| Notion | Exemples | Change en cours de session ? |
|---|---|---|
| **Classe d'appareil** (`deviceKind`) : le matériel | `computer` (ordinateur), `smartphone`, `tablet`, `xr-headset` (casque XR), `other` | non, en pratique |
| **Mode d'interaction** (`mode`) : comment on s'en sert à l'instant | `desktop` (page 2D), `vr`, `ar` | **oui** : un casque peut afficher la page en 2D, puis entrer en VR |

L'existant (`desktop` / `xr`) est un mélange des deux. Le stéréotype porte la **classe**, et le **mode** reste dynamique (il est déjà enregistré par les événements `mode`).

## 3. Le concept

### 3.1 Dans le métamodèle (M2, paquetage `device`)

- **`DeviceClass`** (déclarée dans le M1, `devices[]`) : `id`, `kind` (vocabulaire de base ci-dessus), `extends` (pour spécialiser : `quest3` étend `xr-headset`), `capabilities[]`, `tags[]`.
  Le vocabulaire de base est **fermé et extensible par le M1** : « autre à implémenter » = déclarer une nouvelle `DeviceClass`, sans toucher au moteur.
- **Capacités** (liste blanche, comme les actions) : `pointer:mouse`, `pointer:touch`, `pointer:ray6dof`, `locomotion:keyboard`, `locomotion:joystick`, `locomotion:teleport`, `locomotion:touch-joystick`,
  `hands:controllers`, `hands:tracking`, `display:2d`, `display:stereo`, `text-input`, `haptics`, `audio`.
- **Stéréotype UML** `«systemUser»` (utilisateur-système), applicable à un `Actor` ou une classe, avec valeurs étiquetées `deviceKind` et `capabilities` : même chemin que le profil de la phase 1b
  ([docs/08](../docs/08-profil-uml-et-import-xmi.md)) pour que l'import XMI le reconnaisse.
- **`ActorRef`** gagne un descripteur optionnel `device { kind, mode, caps }` pour les humains. Pour un **agent**, un champ `simulates` indique l'appareil qu'il imite
  (utile pour comparer des conditions sans casque, et pour le banc d'essai du lot 3).

### 3.2 Là où ça sert

| Couche | Usage |
|---|---|
| **Expressions** (`expr.js`) | `actor.device.kind = 'xr-headset'`, `actor.device.mode = 'vr'`, et une fonction blanche `hasCap(actor, 'text-input')` dans gardes, pré / post-conditions, contraintes |
| **Événements** | `event.device` rempli **par le serveur**, jamais par la charge utile du client |
| **Rôles** | `Role.deviceKinds?` : un rôle peut n'être tenu que depuis certains appareils (par exemple `Observateur` sur ordinateur seulement) |
| **Propriétés** | `Property.editableOn` / exigence de capacité : une chaîne n'est modifiable que si l'appareil a `text-input` (aujourd'hui codé en dur dans `tooltip.js`) |
| **Interaction** | `interaction.byDevice` : surcharges par classe d'appareil (échelle de l'info-bulle, retour de survol, `morph`, pointage au rayon ou au curseur) |
| **Représentation** | niveaux de qualité par appareil (matériau et animations plus légers sur smartphone) — **réalisé au lot E** (`representation.byDevice`, [docs/15 § 12](../docs/15-appareil-utilisateur-systeme.md)) |
| **Procédures** | une étape peut exiger un appareil ; l'**analyse** regroupe par appareil et par mode (comparaison ordinateur / casque sur la même tâche : la visée expérimentale du projet) |
| **Agents** | `AgentClass.simulates` : un agent « casque » téléporte, un agent « ordinateur » marche (cf. `locomotion`, phase 4) |

## 4. Détection et confiance

- Le client **déclare** : `deviceKind` estimé, capacités (`navigator.xr.isSessionSupported`, `navigator.maxTouchPoints`, requêtes média `(pointer: coarse)`, `(hover: none)`, taille d'écran,
  `navigator.userAgentData?.mobile`). **Pas de modèle de casque** (décision du 2026-12-10) : un casque est un `xr-headset`, quel qu'il soit.
- Le serveur **normalise** : vocabulaire fermé, valeurs inconnues → `other`, tailles bornées (`clean`), jamais de texte libre diffusé tel quel.
- **Règle de sécurité : le périphérique déclaré ne donne jamais de privilège**, il ne fait que **restreindre ou adapter** (interface, comportement, analyse). Un client qui mentirait sur son appareil ne gagne aucun droit.
- Le rapport d'analyse marque la source (« déclaré ») ; une session de test peut **forcer** l'appareil (métaadmin, lot 3).
- **Vie privée** : ne pas enregistrer le `ua` complet dans les sessions, seulement la classe d'appareil et le mode.

## 5. Plan de mise en œuvre proposé

| Étape | Contenu | Taille | Comportement modifié ? |
|---|---|---|---|
| **1. Vocabulaire, détection, enregistrement** — **FAIT (lot A, 2026-12-10)** | `deviceKind` + capacités, `hello` enrichi, normalisation serveur, `device` / `mode` dans `join`, colonnes et regroupements par appareil dans l'analyse et le monitoring | **S** | non (le champ `device` existant reste lisible) |
| **2. Dans le modèle** — **FAIT (lot B, 2026-12-15)** | `devices[]` dans le M1, `Role.deviceKinds`, `actor.device` et `event.device` dans `expr.js`, validation, stéréotype `«systemUser»` et import XMI | **M** | seulement avec un domaine qui les déclare (voir § 9 pour l'écart sur `actor.device`) |
| **3. Interaction par appareil** — **FAIT (lot C, 2026-12-15)** | `interaction.byDevice`, éditabilité des propriétés par capacité (remplace la règle codée en dur), adaptation du client (info-bulle, pupitre, déplacements) | **M** | seulement avec un domaine qui les déclare |
| **4. Procédures, agents, banc d'essai** — **FAIT (lot D, 2026-12-15)** | étapes soumises à l'appareil (`deviceKinds`, `requiresCaps`), `AgentClass.simulates`, analyse par appareil et par mode, « jouer en tant que casque XR » (appareil forcé, marqué) dans le banc d'essai du lot 3 | **S à M** | seulement avec un domaine qui les déclare |

Les étapes 1 et 2 sont le socle. Total : **M à L**. Comme pour les phases précédentes, **sans domaine déclarant des appareils, le comportement actuel reste identique** (garde-fou : suites d'équivalence).

## 6. Dépendances

- **Lot 2** (`allowedActions`) : ~~décider si les actions autorisées peuvent dépendre de l'appareil~~ **tranché (étape 0, validé par l'utilisateur) : seulement du rôle**. L'appareil ne fait que restreindre qui **tient** un rôle (`Role.deviceKinds`).
- **Lot 3** (banc d'essai) : c'est là que « tester comme un casque XR » devient pratique, sans casque.
- **Vérification** : un vrai casque reste nécessaire pour valider la détection (jamais fait jusqu'ici).

## 7. Décisions et questions ouvertes

**Tranché (2026-12-10)**
1. **Casques non distingués** : un seul `xr-headset` (ni autonome / relié à un PC, ni modèle). Vocabulaire de base de l'étape 1 : `computer`, `smartphone`, `tablet`, `xr-headset`, `other`.
2. **Modèle de casque non enregistré** (vie privée et simplicité).
3. **Attribut ET rôle, par étapes** : l'étape 1 pose l'attribut (classe d'appareil et mode, enregistrés et analysés) ; l'étape 2 le rend lisible par les expressions et le relie à `Role.deviceKinds`.

**Encore ouvert (réglage par défaut retenu tant que rien n'est dit)**
4. **AR** : un smartphone en réalité augmentée et un casque en passage vidéo gardent leur classe d'appareil, avec `mode = ar` (le mode dit comment on s'en sert).
5. **Tablettes** : classe `tablet` distincte de `smartphone` dans le vocabulaire (elle peut être fusionnée plus tard sans migration, les deux se comportent pareil au départ).

## 8. État après le lot A (étape 1)

**Fait** (détail : [docs/15](../docs/15-appareil-utilisateur-systeme.md), docs/06 § 19) : vocabulaire fermé partagé (`public/js/system.js`), détection côté client, `system` dans `hello` et `mode`, normalisation et mémorisation côté serveur (`user.system`), enregistrement (`kind`, `caps`, événement `system`), analyse par appareil et par mode (`byDevice`, `modeSec`, colonnes CSV conditionnelles), monitoring. **Aucun comportement modifié, aucun privilège.**

**Tranché en route (à valider)** : (a) un ordinateur relié à un casque déclare `xr-headset` pendant la VR et redevient `computer` ensuite ; (b) AR : classe conservée (décision n° 4 confirmée) ; (c) groupes d'analyse `unknown` (non déclaré) et `agent` hors vocabulaire fermé ; (d) les capacités par classe sont des estimations.

**Reste à faire (étapes 2 à 4)** : `devices[]` dans le M1, `Role.deviceKinds`, `actor.device` / `event.device` / `hasCap` dans les expressions, stéréotype `«systemUser»` et import XMI ; `interaction.byDevice`, éditabilité des propriétés par capacité (remplace la règle codée en dur de `tooltip.js`) ; étapes de procédure soumises à l'appareil, `AgentClass.simulates`, « jouer en tant que casque XR » (lot 3).

**Dette de vérification** : détection jamais essayée sur un casque, un iPhone, un iPad ou une tablette Android réels (agents utilisateurs plausibles + émulation mobile du navigateur intégré seulement) ; la VR n'a pas été entrée.

## 9. État après le lot B (étape 2)

**Fait** (détail : [docs/15 § 9](../docs/15-appareil-utilisateur-systeme.md), docs/06 § 22) : `devices[]` (`DeviceClass` : `id`, `kind`, `extends`, `capabilities[]`, `tags[]`, `description`) et `Role.deviceKinds` dans le M1, validés avec chemin JSON + cause, héritage `extends` résolu (cycles et `kind` incompatible refusés) ; `actor.device`, `event.device` (rempli par le serveur) et `hasCap(actor, 'capacité')` dans les expressions (sûreté et budget d'`expr.js` inchangés) ; application de `Role.deviceKinds` au serveur (rôle tenu seulement depuis les appareils listés ; refus `forbidden` avec `cause: 'device'`, journalisé et enregistré ; `inactiveRoles` dans `welcome` / `domainChanged` / `perm` ; `perm` quand un changement de mode change les droits) ; stéréotype `«systemUser»` (XMI, aller-retour) ; couche « appareils » du banc d'essai (cohérence, avertissement pour un rôle que plus aucun appareil déclaré ne peut tenir) ; exemple `docs/guide/exemples/labo-appareils` ; tests `device-model.test.mjs` (137) et `device-model-e2e.test.mjs` (51).

**Décisions de l'utilisateur appliquées** : l'appareil déclaré ne donne **jamais** de privilège ; pas d'`allowedActions` par classe d'appareil (les droits restent liés au rôle) ; `tablet` ≠ `smartphone` ; AR = classe conservée, `mode = ar` ; casques non distingués ; `event.device` rempli par le serveur.

**Le piège « liste vide = tout »** (traité et testé) : un rôle non tenu est **retiré** des rôles effectifs, il n'est ni vidé ni remplacé ; les droits sont une union, donc ils ne peuvent que diminuer ; un acteur sans aucun rôle tenu n'a **aucun** droit (`actions: []`). Propriété vérifiée sur plus de 700 combinaisons.

**Écarts et choix à valider**
1. **`actor.device` devient un objet `{ kind, mode, caps }`** (ou `null`) : avant, la chaîne `desktop` / `xr`, jamais documentée comme lisible. Seul changement visible hors des domaines qui déclarent des appareils ; signalé par le banc d'essai.
2. **`Role.deviceKinds` cite les cinq classes du vocabulaire**, pas les `id` de `devices[]` (le client ne déclare que sa classe, pas un modèle).
3. **Appareil non déclaré (client ancien) : un rôle limité à des appareils n'est pas tenu** (échec fermé) ; **agent et interfaces : tenus comme avant** (pas d'appareil). Un rôle de base `Participant` limité à un appareil est signalé par le banc d'essai comme dangereux.
4. **`deviceKinds` n'est pas un verrou** : un client qui se déclare casque tient les rôles réservés aux casques **que la scène lui a assignés**, pas d'autres (testé). Ne pas compter dessus pour interdire.
5. **`devices[]` décrit, il n'impose rien** : le serveur n'utilise pas ses capacités (l'appareil d'un joueur est celui qu'il déclare) ; elles servent aux contrôles du banc d'essai et aux étapes 3 et 4.
6. **Tests existants modifiés à dessein** : `expr.test.mjs` (liste blanche : 13 fonctions), `system.test.mjs` § 6 (la règle du lot A « world.js ne connaît pas l'appareil » devient « il ne le lit que par `deviceOf` »), `domaincheck.test.mjs` § 11, `xmi.test.mjs` § 11 (domaine « riche » complété). Aucune attente d'`equivalence.test.mjs` ni des suites e2e existantes n'a changé.

**Reste à faire (étapes 3 et 4)** : `interaction.byDevice`, éditabilité des propriétés par capacité (remplace la règle codée en dur de `tooltip.js`), adaptation du client ; étapes de procédure soumises à l'appareil, `AgentClass.simulates`, « jouer en tant que casque XR » dans le banc d'essai.

**Dette de vérification** : aucun casque ni téléphone réels (clients simulés qui *déclarent* une classe) ; aucun vrai modeleur UML pour `«systemUser»` ; interface du joueur avec un rôle non tenu non regardée (message de refus et ligne de journal de `main.js` vérifiés par `node --check` seulement).

## 10. État après le lot C (étape 3)

**Fait** (détail : [docs/15 § 10](../docs/15-appareil-utilisateur-systeme.md), docs/06 § 23) : `interaction.byDevice` dans le M1 (neuf réglages bornés : `tooltipScale`, `hoverFeedback`, `morph`, `pointing`, `panelScale`, `panelHeight`, `help`, `lookSpeed`, `speedScale` ; clés = classes du vocabulaire ou `devices[]`, héritage `extends` et capacités), `Property.editableOn` (capacités exigées, **remplace la règle codée en dur de `tooltip.js`** ; vide = règle d'avant), refus serveur `forbidden` / `cause: 'capability'`, réglages servis dans `welcome` / `domainChanged` / `perm`, client adapté (info-bulle, pupitre, pointage au réticule, vitesses, `morph`, saisie de texte), **aide selon la classe ET le mode** (clavier / souris, toucher, manettes VR, AR), banc d'essai (statique et dynamique), XMI (`editableOn`, `interactionByDevice`), exemple `labo-interaction`, tests `interaction-device.test.mjs` (138) et `interaction-device-e2e.test.mjs` (60).

**Décisions prises en route (à valider)** : `byDevice` au niveau du domaine ; `editableOn` = capacités toutes exigées, **vide = règle d'avant** (donc une chaîne reste en lecture seule tant que le domaine ne dit pas `["text-input"]`) ; `pointing: 'ray'` = centre de l'écran en 2D ; pas de joystick tactile ; XMI : un JSON dans une étiquette du modèle.

**Reste à faire (étape 4)** : étapes de procédure soumises à l'appareil, `AgentClass.simulates`, « jouer en tant que casque XR » dans le banc d'essai ; représentation par appareil (niveaux de qualité).

**Dette de vérification** : aucun casque, téléphone ni tablette réels ; l'émulation « tablette » du navigateur intégré n'est pas détectée comme tablette ; VR / AR jamais vus (aide en toast, `panelHeight`, `speedScale`) ; retour de survol supprimé et `pointing: 'ray'` + clic sur un objet jamais vus ; interface du joueur avec un rôle non tenu : **regardée au lot C** (ligne de journal « Rôle non tenu… » du `perm` et refus de rôle) seulement par le protocole et le code ; défaut préexistant : `writableBy` ignore les rôles assignés par la scène (docs/15 § 10.9).

## 11. État après le lot D (étape 4) — l'appareil est complet

**Fait** (détail : [docs/15 § 11](../docs/15-appareil-utilisateur-systeme.md), docs/06 § 24) : `deviceKinds` / `requiresCaps` sur la procédure et l'étape (cumul ET ; **observé, jamais imposé** — sauf, depuis le lot M2, dans une procédure à `enforceSteps` ([docs/10](../docs/10-activites-et-procedures.md) § 11) : l'étape est marquée `step.end.device`, `offDevice`, événement `step.device` ; non faisable pour les agents), `AgentClass.simulates` (locomotion déduite de l'appareil, `actor.device` / `hasCap`, `interaction.byDevice` : vitesse, regard, survol ; rôles à `deviceKinds` : le filtre ne peut qu'ôter), analyse des procédures **par appareil et par mode** (réussites, abandons, durées, détours, hors appareil ; agents simulés à part), marque **« forcé »** (billet de test) partout, menu d'appareil et raccourcis de l'administration, couche « appareils » du banc d'essai (10 constats statiques ; participants simulés qui simulent ; billet forcé joué dans le serveur éphémère), XMI (`simulates`), exemple `labo-casque`, tests `procedure-device.test.mjs` (132) et `procedure-device-e2e.test.mjs` (51).

**Décisions prises en route (à valider)** : exigences cumulées procédure ET étape ; l'étape n'est pas bloquée (seuls les agents l'évitent) ; `simulates` = une des cinq classes (pas un `id` de `devices[]`) ; agent **sans** `simulates` : rôles tenus comme au lot B, **avec** : le filtre s'applique ; **le mode forcé tient** dans une session de test ; exigences de procédure hors XMI (les procédures n'ont pas de profil UML).

**Tranché (question « À décider » du TODO)** : droits dépendant de l'appareil = **non** (les droits restent liés au rôle seul ; l'appareil retire, adapte ou marque).

**Reste à faire** : représentation par appareil (niveaux de qualité : matériau et animations plus légers sur smartphone) ; vérification sur de vrais appareils.

**Dette de vérification** : **casque, téléphone, tablette réels jamais essayés** (déclarations simulées par des clients scriptés ; un appareil forcé ou simulé n'est pas un appareil) ; interface d'administration (menu, raccourcis, boutons grisés, billet, badge, monitoring, tableau « Procédures par appareil ») vue à la main dans le navigateur intégré seulement ; vrai modeleur UML jamais utilisé ; défaut préexistant non corrigé : `writableBy` ignore les rôles assignés par la scène.

## 12. État après le lot E — la représentation par appareil est faite

**Fait** (détail : [docs/15 § 12](../docs/15-appareil-utilisateur-systeme.md), [docs/16 § 11](../docs/16-droits-par-role.md), docs/06 § 25) : `representation.byDevice` dans le M1 (quatre réglages bornés : `maxPixelRatio`, `xrScale`, `materials`, `animations` ; mêmes clés, même résolution et même héritage `extends` que `interaction.byDevice`), servi au client avec les réglages du lot C (champ `representation` de `welcome`, `domainChanged`, `perm`, absent sans bloc), appliqué par le client (`materials.js`, `scene.js`, `main.js`), XMI (étiquette `representationByDevice`), banc d’essai (réglage inconnu = avertissement ; vérification dynamique de ce que le serveur sert), exemple `labo-interaction`. **Correctif** du défaut préexistant « `writableBy` ignore les rôles de scène » : `World.setParam` et l’info-bulle lisent les rôles effectifs (champ `effectiveRoles`).

**Décisions prises en route (à valider)** : bloc **séparé** `representation` plutôt qu’une extension de `interaction` (le rendu n’est pas de l’interaction ; les deux listes blanches restent fermées l’une à l’autre) ; pas de réglage d’**ombres** (l’application n’en dessine aucune) ni d’anticrénelage (fixé à la création du contexte, avant que le serveur ne parle) ; `maxPixelRatio` est un **plafond** (jamais relevé au-delà de 2) ; `xrScale` ne s’applique qu’**entre deux séances** immersives (impossible en séance) ; `animations: 'reduced'` = mouvements calculés oui, clips de modèles non.

**Reste à faire** : la **vérification sur de vrais appareils** (casque, téléphone, tablette), y compris la mesure du gain réel des niveaux de qualité.

**Dette de vérification** : voir [TODO § 5](TODO.md) (lot E).

