# 15 — L’appareil de l’utilisateur (lots A et B, étapes 1 et 2 du stéréotype « utilisateur-système »)

Ce document décrit ce que le lot A livre : **savoir de quel système se sert l’utilisateur** (ordinateur, smartphone, tablette, casque XR, autre), l’**enregistrer** et l’**analyser**, pour pouvoir plus tard discriminer interactions et comportements et comparer ces conditions.
**L’étape 1 ne change aucun comportement** : elle détecte, normalise, enregistre et analyse. **L’étape 2 (lot B, § 9 ci-dessous) met l’appareil dans le modèle** : classes d’appareil, rôles limités à certains appareils, lecture par les expressions — toujours sans jamais donner un privilège. La conception d’ensemble (rôle, expressions, interaction par appareil…) est dans [todo/stereotype-utilisateur-systeme.md](../todo/stereotype-utilisateur-systeme.md).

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

> **Depuis le lot B (§ 9)** : l’appareil peut aussi **retirer** un rôle (`Role.deviceKinds`) ; ce qui suit décrit l’état du lot A, et la règle reste : **aucun privilège ne dépend de l’appareil**, seulement des restrictions. L’analyse statique ci-dessous a été adaptée : les droits lisent l’appareil par **une seule fonction**, `deviceOf` (`test/system.test.mjs` § 6).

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

## 8. Hors périmètre du lot A

Ce que le lot A laissait aux étapes suivantes : l’appareil lisible par les expressions (`actor.device`, `hasCap`), `Role.deviceKinds`, l’import XMI du stéréotype `«systemUser»` — **faits au lot B (§ 9)** — ; l’interaction ou la représentation par appareil (étape 3), les agents qui simulent un appareil (`simulates`) et le banc d’essai « jouer en tant que casque XR » (étape 4) restent à faire. Distinction entre casques : volontairement absente.

## 9. Lot B : l’appareil dans le modèle (étape 2)

> **Règle inchangée, énoncée une fois** : l’appareil est **déclaré par le client**, donc falsifiable. Il ne donne **jamais** de privilège : il ne fait que **retirer** un rôle assigné ou **adapter** une règle du modèle. Un client qui ment ne peut atteindre que ce que l’administrateur lui a déjà assigné.

### 9.1 Dans le M1 : `devices[]` et `Role.deviceKinds`

```json
"devices": [
  { "id": "poste",        "kind": "computer",   "capabilities": ["pointer:mouse", "text-input"], "tags": ["bureau"] },
  { "id": "casque",       "kind": "xr-headset", "capabilities": ["pointer:ray6dof", "locomotion:teleport"] },
  { "id": "casque-mains", "extends": "casque",   "capabilities": ["hands:tracking"] }
],
"organisation": { "roles": [
  { "id": "Operateur", "actorKind": "any", "deviceKinds": ["computer", "xr-headset"], "allowedActions": ["select", "deselect", "setParam"] }
] }
```

| Champ | Règle |
|---|---|
| `devices[].id` | identifiant du modèle, unique |
| `devices[].kind` | une des cinq classes du vocabulaire fermé (`computer`, `smartphone`, `tablet`, `xr-headset`, `other`). **Obligatoire** sans `extends` ; hérité du parent sinon ; s’il est redéclaré, il doit **être celui du parent** (« une classe d’appareil spécialise celle de son parent, elle n’en change pas ») |
| `devices[].extends` | une autre classe d’appareil du domaine ; **cycle refusé** (erreur `devices[i].extends` : `cycle d'héritage : a → b → a`) |
| `devices[].capabilities` | liste blanche du § 1 (une capacité inconnue est une **erreur** `devices[i].capabilities[j]` ; un doublon, un avertissement) ; **cumulées** le long de l’héritage, parent d’abord |
| `devices[].tags`, `description` | identifiants libres (8 au plus) ; texte |
| `Role.deviceKinds` | classes d’appareil (**les cinq classes**, pas les identifiants de `devices[]`) depuis lesquelles le rôle est **tenu**. **Absent ou vide = tenu de partout** (même règle que `allowedActions`) ; une classe inconnue est une erreur `organisation.roles[i].deviceKinds[j]` ; avertissement pour `Admin`, `Moniteur`, `MetaAdmin` (une interface n’a pas d’appareil : sans effet) |

