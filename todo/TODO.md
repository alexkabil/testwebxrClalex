# TODO — chantiers repoussés et à décider

Ce dossier garde la trace des développements **volontairement non faits pour l'instant**, avec de quoi les reprendre sans repartir de zéro. Il complète
[docs/13-resume-des-phases.md](../docs/13-resume-des-phases.md) (ce qui est fait) et [docs/06-metamodele-mascaret.md](../docs/06-metamodele-mascaret.md) (la conception).

Dernière mise à jour : 2026-12-11 (lots A, 2, 3 et Z réalisés).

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
| 1 | Rechargement à chaud des domaines et bibliothèque de domaines (`lot-1-rechargement`) | **réalisé** ([docs/14](../docs/14-rechargement-et-bibliotheque-de-domaines.md)) ; restauration d'une sauvegarde non faite ; jamais vu dans un casque |
| 2 | Application de `Role.allowedActions` (absent / vide = tout permis ; liste non vide = seulement ces actions), pour joueurs, agents, administration et monitoring — `lot-2-droits` | **réalisé** ([docs/16](../docs/16-droits-par-role.md), docs/06 § 20) ; jamais vu dans un casque ; domaines dérivés avant le lot : à régénérer |
| A | **Stéréotype utilisateur-système, étape 1** : vocabulaire d'appareil (`computer`, `smartphone`, `tablet`, `xr-headset`, `other`), détection côté client, normalisation côté serveur, enregistrement et analyse par appareil et par mode (casques non distingués ; aucun comportement modifié) — [détail](stereotype-utilisateur-systeme.md) | **réalisé** sur `lot-a-appareil` (docs/15, docs/06 § 19) ; casque / iPhone / iPad réels jamais essayés |
| 3 | **Banc d'essai de domaine** avec un rôle *MetaAdmin* : vérifier un environnement couche par couche (structure, instanciation et contraintes de classe, rôles et droits, comportements, procédures, agents, interfaces, appareils) dans un serveur éphémère isolé, puis le jouer « en tant que » un rôle ou un appareil (billet à usage unique) — `lot-3-banc-essai` | **réalisé** ([docs/17](../docs/17-banc-d-essai-metaadmin.md), docs/06 § 21) ; jamais vu dans un casque ni sur un vrai téléphone ; horloge non accélérée ; pas de client scripté « humain » dans les procédures |
| Z | **Guide d’utilisation de la version finale** avec exemples concrets : `docs/00-guide-utilisateur.md`, chapitres sous `docs/guide/`, index `docs/README.md`, 10 captures, exemples dans `docs/guide/exemples/`, test `test/guide.test.mjs` (`lot-z-guide`) | **réalisé** ([guide](../docs/00-guide-utilisateur.md)) ; commandes et exemples rejoués sur des copies de données avec des **participants simulés** ; jamais vu en casque ni sur un vrai téléphone ; défauts rencontrés : § 6 ci-dessous |

## 4. À décider (pas encore tranché)

