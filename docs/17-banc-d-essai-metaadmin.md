# 17 — Le banc d’essai de domaine et le rôle MetaAdmin (lot 3)

> Lot 3. Avant de **charger pour de bon** un environnement complet (structure, objets, rôles et droits, comportements, procédures, agents, interfaces), un **MetaAdmin** peut le **tester** : le vérifier couche par couche, le faire jouer par des participants simulés dans un **serveur éphémère isolé du monde vivant**, puis le **jouer « en tant que »** un rôle ou un type d’appareil.
> Conception et écarts : [06 — métamodèle](06-metamodele-mascaret.md) (§ 21). S’appuie sur le rechargement à chaud ([14](14-rechargement-et-bibliotheque-de-domaines.md)), l’appareil ([15](15-appareil-utilisateur-systeme.md)) et les droits ([16](16-droits-par-role.md)).

## 1. En pratique

```powershell
# En ligne de commande (aucun serveur n’a besoin de tourner)
npm run bench -- domains/monde-agents.xrm.json
npm run bench -- domains/monde-agents.xrm.json --json
npm run bench -- domains/monde-agents.xrm.json --layers structure,roles,comportements
npm run bench -- domains/monde-agents.xrm.json --static     # sans serveur éphémère
```

Codes de sortie : **0** = aucune couche en échec (les avertissements ne comptent pas) · **1** = au moins une couche en échec · **2** = usage ou fichier illisible.
Couches : `structure`, `instanciation`, `roles`, `comportements`, `procedures`, `agents`, `interfaces`, `appareils`. Le banc complet prend une quinzaine de secondes (la fenêtre d’observation des agents en prend 8).

Depuis l’administration : `http://localhost:8080/admin?level=meta` (ou un clic sur la pastille **Admin** en haut, qui devient **MetaAdmin**) → encadré **Banc d’essai** → **Banc d’essai…** :

1. choisir un domaine de la **bibliothèque** (lot 1) et les couches ; **Lancer** ; la progression s’affiche (statique → serveur éphémère → chaque couche) ; **Annuler** est possible ;
2. le **rapport** : un statut global et, par couche, `✔ ok` / `⚠ avertissement` / `✗ échec`, avec des constats **dépliables** (chemin JSON ou identifiant, cause, conseil) ;
3. **Exporter (JSON)** ou **(texte)** ; **Charger pour de bon…** (rechargement à chaud avec sauvegarde, lot 1, confirmation explicite) ; **Jouer en tant que…** (§ 5).

## 2. Le rapport

JSON (`format: "xr-multi-bench"`) :

```json
{ "format": "xr-multi-bench", "version": 1, "startedAt": 0, "durationMs": 13800,
  "domain": { "id": "monde-agents", "name": "…", "source": null },
  "status": "ok | avertissement | échec",
  "layers": [ { "id": "roles", "title": "Rôles et droits", "status": "ok", "summary": "…", "counts": { "error": 0, "warn": 0, "info": 0 },
                "findings": [ { "level": "info | warn | error", "code": "role-never-assigned", "where": "rôle Fantome", "message": "…", "advice": "…" } ],
                "data": { }, "ms": 3 } ],
  "sandbox": { "pid": 1234, "port": 31337, "dir": "…", "loopbackOnly": true, "stopped": true, "removed": true }, "notes": [] }
```

Statut d’une couche : **échec** dès qu’un constat est une erreur ; **avertissement** dès qu’il y a un avertissement ; sinon **ok** ; **non exécutée** (non demandée, ou prérequis invalide). Le statut global est le pire des couches exécutées. `data` porte le détail propre à la couche (matrice des droits, simulation, résultats des procédures…).

## 3. Les huit couches

### 3.1 Structure
`validateDomain` / `validateScene` : toutes les erreurs et tous les avertissements, avec leur chemin JSON ; références croisées en plus (forme d’une affectation `who`, départ d’un agent hors zone). Une structure invalide **n’empêche pas** la couche des rôles de parler (elle lit le document brut) mais rend les autres couches « non exécutées ».

### 3.2 Instanciation
Les **générateurs sont exécutés** et le monde est construit **comme le chargeur le fait** (`loadDomainDocs`, `World.candidate`) : un générateur impossible est un **échec** avec la cause (« impossible de placer l’objet n°2… »). Puis : nombre d’objets par classe ; classes jamais instanciées (information si un joueur peut en créer, **avertissement** si elle est non sélectionnable) ; classes abstraites sans enfant concret ; objets sélectionnables **hors de la zone navigable**.

