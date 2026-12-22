# 15 — L’appareil de l’utilisateur (lots A, B, C, D et E, étapes 1 à 4 du stéréotype « utilisateur-système » et représentation par appareil)

Ce document décrit ce que le lot A livre : **savoir de quel système se sert l’utilisateur** (ordinateur, smartphone, tablette, casque XR, autre), l’**enregistrer** et l’**analyser**, pour pouvoir plus tard discriminer interactions et comportements et comparer ces conditions.
**L’étape 1 ne change aucun comportement** : elle détecte, normalise, enregistre et analyse. **L’étape 2 (lot B, § 9 ci-dessous) met l’appareil dans le modèle** : classes d’appareil, rôles limités à certains appareils, lecture par les expressions — toujours sans jamais donner un privilège. **L’étape 3 (lot C, § 10) adapte l’interaction** : réglages par classe d’appareil (`interaction.byDevice`), propriétés modifiables selon les capacités (`Property.editableOn`), aide par classe et par mode. **L’étape 4 (lot D, § 11) complète l’appareil** : une étape de procédure peut exiger un appareil (observé ; refusé seulement dans une procédure imposée, lot M2), un agent peut en simuler un (`AgentClass.simulates`), l’analyse compare les procédures par appareil et par mode, et « jouer en tant que casque XR » force la déclaration d’une session de test (marquée « forcée »). La conception d’ensemble (rôle, expressions, interaction par appareil…) est dans [todo/stereotype-utilisateur-systeme.md](../todo/stereotype-utilisateur-systeme.md).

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

Ce que le lot A laissait aux étapes suivantes : l’appareil lisible par les expressions (`actor.device`, `hasCap`), `Role.deviceKinds`, l’import XMI du stéréotype `«systemUser»` — **faits au lot B (§ 9)** — ; l’interaction par appareil (étape 3 : **faite au lot C, § 10** ; la représentation par appareil reste à faire), les agents qui simulent un appareil (`simulates`) et le banc d’essai « jouer en tant que casque XR » (étape 4 : **faits au lot D, § 11**). Distinction entre casques : volontairement absente.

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

## 10. Lot C : l’interaction s’adapte à l’appareil (étape 3)

> **Règle inchangée** : l’appareil est **déclaré** par le client, donc falsifiable. Les réglages ci-dessous **adaptent l’interface** ou **restreignent** une écriture ; ils ne donnent **jamais** un droit. Un client qui ment ne reçoit que des réglages d’interface, et ne peut écrire que ce que son rôle lui permettait déjà. **Sans domaine qui les déclare, le comportement est identique à celui d’avant** (suites d’équivalence et suites e2e existantes inchangées).

### 10.1 `interaction.byDevice` (M1)

Une clé **de premier niveau** du domaine : `"interaction": { "byDevice": { <clé>: { réglages } } }`. La clé est **une des cinq classes** du vocabulaire (`smartphone`…) **ou l’identifiant d’une classe d’appareil de `devices[]`** (lot B). Liste blanche de neuf réglages, tous **bornés** (jamais de texte libre) :

| Réglage | Type et bornes | Défaut (= avant) | Effet côté client |
|---|---|---|---|
| `tooltipScale` | nombre 0,5 à 3 | 1 | taille de l’info-bulle (`tooltip.js`) |
| `hoverFeedback` | booléen | vrai | faux : ni halo local, ni survol du pupitre, ni impulsion de manette, ni curseur « main », **ni diffusion du survol** aux autres joueurs (au toucher, le « survol » reste collé au dernier doigt posé) ; la sélection et l’info-bulle de l’objet pointé restent |
| `morph` | booléen | vrai | faux : un objet tenu ne change ni de forme ni de taille sur CET appareil (l’attribut `morph` de l’objet reste exigé en plus) |
| `pointing` | `cursor` ou `ray` | `cursor` | en page 2D : `cursor` = sous le curseur ou le doigt ; `ray` = **au centre de l’écran** (réticule) ; sans effet en VR / AR (rayon des manettes) |
| `panelScale` | nombre 0,5 à 2,5 | 1 | taille de la tablette du pupitre 3D (le pied ne grossit pas) |
| `panelHeight` | nombre 0,5 à 2 (m) | (celle de la scène) | hauteur de la tablette du pupitre |
| `help` | booléen | vrai | faux : pas de texte d’aide en bas de l’écran |
| `lookSpeed` | nombre 0,3 à 3 | 1 | sensibilité du regard au glissement (souris ou doigt) |
| `speedScale` | nombre 0,5 à 2 | 1 | multiplicateur de la vitesse choisie par le joueur (clavier et sticks) |

**Validation** (`validateDomain`, chemin JSON + cause) : clé inconnue (`interaction.byDevice.telephone` : « classe d’appareil inconnue … attendu : computer, smartphone, … ou un identifiant de devices[] : … ») ; valeur hors bornes (`…tooltipScale` : « nombre entre 0.5 et 3 attendu (reçu : 9) ») ; mauvais type ; énuméré hors liste ; identifiant de `devices[]` qui prend le nom d’une autre classe du vocabulaire (« ambigu ») ; trop d’entrées. **Un réglage inconnu est un avertissement** (ignoré, jamais gardé), comme les autres clés inconnues du M1. Sans `interaction`, le domaine normalisé n’a pas cette clé.

**Résolution** (`interactionFor(domaine, appareil)`, fonction pure) pour l’appareil **déclaré** `{ kind, caps }`, du plus général au plus précis (le dernier l’emporte, réglage par réglage) :
1. l’entrée de la **classe du vocabulaire** (`byDevice.smartphone`) ;
2. pour chaque classe de `devices[]` **de cette classe dont toutes les capacités sont déclarées** par l’appareil : sa chaîne d’héritage (`extends`), racine d’abord. Les classes plus profondes passent après les moins profondes ; à égalité, l’ordre du document. Un enfant hérite donc des réglages de son parent et peut les redéfinir.

Appareil non déclaré (client ancien) : `{}` (le comportement d’avant). **Exemple** : `casque` (`pointer:ray6dof`) et `casque-mains` (qui l’étend, `hands:tracking`) ; un casque qui ne déclare pas `hands:tracking` ne reçoit que l’entrée de `casque`.

