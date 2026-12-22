# 11 — Agents virtuels (phase 4 : joueurs pilotés par le modèle)

> Spécification de ce que fait `server/agents.js` (l'`AgentRuntime`), de ce que le modèle (M1) et la scène (M0) déclarent, du protocole de messages (≈ FIPA-ACL minimal) et de ce que l'enregistrement et l'analyse en gardent.
> Conception d'ensemble : [06](06-metamodele-mascaret.md) (§ 3.2, § 6.5, § 15). Expressions : [09](09-comportements-et-contraintes.md). Procédures : [10](10-activites-et-procedures.md).

## 1. À quoi ça sert

Pour l'**expérimentation** : faire exécuter à des **agents virtuels** la même tâche qu'à des participants humains, avec les mêmes règles, et comparer (réussite, durée, détours, marche). Un agent n'est pas un script
qui écrit dans le monde : c'est un **joueur virtuel côté serveur**.

- Il entre par la **même table de joueurs** que les humains (`world.users`, `actorKind: "agent"`), avec un identifiant (`ag-<id>`), un nom, une couleur de la palette, une pose, un avatar.
- Il agit par les **mêmes messages** que les clients — `pose`, `hover`, `select`, `deselect`, `setParam`, `log` (téléportation) — traités par **la même fonction du serveur** (`handleClientMessage`) : mêmes contrôles
  (propriétaire de l'objet, `writableBy` du rôle, zone navigable, limites de débit), mêmes événements du `BehaviorEngine`, même `ActivityEngine` (`ActorRef { kind: "agent", id }`), mêmes enregistrements.
  **Aucun chemin privilégié** : si le serveur refuse une action à un humain, il la refuse à un agent.
- **Sans `DOMAIN`, ou sans agent déclaré par la scène : aucun agent, aucun message, aucune colonne en plus** (§ 9).

## 2. Déclarer des agents

### 2.1 Dans le modèle (M1) : les classes d'agent — `agents[]`

```json
"agents": [
  { "id": "Chercheur", "description": "…", "perception": { "radius": 14, "fov": 140 },
    "mode": "procedure", "locomotion": "walk", "speed": 1.6, "languages": ["fipa-acl"], "goals": [], "behavior": "Veille" } ]
```

| Champ | Sens |
|---|---|
| `id` | identifiant de la classe d'agent |
| `extends` | classe d'entité dont l'agent hérite des **propriétés** (lisibles comme `self.found` dans ses expressions et ses buts ; ses buts portent sur les objets de cette classe) |
| `perception` | `radius` (m, 0,1 à 300 ; défaut 10) et `fov` (degrés, 1 à 360 ; défaut 120) : ce que l'agent voit (§ 4) |
| `mode` | activité de départ : `procedure` (suivre ses procédures), `goal` (poursuivre ses buts), `wander` (errer), `idle` (rester immobile). Défaut : `procedure` s'il y a des procédures, sinon `goal` s'il y a des buts, sinon `wander` |
| `locomotion` | `walk` (défaut : il marche à `speed` m/s) ou `teleport` (instantané, journalisé comme une téléportation de joueur) |
| `speed` | vitesse de marche, 0,2 à 6 m/s (défaut 1,6) |
| `simulates` | **lot D** : la classe d'appareil que l'agent **simule** (`computer`, `smartphone`, `tablet`, `xr-headset`, `other`) : locomotion déduite de l'appareil (un casque se téléporte, un ordinateur marche), `actor.device` / `hasCap`, étapes de procédure faisables depuis cet appareil, rôles à `deviceKinds`, réglages `interaction.byDevice` (vitesse, regard, survol). **Aucun droit en plus** ; sans `simulates` : comme avant. Voir § 2.3 |
| `goals` | buts : expressions de `expr.js` (`self` = un objet perçu de la classe `extends`), voir § 5.3 |
| `behavior` | machine à états **active** du modèle, voir § 5.4 |
| `languages` | `["fipa-acl"]` : l'agent comprend les messages du § 6 ; **vide : il répond « not-understood »** |
| `description` | texte libre |

Les champs `mode`, `locomotion`, `speed`, `description` sont **facultatifs** et n'apparaissent dans le modèle validé que s'ils sont donnés (un modèle d'avant se relit à l'identique). Le profil UML les porte comme étiquettes de
`«agentClass»` ([08](08-profil-uml-et-import-xmi.md)).

### 2.2 Dans la scène (M0) : les agents instanciés — `agents[]` et `seed`

```json
"seed": 2026,
"agents": [
  { "id": "chercheur1", "class": "Chercheur", "name": "Robbie" },
  { "id": "verif1", "class": "Verificateur", "name": "Verif", "autoStart": false },
  { "id": "veilleur1", "class": "Veilleur", "at": [7, 5], "role": "Robot", "seed": 99 } ]
```

| Champ | Sens |
|---|---|
| `id` | identifiant de l'agent dans la scène ; son identifiant d'acteur est `ag-<id>` (stable : mêmes identifiants d'une exécution à l'autre) |
| `class` | classe d'agent du modèle ; une classe inconnue est une **erreur de scène** qui liste les classes connues |
| `name` | nom affiché (20 caractères, sans `< >`) ; deux agents ne portent pas le même nom (suffixe ` 2`…) |
| `seed` | graine de l'agent (entier ≥ 0) ; défaut : empreinte de `"<seed de la scène>:<id>"` |
| `role` | rôle **supplémentaire** (en plus de `Participant`) ; un rôle `actorKind: "human"` est **refusé** (« réservé aux humains ») |
| `at` | `[x, z]` : position de départ ; défaut : sur un cercle autour du centre, tiré dans la graine |
| `autoStart` | `true` (défaut) : l'agent entre au démarrage du serveur ; `false` : il attend (`a:agent start`) |

`seed` (racine de la scène) est la graine de la scène. Erreurs précises (chemin JSON + cause) : `agents[1].class`, `agents[0].role`, `agents[2].at`, `seed`…

Un agent est **un participant comme les autres** pour les procédures : `scene.assignments` peut cibler `any-agent` ou `agent:<id d'acteur>`.

Exemple complet versionné : `domains/monde-agents.xrm.json` / `.xrs.json` (le monde initial + `Chercheur`, `Verificateur`, `Veilleur`). Le modèle `monde-initial` déclare seulement la classe `Chercheur` (aucun agent n'est instancié).

### 2.3 Un agent qui simule un appareil (lot D)

`"simulates": "xr-headset"` : l'appareil est `{ kind, mode: 'vr', caps }` (un casque simule la VR ; les autres la page 2D ; capacités = estimations de `capsFor`), **fixé par le modèle**. L'agent **se téléporte** s'il a `locomotion:teleport`, sinon il **marche** ; une `locomotion` déclarée est gardée si l'appareil la permet, sinon l'appareil la **restreint** (avertissement). `interaction.byDevice` s'applique : `speedScale`, `lookSpeed`, `hoverFeedback: false` (pas de survol avant de sélectionner) ; aucun tirage aléatoire de plus. Un rôle à `deviceKinds` n'est tenu que si la classe simulée figure dans la liste (le filtre ne peut qu'ôter : jamais un droit de plus). Une étape qui exige un appareil qui ne convient pas **n'est pas tentée** (l'agent reste bloqué, avec la raison). **Reproductibilité** : l'empreinte d'un domaine sans `simulates` est inchangée (`domains/monde-agents` : `26fcf322`, 98 actions) ; exemple avec `simulates` : `labo-casque`, `Calibrer` : `615ff158`, 6 actions ([15 § 11.3](15-appareil-utilisateur-systeme.md)). Ce sont des participants **simulés**, pas des personnes.

## 3. Entrer, agir, sortir

```text
spawn(agent) ──► host.join : World.addAgent (user.actorKind = 'agent'), diffusion « join », enregistrement « join », procédures autoStart
tick (10 Hz) ──► processInbox → advance (marche, rotation, actions du plan) → pose → decide (au repos seulement)
act(msg)     ──► handleClientMessage(conn virtuelle, msg)      // la MÊME fonction que pour un client WebSocket
remove       ──► handleClose : sélections libérées, « leave », exécutions de procédure abandonnées
```

- **Le genre `agent` n'est attribué que par le serveur** (`World.addAgent`). Un client qui envoie `{ t: "hello", actorKind: "agent", agent: true, id: "ag-boss", … }` reste un humain `u<n>` (`test/agents-e2e.test.mjs` § 1).
- Les **messages directs** que le serveur adresse à un joueur (`deny`, `step`, `notify`…) sont remis à l'agent ; les diffusions (poses des autres, `sel`…) ne le sont pas : il lit le monde par la **perception** (§ 4).
- **Poses** : émises par le serveur à fréquence bornée (10 Hz en mouvement, 1 Hz au repos) au format des humains (`h` : tête + quaternion, `c: []` : pas de manettes). L'avatar (`public/js/avatars.js`) affiche une **pastille « AGENT »** sur
  l'étiquette, un **corps** translucide et une **antenne** (les agents n'ont pas de mains) ; le monitoring entoure l'agent d'un cercle en pointillés.