**Contraintes de classe** (`constraints`) : évaluées sur **chaque instance** avec `expr.js` (budget 2000 nœuds). Une contrainte **fausse** est un **échec** (« fausse pour 4 instances : obj-0, obj-1… »), une contrainte non évaluable un avertissement. Ce sont les contraintes **observées** : le moteur ne les impose pas.

**Lot M1 — contraintes imposées** (classe à `enforceConstraints: true`, [09](09-comportements-et-contraintes.md) § 9) : le banc les **distingue**. Une contrainte imposée fausse (ou non évaluable) sur la scène est une erreur **`constraint-enforced`** (« le serveur refusera de charger cette scène ») ; la part dynamique n’est alors pas jouée (le serveur éphémère ne démarrerait pas). Les données de la couche comptent les contraintes imposées (`constraints.enforced`, `enforcedViolated`). La **part dynamique** de la couche joue, pour un objet de chaque classe à contrainte imposée, des réglages par un joueur simulé : un monde **local** (copie de l’objet diffusé) prévoit quelles valeurs violeraient une contrainte imposée, et le serveur éphémère doit refuser (`deny`, cause `constraint`) **exactement** celles-là — sinon erreur `enforced-not-refused` ou `enforced-wrongly-refused` ; bilan `enforced-checked` (« 6 réglages joués sur 1 objet : 4 refusés pour contrainte imposée, exactement ceux que le modèle prévoit »). Dans la simulation des machines (couche *Comportements*), une transition annulée par une contrainte imposée est une **information** (`sim-constraint-refusal`), pas une erreur.

### 3.3 Rôles et droits
`roleMatrix` (rôle × action ; **« tout »** pour un rôle sans liste : un domaine dont les rôles n’ont **aucun** `allowedActions` est traité correctement : matrice pleine, aucune action « sans titulaire »). Constats : actions hors vocabulaire ; rôle à liste non vide sans aucune action connue (**échec** : il ne peut rien faire) ; **rôle jamais affecté** (ni par une affectation de scène, ni par un agent, et ce n’est pas un rôle d’interface) ; affectation incompatible avec le genre du rôle ; **actions que personne ne peut faire** (aucun rôle qui pourrait la tenir ne la permet ; `a:domain` n’y figure jamais) ; `writableBy` vers un **rôle inexistant** (échec) ; **propriété modifiable par personne** ; liste du `Participant` plus courte que l’originale (domaine dérivé **avant le lot 2** : le conseil est de régénérer — voir § 8).
Rôles que les interfaces donnent d’office : `Participant`, `Editeur` (via `a:grant`), `Admin`, `Moniteur`, `MetaAdmin`.

### 3.4 Comportements
**Analyse de graphe** de chaque machine : états inatteignables, états sans sortie, transitions depuis un état inatteignable, **événements que le serveur n’émet jamais** (`user.hover`, `user.point`, `user.enter`), événements qu’aucun rôle ne permet (`user.deselect` sans l’action `deselect`), événements de sélection pour des classes non sélectionnables, transitions **masquées** par une transition sans garde qui passe avant, signaux attendus qu’aucune action n’envoie (le moteur d’agents envoie `idle`, `arrived`, `percept`, `message` à la machine d’un agent), machines utilisées par rien. Les machines actives doivent **compiler** (échec sinon).

**Simulation contre le vrai `BehaviorEngine`**, sur un monde candidat neuf et une **horloge factice**, pour chaque machine active et au plus 2 instances par machine : A sélectionne, A resélectionne, B prend ou se voit refuser l’objet, désélections, **départ du détenteur** (`user.leave`), réglage de chaque propriété (`user.param` puis `property.changed`, comme le serveur), chaque signal connu, **minuterie** (`time`, +1 s, +4 s, +25 s, +90 s), puis une promenade aléatoire de 60 événements (graine fixe). Constats : **cascade bornée dépassée** (échec), action en erreur (échec), refus **inattendu** (la sélection d’un objet libre refusée), départ qui ne libère pas l’objet, diagnostics du moteur (garde qui échoue à l’évaluation). Une machine d’agent est simulée avec une entité hébergée et les signaux du moteur d’agents.

