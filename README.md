# XR Multi — espace WebXR partagé (Quest 3, Pico 4 Ultra, PC)

> **Vous n’êtes pas informaticien et voulez créer une application immersive ?** Commencez par le **guide de l’auteur** : [`docs/auteur/00-lisez-moi.md`](docs/auteur/00-lisez-moi.md) (poser les objets, comportements simples, rôles, évaluer, avec un exemple fil rouge).
>
> **Guide d’utilisation de la version finale** (démarrer, jouer, administrer, environnements, expériences de bout en bout avec exemples rejoués, dépannage) : [`docs/00-guide-utilisateur.md`](docs/00-guide-utilisateur.md). Index de toute la documentation : [`docs/README.md`](docs/README.md). Version HTML (menu, recherche, diagrammes) : `npm run docs`, puis ouvrir `docs-html/index.html`.

Serveur local + client web : plusieurs utilisateurs se connectent par le navigateur (casque ou écran),
voient les autres en temps réel, sélectionnent / désélectionnent des objets et se déplacent
(téléportation, joysticks, clavier). Chaque utilisateur a une **couleur unique** qui colore son rayon,
son avatar, son survol et le halo des objets qu'il sélectionne.

## Démarrage

```powershell
npm install
npm start
```

Le serveur affiche les URLs à ouvrir, par exemple :

```
Casques / clients (même wifi) :   https://192.168.1.189:8443
Monitoring (machine serveur)  :   http://localhost:8080/monitor
```

1. **Pare-feu Windows** (une fois, PowerShell *administrateur*) :
   ```powershell
   New-NetFirewallRule -DisplayName "XR Multi" -Direction Inbound -Protocol TCP -LocalPort 8443,8080 -Action Allow -Profile Private
   ```
2. **Dans le casque** : ouvrez le navigateur (Meta Browser / Pico Browser) sur `https://<IP du PC>:8443`.
   Le certificat est auto-signé : acceptez l'avertissement (« Avancé » → « Continuer »). HTTPS est
   obligatoire, WebXR est refusé sur une page non sécurisée. Taper `http://<IP>:8080` redirige vers HTTPS.
3. Saisissez un pseudo, puis **Entrer en VR** (ou **Entrer en AR** sur Quest 3 pour le passthrough).
   Sans casque : **Continuer sur écran**.

> Le certificat est régénéré automatiquement si l'IP du PC change (`certs/`).
> Alternative sans avertissement sur Quest : `adb reverse tcp:8080 tcp:8080` puis `http://localhost:8080`
> (localhost est un contexte sécurisé).

## Commandes

