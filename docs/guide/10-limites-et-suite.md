# 10 — Limites connues et suite

[← Guide](../00-guide-utilisateur.md) · précédent : [9 — Dépannage](09-depannage.md)

Ce chapitre dit **ce qui n’est pas vérifié**, **ce qui est repoussé**, l’**état de chaque fonction**, les **défauts connus non corrigés** de tous les lots (dédoublonnés), et les **défauts rencontrés en écrivant ce guide** (corrigés depuis). Tout ce qui est dans `todo/` est « à venir ou décidé plus tard » : **rien de cela n’est disponible aujourd’hui**. Mis à jour au lot Z2 (après les lots B à M3).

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
| **Appareils forcés et simulés** (lot D) | « jouer en tant que casque XR » force la **déclaration** d’un navigateur de bureau ; un agent « casque » **simule** la téléportation : ni l’un ni l’autre n’est un casque | ils vérifient les règles du modèle (droits, exigences d’étape, analyse), pas l’ergonomie ni les performances en VR ; l’écran « Jouer en tant que… » (menu d’appareil compris) et la session de test ont été vus à la main, pas en test automatisé |
| **Vrai modèle de langage** (lot G) | aucun modèle n’a été interrogé : les réponses du jeu d’essai (`docs/guide/exemples/generation/`) et celles du [7f](07f-de-la-description-a-l-analyse.md) sont **écrites à la main** | les taux de `npm run llm-eval` ne mesurent rien d’un assistant réel ; la consigne (≈ 22 000 caractères) n’a été lue par aucun assistant ; la variante « appel depuis l’administration » n’existe pas (décidée après mesure) |
| **Refus imposés, vus par le joueur** (lots M1 à M3) | seul le refus par **procédure** a été regardé dans un navigateur (journal du joueur, [chapitre 3](03-jouer.md)) ; les refus par contrainte, appareil et capacité ne l’ont été qu’en journal du serveur et par les tests ; le **glissement** d’un objet (`move`) et un clip joué « une fois » n’ont été vus dans aucun navigateur | la **bulle de refus dans un casque**, l’affichage d’une action 3D et le coût sous charge sont inconnus |
| **Rendu par appareil** (lot E) | vu sur ordinateur et en émulation mobile ; `animations: "off"` et `"reduced"` à l’œil, `xrScale` en VR et la tablette (l’émulation 768 px n’est pas détectée comme tablette) **jamais vus** ; le coût économisé n’a pas été mesuré | un domaine qui allège le rendu n’a pas prouvé qu’il allège quoi que ce soit |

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
| Procédures et tâches mesurées | stable ; observent sans jamais refuser, sauf une procédure **imposée** (`enforceSteps`, lot M2 : ce qu’aucune étape active n’attend est refusé ; [chapitre 5](05-environnements-domaines.md), [7f](07f-de-la-description-a-l-analyse.md)) ; refus lisible vu côté joueur dans un navigateur de bureau |
| Contraintes de classe **imposées** (`enforceConstraints`, lot M1) | stable (tests, banc d’essai, exemple rejoué) ; sans la clé, elles restent observées ; affichage du refus côté joueur non vu |
| Actions 3D des machines (`move`, `spawn`, `despawn`, `playClip`, lot M3) | stable pour le protocole et l’enregistrement ; **rendu non vu** (glissement, clip) ; pas de rotation, d’échelle ni de durée |
| Génération assistée par modèle de langage (lot G) | outillage stable (consigne, vérification hostile, retour d’erreurs, mesure) ; **aucun vrai modèle interrogé** ; l’application n’appelle rien |
| Qualité du rendu par appareil (`representation.byDevice`, lot E) | stable pour la résolution des réglages ; effets visuels vus partiellement (voir § 1) |
| Agents | stable (un agent suit une procédure, poursuit un but ou réagit) ; **pas** d’intelligence artificielle ; ajout et messages non rejoués à la main pour ce guide |
| Générateurs (anneaux, grille, semis) | stable ; reproductibilité entre machines non vérifiée |
| Droits par rôle (`allowedActions`) | stable ; interface restreinte vue sur ordinateur seulement |
| Appareil de l’utilisateur (étapes 1 à 4 : déclaration, rôles par appareil, interaction par appareil, procédures / agents / « jouer en tant que casque XR ») | stable ; **ne donne jamais un droit** (il retire un rôle, adapte l’interface, exige une capacité d’écriture, marque une étape) ; **jamais essayé** sur un vrai casque, téléphone ou tablette |
| Banc d’essai et sessions de test | stable ; horloge non accélérée ; pas de client « humain » scripté dans les procédures |
| Import XMI (UML) | **non vérifié** sur de vrais exports ; sûr face aux fichiers piégés |
| Diagrammes générés (`npm run diagrams`, groupe « Diagrammes générés » de la doc HTML, lot diagrammes) | stable (test structurel ; les diagrammes ont été analysés et rendus par Mermaid dans le navigateur intégré) ; jamais ouverts dans un modeleur UML ni un autre afficheur Mermaid ; non affichés dans l’administration |
| Import FBX / `.glb` | stable ; FBX réel non vérifié |
| Connexion en casque, manettes | **non vérifié** |