**Servi au client** : `welcome`, `domainChanged` et `perm` portent `interaction: { … }` — **seulement ses réglages à lui**, partiels, relus et bornés (`sanitizeInteraction`) — et seulement quand il y en a (messages identiques à ceux d’avant sinon). Quand un changement de **mode** change les réglages (un casque qui entre en VR correspond à une classe d’appareil plus précise), le serveur envoie un `perm` (même mécanisme que les rôles du lot B) ; le tableau `byDevice` complet n’est jamais envoyé. Le client relit encore ce qu’il reçoit (`withInteractionDefaults`) : aucune valeur du réseau n’est crue.

### 10.2 `Property.editableOn` : modifiable selon les capacités

Facultatif sur une propriété : une liste de **capacités** du vocabulaire fermé (§ 1) que l’appareil doit **toutes** déclarer pour modifier la propriété. Validation : capacité inconnue = erreur (`classes[0].properties[1].editableOn[1]`) ; doublon = avertissement ; `color` et `ref` n’ont pas d’interface de saisie : avertissement « sans effet ».

`editableOnDevice(propriété, capacités)` (`metamodel.js`) **remplace la règle codée en dur de `tooltip.js`** :

| `editableOn` | Résultat |
|---|---|
| absent ou vide | **la règle d’avant, identique** : booléen, entier, décimal, énuméré modifiables depuis tout appareil ; texte, couleur, référence non (testé sur tous les types et tous les appareils, y compris non déclaré) |
| liste non vide | modifiable seulement si l’appareil déclare **toutes** ces capacités (appareil non déclaré = aucune capacité : échec fermé) |

Pour qu’un texte soit modifiable, le domaine écrit donc `"editableOn": ["text-input"]` ; l’info-bulle propose alors un bouton qui ouvre une petite saisie (champ HTML borné à 200 caractères ; en VR elle n’existe pas, et la capacité non plus). Une propriété non modifiable depuis l’appareil s’affiche **en lecture seule avec la capacité qui manque** (« NOTE · EXIGE TEXT-INPUT »).

**Côté serveur** : `World.setParam` refuse l’écriture, **après** le droit de rôle et la règle du propriétaire, par `{ t: 'deny', reason: 'forbidden', action: 'setParam', cause: 'capability', property, needs: [capacités] }`. Journal : `Réglage d'objet refusé (forbidden — note : exige la capacité text-input, que cet appareil n'a pas ; appareil : casque XR, capacités déclarées : …)` ; enregistrement : `{ e: 'deny', reason: 'forbidden', action: 'setParam', cause: 'capability', property }`. Un agent et une interface n’ont pas d’appareil : **comme avant** ; un client qui ne déclare rien est **refusé** (échec fermé, comme `deviceKinds`). Seul `setParam` d’un joueur est concerné : les écritures du moteur (machines, procédures) et de l’administration ne le sont pas. **Aucun droit en plus** : la cause « capability » n’est donnée que si le rôle aurait permis l’écriture ; un test parcourt les combinaisons appareil × rôles × propriété et vérifie que ce que permet `editableOn` est toujours inclus dans ce que permet le même domaine sans lui.

### 10.3 Ce que le client fait (`public/js/`)

| Module | Adaptation |
|---|---|
| `tooltip.js` | `setScale` ; propriétés modifiables d’après `edit.canEdit` (les capacités DÉCLARÉES : `sysFor(mode).caps`) ; texte : bouton de saisie ; lecture seule avec la capacité manquante |
| `panel3d.js` | `setScale` (la tablette, pas le pied) ; hauteur `panelHeight` |
| `controls.js` | `setInteraction` : `hoverFeedback`, `pointing` (visée au centre + réticule), `lookSpeed`, `speedScale` |
| `scene.js` | `morphOn` |
| `main.js` | lit `interaction` de `welcome`, `domainChanged`, `perm` ; message de refus « capability » ; aide ; saisie de texte |
| `help.js` | **aide selon la classe ET le mode** (voir ci-dessous) |

**L’aide** (`helpFor(kind, mode, { pointing })`, module pur) : ordinateur, autre et casque **en page 2D** : clavier / souris (le texte d’avant, inchangé) ; smartphone et tablette en page 2D : toucher (pas de clavier, pas de journal « L », lignes « manettes » du tableau Commandes cachées) ; **VR** : manettes (gâchette, sticks, B = menu, X / Y = journal) ; **AR** : toucher sur smartphone et tablette, manettes sur un casque ; `pointing: 'ray'` : la phrase parle du réticule. En VR / AR la page 2D n’est pas visible : l’aide du mode s’affiche un instant devant le regard (`hud.toast`). C’est le défaut relevé par le lot Z (« l’aide n’est adaptée qu’au tactile ») ; l’aide reste un **texte** (le serveur ne la connaît pas).

### 10.4 Banc d’essai

Couche « appareils » : **statique** — décrit chaque entrée `byDevice` (information `interaction-by-device`) et chaque propriété à capacité (`property-device-only`) ; **avertit** d’un **réglage inconnu** (`unknown-interaction-setting`), d’une entrée sans aucun réglage connu (`interaction-empty`), de réglages prévus pour une classe qu’aucun appareil déclaré ne porte (`interaction-kind-undeclared`) et d’une **propriété qu’aucun appareil déclaré ne peut modifier** (`property-no-device`) ; une chaîne inscriptible sans `editableOn` est signalée en information (lecture seule par défaut). **Dynamique** — pour chaque combinaison appareil / mode : les réglages **servis** doivent être ceux que calcule le modèle (`device-interaction-mismatch`), et le serveur doit refuser une écriture « forbidden / capability » **exactement** quand la capacité manque (`device-capability-mismatch`) ; `editableOn` compte comme dépendance à l’appareil (les droits peuvent légitimement différer). L’ancienne information « l’interaction par appareil n’existe pas encore » (`no-device-interaction`) disparaît : elle devient `device-is-declared`.

### 10.5 XMI