| | VR (contrôleurs) | PC |
|---|---|---|
| Sélectionner / désélectionner | **Gâchette** sur l'objet visé | **Clic** sur l'objet |
| Marcher | **Stick gauche** (relatif au regard) | **ZQSD / WASD / flèches** (Maj = vite) |
| Tourner | **Stick droit ←/→** (crans de 30°) | **Glisser** (souris/tactile) ou **E / R** |
| Téléportation | **Stick droit vers l'avant** ou **grip**, puis relâcher | **Clic au sol** (anneau de visée) |
| Journal | **X / Y** (panneau sur le contrôleur gauche) | **L** |
| Menu de réglages (pseudo, couleur, vitesse, sons, fondu, retour au départ) | **B** (manette droite, s'affiche sur la gauche) | panneau « Réglages » de l'écran d'accueil / bouton **Menu** |
| Retour au point de départ | bouton « Départ » du menu | touche **H** |

**Sélection** : par défaut, *le dernier joueur qui sélectionne prend l'objet* ; l'ancien propriétaire est prévenu (son, vibration, message).
L'administrateur peut revenir au mode « propriétaire unique » (tentative refusée avec `busy`) dans *Réglages…*. Les sélections d'un joueur
sont libérées à sa déconnexion.

**Mélange des couleurs** : quand plusieurs joueurs tiennent *ou survolent* le même objet, son halo mélange leurs couleurs — additif
(rouge + vert = jaune, par défaut), moyenne, un anneau par joueur, ou une couleur fixe de conflit (réglage de l'administrateur).
L'objet tenu prend en plus la forme associée à son propriétaire et grossit un peu : c'est un **attribut de chaque objet** que l'administrateur coche ou non (onglet « Objet » de l'inspecteur).

**Pupitre 3D** (ajout / retrait d'objets depuis la scène) : réservé aux *éditeurs*. L'administrateur donne ce droit à un joueur connecté
(panneau « Joueurs connectés » de l'interface d'administration) ; le serveur refuse les demandes des autres (`not-editor`). Le droit suit le
joueur (jeton) après une reconnexion. Un éditeur ne peut pas retirer le décor non sélectionnable.

**Rayon de pointage** : il ne traverse rien. Le plus proche de tout ce qui est visable (objets sélectionnables, boutons, autres joueurs) *et* du décor non
sélectionnable l'emporte ; on ne vise pas à travers un mur. Pour un décor lourd ou un sol qui gêne, l'administrateur décoche « Rayon » sur cet objet.

**Info-bulle d'objet** : sur un objet pointé que l'on ne tient pas, elle indique son nom, qui le tient et qui le regarde. Sur un objet **que l'on tient**, elle reste
affichée même quand le rayon est ailleurs et devient un petit panneau de réglage des *paramètres d'expérimentation* (fictifs pour l'instant) : **Trouvé** (booléen),
**Confiance** (0 à 5) et **Étiquette** (aucune / cible / leurre / neutre). Elle disparaît dès que l'on relâche l'objet ; seul le propriétaire (et l'administrateur,
depuis l'inspecteur) peut modifier ces valeurs, le serveur vérifie. Les changements sont enregistrés dans l'enregistrement de session (événement `param`).

**Pointer un joueur** : le joueur visé voit l'écran se teinter à la couleur de celui qui le pointe (couleurs mélangées s'ils sont plusieurs), entend un signal et
reçoit un message dans son journal. La teinte se désactive dans les réglages (confort / photosensibilité) ; le message reste.

**Pupitre 3D** : l'administrateur le fait glisser sur le plan (carré orange « P ») ou règle sa position et sa **hauteur** (0,3 à 2,5 m) dans *Réglages…*.

**Déplacement** : le décor n'empêche jamais de se déplacer (clic au sol, arc de téléportation) ; il arrête seulement le rayon de *sélection*.

**Confort** : info-bulle sur l'objet visé (nom, qui le tient / le regarde), retours sonores (désactivables), fondu au noir à la
téléportation (désactivable), vitesse réglable, couleurs libres choisies parmi la palette (les couleurs prises sont barrées).
Dans l'administration : annuler / rétablir (Ctrl+Z / Ctrl+Y), centrer le plan sur un objet (double-clic dans la liste) ou un joueur, décor
non sélectionnable en contour pointillé ou masqué. Dans le monitoring : case « Afficher les objets non sélectionnables » (masqués par défaut :
une grande ville ne cache plus les objets).

## Monitoring

- **Serveur** : `http://localhost:8080/monitor` — clients (mode VR/AR/bureau, IP, RTT, FPS, messages,
  erreurs, objets sélectionnés), plan de dessus avec positions/rayons colorés, objets, et journal en
  direct filtrable (niveau, catégorie, utilisateur, texte), pause et export JSON.
  Réservé à la machine serveur par défaut ; `ALLOW_REMOTE_MONITOR=1 npm start` l'ouvre au réseau (sans authentification).
- **Dans le casque / sur le client** : panneau de journal (interactions des autres joueurs, connexion,
  téléportations, état XR, erreurs). Les erreurs et avertissements apparaissent aussi en bandeau devant
  les yeux. Les erreurs JS (`error`, promesses rejetées, `console.error/warn`) sont **remontées au serveur**.

## Enregistrement et analyse des sessions

Dans le monitoring (`http://localhost:8080/monitor`), le panneau **Enregistrement & analyse** démarre et arrête l'enregistrement des événements des joueurs
(arrivées/départs, sélections, déselections, refus, positions, téléportations, changements de mode, modifications de la scène). À l'arrêt, un **fichier
d'analyse** est créé : distance parcourue, temps immobile, nombre et occurrence des objets sélectionnés, durée de sélection, par joueur et par objet. Les
résultats s'affichent dans la page et se téléchargent (JSON, CSV joueurs, CSV sélections, fichier brut JSON Lines). Fichiers dans `data/recordings/`.
Détails, formats et fonctions d'analyse : [`docs/05-enregistrement-et-analyse.md`](docs/05-enregistrement-et-analyse.md).

## Administration de la scène

`http://localhost:8080/admin` (sur la machine serveur) : interface 2D pour **ajouter, importer, déplacer et supprimer des objets**,
changer leurs **matériaux et shaders**, et leur donner des **animations**. Tout est appliqué en direct chez les joueurs.

- **Plan de dessus** : glisser un objet pour le déplacer (aimantation 0,25 m), molette = zoom, double-clic = ajouter, flèches = ajuster, Suppr, Ctrl+D.
- **Inspecteur** (aperçu 3D en direct) : *Objet* (nom, forme, position, rotation, échelle, catégorie), *Matériau* (standard, physique, Phong, toon,
  sans éclairage, normales, **shaders** : dégradé, fresnel, rayures, plasma, hologramme, **GLSL personnalisé**), *Animation* (rotation, flottement,
  orbite, battement, clips d'un modèle ; catégorie **Statique / Animé**).
- **Import de modèles** : bouton « Importer .glb » ou glisser-déposer un `.glb` sur le plan ; bibliothèque de modèles ; export / import de scène complète (JSON).
- **Sauvegarde automatique** dans `data/` : la scène (et les modèles) survivent au redémarrage ; « Réinitialiser » revient aux 24 objets d'origine.
- **Domaines** (encadré « Domaine » → *Domaines…*) : bibliothèque de domaines validés, chargement / rechargement / retrait **à chaud**, sans déconnecter les joueurs (voir § « Changer de domaine à chaud »).

Réservée à la machine serveur par défaut. Pour l'ouvrir au réseau (non recommandé) : `ALLOW_REMOTE_ADMIN=1 ADMIN_TOKEN=un-secret-long npm start`,
puis `https://<IP>:8443/admin?token=un-secret-long`. Détails, protocole et sécurité : [`docs/04-administration.md`](docs/04-administration.md).

## Importer des fichiers 3D (.glb, .fbx)

Le serveur n'accepte que du **glTF binaire (.glb)**, format autonome et vérifiable. Les fichiers **.fbx** sont donc convertis en .glb *dans le navigateur de l'administrateur*
(chargeur FBX de three.js → export glTF), puis envoyés et contrôlés comme n'importe quel .glb (≤ 25 Mo, textures intégrées au fichier, sans lien externe).

- **Un modèle** : bouton *Importer .glb / .fbx* (ou glisser-déposer sur le plan). Tout le fichier devient un seul objet, animations comprises.
- **Une scène** : bouton *Scène 3D…* (.fbx ou .glb contenant plusieurs objets). Chaque objet de premier niveau devient un objet XR distinct, **placé comme dans le fichier**, avec ses paramètres.
  Une fenêtre liste les objets détectés (cocher / renommer, *sélectionnable*, *rayon*, *forme*, *trouvé*, *confiance*, *étiquette* — ou, avec un domaine, la **classe** de chaque nœud
  et les valeurs lues) et propose l'unité du fichier (un FBX est le plus souvent en centimètres) et de poser la scène sur le sol.
- **Où mettre les paramètres dans le fichier ?** Le chargeur FBX ne transmet pas les propriétés personnalisées ; on les écrit donc dans le **nom du nœud** :
  `Chaise__selectable=0__found=1__tag=cible` (clés : `selectable`, `rayon`, `forme`, `found`, `level`, `tag`, `label`, `category` ; booléens `0/1/oui/non`).
  Avec un domaine : `class=Siege` rattache le nœud à la classe `Siege`, et toute clé qui porte le nom d'une propriété de cette classe (`temperature=21`) en donne la valeur.
  Pour un **.glb**, les propriétés personnalisées du logiciel (Blender : *Custom Properties*) sont lues aussi. Un fichier `.json` `{ "Chaise": { "selectable": false } }` peut les fournir.
- Autres formats (.obj, .gltf, .dae, .blend…) : les exporter en .glb depuis le logiciel d'origine. L'export/import **JSON de scène** (objets + modèles + tous leurs paramètres) reste le moyen de sauvegarder / transférer une scène complète.
- Exemple de fichier : `test/fixtures/scene-exemple.fbx` (trois cubes avec paramètres dans leurs noms).

## Modèle de domaine (MASCARET) — phases 0, 1, 1b, 2, 3, 4, 5, lots 1, A, B, 2, 3 et suivants

Le monde est décrit par un **modèle de domaine** (M1, `.xrm.json` : classes, propriétés typées, rôles) et une **scène** (M0, `.xrs.json` : les instances). Un outil
(`npm run derive`) en déduit un du monde actuel et prouve qu'ils le reconstruisent **exactement**. Depuis la phase 1, le **serveur peut le charger** :

```powershell
$env:DOMAIN = "domains/monde-initial.xrm.json"; npm start     # la scène est domains/monde-initial.xrs.json (ou DOMAIN_SCENE=<fichier>)
```

- **Sans `DOMAIN`** : comportement d'avant, strictement. Les objets sont de classe implicite *Legacy* (trouvé / confiance / étiquette).
- **Avec `DOMAIN`** : chaque objet a une **classe** (`classId`) ; ses propriétés sont **validées** (type, intervalle, énuméré : une valeur hors intervalle est refusée) et
  `writableBy` est **appliqué** par le serveur ; l'**info-bulle**, le **pupitre 3D** et l'**inspecteur** d'administration sont **générés** depuis la classe ;
  l'import de scène 3D rattache un nœud à une classe (`Chaise__class=Siege__temperature=21`). Un modèle invalide arrête le serveur avec le chemin JSON et la cause.
- `world.json` reste lisible dans les deux sens (un ancien fichier sans `classId` donne des objets *Legacy*). Sans `world.json`, le monde est celui de la scène M0.

### Importer un modèle UML (XMI) — phase 1b

Un domaine peut aussi s'écrire dans un **modeleur UML** (Papyrus, Modelio…) avec un petit **profil UML** (stéréotypes `«entityClass»`, `«composition»`, `«roleClass»`…), puis s'importer :

```powershell
npm run xmi -- modele.xmi --out dossier --name mon-domaine        # → mon-domaine.xrm.json + .xrs.json + rapport de conversion (.conversion.json / .txt)
npm run derive -- --verify dossier/mon-domaine.xrm.json dossier/mon-domaine.xrs.json
$env:DOMAIN = "dossier/mon-domaine.xrm.json"; npm start
npm run xmi -- --export domains/monde-initial.xrm.json --out dossier   # export inverse (XMI minimal)
```

Le convertisseur est **tolérant** (ce qu'il ne comprend pas est ignoré et listé dans le rapport : éléments ignorés, stéréotypes manquants, avertissements) et **sûr** : l'XMI est un fichier non fiable,
lu par un analyseur XML maison **borné** (aucune DTD, aucune entité externe ni définie par le document, profondeur et taille limitées, erreurs avec ligne et colonne). Le domaine produit passe toujours
`validateDomain` (qui **analyse** désormais les expressions : une garde mal écrite est une erreur du modèle). **Limite** : testé sur des fixtures écrites à la main « dans le style » de Papyrus et de Modelio, pas sur de
vrais exports ; le modeleur n'est pas encore choisi. Spécification du profil, ce qui est converti ou non, sécurité : [docs/08](docs/08-profil-uml-et-import-xmi.md).

### Comportements : machines à états et expressions — phase 2

Les **gardes, contraintes et conditions** s'écrivent dans un petit langage d'expressions **sans `eval`** (`public/js/expr.js` : analysé en arbre, évalué à budget borné, accès au prototype refusés) :
`self.level >= 0 and self.level <= 5`, `world.selectionMode = 'takeover'`, `role(actor, 'Participant') and distance(self, actor) < 3`. Une erreur de syntaxe est une erreur du modèle, **avec sa position**.

Les **machines à états** du domaine (`status: "active"`) sont **exécutées par le serveur** (`server/behavior.js`) : états, transitions gardées, événements (`user.select`, `signal`, `time`, `property.changed`…),
actions déclaratives (`setProperty`, `notify`, `setPresentation`, `sendSignal`, `startMachine`, `refuse`) ou **actions opaques nommées** (`server/actions.js` : jamais de code reçu). Les cascades sont bornées
et un dispatch qui échoue est **entièrement annulé**. Un acteur est un humain **ou** un agent partout.

La **prise de contrôle des objets** (sélection, modes `takeover` / `exclusive`, départ d'un joueur, objet devenu non sélectionnable) est la première règle migrée : avec
`DOMAIN=domains/monde-initial.xrm.json`, c'est la machine `SelectionMachine` qui décide, et le serveur la traduit vers les **mêmes messages** (`sel`, `deny`) : le client est inchangé. Le serveur y ajoute des
messages **informatifs** `estate { id, machine, state }` et `notify`, et des événements `state` dans l'enregistrement. **Sans `DOMAIN` (ou avec une machine seulement `declared`) : comportement strictement
identique** — c'est ce que vérifie `test/equivalence.test.mjs`. Détails : [docs/09](docs/09-comportements-et-contraintes.md).

### Procédures et tâches mesurées — phase 3

Le domaine peut déclarer des **procédures** (`organisation.procedures`) : des étapes (rôle, action observée, préconditions, postconditions, suite). Le serveur (`server/activity.js`) les **suit** sans refuser une action (sauf procédure **imposée**, `enforceSteps`, lot M2) :
c'est un instrument de **mesure** pour l'expérimentation. Par défaut **une exécution par participant** (chacun est mesuré sur la même tâche) ; une exécution **partagée** est possible. Un participant peut être un
humain **ou un agent** (`actor.kind`), toujours distingué dans les journaux et l'analyse.

```powershell
$env:DOMAIN = "domains/monde-initial.xrm.json"; npm start     # procédure d'exemple : TrouverLesCibles (Chercher → Evaluer → Etiqueter)
# monitoring (http://localhost:8080/monitor) : section « Procédures » → ▶ Démarrer / ■ Arrêter ; ou procedure.autoStart dans le modèle ; ou l'API :
#   POST /api/proc/start { "procedure": "TrouverLesCibles" }      POST /api/proc/stop { "procedure": "…" }      GET /api/proc
```

Le joueur voit un panneau **« Tâche en cours »** (étape, rôle, ce qu'il faut faire d'abord) : à l'écran en HTML, en VR sur une petite carte fixée à la tête (`public/js/hud.js`) — jamais cliquable, elle ne gêne ni le
pointage ni la téléportation. L'**enregistrement** reçoit `procedure.start` / `step.start` / `step.end` / `step.detour`… (acteur, conditions pré / post, durée) et l'**analyse** calcule, par procédure et par acteur : réussite,
durée totale et par étape, **ordre réel** des étapes, **détours**, **blocages** ; nouveaux fichiers `procedures.csv` et `steps.csv`, colonnes `proc_*` ajoutées à la fin de `joueurs.csv`. **Sans `DOMAIN` (ou sans procédure) :
rien de tout cela n'existe — enregistrements, analyse et CSV sont ceux d'avant** (`test/activity-e2e.test.mjs`). Détails : [docs/10](docs/10-activites-et-procedures.md).

### Agents virtuels — phase 4

Le domaine peut déclarer des **classes d'agent** (`agents[]` : perception, mode, machine à états, buts, langages) et la scène (`agents[]`, `seed`) en **instancier**. Un agent est un **joueur virtuel côté serveur** (`server/agents.js`) :
il entre par la même table de joueurs que les humains, a un nom, une couleur, un avatar (pastille « AGENT », corps, antenne) et agit par **les mêmes messages** (`pose`, `hover`, `select`, `setParam`…) traités par **la même fonction du serveur** —
mêmes droits (`writableBy`), mêmes limites de débit, même zone navigable, mêmes moteurs, mêmes enregistrements : **aucun chemin privilégié**. Il **perçoit** le monde dans un rayon et un champ de vue (pas tout le monde), **suit une procédure**
(il choisit une étape *faisable* et la réalise comme un joueur), peut **poursuivre un but** simple, **réagit** par une machine à états, et **dialogue** par des messages `request` / `inform` (≈ FIPA-ACL, vocabulaire blanc, contenus bornés).
Ses décisions sont **reproductibles** (graine de la scène / de l'agent) et **bornées** (budget par tick). Objectif : **comparer humains et agents** sur la même procédure.

```powershell
$env:DOMAIN = "domains/monde-agents.xrm.json"; npm start     # la scène instancie « Robbie » (suit TrouverLesCibles) ; « Verif » et « Veilleur » attendent
# administration (http://localhost:8080/admin) : panneau « Agents » → + Agent, Démarrer, ⏸ / ▶, ✕ ; monitoring : section « Agents » ; ▶ Démarrer la procédure dans « Procédures »
```

Un client peut parler à un agent : `{ "t": "agent", "performative": "request", "to": "chercheur1", "content": { "action": "tell", "what": "position" } }` → réponse `{ t: "agent", performative: "inform", from: { kind: "agent", … }, content: { state: "at", x, z } }`.
Actions demandables : `moveTo`, `select`, `deselect`, `tell`. Tout autre message (autre performative, contenu trop gros ou trop profond, clé ou action inconnue) est **refusé** (`agentError`) ; l'expéditeur est toujours celui de la connexion : **un client ne peut pas se faire passer pour un agent**.
L'**enregistrement** marque tout événement d'agent (`actorKind: "agent"`, même format qu'un humain) et l'**analyse** compare humains et agents (réussite, durée, détours, marche pendant l'exécution : `analysis.agents`). **Sans agent :
aucun message, aucun événement, aucune colonne en plus** (`test/agents-e2e.test.mjs`). Détails, protocole et limites (pas de LLM, pas de planification, masquage approximatif) : [docs/11](docs/11-agents.md).

### Générateurs d'environnement — phase 5

Le domaine peut déclarer des **générateurs** (`generators[]` : `ring`, `grid`, `scatter`) que la scène lance par `generate[]` : ils produisent des objets **de façon déterministe** (même graine = même environnement, au bit près), avec des **contraintes de placement**
(expressions : `distance(self, other) > 0.5`) et des bornes (200 objets, zone navigable, limites de position) ; un placement impossible est une **erreur claire**, jamais un résultat tronqué. Le générateur « anneaux » de `monde-initial` reproduit **exactement** les 24 objets d'origine.

```powershell
npm run generate -- domains/anneaux-genere.xrm.json domains/anneaux-genere.xrs.json --seed 42 --dry   # résumé (objets par classe, plage des positions) + empreinte du monde
npm run generate -- domains/anneaux-genere.xrm.json --seed 7 --out monde.json --scene-out essai7.xrs.json   # monde (format world.json) et scène figée
$env:DOMAIN = "domains/anneaux-genere.xrm.json"; npm start     # la scène génère 24 objets (graine 42) ; deux démarrages = le même monde
```

L'**administration** (panneau « Générateurs ») prévisualise le résultat sur le plan, réglable (graine, mode ajouter / remplacer, paramètres JSON), puis l'applique ; chaque application est **annulable** (↶ / Ctrl+Z). **Sans `generate[]` : rien ne change.**
Détails, paramètres, contraintes, limites : [docs/12](docs/12-generateurs.md).

### Changer de domaine à chaud — lot 1

Un domaine se **charge, se recharge et se change pendant que le serveur tourne** (plus besoin de redémarrer ni de déconnecter les joueurs). L'administration (`/admin` → *Domaines…*) liste les domaines des dossiers configurés (`DOMAINS_DIR`, défaut `domains/`, plus `data/derived/`),
**validés sans être chargés** (✓ / ✗ avec fichier, chemin JSON et cause), et propose *Valider*, *Charger*, *Recharger le domaine en service* (après une modification à la main) et *Sans domaine* (monde d'origine), derrière une **confirmation** explicite.

```powershell
npm start                                              # sans DOMAIN : comportement d'avant ; la bibliothèque est déjà disponible
$env:DOMAINS_DIR = "domains;D:\mes-domaines"; npm start   # dossiers de la bibliothèque (séparés par « ; » sous Windows)
$env:DOMAIN_RESET = "1"; $env:DOMAIN = "domains/monde-agents.xrm.json"; npm start   # repartir de l'état initial du domaine (l'ancien world.json est sauvegardé)
```

- **Tout ou rien** : le nouveau domaine (modèle, scène, générateurs, machines) est chargé et validé **avant** toute modification ; un domaine invalide, une scène absente, un identifiant inconnu ou piégé (`..`, chemin absolu, lien symbolique hors dossier, fichier de plus de 2 Mo) **ne change rien** et renvoie l'erreur précise.
- **Les joueurs restent connectés** : ils reçoivent `domainChanged` (classes, objets, rôles, états) ; l'info-bulle générée, le pupitre 3D et le panneau « Tâche en cours » sont reconstruits. Procédures **terminées** (`domain-changed`), agents **retirés** puis ceux du nouveau domaine démarrés, sélections libérées.
- **Jamais de perte silencieuse** : avant le changement, le monde courant est copié dans `data/backups/<horodatage>/` (les 10 dernières ; `DOMAIN_BACKUPS`). État du monde au changement : *repartir de l'état initial du domaine* (défaut) ou *garder les objets actuels*. **Restaurer une sauvegarde** : bouton dans *Domaines…* (confirmation, sauvegarde préalable du monde actuel, tout ou rien ; [docs/14 § 5 bis](docs/14-rechargement-et-bibliotheque-de-domaines.md)).
- **Enregistrement en cours** : changement **refusé** par défaut ; option « même pendant un enregistrement » (événement `domain.change`). API : `GET` / `POST /api/admin/domain` ; messages `a:domain` (admin) et `domainChanged` (joueurs).

Détails : [docs/14](docs/14-rechargement-et-bibliotheque-de-domaines.md). **Sans changement demandé et sans `DOMAIN`, rien ne change.**

### Appareil de l'utilisateur — lot A

Le client **déclare** de quel système il se sert : classe d'appareil (`computer`, `smartphone`, `tablet`, `xr-headset`, `other` ; **les casques ne sont pas distingués entre eux**, aucun modèle n'est gardé) et mode (`desktop`, `vr`, `ar`), estimés d'après l'agent utilisateur, l'écran tactile et WebXR (`public/js/system.js`, module pur partagé client / serveur).
Le serveur **normalise** (vocabulaire fermé, valeur inconnue → `other`, capacités filtrées sur une liste blanche), **mémorise**, **enregistre** (`kind` / `caps` dans `join` et `mode`, événement `system` si la classe change ; jamais l'agent utilisateur complet) et **analyse** : temps passé par mode et section `byDevice` (par classe **et** par mode : distance, téléportations, immobilité, sélections, réglages, réussite / durée / détours des procédures), colonnes `device_kind`, `mode_*_s` en fin de CSV. Le monitoring affiche la classe et le mode des clients et une section « Par appareil et par mode ».

- **Aucun privilège** : l'appareil est déclaré, donc jamais cru pour donner un droit (rôle, édition, limite) ; il sert à l'analyse et, depuis le lot B (ci-dessous), à **retirer** un rôle ou à adapter une règle du modèle.
- **Sans le champ `system`** (client ancien, enregistrement ancien) : rien n'est différent (mêmes messages, mêmes sorties, mêmes colonnes).
- **Non vérifié sur de vrais appareils** : règles testées sur des agents utilisateurs plausibles ; vues en vrai seulement sur ordinateur et en émulation mobile du navigateur intégré ; jamais dans un casque.

Détails, vocabulaire, règles de détection, protocole, analyse : [docs/15](docs/15-appareil-utilisateur-systeme.md).

### L'appareil dans le modèle — lot B

Le domaine (M1) peut **déclarer des classes d'appareil** (`devices[]` : `id`, `kind`, `extends`, `capabilities`, `tags`) et **limiter un rôle** à certains appareils (`Role.deviceKinds`). Les expressions lisent `actor.device.kind`, `actor.device.mode`, `event.device` (rempli par le **serveur**, jamais par une charge utile) et `hasCap(actor, 'text-input')`. Le stéréotype UML `«systemUser»` fait l'aller-retour par XMI.

- **L'appareil ne fait que restreindre** : un rôle réservé à un appareil n'est pas **tenu** depuis les autres (ni depuis un appareil non déclaré) ; les droits restent ceux de l'union des rôles tenus, jamais plus. Un acteur qui perd tous ses rôles n'a **aucun** droit (pas « tout »). Un agent n'a pas d'appareil : ses rôles sont tenus comme avant. Le refus est lisible (`deny` « forbidden », cause `device`) et journalisé comme les autres.
- **Sans domaine qui déclare des appareils, rien ne change** (mêmes messages, mêmes droits).
- **Exemple rejouable** : `docs/guide/exemples/labo-appareils` ; détails : [docs/15](docs/15-appareil-utilisateur-systeme.md) § 9 et [guide, chapitre 6](docs/guide/06-roles-droits-appareils.md).
- **Non vérifié** : aucun casque ni téléphone réel ; aucun modeleur UML réel pour `«systemUser»`.

### Droits par rôle — lot 2

`Role.allowedActions` est **appliqué** par le serveur, pour les joueurs, les **agents**, l'administration et le monitoring : liste **absente ou vide = tout est permis** ; liste **non vide = seulement ces actions** ; un acteur qui tient plusieurs rôles (rôles de session + affectations de scène) cumule leurs actions ; **sans domaine, tout est permis** comme avant.
Les actions forment un **vocabulaire fermé** : `select`, `deselect`, `hover`, `point`, `setParam`, `setColor`, `rename`, `addObject`, `removeObject`, `agent` (joueurs et agents), `a:add`, `a:set`, `a:remove`, `a:duplicate`, `a:settings`, `a:grant`, `a:reset`, `a:model`, `a:scene`, `a:procedure`, `a:agent`, `a:generate`, `a:domain` (administration), `observe`, `record` (monitoring). Les messages d'infrastructure (`hello`, `pose`, `log`, `ping`, `stats`, `mode`) ne sont jamais contrôlés.

- **Refus** : `deny` avec `reason: 'forbidden'` et l'`action`, avertissement au journal, événement `deny` dans l'enregistrement ; `a:domain` n'est **jamais refusé** à l'administrateur (une erreur de modèle ne l'enferme pas dehors).
- **S'ajoute** à `writableBy` (droit sur une propriété), à la règle du propriétaire de `setParam` et au droit « éditeur » du pupitre 3D.
- **Interface** : le message de bienvenue porte `actions` ; le pupitre 3D est caché sans `addObject` / `removeObject`, l'info-bulle est en lecture seule sans `setParam`, la sélection n'est pas envoyée sans `select` (le serveur reste l'autorité).
- **Outil** : `npm run roles -- domains/monde-initial.xrm.json` affiche qui peut quoi (rôle × action).
- Les listes d'origine (`standardRoles()`) sont complètes : rien ne change pour les domaines fournis. **Un domaine dérivé avant ce lot porte l'ancienne liste de `Participant` et serait restreint** : relancer `npm run derive` / `npm run xmi` ou compléter la liste.

Détails : [docs/16](docs/16-droits-par-role.md).

### Banc d'essai de domaine et rôle MetaAdmin — lot 3

Avant de charger un environnement complet, on peut le **tester** : le vérifier **couche par couche** (structure, instanciation avec les contraintes de classe, rôles et droits, comportements, procédures, agents, interfaces, appareils) et le faire jouer par des **participants simulés dans un serveur éphémère isolé** (processus fils, port aléatoire en boucle locale, données temporaires, tué et supprimé à la fin ; **le monde en cours n'est jamais touché**).

```powershell
npm run bench -- domains/monde-agents.xrm.json                 # rapport lisible ; --json, --layers a,b,c, --static
```

Codes de sortie : 0 (aucune couche en échec), 1 (échec), 2 (usage ou fichier). Dans l'administration ouverte avec `?level=meta` (rôle **MetaAdmin**, mêmes frontières de confiance que l'administration) : encadré **Banc d'essai** → choisir un domaine de la bibliothèque, lancer, lire le rapport par couche, l'exporter, **Charger pour de bon** (rechargement à chaud, lot 1) ou **Jouer en tant que…** : un **billet** à usage unique (5 min) ouvre le client avec des **rôles forcés** (ils remplacent ceux de la session) et un appareil / mode déclarés ; la session est marquée **test** (badge, enregistrement, analyse : `?excludeTest=1`). Nouvelles actions : `a:bench`, `a:testsession`. Détails : [docs/17](docs/17-banc-d-essai-metaadmin.md).

Guide : [docs/07](docs/07-guide-modelisation-de-domaine.md) ; conception et statut : [docs/06](docs/06-metamodele-mascaret.md).

### Lots suivants — C à M3, guides et diagrammes (en une ligne chacun ; détail dans le guide et dans `docs/`)

- **C, D, E — l'appareil, suite** : l'interaction s'adapte à l'appareil déclaré (`interaction.byDevice`, `Property.editableOn`), les procédures peuvent exiger un appareil et les agents en simuler un, la session de test peut **forcer** un appareil (« jouer en tant que casque XR »), le rendu s'adapte (`representation.byDevice`), `writableBy` lit les rôles effectifs. L'appareil **ne donne jamais un droit**. [docs/15](docs/15-appareil-utilisateur-systeme.md), [guide ch. 6](docs/guide/06-roles-droits-appareils.md).
- **G — génération assistée** (sans aucun appel réseau) : `npm run m2-schema`, `npm run llm-prompt`, `npm run llm-check`, `npm run llm-eval`. [docs/18](docs/18-generation-assistee.md).
- **M1, M2, M3 — imposé par le moteur** : contraintes de classe (`enforceConstraints`), procédures (`enforceSteps`), actions 3D des machines (`move`, `spawn`, `despawn`, `playClip`) ; un refus porte une `cause` lisible. [docs/09](docs/09-comportements-et-contraintes.md), [docs/10](docs/10-activites-et-procedures.md).
- **Z, Z2 — le guide** : [docs/00-guide-utilisateur.md](docs/00-guide-utilisateur.md), dont le scénario de bout en bout du [chapitre 7f](docs/guide/07f-de-la-description-a-l-analyse.md) ; `npm run docs` pour la version HTML.
- **Z3, Z3b — le guide de l'auteur** (pour qui n'est pas informaticien, exemple fil rouge de l'atelier de sécurité) : [docs/auteur/00-lisez-moi.md](docs/auteur/00-lisez-moi.md) ; Z3b corrige le droit d'éditeur donné en direct (`a:grant`).
- **Diagrammes générés** (jamais dessinés à la main) : `npm run diagrams -- <domaine.xrm.json>` (classes, machines à états, procédures), `-- --m2`, `-- --components` ; pages du groupe « Diagrammes générés » de la doc HTML. [docs/06](docs/06-metamodele-mascaret.md) § 30.

## Tests

```powershell
npm test
```

**50 suites** (la liste fait foi dans `package.json`), dont, pour les premières : **analyse** (fonctions pures, sur une session à 2 utilisateurs), **administration** (serveur éphémère : protocole, assainissement, shaders, import
de `.glb`, export/import, persistance, accès et sécurité, objets non sélectionnables, zone navigable) **enregistrement** (deux joueurs simulés, API, fichiers produits), **confort** (prise de sélection, survol partagé, couleurs, droit éditeur, mélange de couleurs, paramètres d'expérimentation, pointage de joueurs) **métamodèle** (validation, héritage, rétro-modélisation, round-trip, chargement du domaine, monde piloté par le modèle, acteurs humain / agent, import lié aux classes) et **domaine** (serveurs éphémères avec et sans `DOMAIN` : monde identique, propriétés validées, `writableBy`, pupitre, anciens `world.json`, modèles invalides) et **XMI** (analyseur XML borné, documents hostiles — XXE, « billion laughs », imbrication, fichier énorme, encodages, noms piégés —, conversion de deux XMI d'exemple, mutations aléatoires, ligne de commande, round-trip domaine → XMI → domaine, serveur chargeant la sortie), **expressions** (analyseur, évaluateur à budget, expressions hostiles, validation dans le modèle), **comportements** (moteur de machines à états : gardes, cascades bornées, annulation, actions opaques, agents) **équivalence** (le même scénario de protocole rejoué sans `DOMAIN` et avec la machine de sélection active : messages et enregistrement identiques), **activités** (moteur de procédures : faisabilité, avancement, détours, blocages, exécutions individuelles / partagées, acteurs agents, expressions hostiles, analyse par procédure) **activités de bout en bout** (serveur éphémère, joueurs simulés qui exécutent `TrouverLesCibles`, API, monitoring, durées / détours / réussites dans l'analyse et les CSV ; puis sans `DOMAIN` : rien n'a changé), **agents** (schéma de scène, messages ACL dont les messages hostiles, perception bornée, choix d'une étape faisable, droits et zone, reproductibilité par graine, budget par tick, machine à états réactive, poursuite de but, analyse humains / agents) et **agents de bout en bout** (serveur éphémère : un agent ajouté par l'administration et un humain simulé exécutent la même procédure — deux exécutions distinctes, `actor.kind` correct —, messages hostiles et usurpation, zone navigable, deux serveurs avec la même graine ; puis sans agent : rien n'a changé), **générateurs** (déterminisme et empreinte de référence, anneaux / grille / semis, contraintes et budget, placements impossibles, paramètres hostiles, ids sans collision, reproduction exacte des 24 objets d'origine, outil en ligne de commande) et **générateurs de bout en bout** (serveur éphémère : le monde servi est celui du générateur, deux démarrages identiques ; aperçu, application, annulation et rétablissement depuis l'administration, messages hostiles ; puis sans `DOMAIN` : rien n'a changé), **rechargement à chaud** (lecteur borné, bibliothèque, identifiants piégés, sauvegardes bornées, hôte avec les vrais moteurs, retour arrière, enregistrement) et **rechargement à chaud de bout en bout** (serveur éphémère : A → B → A et « sans domaine » sans couper les joueurs, 14 changements invalides sans aucun effet, sauvegardes, enregistrement et analyse, fichier modifié à la main, `DOMAIN_RESET`), **appareil** (vocabulaire fermé, détection sur des agents utilisateurs plausibles, normalisation hostile, règle « aucun privilège ») et **appareil de bout en bout** (serveur éphémère : ordinateur, smartphone, casque 2D → vr → 2D, client ancien, menteur, hostile, agent ; enregistrement, analyse par appareil et par mode, CSV ; ancien enregistrement inchangé), **droits par rôle** (vocabulaire fermé, absente / vide = tout, union entre rôles, affectations de scène, anti-verrouillage, `roleMatrix`, aller-retour XMI, commande `roles`) et **droits par rôle de bout en bout** (serveur éphémère : `select` refusé `forbidden`, éditeur limité à `addObject`, agent soumis aux mêmes limites, administration et monitoring restreints mais `a:domain` jamais refusé, refus journalisés et enregistrés, bruit limité ; sans domaine et avec `monde-initial` : mêmes messages qu'avant), **banc d'essai** (couches statiques sur des domaines fabriqués défectueux : état inatteignable, rôle jamais affecté, procédure à rôle inconnu, contrainte violée, générateur impossible, machine qui cascade, matrice « tout »), **banc d'essai de bout en bout** (serveur vivant + serveur éphémère : les trois domaines versionnés, domaines cassés, isolation par empreinte du monde vivant, nettoyage même sur délai ou annulation, un seul banc à la fois, identifiants hostiles, droits du MetaAdmin, ligne de commande) et **sessions de test** (billets à usage unique, périmés, forgés ; rôles forcés qui remplacent ceux de la session ; appareil forcé ; marqueur « test » dans l'enregistrement et l'analyse) et **appareil dans le modèle** (lot B : `devices[]` et `Role.deviceKinds` validés, héritage, `hasCap` / `actor.device` / `event.device`, rôle limité à un appareil sans jamais élargir les droits — propriété vérifiée sur plus de 700 combinaisons —, stéréotype `«systemUser»`, serveur éphémère : un ordinateur puis un casque, un client qui ment ne gagne rien) et **guide** (le guide d’utilisation : commandes `npm run` citées, chemins, liens et images, extraits JSON de domaine et de scène valides et identiques aux exemples livrés). **Correctifs** (ports occupés, réglage sans changement d'une étape de procédure, restauration d'une sauvegarde de bout en bout ; banc d'essai, import de scène 3D, aide selon l'appareil et fenêtres d'administration sans serveur).

## Architecture

```
server/
  index.js   HTTP (8080, local) + HTTPS (8443) + WebSocket /ws, monitoring, journal serveur
  world.js   objets, utilisateurs, palette de couleurs, règles de sélection, validation des propriétés par classe (autorité serveur)
  domain.js  chargement et validation du domaine (M1 + M0), classes résolues, autorisations (writableBy, et allowedActions : `mayDo`, lot 2)
  activity.js  ActivityEngine : procédures (étapes, rôles, pré / postconditions, faisabilité), exécutions individuelles ou partagées, journal pour l'analyse
  behavior.js  BehaviorEngine : exécute les machines à états actives du domaine (événements, gardes, actions, cascades bornées, annulation) ; héberge la machine d'un agent
  agents.js    AgentRuntime : agents virtuels (joueurs côté serveur) : perception, procédure / but / machine, messages request / inform, graine, budget par tick
  generators.js  générateurs d'environnement déterministes (anneaux, grille, semis) : paramètres validés, contraintes de placement, graine
  domainlib.js   bibliothèque de domaines (dossiers configurés, identifiants, validation sans chargement, lecteur borné et confiné)
  domainhost.js  changement de domaine à chaud : validation avant tout, sauvegarde du monde, arrêt / remplacement / redémarrage des moteurs, retour arrière
  actions.js   registre des actions OPAQUES (fonctions nommées, enregistrées à l'avance : jamais de code reçu)
  cert.js    certificat auto-signé avec les IP locales en SAN
  admin.js   messages d'administration, import de modèles, export/import de scène
  store.js   persistance (data/world.json) et bibliothèque de modèles (data/models/)
  recorder.js, analysis.js   enregistrement des sessions (data/recordings/) et fonctions d'analyse (dont l'analyse par appareil et par mode, lot A)
tools/
  derive-domain.mjs, derive-lib.mjs   rétro-modélisation du monde actuel (M1 + M0) et boucle de vérification
  xmi-to-xrm.mjs, xmi-lib.mjs         import / export XMI (UML 2.x, profil XR-VEM) et rapport de conversion
  generate.mjs                        exécute les générateurs d'une scène hors serveur (résumé, empreinte, monde / scène figée)
  xml-safe.mjs                        analyseur XML borné (sans DTD ni entité), seule porte d'entrée de fichiers XML
  roles.mjs                           matrice des droits d'un domaine (rôle × action, `npm run roles`, lot 2)
  bench.mjs                           banc d'essai d'un domaine, couche par couche (`npm run bench`, lot 3)
domains/                              exemples versionnés : monde-initial.xrm.json / .xrs.json, monde-agents.* (trois agents), anneaux-genere.* (24 objets générés)
public/
  index.html, js/main.js       rendu three.js, sessions WebXR VR/AR, boucle
  js/controls.js               locomotion + interaction (XR et clavier/souris)
  js/avatars.js, scene.js      avatars distants, décor et objets
  js/hud.js, logger.js, net.js panneau XR, journal/erreurs, WebSocket (reconnexion auto)
  js/menu.js, panel3d.js       menu de réglages sur la manette, pupitre 3D (éditeurs)
  js/colormix.js, audio.js, fade.js, pointalert.js  mélange de couleurs, sons, fondu, teinte « on me pointe »
  js/tooltip.js                info-bulle d'objet (info, ou réglage des propriétés de la classe : générée)
  js/metamodel.js              métamodèle XR-VEM : validation, héritage, instanciation, rôles (partagé serveur / navigateur / outils)
  js/expr.js                   langage d'expressions sûr (gardes, contraintes) : analyseur + évaluateur à budget, sans eval (partagé)
  monitor.html, js/monitor.js  interface de monitoring
  admin.html, js/admin.js      interface d'administration 2D (plan, inspecteur, aperçu 3D)
  js/shared.js                 schéma des objets + validation (partagé serveur / navigateur)
  js/materials.js, animation.js matériaux & shaders, calcul des animations
```

Protocole JSON (WebSocket `/ws`) : client → `hello`, `pose` (15 Hz), `select`, `deselect`, `log`, `mode`,
`rename`, `hover`, `point` (joueur pointé), `setParam` (une propriété de la classe de l'objet tenu), `setColor`, `addObject` (une forme, ou `classId` avec un domaine) / `removeObject` (éditeurs), `agent` (message request / inform à un agent), `ping`/`stats` ; serveur → `welcome` (avec `domain` : les classes, et `roles`), `join`, `leave`, `user`, `poses`, `sel` (avec `prev` en cas de prise), `estate` et `notify` (informatifs, avec une machine active), `domainChanged` (changement de domaine à chaud : classes, objets, rôles, états), `hover`, `pointed`, `perm`, `colorRejected`, `deny`, `event`, `pong`, et — seulement avec des agents — `agent` (réponse d'un agent), `agentError`, `join` / `welcome.users` avec `agent: true`.
Un client natif (Unity, Godot, OpenXR C++) peut parler le même protocole.

## À propos d'OpenXR

Le navigateur du Quest / Pico, ou Chrome/Edge avec un casque PC (SteamVR, WMR…), exécute WebXR **par-dessus
OpenXR** : cette application utilise donc OpenXR via le navigateur, sans code natif. Une application
OpenXR native (APK) n'est pas incluse.

## Réglages

`HTTPS_PORT` (8443), `HTTP_PORT` (8080), `ALLOW_REMOTE_MONITOR=1`, `DATA_DIR` (données de la scène, défaut `./data`), `DOMAIN` (modèle de domaine `.xrm.json`, voir plus haut) et `DOMAIN_SCENE`, `DOMAINS_DIR` (bibliothèque de domaines, défaut `./domains`), `DOMAIN_RESET=1` (repartir de l'état initial du domaine), `DOMAIN_BACKUPS` (sauvegardes de monde gardées, défaut 10), `ALLOW_REMOTE_ADMIN=1` + `ADMIN_TOKEN`. Objets et palette : `server/world.js`.

## Dépannage

- **Pas de bouton VR / « contexte non sécurisé »** : utilisez l'URL `https://`.
- **Le casque n'atteint pas le serveur** : même réseau wifi (pas de réseau « invités »), règle de pare-feu, bonne IP
  (plusieurs interfaces peuvent être listées, par ex. Tailscale).
- **Le client se reconnecte en boucle** : certificat non accepté pour ce port, rechargez et acceptez-le.
- **« Impossible de démarrer : le port … est déjà utilisé »** : un autre serveur occupe ce port ; le serveur s'arrête avec le code 1. Fermez l'autre serveur ou changez `HTTP_PORT` / `HTTPS_PORT`.