Chaque erreur donne **le chemin JSON et la cause** (`validateDomain`). Un domaine **sans** `devices` se relit **à l’identique** (aucune clé en plus). `resolveDevice(domaine, id)` donne la classe « à plat » : `kind` hérité, capacités et tags cumulés, chaîne d’héritage.
**À quoi sert `devices[]` aujourd’hui** : à **décrire** ce que le domaine prévoit (banc d’essai : cohérence avec les rôles, § 9.7 ; étapes suivantes : interaction par appareil). Le serveur ne s’en sert pas pour décider quoi que ce soit : l’appareil d’un joueur est celui qu’il **déclare** (classe et capacités), pas une des classes du domaine.

### 9.2 Ce que fait `Role.deviceKinds`

Pour tout acteur, `effectiveRoles(acteur, rôlesDuModèle)` ne garde que les rôles **tenus depuis son appareil** (`heldFromDevice`) :

| Acteur | Rôle avec `deviceKinds` non vide |
|---|---|
| **joueur humain, appareil déclaré** | tenu **seulement si** sa classe est dans la liste |
| **joueur humain, appareil non déclaré** (client ancien) | **non tenu** (échec fermé : omettre sa déclaration ne rend aucun rôle) |
| **agent** (pas d’appareil, pas de champ `simulates` avant l’étape 4) | **tenu comme avant** (le comportement d’aujourd’hui) |
| **interface** (administration, monitoring, MetaAdmin) | tenu comme avant |

Un rôle **sans** `deviceKinds` n’est jamais touché : **sans domaine qui déclare des restrictions, rien ne change** (suites d’équivalence et suites e2e existantes inchangées).

### 9.3 Le piège « liste vide = tout permis » : comportement retenu et testé

Les droits (lot 2, [16](16-droits-par-role.md)) sont l’**union** des rôles tenus ; un rôle à liste d’actions **vide ou absente** permet **tout**. Retirer un rôle ne peut donc **jamais** élargir les droits : on retire un terme d’une union. Les deux risques qu’il fallait écarter :

1. **Un rôle non tenu ne doit pas devenir « sans restriction »** (par exemple en se retrouvant avec une liste vide, ou en étant lu comme un rôle inconnu, qui n’est pas restreint). Le rôle est **retiré de la liste des rôles effectifs**, point. Un rôle `Observateur` à liste vide réservé aux ordinateurs ne donne donc **pas** « tout » depuis un téléphone : il ne donne rien.
2. **Un acteur qui n’a plus aucun rôle n’a plus aucun droit** : `actionsOf` rend `[]` (pas `null` = « tout »), `mayDo` refuse tout sauf les messages d’infrastructure (`hello`, `pose`, `ping`, `mode`…). C’est la règle « aucun rôle effectif ⇒ rien » du lot 2, appliquée telle quelle.

**Testé** (`test/device-model.test.mjs` § 4) : sur plus de 700 combinaisons (ensembles de rôles × classes d’appareil, `null`, absent, valeurs absurdes × humain / agent × 4 variantes du modèle dont un rôle de base lui-même limité), les actions permises avec le filtre d’appareil sont **toujours incluses** dans celles du même acteur sans filtre ; et une **mutation** qui ferait d’un rôle non tenu un rôle « inconnu » (essayée à la main pendant le lot, pas automatisée) fait échouer ces tests. Et de bout en bout (`test/device-model-e2e.test.mjs` § 4) : une même personne ne voit pas `actions` absent (tout) depuis un smartphone.

> **Limite à connaître** : `deviceKinds` est un **filtre sur des rôles assignés**, pas un verrou. Si la scène assigne `Operateur` à tous les joueurs et le limite aux casques, un client qui **déclare** `xr-headset` tient `Operateur` : c’est ce que l’administrateur a prévu pour les casques, et rien de plus (testé : un client qui ajoute `roles`, `canEdit`, `isAdmin` à sa déclaration n’obtient ni rôle, ni droit d’éditeur, ni action d’administration). **Pour interdire quelque chose à quelqu’un, ne le lui assignez pas** : ne comptez pas sur l’honnêteté de l’appareil déclaré.

### 9.4 Dans les expressions

| Écriture | Sens |
|---|---|
| `actor.device` | l’appareil **déclaré** du joueur : objet `{ kind, mode, caps }` lu **dans la fiche du serveur** (`deviceOf`) ; `null` sans déclaration, et pour un agent |
| `actor.device.kind`, `.mode`, `.caps` | classe (vocabulaire fermé : une classe inconnue vaut `other`), mode (`desktop` / `vr` / `ar`), liste des capacités de la liste blanche |
| `event.device` | l’appareil de l’acteur de l’événement, rempli **par le serveur** ; une charge utile ou une référence d’acteur qui prétend le contraire est ignorée (testé) ; `null` sans acteur humain déclaré |
| `hasCap(actor, 'text-input')` | vrai si l’appareil déclaré a cette capacité ; **faux** sans appareil déclaré ; accepte aussi `hasCap(event.device, …)` |
| `role(actor, 'R')`, `actor.roles` | ne listent un rôle à `deviceKinds` que s’il est **tenu depuis l’appareil** de l’acteur |