La part **serveur** (serveur éphémère) rejoue le protocole réel (sélection, désélection, départ du joueur) sur un objet de chaque classe à machine et relève les avertissements et erreurs que le serveur éphémère a journalisés.

**Lot M3 — actions 3D** (`move`, `spawn`, `despawn`, `playClip`, [09](09-comportements-et-contraintes.md) § 10). Statique : `move-out-of-world` (**erreur** : coordonnée absolue littérale hors du monde, l’action échouera toujours), `spawn-never-removed` (des objets apparaissent, aucune machine n’en retire), `spawn-on-time` (`spawn` sur `time` sans garde), `clip-not-animated` (`playClip` sur une classe qui n’est pas un modèle animé) — avertissements — et `actions-3d` (information : qui fait quoi) ; une classe à machine qui n’apparaît que par `spawn` n’est plus dite « jamais exécutée ». Part serveur : un objet que la machine retire à la sélection ou au lâcher termine le scénario (plus d’erreur « le serveur ne répond pas ») ; les classes à machine **apparues** pendant le banc sont jouées à leur tour ; bilan `actions-3d-observed` (« 2 apparitions (spawn), 1 disparition (despawn), 1 objet déplacé(s) (move), 0 clip changé(s) (playClip) »), données `dynamic.actions3d`.

### 3.5 Procédures
**Statique** : étapes inatteignables par `next` ; **boucle sans condition de fin** (étapes qui n’atteignent jamais une étape finale, sans postcondition ni `timeLimitSec` : *échec* ; avec l’un des deux : avertissement) ; rôle ou classe `on` inexistants (échec) ; rôle **jamais affecté** ; étape qu’un rôle **n’a pas le droit** de faire (`select`, `deselect`, `setParam` selon l’action) ; propriété absente de la classe ou non écrivable par le rôle ; action non observable ; pré / post-conditions qui citent une propriété absente (relayé de la structure).

**Exécution réelle** (serveur éphémère) : chaque procédure est jouée par des **participants simulés** : des agents du moteur d’agents (graine fixe, déplacement par téléportation), un agent « de base » (`Participant`) plus un agent par rôle non humain que les étapes exigent. Résultat par exécution : **réussite** (durée, étapes, détours) ou **échec** (`timeout`, `abandoned`…) avec l’étape **bloquée** et les conditions manquantes. Une étape réservée à un rôle `actorKind: "human"` ne peut pas être jouée par un agent : le banc le **dit** (avertissement) au lieu de feindre. Le monde éphémère est remis à l’état initial entre deux procédures.

**Procédures imposées** (lot M2, `enforceSteps`, [10 § 11](10-activites-et-procedures.md)). Statique : une étape **sans issue** d’une procédure imposée (rôle inconnu ou jamais affecté, droit manquant, classe ou propriété absente, propriété non modifiable, action non observable) est une **erreur** `enforced-dead-end` — quand elle devient active, toute sélection, désélection ou tout réglage des participants est refusé jusqu’au délai ; procédure imposée sans `timeLimitSec` : avertissement `enforced-no-time-limit` ; étape dont l’action n’est ni une sélection, ni une désélection, ni un réglage : avertissement `enforced-step-uncontrollable` ; les données de la couche marquent `enforceSteps` et `deadEnds`. Exécution réelle : pour chaque procédure imposée, un joueur du banc (qui déclare un appareil qui convient si l’étape d’entrée en exige un) la démarre ; une sélection **hors étape** doit être refusée avec la cause `procedure` (sinon erreur `enforced-steps-not-refused`), la sélection **attendue** par l’étape d’entrée doit passer (sinon `enforced-steps-expected-refused`) ; si l’étape d’entrée exige un appareil, un second joueur à l’appareil **inadapté** doit être refusé (sinon `enforced-steps-device-not-refused`). Résumé : « 2 procédures imposées jouée(s) : 2/2 action(s) hors étape refusée(s), 2/2 action(s) attendue(s) acceptée(s), appareil inadapté refusé : 1/1 » (exemple `labo-procedure`) ; données `dynamic.enforcedSteps`. Le banc ne prévoit pas les blocages par **conjonction** d’une procédure et d’une contrainte imposées (chaque règle est jouée à part).