- **Zone navigable** : l'agent ne sort jamais de la zone. Trois niveaux : le plan refuse un but hors zone (`moveTo` → `refused / out-of-zone`) ; le point d'arrêt devant un objet est ramené dans la zone ; le serveur **refuse** (`deny out-of-zone`) toute `pose` d'un agent hors zone (pour un humain, c'est son client qui borne la téléportation : rien ne change pour eux). Si l'administrateur réduit la zone, l'agent est ramené dedans.
- **Il ne sélectionne que ce qui est sélectionnable** : le serveur refuse `select` d'un décor (`not-selectable`) comme pour un humain ; l'agent ne l'essaie d'ailleurs pas (le décor n'est jamais une cible perçue).
- **Droits** : `World.setParam` applique `writableBy` aux rôles de l'agent (`Participant` + son rôle supplémentaire, filtrés par `actorKind` ; depuis le lot E, les rôles effectifs comprennent aussi ceux que la scène lui affecte, filtrés par l'appareil qu'il simule) ; `Role.allowedActions` s'applique à lui comme à un joueur (lot 2, [16](16-droits-par-role.md)), et une contrainte **imposée** (lot M1) le refuse de même (`cause: "constraint"` : il ne la prévoit pas, il essaie puis est refusé). Un agent qui n'a pas le droit **n'essaie pas** (il consulte `Domain.mayWrite` avant de planifier) ; si on le lui demandait quand même, le monde répond `forbidden`.

## 4. Perception

`perceive(world, { eye, yaw, radius, fov })` : ce que voit l'agent depuis sa tête (1,6 m) tourné vers `yaw` (0 = vers −Z, comme l'enregistreur).