Disponible dans les **gardes**, **pré- et post-conditions** de procédure et d’étape, **contraintes de classe** et **buts** d’agents. Une capacité écrite en toutes lettres hors de la liste blanche est une **erreur d’analyse** (`unknown-capability`, avec la position) ; `actor.device.modele` est un avertissement (« champ inconnu pour un appareil »). **Sûreté et budget d’`expr.js` inchangés** : pas d’`eval`, noms interdits refusés, 2000 nœuds ; `hasCap` coûte un nœud par 16 capacités.

> **Écart avec avant le lot B** : `actor.device` valait une **chaîne** (`desktop` / `xr`) ; c’est maintenant un **objet** (ou `null`). La chaîne n’avait jamais été documentée comme lisible par les expressions, et le banc d’essai déconseillait déjà de s’en servir ; une garde `actor.device = 'xr'` n’est donc plus jamais vraie, et le banc d’essai le signale (avertissement `device-dependent-expression`). `user.device` (chaîne) existe toujours côté serveur, pour l’enregistrement et les anciens messages.

### 9.5 Côté serveur : appliquer, expliquer, informer

- **Appareil lu par une seule fonction** : `deviceOf(user)` (`public/js/system.js`) rend une **copie normalisée** de ce que le serveur a mémorisé (`user.system`). `World.actorOf` l’ajoute à l’acteur d’un joueur **humain** (clé `device`, `null` si non déclaré) ; `ActivityEngine.resolve` et `BehaviorEngine.actorView` font de même. Un agent n’a **pas** la clé : c’est ce qui lui garde le comportement d’avant (et prépare `simulates`, étape 4).
- **Refus lisible** : une action refusée **à cause de l’appareil** (elle serait permise sans le filtre d’appareil) reçoit `{ t: 'deny', reason: 'forbidden', action, owner: null, cause: 'device', roles: [{ role, deviceKinds }] }` (un refus ordinaire reste identique). Journal : `Action « select » refusée (forbidden) : les rôles Participant ne la permettent pas ; rôle Pilote non tenu depuis cet appareil (ordinateur ; réservé à : casque XR)`. Enregistrement : `{ e: 'deny', …, cause: 'device', roles: ['Pilote'] }` (l’analyse compte toujours le refus dans `denied`).
- **Informer** : `welcome`, `domainChanged` et `perm` portent `inactiveRoles: [{ role, deviceKinds }]` **seulement s’il y en a** (messages identiques à ceux d’avant sinon) ; `welcome.domain.roles[]` porte `deviceKinds` pour les rôles qui en ont. Le client en tire une ligne de journal et un message de refus plus clair ; **aucune adaptation de l’interface** (étape 3).
- **Le mode change, les droits suivent** : un ordinateur qui entre en VR déclare `xr-headset` (§ 4.3) et **gagne** les rôles réservés aux casques ; il les **perd** au retour. Quand les droits d’un joueur changent ainsi, il reçoit un message `perm` (et le journal une ligne) ; **seulement si le domaine restreint des rôles par appareil** (sinon : aucun message de plus).
- **Journal de démarrage** : `Droits (deviceKinds) : Pilote tenu seulement depuis xr-headset, … ; l'appareil est DÉCLARÉ par le client : il retire un rôle assigné, il n'en donne jamais`.
- **Sessions de test** (lot 3) : un appareil **forcé** par un billet passe par le même chemin (`user.system` forcé) ; « jouer en tant que casque » complet reste l’étape 4.

### 9.6 Stéréotype UML `«systemUser»` et import XMI

Applicable à une `Class` **ou** un `Actor`. Étiquettes : `deviceKind`, `capabilities` (liste), `tags`, `description` ; `generalization` vers un autre `«systemUser»` = `extends`. `«roleClass»` gagne l’étiquette `deviceKinds`. Import tolérant (classe ou capacité inconnue : avertissement, valeur retirée ; cycle coupé ; un appareil n’est jamais une classe d’entité) ; export `domainToXmi` complet et **aller-retour identique** (`test/xmi.test.mjs` § 11, domaine « riche » complété). Détails : [08](08-profil-uml-et-import-xmi.md) § 2.1 et 2.2.

### 9.7 Banc d’essai