| Sujet | Question | Remarque |
|---|---|---|
| **Stéréotype utilisateur-système**, étapes 2 à 4 | étape 1 **réalisée** (lot A) ; la suite (appareil lisible par les expressions et `Role.deviceKinds`, interaction par appareil, procédures / agents / banc d'essai) reste à lancer | M à L au total. Décidé : casques non distingués, appareil à la fois attribut et rôle par étapes. Détail : [stereotype-utilisateur-systeme.md](stereotype-utilisateur-systeme.md). |
| **Éditeur graphique du M1** | le veut-on, et quand ? | Taille L (2 à 3 lots). Nécessite le lot 1. Pas de test automatisé d'interface. |
| **Imports multi-domaines** | un domaine doit-il pouvoir en réutiliser un autre ? | M à L : espaces de noms, collisions d'identifiants, migration de `classId`. `imports` est accepté aujourd'hui mais non résolu. |
| **Nouvelles actions 3D** (`move`, `spawn`, `despawn`, `playClip`) | nécessaires pour des comportements riches (le tiroir de l'article glisse) ? | Refusées aujourd'hui dans une machine active. |
| **Contraintes de classe évaluées** (`constraints`) | à brancher sur le moteur ? | Analysées ; le banc d'essai (lot 3) les évalue sur chaque instance, mais le moteur ne les impose toujours pas. |
| **Droits dépendant de l'appareil** (`Role.deviceKinds`, `allowedActions` par classe d'appareil) | à décider avec l'étape 2 du stéréotype d'appareil | Le lot 2 ne tient compte que du rôle. |
| **Enforcement des procédures** | refuser les actions hors procédure ? | Aujourd'hui le moteur observe sans jamais refuser. |
| **`DOMAIN_RESET`** | option pour repartir de l'état initial du domaine | Partiellement traitée par le lot 1. |
| **`fromTemplate`** (générateurs) | non réalisé | Faible priorité. |

## 5. Non vérifié (dette de vérification)

- Casque VR : aucune phase n'a été vue dans un casque (navigateur de bureau seulement). Lot A : la détection d'appareil n'a été vue que sur ordinateur et en émulation mobile du navigateur intégré ; jamais sur un casque, un iPhone, un iPad ni une tablette Android réels.
- Lot 2 (droits par rôle) : l'interface (pupitre caché, info-bulle en lecture seule, sélection non envoyée) n'a été vue que dans le navigateur de bureau ; jamais en casque, ni l'écran d'administration avec un rôle `Admin` restreint ; coût du contrôle sous charge non mesuré.
- Import XMI : jamais lu un vrai export Papyrus / Modelio ; le profil dépend du modeleur choisi.
- Déterminisme des générateurs et des agents : empreinte de référence calculée sur Windows / Node 26, jamais comparée à un autre système.
- Charge : agents mesurés une fois hors réseau (20 agents) ; rien sur un PC modeste ni avec le serveur complet.
- Interface d'administration : vérifiée à la main ; pas de test automatisé de l'interface.
- Guide d’utilisation (lot Z) : étapes de connexion en casque, pare-feu Windows, accès depuis un autre appareil du réseau, FBX d’un vrai logiciel, ajout d’un agent et messages aux agents depuis l’interface (non rejoués à la main) : voir [docs/guide/10-limites-et-suite.md](../docs/guide/10-limites-et-suite.md).

## 6. Défauts rencontrés en écrivant le guide (lot Z) — à décider, non corrigés

Aucun n’a été corrigé : le lot Z ne modifie ni le serveur ni le client. Détail et reproduction : [docs/guide/10-limites-et-suite.md](../docs/guide/10-limites-et-suite.md) § 4.

| Défaut | Constat | Piste |
|---|---|---|
| **Port occupé : le serveur ne s’arrête pas** | un second `npm start` sur des ports pris écrit `uncaughtException … EADDRINUSE` pour HTTP et HTTPS, puis **reste vivant sans écouter** | gérer l’événement `error` des deux serveurs : message clair et `process.exit(1)` |
| **Un réglage « sans changement » est ignoré, donc une étape de procédure peut ne jamais s’accomplir** | si l’objet est déjà « trouvé » (par un agent ou un autre participant), « Trouvé = Oui » donne `unchanged`, aucun événement : l’étape `Evaluer` reste active, l’exécution finit abandonnée | décider si un réglage identique doit notifier le moteur d’activités (au moins quand l’étape est active) |
| **Banc d’essai, couche « Interfaces » : avertissements trompeurs** | avec un rôle personnalisé (`Etudiant`) affecté par `assignments` et utilisé dans `writableBy`, le banc avertit que `Participant` ne peut rien régler, alors que la procédure réussit dans le même rapport | faire tenir compte des rôles des affectations de scène à cette couche |
| **Import de scène 3D : la liste des classes écrase les paramètres du nom** | choisir une classe dans la liste déroulante remet *Sélect.* / *Rayon* / *Forme* aux valeurs de la classe (le `selectable=0` du nom est perdu) ; `class=` dans le nom, lui, laisse les paramètres explicites gagner ; la fenêtre cite aussi une clé interne `originalName` parmi les « ignorés » | appliquer les paramètres explicites après la classe aussi dans la liste ; masquer les clés internes |
| **Pas de bouton « restaurer une sauvegarde du monde »** | procédure manuelle (copie de `backups/<id>/world.json`) | déjà connu (lot 1) |
| **Aide « clavier » sur smartphone** | le texte d’aide en bas de l’écran parle de clic, glisser et ZQSD sur un téléphone (émulation) | texte adapté à l’appareil déclaré (étape 2 du stéréotype d’appareil) |