`editableOn` : valeur étiquetée de **`«xrProperty»`** (capacités séparées par des virgules ; capacité inconnue : avertissement et retrait). `interaction.byDevice` : **un seul JSON** dans la valeur étiquetée **`interactionByDevice`** de **`«xrDomain»`** (comme `valueLabels`), borné à 8000 caractères ; JSON illisible : avertissement et ignoré ; clés ou valeurs invalides : retirées par la réparation, le domaine produit est toujours valide. Choix assumé : un JSON, parce que les clés peuvent être une classe du vocabulaire (qui n’a pas d’élément UML) ou un `devices[]`, et que l’export doit rester un **aller-retour identique** (testé octet pour octet). Inconvénient : un modeleur UML l’édite comme du texte, pas comme des étiquettes par appareil.

### 10.6 Exemple

`docs/guide/exemples/labo-interaction.*` (variante de `labo-appareils`) : smartphone : info-bulle et pupitre 1,4 fois plus grands, sans `morph`, sans retour de survol, regard 1,5 fois plus rapide ; casque : info-bulle 1,3, pupitre à 1 m, marche à 80 % ; `casque-mains` : info-bulle 1,5 ; la **Note** des lentilles exige `text-input`. Pas à pas : [guide, chapitre 6](guide/06-roles-droits-appareils.md) § 7.

### 10.7 Tests

| Suite | Vérifie |
|---|---|
| `test/interaction-device.test.mjs` (**138**) | validation (chemins et causes, bornes, `__proto__`, ambiguïté), résolution et héritage, appareil piégé, `editableOn` (équivalence avec l’ancienne règle sur tous les types), `World.setParam` (refus, rôle et propriétaire d’abord, **aucun élargissement** sur toutes les combinaisons), aide par classe et mode, XMI aller-retour identique, banc statique, exemple, analyse statique |
| `test/interaction-device-e2e.test.mjs` (**60**) | serveur éphémère : ordinateur, smartphone, tablette, casque (2D → VR → 2D), client ancien, menteur ; réglages servis, `perm`, refus par capacité journalisés et enregistrés, rechargement à chaud, exemple versionné, sans domaine / `monde-initial` / appareils sans réglages : rien ne change, **banc d’essai dynamique** |

Les deux suites **échouent** sur le code du lot B (vérifié : l’une ne s’importe pas, l’autre échoue 5 vérifications sur 8 puis s’arrête).

### 10.8 Écarts avec la fiche et décisions prises en route

1. **`interaction.byDevice` est au niveau du domaine, pas de la classe d’entité** : les réglages (info-bulle, pupitre, aide, déplacement) sont globaux à l’interface ; `morph` existe aussi par classe et par objet (inchangé) et le réglage d’appareil s’y ajoute (les deux doivent le permettre).
2. **`editableOn` est une liste de capacités exigées TOUTES** (ET, pas OU), **vide = règle d’avant** : pour rendre un texte modifiable il faut le dire (`["text-input"]`) ; par défaut une chaîne reste en lecture seule même sur ordinateur, pour garder l’équivalence. La fiche disait « une chaîne n’est modifiable que si l’appareil a `text-input` » : c’est vrai **dès que le domaine le déclare**.
3. **Les clés de `byDevice` sont des classes du vocabulaire ou des `devices[]`** ; une classe de `devices[]` s’applique quand l’appareil **déclare toutes ses capacités** (le client ne déclare pas de modèle).
4. **`pointing`** : `ray` en page 2D veut dire « au centre de l’écran » (réticule) ; en VR / AR le rayon des manettes reste la seule visée.
5. **Déplacements** : pas de joystick tactile (la capacité `locomotion:touch-joystick` reste une estimation sans interface) ; seuls `lookSpeed` et `speedScale` adaptent le déplacement.
6. **Tests existants modifiés à dessein** : `domaincheck.test.mjs` § 11 (le message « l’interaction par appareil n’existe pas encore » devient « l’appareil est déclaré… reste l’étape 4 »). Aucune attente de `equivalence.test.mjs` ni des suites e2e n’a changé.
7. **Aide du tableau « Commandes »** : sur smartphone et tablette en page 2D les lignes de manettes sont maintenant cachées (changement visible hors de tout domaine, voulu : c’est la correction de l’aide).

### 10.9 Non vérifié, et défauts trouvés en route

- **Jamais essayé** : casque, téléphone, tablette réels. Vérifié à la main dans le navigateur intégré : ordinateur (info-bulle, saisie de texte, écriture acceptée), émulation **mobile** 375 × 812 (réglages reçus, info-bulle agrandie, lignes « manettes » cachées, aide tactile, réticule `pointing: 'ray'`), refus par capacité et message du journal, info-bulle en lecture seule avec la capacité qui manque. **Non vu** : l’émulation « tablette » (768 px) du navigateur n’est pas détectée comme tablette (agent de bureau → `computer`) ; **jamais vus** : VR et AR réels (aide en toast, pupitre à `panelHeight`, marche à `speedScale`), le retour de survol supprimé (halo, impulsion), `pointing: 'ray'` en cliquant sur un objet. Ces points ne sont vérifiés que par lecture de code et par les tests de protocole.
- **Défaut préexistant, ~~non corrigé~~ corrigé au lot E (§ 12.8)** : `World.setParam` (et l’info-bulle, via `me.roles`) ne tenaient pas compte des rôles **assignés par la scène** (`assignments`) pour `Property.writableBy` : seul le rôle de session (`Participant`, `Editeur`) compte, alors que `allowedActions` tient compte des affectations. Une propriété réservée à `Operateur` (affecté à tous par la scène) n’est donc pas modifiable par un joueur ; l’exemple `labo-interaction` y échappe en ajoutant `Participant` à `writableBy` de la Note.
- Un agrandissement de l’info-bulle de 1,6 fois débordait de l’écran d’un téléphone de 375 px : l’exemple retient 1,4 (la borne du réglage reste 3 ; c’est au domaine de choisir).

## 11. Lot D : procédures, agents et banc d’essai (étape 4) — l’appareil est complet

> **Règle inchangée** : l’appareil est **déclaré** par le client (donc falsifiable), **forcé** par un billet de test, ou **simulé** par un agent (fixé par le modèle). Dans les trois cas il **retire** un rôle, **adapte**, **marque** ; il ne donne **jamais** un droit. **Sans domaine qui déclare ces champs, le comportement est identique à celui d’avant** (suites d’équivalence et suites e2e existantes inchangées, à une exception près justifiée au § 11.10).