### 3.6 Agents
**Statique** : agent « but » sans but, agent « procedure » sans procédure, machine de comportement non active, agent qui ne tient pas le rôle de l’étape d’entrée, agent dont les rôles n’ont ni `select` ni `setParam` (échec), classe jamais lancée par la scène (information). **Dynamique** : chaque classe est lancée dans le bac à sable et observée 8 s avec les procédures démarrées : **inerte** (0 action), **refus répétés**, **bloquée** (étape infaisable), immobilisée, budget de calcul du moteur d’agents dépassé (`stats.skipped`, tick > 8 ms), ou active.

### 3.7 Interfaces
Ce que chaque rôle de joueur **voit et peut modifier**, par classe : sélectionnable ?, champs de l’info-bulle, propriétés **modifiables** (`writableBy` ∩ `setParam`), classes **proposées par le pupitre** (rôle `Editeur` avec `addObject`). Avertissements : l’info-bulle est toujours en lecture seule ; rien n’est sélectionnable ; le pupitre serait vide.

**Rôles pris en compte** (correctif du lot « correctifs ») : tous ceux qu’un joueur peut tenir — `Participant`, `Editeur`, **et les rôles que la scène affecte** (`assignments`, `agents[].role`) —, jugés **après** les avoir tous examinés (l’ordre des rôles ne change pas le verdict). Un joueur cumule ses rôles et tient toujours `Participant` : le droit de régler (`setParam`) d’un rôle affecté peut donc venir de `Participant`, et une propriété réservée (`writableBy`) à un rôle affecté comme `Etudiant` est comptée **modifiable**. L’avertissement « aucune propriété modifiable » ne reste que si aucun rôle de joueur n’a de propriété modifiable (ou si le rôle qui en a n’est jamais affecté à personne). Avant le correctif, la couche jugeait `Participant` avant d’avoir vu `Etudiant` et avertissait à tort.

### 3.8 Appareils
Le stéréotype d’appareil est **complet** (étapes 1 à 4, [todo/stereotype-utilisateur-systeme.md](../todo/stereotype-utilisateur-systeme.md)). Elle vérifie la **règle de sécurité** : **l’appareil déclaré (ou forcé, ou simulé) ne donne jamais de privilège**.

- **Statique** (lot B) : décrit `devices[]` et les rôles par appareil ; **avertit** d’un rôle que plus aucun appareil déclaré ne peut tenir (`role-no-device`), d’un rôle de base `Participant` limité à un appareil (`participant-device-limited`), de la forme d’avant `actor.device = 'xr'` (n’est plus jamais vraie : `device-dependent-expression`) ; signale en **information** les expressions qui lisent `actor.device.kind`, `event.device` ou `hasCap` (`device-aware-expression` : falsifiable, à utiliser pour adapter ou restreindre, jamais pour accorder). Les erreurs de `devices[]` et de `Role.deviceKinds` sont celles de la couche « structure » (chemin JSON + cause).
- **Dynamique** : **six clients simulés** déclarent chacun une classe d’appareil et un mode (ordinateur, smartphone, tablette, casque en VR, casque en AR, autre), jouent la **même batterie** (sélection, réglage, survol, désélection). **Modèle sans dépendance à l’appareil** : leurs `welcome.actions`, `roles`, `canEdit` et résultats doivent être **identiques** ; sinon **échec** (« droits ou comportement différents »). **Modèle qui en dépend** (rôle à `deviceKinds`, ou expression qui lit l’appareil) : les droits diffèrent légitimement ; le banc vérifie que les droits servis sont **ceux que calcule le modèle** pour cet appareil (`device-rights-mismatch`) et qu’**aucun appareil n’a plus de droits que sans filtre d’appareil** (`device-privilege`).
- Dans les deux cas le banc vérifie aussi que le serveur a **enregistré** la déclaration.
- **Lot D, statique** : `step-device-needs`, **`step-device-unsatisfiable`** (une étape qu’**aucun appareil déclaré** ne peut accomplir ; sans `devices[]`, on compare au vocabulaire fermé), `step-device-incompatible`, `step-device-role-conflict`, `agent-simulates`, **`agent-simulates-undeclared`** (un agent `simulates` incohérent avec `devices[]`), `agent-locomotion-restricted`, `agent-simulates-role-inactive`, `agent-simulates-step-unfit`, `agent-no-device-for-needs`.
- **Lot D, dynamique** : les procédures qui exigent un appareil sont jouées par un participant simulé qui **simule** cet appareil (`procedure-device-played`) ; chaque classe d’agent qui simule est observée (`agent-simulates-ok` / `-mismatch`) ; un **billet forcé** (casque en VR, ordinateur) est créé et consommé dans le serveur éphémère : appareil appliqué et marqué, droits identiques à ceux du modèle, jamais plus (`device-forced`, `device-forced-not-applied`, `device-forced-rights-mismatch`, `device-forced-privilege`). Détail : [15 § 11.5](15-appareil-utilisateur-systeme.md).