- **Objets sélectionnables** et **joueurs** (humains ou agents) dont la distance 3D ≤ `radius` et dont l'angle horizontal avec son regard ≤ `fov / 2`.
- **Masquage par le décor** — *approximation documentée* : le serveur ne connaît pas la géométrie des modèles `.glb` ; un décor (objet non sélectionnable qui arrête le rayon) est assimilé à une **sphère de diamètre `s`** centrée en
  `p`. Un observateur ou une cible **à l'intérieur** d'une telle sphère (ville creuse) n'est pas masqué par elle. Le masquage est donc grossier : un décor à la forme très différente d'une sphère masquera trop ou trop peu.
- Résultat **trié** par distance puis identifiant (déterministe) et **borné** (40). Le coût est linéaire (≤ 200 objets × quelques décors) et compté dans le budget du tick.
- Un agent **n'agit que sur ce qu'il perçoit ou tient** : `select` d'un objet hors perception → `refused / not-perceived` ; à l'étape « Chercher », s'il ne voit aucune cible il **explore** (cinq quarts de tour, puis un déplacement tiré dans la graine).

## 5. Comportement

À chaque décision (au plus 4/s par agent, **seulement au repos**, plan vide) l'agent construit un **plan** : une courte suite d'éléments `goto`, `face`, `turn`, `wait`, `act`, `call`. Une action `act` est un message du protocole.