### 11.1 Une étape (ou une procédure) peut exiger un appareil

```json
{ "id": "InspectionVR", "deviceKinds": ["xr-headset"], "steps": [
  { "id": "Prendre", "role": "Operateur", "action": "user.select", "on": "Lentille", "requiresCaps": ["pointer:ray6dof"], "next": ["Inspecter"] },
  { "id": "Inspecter", "role": "Operateur", "action": "setProperty:regle", "on": "Lentille", "next": [] } ] }
```

| Champ | Règle |
|---|---|
| `deviceKinds` (procédure ou étape) | classes d’appareil (**les cinq du vocabulaire fermé**, pas les `id` de `devices[]` : comme `Role.deviceKinds`) depuis lesquelles on peut l’accomplir ; inconnue : **erreur** `…deviceKinds[i]` avec le vocabulaire ; doublon : avertissement |
| `requiresCaps` (procédure ou étape) | capacités (liste blanche du § 1) que l’appareil doit **toutes** déclarer ; inconnue : **erreur** |
| cumul | l’exigence d’une étape = celle de la **procédure ET** celle de l’**étape** : classes = **intersection** des listes non vides, capacités = union. Une étape ne peut donc qu’**ajouter** une exigence, jamais lever celle de sa procédure ; une intersection vide = aucun appareil ne convient (signalé par le banc) |
| absent ou vide | aucune exigence : **aucune clé** dans le domaine normalisé, **aucun champ** dans les événements |

**Ce que fait le moteur de procédures** (`server/activity.js`) — l’étape reste **observée**, le moteur **n’impose rien** (le TODO « enforcement des procédures » est inchangé) :

- `feasibleStep` : un appareil qui ne convient pas rend l’étape **non faisable pour cet acteur** (`ok: false`, détail `kind: 'device'`, texte lisible : « *appareil requis : casque XR (appareil de l’acteur : ordinateur / desktop)* », « *capacité requise : text-input (… il manque text-input)* », « *… (appareil non déclaré)* ») ; `baseOk` / `baseMissing` donnent la faisabilité **sans** l’appareil. Le panneau « Tâche en cours » du joueur le lit (message `step`, clé `missing`) ; un **agent** ne choisit que des étapes faisables : il **reste bloqué**, avec la raison.
- La **précondition** (`pre`) ne parle pas de l’appareil : « prête » (`readyAt`, `step.ready`, `step.blocked`) reste *rôle + préconditions* ; l’appareil se lit à part.
- Si l’acteur **fait quand même** l’action, l’étape est **accomplie** (observée) et **marquée**.
- États de l’appareil (`deviceFitness`, fonction pure de `metamodel.js`) : `free` (pas d’exigence), `ok`, `mismatch` (classe hors liste ou capacité manquante), `undeclared` (appareil `null` : client ancien ; ou **agent qui ne simule rien** : **échec fermé**, jamais « convient »).
- **Enregistrement** (champs ajoutés **seulement** pour une étape qui exige un appareil) : `step.start.device` et `step.end.device` = `{ ok, state, kind?, mode?, needs?: { kinds?, caps? }, missing? }` ; événement **`step.device`** quand l’adéquation **change** en cours d’étape (un ordinateur qui entre en VR) ; `procedure.end.offDevice` = nombre d’étapes accomplies depuis un appareil qui ne convenait pas (seulement s’il y en a) ; en-tête `procedures` : `steps[].needs` (`[{ deviceKinds?, requiresCaps?, from: 'procedure' | 'step' }]`). Journal du serveur : la ligne de blocage et d’exécution existantes ; le texte de l’appareil est dans `missing`.

### 11.2 Analyse : comparer ordinateur / casque sur la même tâche

`server/analysis.js` (fonctions pures ; **rien n’est ajouté** sans information d’appareil dans l’enregistrement) :

- `procedures.procedures[].byDevice.byKind[]` : par **classe d’appareil** puis par **mode** (`modes[]`) : `runs`, `success`, `successRate`, **`outcomes`** (`success`, `abandoned`, `stopped`, `timeout`, `interrupted`), `durationSec` (n, moyenne, min, max d’une réussite), `detours`, `detoursPerRun`, `offDevice` (seulement si le domaine exige un appareil), `forcedRuns` (seulement s’il y en a). Une exécution compte pour l’appareil de son acteur **au moment où elle commence** ; `runs[].devices` = `[{ id, kind, mode, simulated?, forced? }]`.
- **Agents qui simulent** : lignes à part (`simulated: true`, classe simulée) — **jamais fondues** aux humains de la même classe ; un agent qui ne simule rien reste dans « `agent` ». `byDevice.simulated[]` (même forme que `byKind`) et `simulatedNote`.
- **Marque « forcé »** : `byDevice.forced = { users, ids, note }`, `byKind[].forcedUsers`, `users[].forced`, `users[].system.forced`, `procedures[].byDevice…forcedRuns`. `?excludeTest=1` (lot 3) retire ces sessions de tout.
- CSV : `usersCsv` ajoute **`device_forced`** et **`simulates`** (après les colonnes d’appareil, avant `test`, **seulement** s’il y a une session forcée / un agent qui simule) ; `procedureRunsCsv` ajoute **`device_kinds`** (`simulé:<classe>` pour un agent), **`device_modes`**, **`off_device_steps`** (seulement avec des informations d’appareil).
- Monitoring : section **« Procédures par appareil et par mode »** ; lignes « (simulé) » ; « (forcé) » dans la table des clients et le tableau par appareil.

### 11.3 Agents : `AgentClass.simulates`

`"simulates": "xr-headset"` (une des cinq classes ; hors vocabulaire : **erreur** `agents[i].simulates`). L’appareil simulé est `simulatedDevice(classe)` = `{ kind, mode, caps }` (un casque simule la **VR**, les autres la page 2D ; capacités = `capsFor`). **Fixé par le modèle** : jamais un client.