## 4. Le serveur éphémère (bac à sable)

Le banc **ne touche jamais le monde en cours** : les parties dynamiques tournent dans un **processus fils** qui lance le même `server/index.js` que le vrai serveur.

| Garantie | Mise en œuvre |
|---|---|
| Aucun chemin du réseau | le domaine est désigné par un **identifiant de la bibliothèque** (`domains/monde-agents`), résolu **dans la liste** des dossiers configurés (lot 1) ; `..`, un chemin, un identifiant inconnu : **refusé**, rien n’est lancé. Les fichiers sont lus par le lecteur **borné** (2 Mo) et **confiné** de la bibliothèque, puis **copiés** dans le dossier temporaire |
| Commande fixe | `node --max-old-space-size=256 server/index.js` ; rien de ce que le réseau envoie n’entre dans la ligne de commande |
| Isolé | `DATA_DIR` temporaire (le `world.json` vivant n’est ni lu ni écrit), port aléatoire, **boucle locale seulement** (`BIND_HOST=127.0.0.1`), environnement réduit à une liste blanche (aucun jeton, aucune ouverture au réseau) |
| Piloté sans les droits du domaine | `XR_SANDBOX=1` : l’administration **du serveur éphémère** n’est pas soumise aux `allowedActions` du domaine candidat (le banc doit pouvoir le piloter ; les droits sont jugés par la couche *Rôles*). Cette variable n’est jamais définie par le vrai serveur |
| Borné | délai **global** (150 s par défaut), démarrage 30 s, procédure 30 s, mémoire 256 Mo ; **un seul banc à la fois** (`bench-busy`) |
| Nettoyage garanti | le fils est tué et le dossier temporaire supprimé **à la fin, en cas d’échec, d’annulation ou de délai dépassé** ; un garde `process.on('exit')` tue aussi un fils orphelin ; le rapport dit `stopped` et `removed` |
| Participants simulés | clients scriptés (humains) et agents (graine fixe `hash32('bench:…')`). L’horloge **n’est pas accélérée** (le serveur n’a pas d’horloge injectable) ; les agents du banc se téléportent |

Pour les procédures, le serveur éphémère reçoit une **copie** du modèle à laquelle est ajoutée une classe d’agent `BancEssai` (« participant simulé ») : jamais enregistrée, jamais chargée dans le monde vivant ; le rapport la signale (`sandbox.injectedAgentClass`).

## 5. Le rôle MetaAdmin et « jouer en tant que »

### 5.1 Le rôle
| Niveau | Rôle | Fait |
|---|---|---|
| **Admin** | `Admin` | édite la scène (objets, réglages, procédures, agents, générateurs, domaines) |
| **MetaAdmin** | `Admin` **et** `MetaAdmin` | tout ce que fait l’Admin, **plus** : lancer le **banc d’essai** (`a:bench`) et créer des **billets de session de test** (`a:testsession`) ; charger des domaines (`a:domain`, lot 1) |

Le niveau « modèle » s’obtient en ouvrant l’administration avec **`?level=meta`** (WebSocket `/ws?role=admin&level=meta`). **Mêmes frontières de confiance que l’administration** : machine locale ou jeton (`ALLOW_REMOTE_ADMIN` + `ADMIN_TOKEN`), en-tête d’origine contrôlé ; il n’y a pas de nouvelle porte. Ce niveau n’est donc pas un secret supplémentaire : c’est la **séparation des rôles dans le modèle** (un domaine peut restreindre `MetaAdmin` comme n’importe quel rôle). Aucune route HTTP ne lance de banc ni ne crée de billet.