### 5.1 Mode `procedure` (le cœur de l'expérimentation)

1. `ActivityEngine.activeStepsFor(agent)` : les étapes **actives** de ses exécutions, chacune avec `feasible` (`ok`, `missing[]`, `candidates[]`).
2. Parmi les étapes **faisables** (`feasible.ok`), il en choisit une (tirée dans la graine s'il y en a plusieurs). S'il n'y en a aucune : état `blocked`, aucune action (le monitoring affiche ce qui manque).
3. Il la réalise, selon l'action observable de l'étape :
   - `user.select` : cibles = objets de la classe `on` **perçus**, sélectionnables, qui satisfont les `pre` (`candidates`), de préférence **libres**, et que **aucun autre agent ne vise** ; il choisit l'un des trois plus proches (graine),
     marche jusqu'à 1,3 m, se tourne vers lui, attend un délai de « réflexion » (0,35 à 1,1 s), survole puis sélectionne ;
   - `setProperty:<p>` : sur l'objet qu'il tient, il cherche une **valeur** de `p` (tous les `bool` / `enum`, un échantillon des nombres) pour laquelle les **postconditions de l'étape** deviennent vraies
     (`ActivityEngine.simulatePost` : évaluation **pure** sur une copie de la vue de l'objet, sans rien modifier) ; il en tire une dans la graine et envoie `setParam` ;
   - `user.deselect` : il lâche l'objet.
4. Trois fois la même action sans progrès → la cible est mise de côté 20 s. Une action refusée par une procédure **imposée** (lot M2, `cause: "procedure"`, [10 § 11](10-activites-et-procedures.md)) met la cible de côté **dès le premier refus** et abandonne le reste du plan (prendre, régler ; lâcher l’objet reste tenté). Un agent en mode `procedure` n’est pas concerné en pratique : il ne choisit que des étapes faisables.

**Limites assumées** : l'agent ne **répare** pas. S'il perd l'objet qu'il tenait (un autre joueur le lui prend en mode `takeover`), l'étape « Evaluer » devient infaisable et il reste *bloqué* (c'est précisément ce que l'analyse mesure : `blocked`, `pending`).
Il ne **démarre pas** de procédure : l'administration, le monitoring, `autoStart` ou `POST /api/proc/start` le font (le moteur d'activités compte les agents présents comme participants).

### 5.2 Modes `wander` et `idle`

`wander` : déplacement à un point tiré dans la graine (2 à 7 m, dans la zone), pause de 0,8 à 2,3 s, puis recommence. `idle` : immobile (la machine de l'agent, si elle existe, peut le faire bouger).

### 5.3 Mode `goal` — poursuite de but **minimale**

Les `goals` sont des expressions de `expr.js` où `self` est un objet perçu (de la classe `extends`, sinon tous). Parmi les objets perçus, le plus proche dont **les buts ne sont pas tous vrais** : l'agent cherche **une** propriété,
modifiable par son rôle (`mayWrite`), et une valeur qui rend **tous les buts vrais** (simulation sur une copie de la vue, comme § 5.1) ; puis il s'en approche, le sélectionne (s'il ne le tient pas), règle la propriété, le lâche.
Un but qu'**aucune écriture unique** ne réalise met l'objet de côté (pas d'acharnement). Ce n'est **pas** un planificateur : pas de séquence d'écritures, pas de buts qui portent sur plusieurs objets (`expr.js` n'a ni lambda ni agrégat).

### 5.4 Comportement réactif — la machine à états de l'agent

`behavior` référence une machine **active** du modèle. Pour chaque agent qui en a une, le `BehaviorEngine` **héberge** une entité (`host(obj, machineId)`) : ni objet du monde, ni diffusée aux clients (`welcome.states` ne la contient pas) ;
`self.p` est la position de l'agent, `self.<propriété>` celles de la classe `extends`. La machine reçoit :

| Événement | Quand |
|---|---|
| `signal` `percept` — `payload { entity, d, seen }` | l'objet perçu le plus proche **change** (aussi au repos : `idle`, `wander`) |
| `signal` `arrived` — `payload { x, z }` | un déplacement demandé par la machine est terminé |
| `signal` `message` — `payload { from, performative, action \| state … }` | un message `request` / `inform` est traité |
| `signal` `idle` — `payload { mode }` | l'agent n'a plus rien à faire |
| `time` | toutes les 250 ms si une machine active en a besoin (`event.elapsed`) |

Elle agit par des actions **opaques nommées** (`server/actions.js`, jamais de code reçu) qui retournent une **intention** que le moteur d'agents exécute **si le dispatch aboutit** (tout ou rien) :

| Action | Arguments | Effet |
|---|---|---|
| `agentMode` | `mode` | change l'activité (`procedure`, `goal`, `wander`, `idle`) |
| `agentGoto` | `entity` ou `x`, `z` | va devant l'objet / le joueur, ou au point (refus hors zone) |
| `agentSelect` | `entity` | va le prendre et le sélectionne (il doit le percevoir) |
| `agentDeselect` | `entity?` | lâche l'objet |
| `agentSay` | `to`, `text` | envoie `inform { state: "say", reason: text }` à un acteur |

Exemple (`domains/monde-agents.xrm.json`, machine `Veille`) : `Calme --signal[event.name = 'percept']→ Curieux` avec `{ "kind": "opaque", "name": "agentGoto", "entity": "event.payload.entity" }`, puis `Curieux --signal[arrived]→ Calme`.
Une intention demandée par la machine d'un **objet** (pas d'un agent) est **refusée** et annule le dispatch.