## 3. Ce qui est repoussé : `todo/`

Ces chantiers sont **volontairement non faits** ; les notes de reprise sont dans [`todo/TODO.md`](../../todo/TODO.md) et ses fichiers.

| Chantier | Où | Statut |
|---|---|---|
| Génération d’environnement assistée par un modèle de langage | [`todo/generation-assistee.md`](../../todo/generation-assistee.md) | **réalisé en variante A** (lot G : consigne, vérification, retour d’erreurs, schéma, mesure ; [chapitre 5](05-environnements-domaines.md) § 7) ; la variante B (appel depuis l’administration) est décidée **après une mesure avec un vrai assistant**, pas avant |
| Plusieurs mondes en même temps (salles indépendantes) | [`todo/plusieurs-mondes.md`](../../todo/plusieurs-mondes.md) | décidé : pas pour l’instant (le changement de domaine à chaud couvre les essais successifs) |
| Stéréotype d’appareil, **étape 4** (étapes de procédure soumises à l’appareil, agents qui simulent un appareil, banc d’essai « jouer en tant que casque XR ») | [`todo/stereotype-utilisateur-systeme.md`](../../todo/stereotype-utilisateur-systeme.md) | **réalisé** (lot D) : les quatre étapes sont faites ; le **lot E** a ensuite livré la représentation par appareil (niveaux de qualité du rendu, `representation.byDevice`) et corrigé `writableBy` (rôles de scène) ; reste la **vérification sur de vrais appareils** |
| Éditeur graphique du modèle | `todo/TODO.md` | à décider |
| Domaines qui en importent d’autres (`imports`) | `todo/TODO.md` | accepté par le format, non résolu |
| Nouvelles actions 3D dans les machines (`move`, `spawn`, `despawn`, `playClip`) | `todo/TODO.md` | **réalisé** (lot M3 : [chapitre 5](05-environnements-domaines.md), « Faire bouger la scène ») ; restent la rotation, l’échelle, une durée de déplacement déclarée, et l’essai dans un casque |
| Contraintes de classe imposées par le moteur | `todo/TODO.md` | **réalisé** (lot M1) : une classe à `enforceConstraints: true` fait refuser tout changement qui violerait ses contraintes ([chapitre 5](05-environnements-domaines.md), « Imposer une contrainte ») ; sans cette clé, elles restent observées (banc d’essai) |
| Droits `allowedActions` qui dépendent de l’appareil | `todo/TODO.md` | **décidé : non** (l’appareil ne fait que restreindre qui tient un rôle, `Role.deviceKinds`) |
| Procédures qui **refusent** les actions hors procédure | `todo/TODO.md` | **réalisé** (lot M2 : opt-in `enforceSteps` sur la procédure ; restent l’imposition par étape et le blocage par conjonction avec une contrainte imposée, non détecté par le banc) |
| `fromTemplate` (générateurs) | `todo/TODO.md` | non réalisé, faible priorité |
| Relations d’interaction entre objets et scénarios parallèles (branches, synchronisation, mode guidé) | [`todo/relations-et-scenarios.md`](../../todo/relations-et-scenarios.md) | proposé, à décider |
| Diagrammes dans l’administration ; diagrammes dans l’export XMI | `todo/TODO.md` § 4 | à décider (suites du lot diagrammes) |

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