| Ce que l’appareil simulé change | Règle |
|---|---|
| `actor.device`, `event.device`, `hasCap` | l’appareil simulé (comme pour un joueur ; sans `simulates` : `null`, comme avant) |
| **locomotion** | sans `locomotion` déclarée : **téléportation** si l’appareil a `locomotion:teleport` (casque), sinon **marche**. Avec une locomotion déclarée : gardée si l’appareil la permet, sinon l’appareil **restreint** (un « ordinateur » qui déclare `teleport` marche : avertissement du moteur et du banc) |
| `interaction.byDevice` | `speedScale` (vitesse), `lookSpeed` (vitesse de rotation), `hoverFeedback: false` (l’agent ne pointe pas avant de sélectionner) ; **aucun tirage aléatoire de plus** |
| procédures | l’agent ne tente que les étapes faisables depuis son appareil (§ 11.1) |
| rôles | un rôle à `deviceKinds` n’est tenu que si l’agent simule une classe de la liste (**même filtre que pour un joueur**) ; **sans `simulates` : tenu comme au lot B** (pas d’appareil). Règle explicite, documentée et testée : **le filtre ne peut qu’ôter** un rôle (monotonie vérifiée sur plus de 500 combinaisons : ni rôle ni action de plus). Pour qu’un rôle ne soit **jamais** tenu par un agent, utilisez `actorKind: "human"` |
| `Property.editableOn` | l’écriture d’un agent qui simule est soumise aux capacités simulées (refus `forbidden` / `capability`, comme un joueur) |

`user.simulates` (classe) et `user.system = { …, simulated: true }` sont posés par `agents.js` ; `world.js` lit l’appareil par `hasDevice(u)` / `deviceOf(u)` (**une** fonction chacun). Monitoring : `agents[].simulates`, `locomotion` ; `users[].system.simulated` (jamais `declared`). **Jamais diffusé aux joueurs** (`join`, `user` inchangés). Enregistrement : `join.simulates` (et **pas** de `kind` : ce n’est pas un appareil déclaré).

**Déterminisme.** Un domaine d’agents **sans** `simulates` : même trace qu’avant (empreinte de `domains/monde-agents` : `26fcf322`, 98 actions, calculée **sur le code du lot C** puis sur le lot D : identique). Un exemple **avec** `simulates` : `docs/guide/exemples/labo-casque`, `Calibrer`, `poste1` + `casque1`, 60 s d’horloge simulée : **`615ff158`**, 6 actions (`node docs/guide/exemples/empreinte-agents.mjs docs/guide/exemples/labo-casque Calibrer poste1,casque1 60`). Un agent « ordinateur » qui marche déjà donne la **même** trace avec ou sans `simulates: "computer"` (testé).

### 11.4 « Jouer en tant que casque XR » (banc d’essai)

Le billet du lot 3 portait déjà un appareil et un mode ; le lot D le **complète** :

- **Marque « forcé »** : `join.forced: true` (avec `test: true`), badge « *SESSION DE TEST · rôle : … · appareil FORCÉ : casque XR / vr* », ligne **TEST · appareil forcé** et « (forcé) » dans le monitoring, `byDevice.forced` dans l’analyse (§ 11.2).
- **Le mode forcé tient** : un message `mode` du client ne change plus **ni la classe ni le mode** de l’appareil forcé (avant : le mode suivait le client) ; le mode d’affichage réel (`user.mode`) suit toujours le vrai client ; l’enregistrement garde le mode forcé.
- **Aucun droit de plus** (testé de bout en bout) : forcer un **smartphone** avec le rôle `Operateur` (limité aux ordinateurs et casques) donne **aucune** action ; forcer un casque donne ceux d’`Operateur`.
- **Pas de forçage en dehors du billet** : un client ordinaire (faux billet, `forced`, `test` dans `hello` ou `mode`) n’obtient ni session de test ni appareil forcé (testé). Le billet n’est créé que par un **MetaAdmin** (lot 3) ; sur un serveur qui sert de vraies personnes, un MetaAdmin peut créer un billet pour **sa propre** session : elle est marquée « test » et exclue à la demande de l’analyse. Limite assumée : rien n’interdit à un MetaAdmin de le faire sur le serveur en service (c’est le rôle ; pas de variable d’environnement « production » dans ce projet).
- **Interface** (`public/js/admin.js`) : menu « Appareil » en français, chaque entrée marquée **(forcé)**, mode proposé selon l’appareil (casque → VR), **raccourcis « en tant que ordinateur / smartphone / tablette / casque XR / autre appareil »** ; tous **grisés** tant que le niveau MetaAdmin n’est pas atteint, qu’aucun rôle n’est coché ou que le domaine en service n’est pas celui du rapport ; le billet affiché dit « appareil FORCÉ : … ».

### 11.5 Banc d’essai : couche « appareils » et parties dynamiques

- **Statique** (`checkDevices`) : `step-device-needs` (information), `step-device-unsatisfiable` (**aucun appareil déclaré — ou, sans `devices[]`, aucun couple classe / mode du vocabulaire — ne peut accomplir l’étape**), `step-device-incompatible` (intersection vide), `step-device-role-conflict` (le rôle de l’étape n’est tenu que depuis des appareils que l’étape exclut), `agent-simulates` (information), `agent-simulates-undeclared` (**agent `simulates` incohérent avec `devices[]`** : aucune classe déclarée n’est de cette classe), `agent-locomotion-restricted`, `agent-simulates-role-inactive` (un rôle de l’agent n’est pas tenu depuis l’appareil qu’il simule), `agent-simulates-step-unfit` (il ne pourra pas faire une étape : voulu s’il sert de comparaison), `agent-no-device-for-needs` (agent en mode `procedure` sans `simulates` alors que des étapes exigent un appareil).
- **Dynamique** : (1) **procédures** : une procédure dont des étapes exigent un appareil est jouée par un participant simulé qui **simule** un appareil qui convient (le premier du vocabulaire qui satisfait toutes ses étapes : `BancEssai-<classe>`, copie temporaire) ; `procedure-device-played` ; (2) **agents** : chaque classe qui simule est observée (`simulates` et locomotion servis = ceux du modèle : `agent-simulates-ok` / `agent-simulates-mismatch`) ; les agents de la scène reçoivent le **rôle** que la scène leur donne (sans lui un agent « Operateur » restait inerte) ; (3) **appareils** : un **billet forcé** (casque en VR, ordinateur) est créé et consommé dans le serveur éphémère : appareil appliqué et marqué, droits = ceux du modèle, jamais plus (`device-forced`, `device-forced-not-applied`, `device-forced-rights-mismatch`, `device-forced-privilege`).

