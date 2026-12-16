# 10 — Limites connues et suite

[← Guide](../00-guide-utilisateur.md) · précédent : [9 — Dépannage](09-depannage.md)

Ce chapitre dit **ce qui n’est pas vérifié**, **ce qui est repoussé**, l’**état de chaque fonction**, et les **défauts rencontrés en écrivant ce guide** (corrigés depuis). Tout ce qui est dans `todo/` est « à venir ou décidé plus tard » : **rien de cela n’est disponible aujourd’hui**.

## 1. Ce qui n’est pas vérifié

| Quoi | Pourquoi | Conséquence |
|---|---|---|
| **Casque VR / AR** (Quest, Pico) | aucun casque n’a été utilisé, ni pour les phases, ni pour ce guide | les étapes de connexion en casque, les manettes, la carte de tâche fixée à la tête, le pupitre 3D, la teinte « on me pointe » sont décrits d’après la documentation et les tests, jamais vus |
| **Vrai smartphone, iPhone, iPad, tablette** | seule l’**émulation mobile** du navigateur de bureau a été utilisée | détection d’appareil vérifiée en émulation (Android / Pixel 8) ; tactile réel et performances non vus |
| **Vrai export XMI** (Papyrus, Modelio) | les deux fichiers d’exemple sont écrits à la main « dans le style » de ces logiciels ; le stéréotype `«systemUser»` (appareil) n’a été lu que sur des XMI écrits à la main | le premier vrai export demandera sans doute des ajustements du profil ; le modeleur n’est pas choisi |
| **Autre machine** | tout s’est déroulé sur un seul PC Windows 10, Node 26 | l’empreinte de référence des générateurs et la reproductibilité des agents ne sont **pas comparées** à un autre système ; le pare-feu, l’accès depuis un autre appareil du réseau et le Wi-Fi n’ont pas été essayés |
| **FBX réel** | seul un fichier d’exemple fabriqué à la main a été importé | un FBX de Blender, Maya… n’a pas été essayé |
| **Charge** | agents mesurés une fois hors réseau (20 agents, tick médian 1,6 ms) | rien sur un PC modeste ni avec beaucoup de joueurs |
| **Interface d’administration** | vérifiée à la main ; **pas de test automatisé de l’interface**, seulement du protocole | les écrans décrits sont ceux vus pour ce guide |
| **Participants humains** | les expériences du guide utilisent des participants **simulés** | les chiffres des analyses décrivent des scripts, pas des personnes |
| **Appareils forcés et simulés** (lot D) | « jouer en tant que casque XR » force la **déclaration** d’un navigateur de bureau ; un agent « casque » **simule** la téléportation : ni l’un ni l’autre n’est un casque | ils vérifient les règles du modèle (droits, exigences d’étape, analyse), pas l’ergonomie ni les performances en VR ; l’écran « Jouer en tant que… » a été vu à la main, pas en test automatisé |

## 2. État de chaque fonction

« Stable » = couverte par des tests automatiques **et** rejouée ou vue à l’écran sur ordinateur. « Non vérifié » = voir ci-dessus.

| Fonction | État |
|---|---|
| Serveur, sélection, déplacement, couleurs, info-bulle de l’objet tenu | stable (ordinateur) ; **non vérifié** au casque |
| Administration : plan, inspecteur, import `.glb` / `.fbx`, scène 3D, export / import JSON, annuler / rétablir | stable (protocole testé) ; interface **vue à la main**, sans test automatisé |
| Enregistrement, analyse, CSV (joueurs, sélections, procédures, étapes) | stable |
| Domaine : chargement, validation, propriétés typées, interfaces générées | stable |
| Changement de domaine **à chaud**, bibliothèque, sauvegardes, restauration d’une sauvegarde | stable (la restauration n’a été vue que sur ordinateur) |
| Machines à états (la prise de contrôle des objets) | stable |
| Procédures et tâches mesurées | stable ; observent sans jamais refuser, sauf une procédure **imposée** (`enforceSteps`, lot M2 : ce qu’aucune étape active n’attend est refusé ; [chapitre 5](05-environnements-domaines.md)) |
| Agents | stable (un agent suit une procédure, poursuit un but ou réagit) ; **pas** d’intelligence artificielle ; ajout et messages non rejoués à la main pour ce guide |
| Générateurs (anneaux, grille, semis) | stable ; reproductibilité entre machines non vérifiée |
| Droits par rôle (`allowedActions`) | stable ; interface restreinte vue sur ordinateur seulement |
| Appareil de l’utilisateur (étapes 1 à 4 : déclaration, rôles par appareil, interaction par appareil, procédures / agents / « jouer en tant que casque XR ») | stable ; **ne donne jamais un droit** (il retire un rôle, adapte l’interface, exige une capacité d’écriture, marque une étape) ; **jamais essayé** sur un vrai casque, téléphone ou tablette |
| Banc d’essai et sessions de test | stable ; horloge non accélérée ; pas de client « humain » scripté dans les procédures |
| Import XMI (UML) | **non vérifié** sur de vrais exports ; sûr face aux fichiers piégés |
| Import FBX / `.glb` | stable ; FBX réel non vérifié |
| Connexion en casque, manettes | **non vérifié** |