- `a:bench` et `a:testsession` sont dans le **vocabulaire d’actions** (groupe `meta` de `roleMatrix`, `META_ACTIONS`).
- Un rôle `MetaAdmin` que le modèle **ne définit pas** n’est pas restreint (règle générale du lot 2) : les domaines versionnés n’ont pas de rôle `MetaAdmin`, le banc y est permis. Pour le restreindre, déclarer `{ "id": "MetaAdmin", "actorKind": "human", "allowedActions": ["a:testsession"] }` : `a:bench` est alors **refusé** (`forbidden`).
- **Anti-verrouillage inchangé** : `a:domain` n’est jamais refusé au rôle `Admin` ; un MetaAdmin restreint charge toujours un autre domaine.
- Une administration ordinaire (sans `?level=meta`) qui envoie `a:bench` / `a:testsession` reçoit `deny forbidden` et un message qui nomme MetaAdmin ; un joueur ordinaire est ignoré.

### 5.2 Jouer en tant que… (billets)
Dans le rapport, **Jouer en tant que…** : choisir un sous-ensemble des **rôles du domaine en service**, éventuellement un **appareil** et un **mode**, puis ouvrir. Le serveur crée un **billet** : 32 caractères hexadécimaux (128 bits), **à usage unique**, **5 minutes** par défaut (30 s à 15 min), gardé **en mémoire** sous forme d’empreinte. Le client s’ouvre sur `/?ticket=<billet>` ; la page retire le billet de l’adresse et le joint à son `hello`.

- **Billet valide** : les rôles sont **forcés** et **remplacent** ceux de la session (`Participant`, `Editeur`) — **pas de cumul**, ni avec le droit « éditeur » donné par `a:grant`, ni avec les **affectations de scène** ; un rôle forcé `Editeur` seul n’a donc pas les droits du `Participant`. L’appareil et le mode éventuels sont **déclarés** par le billet et **ne se redéclarent pas** (un message `mode` avec une autre classe d’appareil est ignoré ; le mode d’affichage, lui, suit le vrai client).
- **Billet périmé, rejoué, forgé, mal formé, de mauvais type, ou dont les rôles ne sont plus ceux du domaine** : **ignoré, sans erreur bavarde** (le joueur entre comme un joueur ordinaire, sans aucun privilège). Un client ordinaire ne peut **jamais** se donner de rôles, d’appareil ou de marque « test » : ces champs n’existent pas dans le protocole d’un joueur, seul le billet les porte.
- **Création** : seulement par un MetaAdmin. Refus avec la raison : rôle inconnu, rôle réservé aux agents, liste vide, appareil ou mode inconnu, durée hors bornes.
- **Appareil forcé (lot D)** : le menu d’appareil de l’interface est en français, chaque entrée marquée **(forcé)** ; des **raccourcis** « en tant que casque XR / ordinateur / smartphone / tablette / autre appareil » ; boutons **grisés** sans niveau MetaAdmin, sans rôle coché ou si le domaine en service n’est pas celui du rapport. Le **mode forcé tient** : un message `mode` du client ne change ni la classe ni le mode forcés. Marqué **« forcé »** (`join.forced`, badge, monitoring, `byDevice.forced`). Forcer un appareil ne donne **aucun droit** (un smartphone forcé avec un rôle limité aux ordinateurs n’a aucune action).
- **Marque « test »** : badge orange fixe en haut du client (« SESSION DE TEST · rôle : … · appareil FORCÉ : … ») ; ligne **TEST** dans le monitoring ; événement `join` de l’enregistrement marqué `test: true` (avec les rôles forcés) ; `analysis.users[].test`, `analysis.meta.testUsers`, colonne CSV `test` (seulement s’il y a une session de test). `GET /api/rec/<id>/analysis?excludeTest=1` **exclut** ces sessions (jamais mis en cache).
- **Fin de session** : au changement de domaine, la session reçoit `testEnded` et est fermée (ses rôles forcés n’auraient plus de sens) ; si la connexion tombe, la reconnexion n’est **jamais** une session de test (le badge devient « SESSION DE TEST TERMINÉE »).
- Le billet n’est jamais écrit dans le journal du serveur.

## 6. Protocole

Administrateur → serveur (niveau `meta`) :