## 6. Communication ≈ FIPA-ACL minimal

Message client → serveur (humain **ou agent**) : `{ "t": "agent", "performative": "request" | "inform", "to": "<ag-id | id de scène>", "content": { … }, "re": "<id de conversation, facultatif>" }`.
L'**expéditeur est celui de la connexion** : un `from`, `kind` ou `sender` écrit dans le message est ignoré (le message est **reconstruit** champ par champ). Le serveur répond `{ "t": "agentError", "reason", "detail?", "to" }` en cas de refus.

**Vocabulaire blanc** (`validateAclMessage`, `public/js/metamodel.js`) :

| performative | `content` |
|---|---|
| `request` | `{ action: "moveTo", entity }` ou `{ action: "moveTo", x, z }` · `{ action: "select", entity }` · `{ action: "deselect", entity? }` · `{ action: "tell", what?: "position" \| "state" \| "step" \| "seen" }` |
| `inform` | `{ state }` ou `{ property, entity, value? }`, avec `reason`, `x`, `z`, `step`, `seen`, `mode` facultatifs |

**Refus** (`agentError.reason`) : `unknown-performative` (tout sauf `request` / `inform` : `propose`, `cfp`, `subscribe`…), `invalid` (pas un objet, `re` invalide), `invalid-receiver`, `invalid-content` (pas un objet, clé inconnue, valeur de mauvais
type, `__proto__`, champ obligatoire absent), `unknown-action`, `content-too-deep` (> 3 niveaux), `content-too-large` (> 24 éléments ou > 600 caractères), `rate-limit` (6 messages en rafale, puis 1/s par joueur),
`unknown-agent`, `self`, `busy` (boîte de réception de l'agent pleine : 12), `no-agents` (aucun moteur d'agents).

**Réponses d'un agent** — `{ t: "agent", performative: "inform", from: { kind: "agent", id, name }, to, content, re? }` :

| Demande | Réponse |
|---|---|
| `tell position` | `{ state: "at", x, z }` |
| `tell state` | `{ state: "idle" \| "busy" \| "paused", mode }` |
| `tell step` | `{ state: <statut de l'étape>, step }` |
| `tell seen` | `{ state: "seen", seen: n, entity: <le plus proche> }` |
| `moveTo` | à l'arrivée `{ state: "arrived", entity? }` ; sinon `{ state: "refused", reason: "out-of-zone" \| "unknown-entity" }` |
| `select` | `{ state: "selected", entity }` ou `{ state: "refused", reason: "not-perceived" \| "not-selectable" \| "unknown-entity" \| <raison du serveur> }` |
| `deselect` | `{ state: "idle", entity }` ou `refused / nothing-held` |
| (agent sans `fipa-acl`) | `{ state: "refused", reason: "not-understood" }` |