## 3. Ce qui est repoussé : `todo/`

Ces chantiers sont **volontairement non faits** ; les notes de reprise sont dans [`todo/TODO.md`](../../todo/TODO.md) et ses fichiers.

| Chantier | Où | Statut |
|---|---|---|
| Génération d’environnement assistée par un modèle de langage | [`todo/generation-assistee.md`](../../todo/generation-assistee.md) | décidé : pas pour l’instant |
| Plusieurs mondes en même temps (salles indépendantes) | [`todo/plusieurs-mondes.md`](../../todo/plusieurs-mondes.md) | décidé : pas pour l’instant (le changement de domaine à chaud couvre les essais successifs) |
| Stéréotype d’appareil, **étape 4** (étapes de procédure soumises à l’appareil, agents qui simulent un appareil, banc d’essai « jouer en tant que casque XR ») | [`todo/stereotype-utilisateur-systeme.md`](../../todo/stereotype-utilisateur-systeme.md) | **réalisé** (lot D) : les quatre étapes sont faites ; le **lot E** a ensuite livré la représentation par appareil (niveaux de qualité du rendu, `representation.byDevice`) et corrigé `writableBy` (rôles de scène) ; reste la **vérification sur de vrais appareils** |
| Éditeur graphique du modèle | `todo/TODO.md` | à décider |
| Domaines qui en importent d’autres (`imports`) | `todo/TODO.md` | accepté par le format, non résolu |
| Nouvelles actions 3D dans les machines (`move`, `spawn`, `despawn`, `playClip`) | `todo/TODO.md` | **réalisé** (lot M3 : [chapitre 5](05-environnements-domaines.md), « Faire bouger la scène ») ; restent la rotation, l’échelle, une durée de déplacement déclarée, et l’essai dans un casque |
| Contraintes de classe imposées par le moteur | `todo/TODO.md` | **réalisé** (lot M1) : une classe à `enforceConstraints: true` fait refuser tout changement qui violerait ses contraintes ([chapitre 5](05-environnements-domaines.md), « Imposer une contrainte ») ; sans cette clé, elles restent observées (banc d’essai) |
| Droits `allowedActions` qui dépendent de l’appareil | `todo/TODO.md` | **décidé : non** (l’appareil ne fait que restreindre qui tient un rôle, `Role.deviceKinds`) |
| Procédures qui **refusent** les actions hors procédure | `todo/TODO.md` | **réalisé** (lot M2 : opt-in `enforceSteps` sur la procédure ; restent l’imposition par étape et le blocage par conjonction avec une contrainte imposée, non détecté par le banc) |
| `fromTemplate` (générateurs) | `todo/TODO.md` | non réalisé, faible priorité |

## 4. Problèmes rencontrés en écrivant ce guide

Ces sept défauts ont été **reproduits** en écrivant le guide, puis traités par le lot « correctifs » (branche `lot-correctifs`). Chacun a un test qui échoue avant et réussit après (`test/correctifs.test.mjs`, `test/correctifs-e2e.test.mjs`) ; les chapitres qui contournaient un défaut ont été corrigés et les exemples concernés rejoués. Voir aussi [`todo/TODO.md`](../../todo/TODO.md).