| Message | Contenu | Réponse |
|---|---|---|
| `a:bench` | `op: run` + `id` (identifiant de la bibliothèque), `layers?` | `admin:bench` `started`, `progress` (×n), `report` ; ou `refused` (`bench-busy`, `unknown-domain`, `invalid-request`) |
| `a:bench` | `op: cancel` · `status` · `last` | `cancelling` · `status` · `last` |
| `a:testsession` | `op: create` + `roles`, `device?: { kind, mode }`, `ttlSec?` | `admin:testsession` `created` (`ticket`, `url`, `expiresAt`, `ttlSec`, `roles`, `device`) ou `refused` (`unknown-role`, `role-for-agents`, `invalid-roles`, `invalid-device`, `invalid-ttl`) |
| `a:testsession` | `op: revoke` | `revoked` (nombre de billets retirés) |

Serveur → administration : `admin:level` `{ meta }` à la connexion. Serveur → joueur : `welcome.test` (`roles`, `kind?`, `mode?`) ; `testEnded`.
Joueur → serveur : `hello.ticket` (facultatif).

## 7. Ce que le banc ne fait pas

- **Rien en casque** : les clients sont simulés (WebSocket) ; le rendu, les manettes, l’aspect de l’info-bulle ne sont pas jugés.
- **Pas d’horloge accélérée** : une procédure lente prend son temps réel (le délai global borne le banc).
- **Participants simulés limités** : les agents n’ont pas de manettes ; une étape réservée à des humains n’est pas jouée.
- **Une procédure à la fois**, un monde éphémère remis à zéro entre deux.
- **Les contraintes de classe observées** sont vérifiées mais jamais imposées ; les contraintes **imposées** (lot M1) sont vérifiées sur la scène et leur refus est rejoué sur le serveur éphémère, pour des **réglages de joueur** seulement (pas pour les transitions, l’administration ni les agents, couverts par les tests du lot).
- **L’interaction par appareil** (lot C) : le banc vérifie les réglages `interaction.byDevice` (inconnus, sans appareil déclaré), les propriétés qu’aucun appareil déclaré ne peut modifier (`editableOn`), et rejoue ce que sert le serveur et ses refus par capacité ; il ne vérifie pas ce que le **client** en fait (l’affichage). Les étapes de procédure soumises à l’appareil et « jouer en tant que » un appareil forcé, qui restaient à faire après le lot C, sont faits depuis le lot D (§ 3.8, étape 4).
- Les procédures **imposées** (lot M2) ne sont rejouées que pour l’étape d’entrée (une sélection hors étape, la sélection attendue, l’appareil inadapté) ; les étapes suivantes et les blocages par conjonction avec une contrainte imposée relèvent des tests du lot.
- Plusieurs mondes, génération assistée, éditeur graphique : hors périmètre.

## 8. Les domaines versionnés et la migration du lot 2

`domains/*.xrm.json` sont à jour : `npm run derive:example` régénère `monde-initial` **à l’identique** (vérifié), et les trois domaines portent les listes complètes du lot 2 (Participant 8 actions, Editeur 2, Admin 13, Moniteur 2 — `npm run roles`). Le banc d’essai de chacun **réussit avec le statut « ok »** : aucune couche en échec ni en avertissement (vérifié le 2026-12-10 ; seulement des remarques d’information, par exemple « aucun agent de cette classe dans la scène »).
Un domaine **dérivé avant le lot 2** (dans `data/derived/` par exemple) est reconnu par la couche *Rôles* : « liste restreinte à 3 action(s) ; la liste d’origine en avait 8 : manque hover, point, setColor, rename, agent… » avec le conseil de régénérer.

## 9. Tests

`test/domaincheck.test.mjs` (81 : couches statiques, domaines **fabriqués** défectueux) · `test/bench-e2e.test.mjs` (63 : banc complet des trois domaines versionnés, domaines cassés, **isolation** — empreinte du monde vivant surveillée pendant le banc —, nettoyage, un seul banc, identifiants hostiles, délai, annulation, droits du MetaAdmin, ligne de commande) · `test/testsession-e2e.test.mjs` (45 : billets, rôles forcés, appareil forcé, marqueur dans l’enregistrement et l’analyse). `npm run test:bench` les joue ; `npm test` les chaîne.