Un `inform` reçu par un agent ne provoque **pas** de réponse (pas de boucle) : il est transmis à sa machine (`signal message`). Une requête **interrompt** le plan en cours. Les messages sont journalisés (`agent.msg`).
Un agent peut écrire à un autre agent par le même chemin. Le client affiche les messages d'agent dans son journal (et en bulle en VR).

## 7. Reproductibilité

Toute décision tire dans un générateur **mulberry32** dont la graine est celle de l'agent (`agents[].seed`, sinon `hash("<scene.seed>:<id>")`). L'horloge est **injectable** (`now`) et le chronomètre du budget aussi (`clock`).
Même scène + même graine + même horloge ⇒ même **trace** (`runtime.trace` : cibles, valeurs, instants) — `test/agents.test.mjs` § 7 ; entre deux **serveurs réels** (horloge réelle), la suite d'actions (qui sélectionne quoi, quelles valeurs) est la même, seuls
les instants diffèrent — `test/agents-e2e.test.mjs` § 6. Une cadence de simulation différente (pas de 50 ms ou de 200 ms) ne change pas la suite d'actions.
Les décisions d'un agent ne dépendent **pas** des autres agents sauf par le monde (objets pris) et par la coordination des cibles (un agent évite la cible déjà visée par un autre).

## 8. Budget et limites de débit

- **Nombre** : au plus 20 agents ; `perTick` = 6 décisions par tick (tick de 100 ms), **à tour de rôle** (le curseur avance d'un agent à chaque tick : aucun agent n'est affamé).
- **Temps** : les décisions d'un tick s'arrêtent quand `budgetMs` (8 ms) est dépassé ; les autres attendent le tick suivant (`stats.skipped`). La durée du tick est mesurée (`stats.lastTickMs`, `maxTickMs`) et affichée dans le monitoring. Mesure faite une fois (hors réseau, 200 objets, 20 agents, sans plafond de décisions) : médiane 1,6 ms, p95 9,4 ms, p99 14 ms, max 16 ms par tick ; le plafond (6 décisions, 8 ms) existe pour borner ces pointes. Le déplacement et les poses ne sont pas
  plafonnés (coût négligeable) ; un tick qui dépasse le budget **n'est jamais interrompu**, seules les décisions sont reportées.
- **Débit** : ce sont **les limites des joueurs**, puisque les actions passent par `handleClientMessage` (`setParam` 10 en rafale puis 4/s, `hover` 20 puis 15/s…) ; messages d'agent : 6 puis 1/s ; une boîte de réception de 12 messages.
- Une exception dans le code d'un agent est **journalisée** (`[agent]`) et ne touche ni les autres agents ni le tick.

## 9. Compatibilité : sans agent, rien ne change