### 11.6 XMI

`AgentClass.simulates` : étiquette de **«agentClass»** (`simulates`, une classe du vocabulaire ; inconnue : avertissement `device-kind`, valeur retirée), **aller-retour identique** (`test/xmi.test.mjs` vert). Les **procédures n’ont pas de profil XMI** (déjà le cas avant ce lot : une `Activity` UML n’est pas convertie, [08](08-profil-uml-et-import-xmi.md)) : `deviceKinds` / `requiresCaps` d’étape **restent dans le M1 JSON** ; ce n’est pas une perte nouvelle.

### 11.7 Exemple et guide

`docs/guide/exemples/labo-casque.*` : `Calibrer` (tous appareils), `InspectionVR` (exige un casque), `OperateurPoste` (simule un ordinateur), `OperateurCasque` (simule un casque XR), jouable dans le banc d’essai. Scénario rejoué (empreintes, tableau poste / casque, banc, « jouer en tant que casque XR ») : [guide, chapitre 6 § 8](guide/06-roles-droits-appareils.md#8-comparer-un-poste-et-un-casque-avec-des-participants-simulés-lot-d), avec `docs/guide/exemples/empreinte-agents.mjs` et `docs/guide/exemples/comparer-appareils.mjs`.

### 11.8 Tests

| Suite | Vérifie |
|---|---|
| `test/procedure-device.test.mjs` (**132**) | vocabulaire partagé (`simulatedDevice`, `simulatedLocomotion`, `hasDevice`) ; validation (chemins, causes, doublons, clés voisines) ; `stepNeeds` / `mergeNeeds` / `deviceFitness` ; moteur (observé, marqué, `step.device`, agents, rien sans exigence) ; **monotonie des droits** (> 500 combinaisons) ; agents (locomotion, vitesse, survol, empreintes) ; analyse (par appareil et par mode, forcé, simulé, CSV, **rien sans appareil**) ; banc statique ; XMI ; analyse statique du code |
| `test/procedure-device-e2e.test.mjs` (**51**) | serveur éphémère : ordinateur / casque / smartphone / client ancien, agents « ordinateur » et « casque », billets forcés (casque, smartphone), client rusé, enregistrement brut, analyse et CSV, **banc complet sur `labo-casque`**, et `monde-agents` sans rien de nouveau |
| `test/fixtures/agent-harness.mjs` | moteur d’agents + moteur de procédures + « serveur en miniature » à horloge simulée (calcul des empreintes) |

Les deux suites **échouent** sur le code du lot C (vérifié : la première ne s’importe pas ; la seconde échoue 9 vérifications sur 26 puis s’arrête).

### 11.9 Écarts avec la fiche et décisions prises en route

1. **`deviceKinds` / `requiresCaps` sur la procédure ET l’étape**, cumulés (ET) : la fiche disait « une étape et/ou une procédure ».
2. **Procédure non imposée** : l’étape non faisable pour un acteur n’est pas bloquée au niveau du moteur ; elle l’est seulement pour les **agents** (qui ne choisissent que des étapes faisables) et signalée aux humains.
3. **`simulates` ne reprend pas les `id` de `devices[]`** : une des cinq classes (comme `Role.deviceKinds`) ; le mode et les capacités sont ceux de `capsFor` (estimations), pas ceux d’une classe de `devices[]`.
4. **Agent sans `simulates` : rôles à `deviceKinds` tenus comme au lot B** (inchangé : sinon l’équivalence casserait) ; **avec** `simulates` : le filtre s’applique (strictement plus restrictif).
5. **Le mode forcé tient** (§ 11.4) : changement du lot 3, sans effet hors session de test.
6. **Billet « jouer en tant que »** : pas de nouveau protocole ; le menu d’appareil et les raccourcis sont de l’interface.
7. **Représentation par appareil (niveaux de qualité)** : toujours pas faite (hors étape 4).

### 11.10 Tests existants modifiés à dessein

- `test/system-e2e.test.mjs` § 7 (« l’analyse sans appareil == l’analyse avec appareil, moins les champs nouveaux ») : on retire aussi les champs **nouveaux** `procedures[].byDevice` et `runs[].devices` (la comparaison par appareil d’une procédure est justement ce que le lot ajoute quand l’enregistrement contient un appareil).
- `test/interaction-device.test.mjs` § 9 : `agents.js` rejoint la liste des fichiers qui lisent `interactionFor` (un agent qui simule adapte sa vitesse, son regard et son survol).
- `test/guide.test.mjs` : nouvelle section 8 (scripts et empreintes du guide), ajouts seulement.

Aucune attente de `test/equivalence.test.mjs` ni des autres suites e2e n’a changé.

### 11.11 Non vérifié, défauts en route

- **Jamais essayé** : casque, téléphone, tablette réels (un « casque forcé » ou « simulé » n’est ni l’un ni l’autre : c’est une déclaration ou un script). L’interface d’administration (menu, raccourcis, boutons grisés, billet, badge, monitoring, tableau « Procédures par appareil ») a été **regardée à la main** dans le navigateur intégré ; **non testée automatiquement** (seul le protocole l’est).
- **Défaut préexistant, corrigé au lot E (§ 12.8)** : `World.setParam` ne tenait pas compte des rôles **assignés par la scène** pour `Property.writableBy` (§ 10.9) : l’exemple `labo-casque` y échappait en ajoutant `Participant` à `writableBy` (le droit d’agir reste celui d’`Operateur`, via `allowedActions`).
- Un agent sans `simulates` (mode `procedure`) ne fait **aucune** étape qui exige un appareil : voulu, signalé par le banc (`agent-no-device-for-needs`).
- Rien n’interdit à un MetaAdmin de forcer un appareil sur un serveur en service (limite assumée, § 11.4).

## 12. Lot E : la représentation par appareil (fin de l’étape 3 du stéréotype) et le correctif `writableBy`

Le lot E fait deux choses : il **corrige** un défaut préexistant de `writableBy` (§ 12.8, détail dans [16 § 11](16-droits-par-role.md)), et il livre le dernier point de la fiche « utilisateur-système » : des **niveaux de qualité du rendu** par classe d’appareil. Règle invariante, comme aux lots précédents : l’appareil déclaré **ne donne jamais un droit**, et ici il ne touche même pas à l’état partagé.

### 12.1 `representation.byDevice` (M1)

```json
"representation": {
  "byDevice": {
    "smartphone": { "maxPixelRatio": 1, "materials": "light", "animations": "reduced" },
    "tablet":     { "maxPixelRatio": 1.5, "materials": "light" },
    "xr-headset": { "xrScale": 0.8 },
    "casque-mains": { "animations": "reduced" }
  }
}
```

**Forme retenue : un bloc `representation` au niveau du domaine, frère de `interaction`.** Pourquoi pas une extension de `interaction.byDevice` : le lot C a posé une liste blanche **fermée** de réglages d’*interaction* (ce que l’on peut *faire*) ; y glisser des réglages de *rendu* (ce que l’on *voit*) mêlerait deux vocabulaires dans un même champ servi au client, et chacun aurait besoin de ses propres valeurs par défaut (celles « d’avant »). Le nom `representation` suit celui de `Class.representation` (forme, matériau, animation) qui décrit déjà **ce qui est dessiné** ; au niveau du domaine, comme `interaction`, il décrit **comment** c’est dessiné sur tel appareil. **Mêmes clés, même validation, même résolution** que le lot C : une classe du vocabulaire (`smartphone`…) ou l’identifiant d’une classe de `devices[]`, héritage `extends`, spécificité (la plus profonde l’emporte, réglage par réglage), capacités déclarées (une classe de `devices[]` ne s’applique que si **toutes** ses capacités sont déclarées). Le code est **commun** (`readByDevice`, `byDeviceFor` dans `metamodel.js`) : un test vérifie que les deux blocs s’appliquent aux mêmes appareils.

**Liste blanche** (`REPRESENTATION_SETTINGS`, quatre réglages bornés, jamais de texte libre) :

| Réglage | Type et bornes | Valeur d’avant | Effet |
|---|---|---|---|
| `maxPixelRatio` | nombre, 0,5 à 2 | 2 | **plafond** du rapport de pixels du rendu 2D : `renderer.setPixelRatio(min(devicePixelRatio, plafond))`. Ne relève jamais au-delà de ce que faisait l’application. Sans effet en VR / AR |
| `xrScale` | nombre, 0,5 à 1,5 | 1 | facteur d’échelle de la résolution VR / AR (`renderer.xr.setFramebufferScaleFactor`) |
| `materials` | `full` \| `light` | `full` | `light` : standard / verni / phong → Lambert ; shader personnalisé → couleur unie (`colorA`) ; matériaux d’origine des modèles glTF → Lambert (couleur, texture, émission, opacité conservées). `toon`, `basic`, `normal` inchangés |
| `animations` | `full` \| `reduced` \| `off` | `full` | `reduced` : mouvements calculés (rotation, ballant, orbite, pulsation) conservés, clips des modèles arrêtés ; `off` : tout immobile |

Validation (`validateDomain`) : erreurs au chemin du réglage (`representation.byDevice.smartphone.maxPixelRatio : nombre entre 0.5 et 2 attendu (reçu : 3)`), classe d’appareil inconnue (avec la liste des classes et identifiants valides), identifiant ambigu, trop d’entrées ; un réglage **inconnu** est un **avertissement** (ignoré), comme au lot C. Sans le bloc : la clé n’existe pas dans le domaine normalisé (rien n’est ajouté).

### 12.2 Servi au client

`representationFor(domain, system)` (pur, `metamodel.js`) ; `Domain.representationFor` / `hasDeviceRepresentation` ; `server/index.js` ajoute `representation: { … }` (partiel : seulement les réglages que le domaine déclare pour cet appareil) à `welcome`, `domainChanged` et `perm`, **avec** les droits et les réglages d’interaction (`rightsFields`). Le champ est **absent** quand le domaine n’a pas de bloc ou n’a rien pour cet appareil : les messages sont identiques à ceux d’avant. Un joueur qui change de mode (un ordinateur qui entre en VR devient `xr-headset`) reçoit un `perm` si ses réglages changent, comme pour l’interaction ; il n’en reçoit pas si rien ne change. Un agent (connexion virtuelle) n’en reçoit pas. Le journal de démarrage annonce le bloc.

### 12.3 Ce que fait le client

`applyRepresentation()` (`main.js`) relit ce qui arrive par `withRepresentationDefaults` (liste blanche et bornes : le réseau n’est pas cru), puis :

- `maxPixelRatio` → `setPixelRatio(min(devicePixelRatio, plafond))` puis `setSize` ; le gestionnaire de redimensionnement garde le plafond ;
- `xrScale` → `setFramebufferScaleFactor`, **seulement hors séance immersive** (three.js l’interdit en séance) : la valeur d’un appareil qui change de classe à l’entrée en VR sert à la séance **suivante** (réappliquée à la fin de la séance) ;
- `materials`, `animations` → `SceneObjects.setRepresentation` (`scene.js`) : les matériaux sont **refaits** quand leur qualité change (la clé de matériau l’inclut), les mouvements et les clips sont lus autrement dans `update` (le temps vient toujours de l’horloge du serveur). La **description serveur** de l’objet n’est jamais modifiée ;
- une ligne de journal **locale** (`send: false`) dit ce qui est appliqué (« Qualité du rendu de cet appareil (representation.byDevice) : maxPixelRatio = 1, materials = light… »), seulement quand ce n’est pas le rendu d’avant.

**Purement du rendu** : aucun message au serveur, aucun effet sur l’état partagé, les droits, l’enregistrement, la sélection ou le pointage (qui se fait sur ce qui est dessiné : avec `animations: 'off'`, un objet est visé là où il est dessiné, c’est-à-dire à sa position de base).

### 12.4 Banc d’essai

Statique (couche « appareils », `domaincheck-model.js`) : `representation-by-device` (information : ce que chaque entrée règle), `unknown-representation-setting` (**avertissement**, avec la liste des réglages connus), `representation-empty`, `representation-kind-undeclared`, `representation-device-kind` (avertissements). Une valeur hors bornes est une erreur de la couche « structure ». Dynamique (`bench.js`) : pour chacune des six combinaisons appareil × mode, la qualité **servie** doit être celle que calcule le modèle (`device-representation-mismatch`), et rien ne doit être servi sans bloc (`device-representation-unexpected`).

### 12.5 XMI

Même traitement que `interaction.byDevice` : **une étiquette JSON** `representationByDevice` sur le stéréotype `«xrDomain»` (bornée à 8 000 caractères, relue par `validateDomain`, réparée : valeur hors bornes ou classe inconnue retirées). Export → import → export : le même XMI, octet pour octet ; sans bloc, ni étiquette ni clé.

### 12.6 Exemple

`docs/guide/exemples/labo-interaction` (extension du lot C) : `smartphone` (`maxPixelRatio: 1`, `materials: light`, `animations: reduced`), `tablet` (1,5 et `light`), `xr-headset` (`xrScale: 0.8`), `casque-mains` (`reduced`). Pour qu’on **voie** la différence, la Lentille a un matériau verni et le Miroir est métallique et animé (rotation + ballant). Chapitre 6 § 7 du guide.

### 12.7 Tests

| Suite | Vérifications | Contenu |
|---|---|---|
| `test/representation.test.mjs` | **99** | validation, résolution (dont l’équivalence avec la résolution de l’interaction), valeurs servies, rendu réel (`createMaterial`, `lightenOriginal`, `SceneObjects.setRepresentation` avec des vraies instances three.js : animations coupées ou réduites, clips), XMI, banc statique, exemple, analyse statique (aucun droit, aucun enregistrement, aucun envoi) |
| `test/representation-e2e.test.mjs` | **50** | serveur éphémère : welcome / `perm` / `domainChanged`, client qui ment, enregistrement et état partagé identiques, domaines sans bloc, exemple, banc dynamique |
| `test/writableby.test.mjs`, `test/writableby-e2e.test.mjs` | **55**, **33** | le correctif (§ 12.8) |

Chacune de ces suites **échoue sans le code du lot** (vérifié en retirant les modifications de `server/`, `public/` et des exemples). `npm test` : 39 suites.

### 12.8 Le correctif `writableBy` et rôles de scène

Défaut préexistant (§ 10.9, § 11.11) : `World.setParam` et l’info-bulle ne tenaient compte que du rôle de **session** pour `Property.writableBy`, alors que `allowedActions` tient compte des rôles **affectés par la scène** (`assignments`). Corrigé : `World.mayWrite` / `World.effectiveRolesOf` appliquent la **même** résolution que `mayDo` (rôles de session + affectations, puis filtre du genre et de l’appareil). Détail, ordre des contrôles et équivalence : [16 § 11](16-droits-par-role.md). Le contournement des exemples `labo-interaction` et `labo-casque` (`Participant` dans `writableBy`) est retiré ; les empreintes d’agents `26fcf322` et `615ff158` sont **inchangées**.

### 12.9 Écarts avec la fiche et décisions prises en route

1. **Pas de réglage d’ombres** : la fiche citait « ombres » en exemple ; l’application n’en dessine aucune (aucun `castShadow`). Aucun réglage inutile n’est inventé.
2. **Pas de réglage d’anticrénelage** : `antialias` se fixe à la création du contexte WebGL, avant que le serveur ne parle.
3. **`maxPixelRatio` est un plafond**, pas une valeur imposée : un domaine ne peut pas demander plus que ce qu’il y avait.
4. **`xrScale` n’agit qu’entre deux séances** : three.js refuse de changer la résolution en séance, et les réglages d’un ordinateur qui entre en VR n’arrivent qu’une fois la séance lancée. Un casque qui ouvre la page 2D reçoit ses réglages à la connexion : ils servent à la première séance.
5. **`animations: 'reduced'`** garde les mouvements calculés et arrête les **clips de modèles** (squelettes) : c’est ce qui coûte le plus, et les mouvements calculés restent synchronisés par l’horloge du serveur.
6. **Les avatars des autres joueurs et l’environnement** ne sont pas concernés par `materials` (matériaux simples déjà) ; seuls les objets de la scène le sont.
7. **Ce qui est « avant »** : sans bloc, `applyRepresentation` n’appelle que `setPixelRatio(min(dpr, 2))`, `setSize` et `setFramebufferScaleFactor(1)`, c’est-à-dire ce qui était déjà le réglage par défaut : rendu identique.
8. **`checkPatch` (administration)** lit lui aussi les rôles effectifs (§ 12.8), pas seulement `setParam` : sinon deux résolutions auraient subsisté dans le même fichier.

### 12.10 Non vérifié, défauts en route

- **Jamais essayé** : casque, téléphone, tablette réels. Vu à la main dans le navigateur intégré : ordinateur (info-bulle d’édition affichant les trois propriétés grâce au rôle donné par la scène, réglage accepté par le serveur, rendu d’avant, aucune ligne « Qualité du rendu ») et émulation **mobile** 375 × 812 à rapport de pixels 2 (canvas de 375 × 812 pixels : le plafond de 1 est appliqué ; objets sans reflets ; ligne de journal). **Non vu à l’œil** : `animations` `reduced` / `off` (le navigateur intégré dessine à environ 1 image par seconde : les mouvements ne se jugent pas ; seul le test unitaire, avec de vraies instances three.js, le montre), `xrScale` et le passage ordinateur → VR (`perm`), la tablette, `materials: light` sur un modèle glTF réel. Le **gain réel** de ces niveaux de qualité n’a pas été **mesuré**.
- Un refus d’écriture dû à un rôle non tenu depuis l’appareil (`writableBy`) ne porte pas la cause `device` (seule l’action refusée par `allowedActions` l’explique, lot B) : défaut mineur non corrigé, hors périmètre du lot.