| # | Défaut | État | Ce qui a été fait |
|---|---|---|---|
| 1 | **Port occupé : le serveur ne s’arrête pas** | **corrigé** | un port HTTP ou HTTPS pris (ou interdit) donne un message qui nomme le port et la variable à changer, puis la sortie avec le code 1 ([dépannage](09-depannage.md)) |
| 2 | **Humain et agent sur le même objet : l’étape `Evaluer` ne s’accomplit pas** | **corrigé** | un réglage accepté mais sans changement de valeur prévient le moteur d’activités **seulement pour accomplir une étape active** ; il n’est ni enregistré (`param`), ni diffusé, ni transmis aux machines ; `step.end` porte `unchanged: true`. Effets sur l’analyse : [docs/10 § 3](../10-activites-et-procedures.md) et [7b](07b-humains-et-agents.md) |
| 3 | **Banc d’essai, couche « Interfaces » : avertissements trompeurs avec un rôle personnalisé** | **corrigé** | la couche tient compte des rôles issus des affectations de la scène ([docs/17 § 3.7](../17-banc-d-essai-metaadmin.md)) ; le contournement (« utiliser les rôles standard dans `writableBy` ») n’est plus nécessaire, et l’avertissement reste pour un vrai problème |
| 4 | **Import de scène 3D : la liste déroulante écrase `selectable=0` ; clé `originalName` citée** | **corrigé** | l’ordre est « la classe d’abord, les paramètres explicites par-dessus » aussi pour la liste ; les clés internes des chargeurs ne sont plus citées ([7e](07e-importer-une-scene-fbx.md)) |
| 5 | **Fenêtres d’administration ouvertes avant la connexion** | **corrigé** | « Domaines… » et « Banc d’essai… » sont grisés tant que la page n’est pas connectée et n’a pas reçu son niveau d’accès ; une fenêtre ouverte à la reconnexion redemande ses données ([dépannage](09-depannage.md)) |
| 6 | **Aide « clavier » affichée sur smartphone** | **corrigé** | le texte d’aide, le bouton « Continuer sur écran » et le tableau « Commandes » suivent la **classe d’appareil déclarée** (toucher sur smartphone et tablette) ; texte seul : aucun droit ni comportement ne change. Vu en émulation mobile ; jamais sur un vrai téléphone |
| 7 | **Aucun bouton pour restaurer une sauvegarde du monde** | **corrigé** | bouton **Restaurer une sauvegarde…** dans « Domaines… », avec confirmation, sauvegarde préalable du monde actuel, tout ou rien ([docs/14 § 5 bis](../14-rechargement-et-bibliotheque-de-domaines.md), [chapitre 5](05-environnements-domaines.md)) |

**Limites de ces correctifs** (voir aussi la section 1) :

- Le défaut 2 est corrigé **côté serveur** pour le geste « même valeur » ; il ne rend pas la prise de contrôle plus douce : si un humain prend l’objet qu’un agent tient encore, l’étape de l’agent devient infaisable ([docs/11](../11-agents.md)). Répartir les objets reste une bonne pratique d’expérience, plus une condition pour que la mesure soit juste.
- Les défauts 5 et 6 sont de l’**interface** : vérifiés à la main dans le navigateur intégré (émulation mobile pour le 6, arrêt puis redémarrage du serveur pour le 5) ; les tests automatiques ne contrôlent que la structure du code et les fonctions pures, **pas** l’affichage.
- Le défaut 7 n’a été vu que sur ordinateur ; une sauvegarde dont le domaine a disparu de la bibliothèque est **refusée** (rien n’est modifié), elle n’est pas restaurée « au mieux ».

## 5. Pour la suite

- **Premier essai en casque** : suivre le [chapitre 2](02-demarrer.md) section 6, puis noter ce qui diffère ; c’est la plus grande dette de vérification.
- **Premier vrai export XMI** : importer, lire le rapport de conversion, ajuster le profil.
- **Étude avec de vrais participants** : reprendre [7a](07a-experience-recherche-de-cibles.md) avec des personnes à la place des participants simulés, noter la graine et le domaine, répartir les objets si des agents sont présents.
- Un bilan de ce qui a été fait phase par phase : [docs/13](../13-resume-des-phases.md).