| Situation | Effet |
|---|---|
| sans `DOMAIN` | pas de moteur d'agents ; un message `agent` d'un joueur reçoit `agentError / no-agents` ; `a:agent` est refusé |
| avec `DOMAIN`, la scène n'instancie aucun agent (ex. `monde-initial`) | le moteur existe (l'administration peut ajouter un agent ; `admin:init` lui annonce les classes d'agent) mais : ni journal d'agents, ni clé `agents` dans l'état, ni `actorKind` ni `agent.*` dans l'enregistrement, ni bloc `agents` dans l'analyse, **mêmes colonnes CSV** |
| `world.json` | les agents ne sont **pas persistés** (décision n° 5 : on repart de l'état initial) |

Vérifié par `test/agents-e2e.test.mjs` § 7 et par les suites d'équivalence (`equivalence`, `domain`, `activity-e2e`).

## 10. Administration, monitoring

- **Administration** (`public/admin.html`) : panneau **« Agents »** sous « Joueurs connectés » (visible si le modèle déclare des classes d'agent) : choix de la classe, nom facultatif, **+ Agent** ; par agent : ⏸ / ▶ et ✕ ; les agents déclarés par la scène avec `autoStart: false` ont un bouton **Démarrer**.
  Messages : `a:agent { op: "add", class, name?, seed?, role? }`, `{ op: "start" | "remove" | "pause" | "resume", id }` (id = identifiant d'acteur `ag-…` ou de scène) ; le serveur répond `admin:agents` (liste rafraîchie) ou `admin:error`.
- **Monitoring** : section **« Agents »** (classe, mode, état — au repos / se déplace / agit / bloqué / en pause —, étape, état de la machine, position, objets perçus, décisions · actions · refus, graine, statistiques du budget) ; les agents figurent aussi dans « Clients » (badge `agent`) et sur le plan (cercle en pointillés).
  `/api/state` porte `agents: { agents[], stats }` **seulement s'il y a des agents** ; chaque agent de `users[]` a `agent: true`.

## 11. Enregistrement et analyse

- Tout événement dont `uid` est un agent porte **`actorKind: "agent"`** (ajouté par l'enregistreur : `join`, `leave`, `pose`, `select`, `deselect`, `hover`, `param`, `teleport`, `deny`…) — **même format que pour un humain**, une seule clé en plus. Les événements des humains n'en ont pas.
- Événements propres : `agent.msg` `{ from, to, performative, action? \| state? }` ; `agent.state` `{ uid, machine, from, to }` (changement d'état de la machine d'un agent).
- `procedure.*` et `step.*` portent déjà `actor: { kind, id }` (phase 3) : `kind: "agent"`.
- **Analyse** (`server/analysis.js`) : `users[i].kind = "agent"` (seulement pour un agent) ; `users[i].procedures.kind` suit le genre ; `procedures[i].byKind` (réussite, durée, détours, essais, blocages par genre — existait en phase 3) ; et, **seulement avec des agents**, `analysis.agents` :

```text
agents: { count, ids[],
          byKind: { human:{ users, connectedSec, walkedM, teleports, selections, denied, idleSec, errors }, agent:{…} },
          comparison: [ { procedure, human:{ runs, success, successRate, durationSec{n,mean,min,max}, detours, blocked, attempts, walkedM{n,mean,min,max} }, agent:{…}, deltaMeanSec } ] }
```

  `walkedM` est la distance marchée **pendant l'exécution** (poses entre `procedure.start` et `procedure.end`, téléportations exclues) : c'est le détour spatial ; `deltaMeanSec` = durée moyenne des réussites des agents − celle des humains.
- **CSV** : sans agent, colonnes **inchangées**. Avec des agents **et** des procédures : mêmes colonnes (`actor_kind` y était déjà, à la fin de `joueurs.csv`). Avec des agents **sans** procédure : une colonne `actor_kind` ajoutée **à la fin** de `joueurs.csv`. `procedures.csv` et `steps.csv` portent le genre de chaque acteur (phase 3).
- Le monitoring affiche, sous l'analyse, un tableau **« Humains et agents »** (par genre, puis par procédure).

## 12. Limites et pistes

- L'agent est **déterministe mais pas stratégique** : pas de planification multi-étapes, pas de réparation après une prise d'objet, pas de négociation ; pas d'apprentissage ni de modèle de langage (hors périmètre).
- Le masquage par le décor est une **approximation** (sphères) ; l'agent marche en ligne droite et **traverse** les objets et les autres joueurs (les humains aussi : il n'y a pas de collision).
- Une procédure **partagée** (une seule exécution pour tous) fonctionne mais les agents ne se coordonnent que par la cible visée (`select`), pas par les étapes.
- Les poses de l'agent n'ont pas de manettes ; un agent n'a pas de rayon visible (pas de `point` : il ne pointe pas de joueur).
- L'état des agents (position, plan, état de la machine) n'est **pas persisté** ; une exécution de procédure en cours à l'arrêt du serveur est `interrupted` (phase 3).
- Jamais vérifié en **casque** : l'avatar d'agent (corps, antenne, pastille) l'a été dans le navigateur de bureau seulement.