## 5. Défauts et limites connus, non corrigés (tous lots)

Consolidation de ce que les lots B à M3, la mise à jour Z2 et le guide de l’auteur (Z3) ont **relevé sans le corriger** (détail et reprises : [`todo/TODO.md`](../../todo/TODO.md) §§ 7 et 8, sections de chaque lot dans [docs/06](../06-metamodele-mascaret.md) §§ 19 à 30) ; la ligne 16, corrigée depuis (Z3b), est gardée pour mémoire. Un défaut est une erreur du programme ou de sa documentation ; une limite est un choix ou un manque assumé.

| # | Quoi | Où | Statut |
|---|---|---|---|
| 1 | **Texte périmé dans l’analyse du monitoring** : sous le tableau des procédures, la note dit « Les étapes ne sont jamais refusées : la procédure observe, elle n’empêche rien », **même pour une procédure imposée** qui, elle, refuse (vu en écrivant le [7f](07f-de-la-description-a-l-analyse.md)) | `public/js/monitor.js` (note sous « Procédures ») | **défaut** (texte seulement), **non corrigé** : le lot Z2 ne touche pas au code |
| 2 | **Refus de procédure imposée peu visibles dans le monitoring** : les refus par étape, par appareil et par action sont dans le JSON (`refusalStats`) et les CSV (`refusals`) ; le tableau du monitoring ne montre que la colonne « Refus » par joueur et le journal | monitoring | limite |
| 3 | **Banc d’essai** : une procédure imposée dont tous les objets sont de la classe attendue (la serre du 7f) n’a aucun « hors étape » à jouer, le banc le dit mais ne le teste pas ; le blocage par conjonction d’une procédure et d’une contrainte imposées n’est **pas détecté** ; les agents réactifs refusés par une procédure ne sont pas testés à part ; horloge non accélérée, pas de client « humain » scripté | `tools/bench.mjs`, [docs/17](../17-banc-d-essai-metaadmin.md) | limite |
| 4 | **Couche « Interfaces » du banc** : elle suppose que tout joueur tient `Participant` ; un rôle affecté à **un seul** joueur compte comme modifiable pour tous (estimation optimiste) | banc d’essai | limite |
| 5 | **Réglage sans changement** (même valeur) : il accomplit une étape active mais n’est **pas compté** comme « réglage » dans l’analyse ; à rediscuter si une étude veut mesurer les confirmations | analyse | à décider |
| 6 | **Humain et agent sur un même objet** : si un humain prend l’objet qu’un agent tient encore, l’étape de l’agent devient infaisable ; répartir les objets reste une bonne pratique | agents ([docs/11](../11-agents.md)) | limite |
| 7 | **Contraintes imposées** : l’agent ne prévoit pas les contraintes (il essaie, puis est refusé) ; annuler / rétablir une génération n’est pas recontrôlé ; le coût d’une contrainte qui lit `world` n’est pas mesuré au-delà de quelques dizaines d’objets | [docs/09](../09-comportements-et-contraintes.md) § 9 | limite / non mesuré |
| 8 | **Procédures imposées** : pas d’imposition **par étape** ; coût sous beaucoup d’exécutions individuelles non mesuré ; **toujours donner un délai** (`timeLimitSec`) : sans lui, une imposition peut bloquer un participant | [docs/10](../10-activites-et-procedures.md) § 11 | limite |
| 9 | **Actions 3D** : `move` ne touche que la position (ni rotation ni échelle), pas de durée ou de courbe déclarée, pas de variable désignant l’objet créé par `spawn`, le nom d’un clip n’est pas vérifié contre le modèle ; coût de nombreux objets apparus non mesuré au-delà de 200 | [docs/09](../09-comportements-et-contraintes.md) § 10 | limite |
| 10 | **Sauvegardes du monde** : pas de restauration depuis les fichiers `.jsonl`, pas d’effacement depuis l’interface, pas de restauration quand le domaine de la sauvegarde a quitté la bibliothèque | [docs/14](../14-rechargement-et-bibliotheque-de-domaines.md) § 5 bis | limite |
| 11 | **Domaines dérivés avant le lot 2** : leur liste d’actions de `Participant` est trop courte et retire `hover`, `point`, `setColor`, `rename`, `agent` ; le banc le signale, il faut régénérer | [chapitre 6](06-roles-droits-appareils.md) § 3 | contourné (régénérer) |
| 12 | **Reproductibilité entre machines** (agents, générateurs : empreintes `26fcf322`, `615ff158`, `8ecbc0c6`…) calculée sur Windows / Node 26, **jamais comparée** à un autre système ; charge mesurée une fois (20 agents) | [7b](07b-humains-et-agents.md) | non vérifié |
| 13 | **Chantiers non réalisés** : plusieurs mondes simultanés, domaines qui en importent d’autres (`imports` accepté, non résolu), `fromTemplate`, éditeur graphique du modèle, variante B de la génération assistée | `todo/` | décidés ou à décider |
| 14 | **Pas de bouton « enregistrer le monde actuel comme état de départ du domaine »** : les objets posés à la souris dans l’administration vivent dans le monde en cours (`data/world.json`) ; pour qu’ils deviennent l’état de départ, il faut recopier leurs coordonnées dans le fichier de scène (relevé au lot Z3, [guide de l’auteur, chapitre 1](../auteur/01-poser-les-objets.md)) | administration ([docs/14](../14-rechargement-et-bibliotheque-de-domaines.md)) | manque |
| 15 | **Refus de réglage par rôle non enregistrés** : un réglage refusé parce que la propriété est réservée à un autre rôle (`writableBy`), parce que l’objet n’est pas tenu ou parce que la valeur est hors limites n’apparaît que dans le journal du serveur ; l’enregistrement ne garde que les refus d’action (rôle, appareil), de sélection, de capacité, de contrainte et de procédure imposée — on ne peut donc pas compter les tentatives interdites de réglage (relevé en écrivant le [guide de l’auteur, chapitre 4](../auteur/04-evaluer.md)) | `server/index.js` (réglages) | limite |
| 16 | **Droit d’éditeur donné en direct : le client n’apprenait pas ses rôles effectifs** : quand l’administrateur cliquait **Éditeur** sur un joueur connecté, le message `perm` (`server/admin.js`, `a:grant`) ne portait ni `effectiveRoles` ni les réglages d’interface ; le serveur appliquait tout de suite le rôle venu de la scène, mais l’info-bulle du joueur ne proposait les propriétés du rôle qu’après rechargement de sa page (relevé en écrivant le [guide de l’auteur, chapitre 3](../auteur/03-roles-et-droits.md)). **Corrigé au lot Z3b** : `perm` porte les mêmes champs de droits que `welcome` (vérifié sur le protocole par `test/guide-auteur-e2e.test.mjs`, qui échoue sans le correctif ; **le rendu dans l’info-bulle n’a pas été regardé dans un navigateur**) | `server/admin.js` (`a:grant`) | **corrigé** (Z3b) |

Les défauts de la première série (port occupé, étape `Evaluer`, couche Interfaces, import de scène, fenêtres, aide clavier, restauration) sont **corrigés** : voir la section précédente.

## 6. Pour la suite

- **Premier essai en casque** : suivre le [chapitre 2](02-demarrer.md) section 6, puis noter ce qui diffère ; c’est la plus grande dette de vérification (VR, manettes, bulle de refus, glissement d’un objet, rendu allégé).
- **Première génération avec un vrai assistant** : suivre le [7f](07f-de-la-description-a-l-analyse.md) § 1 et 2 avec une vraie réponse, puis mesurer avec `npm run llm-eval` sur ses propres cas.
- **Premier vrai export XMI** : importer, lire le rapport de conversion, ajuster le profil.
- **Étude avec de vrais participants** : reprendre [7a](07a-experience-recherche-de-cibles.md) avec des personnes à la place des participants simulés, noter la graine et le domaine, répartir les objets si des agents sont présents.
- Un bilan de ce qui a été fait phase par phase : [docs/13](../13-resume-des-phases.md).
