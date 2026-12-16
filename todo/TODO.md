# TODO — chantiers repoussés et à décider

Ce dossier garde la trace des développements **volontairement non faits pour l'instant**, avec de quoi les reprendre sans repartir de zéro. Il complète
[docs/13-resume-des-phases.md](../docs/13-resume-des-phases.md) (ce qui est fait) et [docs/06-metamodele-mascaret.md](../docs/06-metamodele-mascaret.md) (la conception).

Dernière mise à jour : 2026-12-15 (lots A, B, C, D, 2, 3, Z et « correctifs » réalisés).

## 1. Repoussés sur décision de l'utilisateur

| Chantier | Notes de reprise | Taille estimée |
|---|---|---|
| **Génération assistée par modèle de langage** | [generation-assistee.md](generation-assistee.md) : deux variantes (outillage seul, intégrée à l'administration), architecture, boucle de validation, risques | S à M (outillage), M (intégrée) |
| **Plusieurs mondes en même temps** (salles indépendantes) | [plusieurs-mondes.md](plusieurs-mondes.md) : ce qui est global aujourd'hui, découpage proposé, pourquoi c'est lourd | L à XL |

## 2. Décisions prises (à ne pas rediscuter sans raison)

- **`Role.allowedActions`** (appliqué, lot 2) : liste **absente ou vide = tout est permis** (les modèles existants et ceux importés d'XMI continuent de fonctionner) ; une liste **non vide** n'autorise que ces actions ; un acteur cumule ses rôles (union) ; `a:domain` n'est jamais refusé à l'administrateur.
- **Pas de génération assistée par modèle de langage pour l'instant.** Si elle revient, commencer par l'outillage sans appel d'API.
- **Pas de plusieurs mondes simultanés pour l'instant.** Le changement de domaine à chaud (lot 1) couvre le besoin de tester plusieurs environnements l'un après l'autre.
- Constantes du chantier MASCARET : M1 / M0 en **fichiers** ; tout ce qui vient d'un fichier ou du réseau est relu et borné (jamais `eval`) ; état d'exécution non persisté ; reproductibilité par graine.

## 3. Lots en cours ou prévus (ordre)

| Lot | Contenu | État |
|---|---|---|
| 1 | Rechargement à chaud des domaines et bibliothèque de domaines (`lot-1-rechargement`) | **réalisé** ([docs/14](../docs/14-rechargement-et-bibliotheque-de-domaines.md)) ; restauration d'une sauvegarde ajoutée par le lot « correctifs » ; jamais vu dans un casque |
| 2 | Application de `Role.allowedActions` (absent / vide = tout permis ; liste non vide = seulement ces actions), pour joueurs, agents, administration et monitoring — `lot-2-droits` | **réalisé** ([docs/16](../docs/16-droits-par-role.md), docs/06 § 20) ; jamais vu dans un casque ; domaines dérivés avant le lot : à régénérer |
| A | **Stéréotype utilisateur-système, étape 1** : vocabulaire d'appareil (`computer`, `smartphone`, `tablet`, `xr-headset`, `other`), détection côté client, normalisation côté serveur, enregistrement et analyse par appareil et par mode (casques non distingués ; aucun comportement modifié) — [détail](stereotype-utilisateur-systeme.md) | **réalisé** sur `lot-a-appareil` (docs/15, docs/06 § 19) ; casque / iPhone / iPad réels jamais essayés |
| B | **Stéréotype utilisateur-système, étape 2** : `devices[]` et `Role.deviceKinds` dans le M1, `actor.device` / `event.device` / `hasCap` dans les expressions, stéréotype `«systemUser»` (XMI), couche « appareils » du banc d'essai, exemple `docs/guide/exemples/labo-appareils` — `lot-b-appareil-modele`. L'appareil déclaré **ne donne jamais de privilège** : il retire un rôle ou adapte une règle | **réalisé** sur `lot-b-appareil-modele` ([docs/15 § 9](../docs/15-appareil-utilisateur-systeme.md), docs/06 § 22) ; casque / téléphone réels et vrai modeleur UML jamais essayés ; interface du joueur avec un rôle non tenu non regardée |
| C | **Stéréotype utilisateur-système, étape 3** : `interaction.byDevice` (9 réglages bornés), `Property.editableOn` (remplace la règle codée en dur de l'info-bulle), refus serveur par capacité, client adapté (info-bulle, pupitre, pointage, vitesses, `morph`), aide par classe et mode, banc d'essai, XMI, exemple `labo-interaction` — `lot-c-interaction-appareil`. L'appareil déclaré **n'adapte ou ne restreint que** | **réalisé** sur `lot-c-interaction-appareil` ([docs/15 § 10](../docs/15-appareil-utilisateur-systeme.md), docs/06 § 23) ; casque / téléphone / tablette réels jamais essayés ; défaut préexistant : `writableBy` ignore les rôles de scène |
| D | **Stéréotype utilisateur-système, étape 4** : étapes de procédure qui exigent un appareil (`deviceKinds`, `requiresCaps` ; observé, jamais imposé), `AgentClass.simulates`, analyse des procédures par appareil et par mode, « jouer en tant que casque XR » (appareil forcé, marqué), couche « appareils » du banc d'essai, XMI (`simulates`), exemple `labo-casque` + chapitre 6 § 8 du guide (sorties rejouées) — `lot-d-procedures-agents-appareil`. L'appareil **ne donne jamais de privilège** | **réalisé** sur `lot-d-procedures-agents-appareil` ([docs/15 § 11](../docs/15-appareil-utilisateur-systeme.md), docs/06 § 24) ; casque / téléphone / tablette réels jamais essayés ; l'interface d'administration vue à la main seulement |
| E | **`writableBy` et représentation par appareil** (`lot-e-writableby-representation`) : (1) correctif du défaut préexistant — `World.setParam`, le patch d'administration et l'info-bulle lisent les **rôles effectifs** (session + affectations de scène, filtre d'appareil), la même résolution que `allowedActions` ; champ `effectiveRoles` servi seulement quand il diffère de `roles` ; contournement retiré de `labo-interaction` et `labo-casque` ; (2) `representation.byDevice` (4 réglages bornés : `maxPixelRatio`, `xrScale`, `materials`, `animations`), même résolution que `interaction.byDevice`, appliqué par le client (`materials.js`, `scene.js`, `main.js`), XMI (`representationByDevice`), banc d'essai, exemple `labo-interaction` | **réalisé** ([docs/15 § 12](../docs/15-appareil-utilisateur-systeme.md), [docs/16 § 11](../docs/16-droits-par-role.md), docs/06 § 25) ; **casque, téléphone, tablette réels jamais essayés** ; vu à la main : ordinateur et émulation mobile du navigateur intégré |
| 3 | **Banc d'essai de domaine** avec un rôle *MetaAdmin* : vérifier un environnement couche par couche (structure, instanciation et contraintes de classe, rôles et droits, comportements, procédures, agents, interfaces, appareils) dans un serveur éphémère isolé, puis le jouer « en tant que » un rôle ou un appareil (billet à usage unique) — `lot-3-banc-essai` | **réalisé** ([docs/17](../docs/17-banc-d-essai-metaadmin.md), docs/06 § 21) ; jamais vu dans un casque ni sur un vrai téléphone ; horloge non accélérée ; pas de client scripté « humain » dans les procédures |
| Z | **Guide d’utilisation de la version finale** avec exemples concrets : `docs/00-guide-utilisateur.md`, chapitres sous `docs/guide/`, index `docs/README.md`, 10 captures, exemples dans `docs/guide/exemples/`, test `test/guide.test.mjs` (`lot-z-guide`) | **réalisé** ([guide](../docs/00-guide-utilisateur.md)) ; commandes et exemples rejoués sur des copies de données avec des **participants simulés** ; jamais vu en casque ni sur un vrai téléphone ; défauts rencontrés : § 6 ci-dessous |
| Correctifs | Les sept défauts reproduits en écrivant le guide (port occupé, étape `Evaluer` sur objet déjà trouvé, couche Interfaces du banc d’essai, import de scène 3D, fenêtres d’administration ouvertes trop tôt, aide « clavier » sur smartphone, restauration d’une sauvegarde) — `lot-correctifs`, tests `test/correctifs.test.mjs` et `test/correctifs-e2e.test.mjs` | **réalisé** ([guide § 4](../docs/guide/10-limites-et-suite.md)) ; les parties d’interface (5, 6, bouton de 7) vues à la main seulement, jamais sur un vrai téléphone ni en casque |

## 4. À décider (pas encore tranché)

| Sujet | Question | Remarque |
|---|---|---|
| ~~**Stéréotype utilisateur-système**, étape 4~~ | **réalisé (lots D et E)** : les étapes 1 à 4 sont faites (déclaration, rôles par appareil, interaction par appareil, procédures / agents / « jouer en tant que casque XR »), et la **représentation par appareil** (niveaux de qualité) l’est depuis le lot E | Reste : la **vérification sur de vrais appareils**. Décidé : casques non distingués, appareil à la fois attribut et rôle par étapes, **jamais de privilège**. Détail : [stereotype-utilisateur-systeme.md](stereotype-utilisateur-systeme.md). |
| **Éditeur graphique du M1** | le veut-on, et quand ? | Taille L (2 à 3 lots). Nécessite le lot 1. Pas de test automatisé d'interface. |
| **Imports multi-domaines** | un domaine doit-il pouvoir en réutiliser un autre ? | M à L : espaces de noms, collisions d'identifiants, migration de `classId`. `imports` est accepté aujourd'hui mais non résolu. |
| **Nouvelles actions 3D** (`move`, `spawn`, `despawn`, `playClip`) | nécessaires pour des comportements riches (le tiroir de l'article glisse) ? | Refusées aujourd'hui dans une machine active. |
| **Contraintes de classe évaluées** (`constraints`) | à brancher sur le moteur ? | Analysées ; le banc d'essai (lot 3) les évalue sur chaque instance, mais le moteur ne les impose toujours pas. |
| ~~**Droits dépendant de l'appareil**~~ | **tranché « non » (lots B et D)** : `Role.deviceKinds` limite qui **tient** un rôle (jamais de droit en plus) ; **pas** d'`allowedActions` par classe d'appareil ; un appareil **forcé** (billet de test) ou **simulé** (agent) ne donne rien non plus | Les droits restent liés au rôle seul. À valider : appareil non déclaré = rôle limité non tenu ; `actor.device` est un objet ; agent sans `simulates` : rôles tenus comme avant. |
| ~~**`writableBy` et rôles de scène**~~ (défaut préexistant, trouvé au lot C et recontourné au lot D) | **corrigé (lot E)** : `World.setParam`, le patch d'administration (`checkPatch`) et l'info-bulle lisent les rôles **effectifs** (session + affectations de scène, après le filtre `Role.deviceKinds`) — la même résolution que `allowedActions` ; tests qui échouent sans le correctif (`test/writableby.test.mjs`, `test/writableby-e2e.test.mjs`) | Le contournement de `labo-interaction` et `labo-casque` (`Participant` dans `writableBy`) est retiré ; empreintes `26fcf322` / `615ff158` inchangées. Voir [docs/16 § 11](../docs/16-droits-par-role.md). |
| **Enforcement des procédures** | refuser les actions hors procédure ? | Aujourd'hui le moteur observe sans jamais refuser. |
| **`DOMAIN_RESET`** | option pour repartir de l'état initial du domaine | Partiellement traitée par le lot 1. |
| **`fromTemplate`** (générateurs) | non réalisé | Faible priorité. |

## 5. Non vérifié (dette de vérification)

- Casque VR : aucune phase n'a été vue dans un casque (navigateur de bureau seulement). Lot A : la détection d'appareil n'a été vue que sur ordinateur et en émulation mobile du navigateur intégré ; jamais sur un casque, un iPhone, un iPad ni une tablette Android réels.
- Lot 2 (droits par rôle) : l'interface (pupitre caché, info-bulle en lecture seule, sélection non envoyée) n'a été vue que dans le navigateur de bureau ; jamais en casque, ni l'écran d'administration avec un rôle `Admin` restreint ; coût du contrôle sous charge non mesuré.
- Lot B (appareil dans le modèle) : jamais joué avec un vrai casque ni un vrai téléphone (clients simulés qui *déclarent* une classe) ; le stéréotype `«systemUser»` jamais lu depuis un vrai modeleur ; l'interface du joueur avec un rôle non tenu (message de refus, ligne de journal) vérifiée seulement par la syntaxe du code, pas regardée.
- Lot C (interaction par appareil) : vérifié à la main dans le navigateur intégré sur ordinateur et en émulation mobile ; **jamais** en casque, sur un vrai téléphone ni une vraie tablette (l'émulation 768 px n'est pas détectée comme tablette) ; VR / AR, retour de survol supprimé, pointage au réticule + clic sur un objet jamais vus.
- Lot E (`writableBy`, représentation par appareil) : **casque, téléphone, tablette réels jamais essayés** ; vu à la main dans le navigateur intégré : ordinateur (info-bulle d’édition avec le rôle donné par la scène, réglage accepté, rendu d’avant) et émulation **mobile** 375 × 812 à rapport de pixels 2 (canvas 375 × 812 : plafond de 1 appliqué ; matériaux sans reflets ; ligne de journal « Qualité du rendu ») ; **non vu** : `animations: 'off'` et `'reduced'` à l’œil (le panneau tourne à 1 image par seconde), `xrScale` en VR, la tablette, le passage de l’ordinateur à la VR (`perm`) dans le navigateur ; le coût réel économisé n’a **pas été mesuré**.
- Lot D (procédures, agents, banc d'essai) : **casque, téléphone, tablette réels jamais essayés** (clients scriptés qui déclarent une classe ; agents qui simulent ; billet qui force la déclaration d'un navigateur de bureau) ; l'interface d'administration (menu d'appareil, raccourcis, boutons grisés, billet, badge, tableau « Procédures par appareil et par mode ») **vue à la main** seulement ; empreintes d'agents (`26fcf322`, `615ff158`) calculées sur Windows / Node 26.
- Import XMI : jamais lu un vrai export Papyrus / Modelio ; le profil dépend du modeleur choisi.
- Déterminisme des générateurs et des agents : empreinte de référence calculée sur Windows / Node 26, jamais comparée à un autre système.
- Charge : agents mesurés une fois hors réseau (20 agents) ; rien sur un PC modeste ni avec le serveur complet.
- Interface d'administration : vérifiée à la main ; pas de test automatisé de l'interface.
- Guide d’utilisation (lot Z) : étapes de connexion en casque, pare-feu Windows, accès depuis un autre appareil du réseau, FBX d’un vrai logiciel, ajout d’un agent et messages aux agents depuis l’interface (non rejoués à la main) : voir [docs/guide/10-limites-et-suite.md](../docs/guide/10-limites-et-suite.md).

## 6. Défauts rencontrés en écrivant le guide (lot Z) — corrigés par le lot « correctifs »

Les sept défauts sont **corrigés** (détail, raison et limites : [docs/guide/10-limites-et-suite.md](../docs/guide/10-limites-et-suite.md) § 4). Restent à décider ou à vérifier :

| Sujet | Reste |
|---|---|
| **Port occupé** | corrigé (message clair, sortie 1). Rien de plus. |
| **Réglage sans changement et procédures** | corrigé : un réglage accepté sans changement accomplit une étape active (`step.end.unchanged`), sans `param`, sans diffusion. **À décider** : faut-il aussi compter ce geste comme « réglage » dans les décomptes de l’analyse ? Aujourd’hui non (rien n’a changé dans le monde), à rediscuter si une étude veut mesurer les confirmations. |
| **Banc d’essai, couche Interfaces** | corrigé (rôles affectés pris en compte). La couche suppose que tout joueur tient `Participant` ; un rôle affecté à **un seul** joueur (`name:…`) compte comme modifiable pour tous (estimation optimiste). |
| **Import de scène 3D** | corrigé (la classe d’abord, l’explicite par-dessus, clés de chargeur masquées). FBX réel de Blender / Maya toujours non essayé. |
| **Fenêtres d’administration avant « prêt »** | corrigé (boutons grisés jusqu’à la connexion et au niveau d’accès). Les autres boutons de l’administration sont inchangés : ils n’ouvrent pas de fenêtre qui dépende du serveur. |
| **Aide « clavier » sur smartphone** | corrigé (lot « correctifs » : toucher) puis **complété au lot C** : l’aide suit la classe d’appareil **et** le mode (clavier / souris, toucher, manettes en VR, AR ; `help.js`, docs/15 § 10.3). Reste : VR / AR jamais vus dans un casque. |
| **Restaurer une sauvegarde** | bouton ajouté (docs/14 § 5 bis). Non fait : restaurer depuis les fichiers `.jsonl` d’enregistrement, effacer des sauvegardes depuis l’interface, restaurer sans que le domaine de la sauvegarde soit dans la bibliothèque. |