- **Couche « appareils », partie statique** : décrit `devices[]` et les rôles par appareil (informations) ; **avertit** d’un rôle que **plus aucun appareil déclaré ne peut tenir** (`role-no-device`), d’un rôle de base `Participant` limité à un appareil (`participant-device-limited` : les autres appareils n’auraient aucun droit) ; classe les expressions qui lisent l’appareil (information : `device-aware-expression`) ; avertit de la forme d’avant `actor.device = 'xr'` (`device-dependent-expression`). `devices[]` ou `deviceKinds` invalides : erreur précise de la couche « structure ».
- **Partie dynamique** : sans dépendance à l’appareil dans le modèle, la vérification du lot 3 est **inchangée** (six combinaisons, mêmes droits, sinon échec). Avec un modèle qui en dépend, les droits **diffèrent légitimement** : le banc vérifie alors que les droits servis sont **ceux que calcule le modèle** pour cet appareil (`device-rights-mismatch`), qu’**aucun appareil n’a plus de droits** que sans filtre d’appareil (`device-privilege`) et que la déclaration est enregistrée.
- Pas encore de « jouer en tant que casque » complet (étape 4).

### 9.8 Exemple

`docs/guide/exemples/labo-appareils.xrm.json` (+ `.xrs.json`) : quatre classes d’appareil (dont `casque-mains` qui étend `casque`), un rôle `Operateur` tenu seulement depuis un ordinateur ou un casque, une procédure dont une étape lit `hasCap`. Pas à pas : [guide, chapitre 6](guide/06-roles-droits-appareils.md).

### 9.9 Tests

| Suite | Vérifie |
|---|---|
| `test/device-model.test.mjs` (**137**) | validation de `devices[]` et `deviceKinds` (chemins et causes), héritage, cycles, `hasCap` / `actor.device` / `event.device` (sûreté, budget, appareil piégé), **monotonie des droits**, `deviceOf`, moteur de machines (gardes, charge utile falsifiée, agents), XMI, banc statique, exemple versionné |
| `test/device-model-e2e.test.mjs` (**51**) | serveur éphémère : ordinateur / casque / smartphone / client ancien, refus lisible et journalisé et enregistré, ordinateur qui entre en VR, adaptation par garde (`event.device.mode`), **client qui ment**, piège « liste vide », agent sans appareil, exemple versionné chargé, sans domaine et avec `monde-initial` : rien ne change |

### 9.10 Écarts avec la fiche et décisions prises en route

1. **`actor.device` n’est plus une chaîne** (§ 9.4). Seul changement de comportement hors des domaines qui déclarent des appareils, et il ne touche que les expressions qui lisaient `actor.device` directement.
2. **`Role.deviceKinds` cite les cinq classes**, pas les `id` de `devices[]` : l’appareil déclaré par un client est une classe du vocabulaire (pas de modèle de casque). `devices[]` décrit ce que le domaine prévoit ; il ne contraint pas ce que le client déclare.
3. **Appareil non déclaré = rôle limité non tenu** ; **agent = tenu comme avant** ; **interface = tenue comme avant** (§ 9.2). Choix du lot, à valider.
4. **`expr.js` garde une copie des noms de capacités** (`HASCAP_NAMES`) pour ne rien importer ; un test vérifie l’égalité avec `system.js`. `metamodel.js`, lui, importe `KINDS` et `CAPS` de `system.js` (vocabulaire seulement).
5. **Tests existants modifiés** (attentes qui énonçaient la règle du lot A et que le lot B change à dessein) : `test/expr.test.mjs` (liste blanche : 13 fonctions avec `hasCap`) ; `test/system.test.mjs` § 6 (« world.js ne connaît pas l’appareil » devient « world.js ne le lit que par `deviceOf` » ; `metamodel.js` importe le vocabulaire) ; `test/domaincheck.test.mjs` § 11 (la couche dit « étapes 3 et 4 », et `Role.deviceKinds` existe maintenant). Aucune attente de `test/equivalence.test.mjs` ni des suites e2e existantes n’a changé.
6. **Pas de `allowedActions` par classe d’appareil** (décision de l’utilisateur) : les droits restent liés au rôle seul.

### 9.11 Non vérifié

- Aucun **casque** ni **téléphone** réels : tout est joué par des clients simulés qui *déclarent* une classe.
- Aucun **vrai modeleur UML** : le stéréotype `«systemUser»` n’a été lu que sur des XMI écrits à la main et par l’exporteur du dépôt.
- L’interface du joueur n’a pas été regardée avec un rôle non tenu (message de refus et ligne de journal ajoutés dans `main.js`, vérifiés par `node --check` seulement ; le message `perm` et le refus sont vérifiés côté protocole).
