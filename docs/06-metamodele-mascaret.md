# 06 — Un métamodèle d'environnement virtuel instanciable et adaptable (démarche MASCARET)

> **Statut : les phases 0, 1, 1b, 2, 3, 4 et 5 sont réalisées** (voir § 10 à § 16, [07 — guide de modélisation](07-guide-modelisation-de-domaine.md), [08 — profil UML et import XMI](08-profil-uml-et-import-xmi.md), [09 — comportements et contraintes](09-comportements-et-contraintes.md), [10 — activités et procédures](10-activites-et-procedures.md), [11 — agents](11-agents.md) et [12 — générateurs](12-generateurs.md)) ; la phase 6 (optionnelle) n'est pas faite. Ce document décrit un métamodèle, le processus pour y arriver à partir de
> l'application actuelle, et la liste des interfaces et fichiers à modifier. Il est rangé dans la sauvegarde `xr-multi-backup-2026-12-09`
> comme demandé.
>
> **Sources.** Chevaillier, Trinh, Barange, De Loor, Devillers, Soler, Querrec, *Semantic Modelling of Virtual Environments Using MASCARET*
> (article de 2012, Université Européenne de Bretagne / ENIB-LISyC ; le PDF fourni n'indique pas la conférence) — lu en entier. L'article de 2004 (Buche, Querrec, De Loor, Chevaillier, *MASCARET: a pedagogical multi-agent system for
> virtual environments for training*, Journal of Distance Education Technologies 2(4), référence [6] de l'article de 2012) **n'a pas été
> lu** : il n'est pas joint. Tout ce qui est attribué à MASCARET ci-dessous vient donc de l'article de 2012 (§ 7 propose ce qu'il faudrait y chercher).
>
> **Code visé.** Les chemins cités sont ceux de l'arbre de travail actuel. Ils sont presque tous présents dans cette sauvegarde ; les fichiers
> marqués **◆** ont été ajoutés après elle (`menu.js`, `panel3d.js`, `tooltip.js`, `pointalert.js`, `colormix.js`, `audio.js`, `fade.js`,
> `convert.js`, `sceneparams.js`, `test/qol.test.mjs`). La sauvegarde ne contient donc pas l'info-bulle ni l'import de scène.

---

## 1. Ce que dit MASCARET (et ce qu'on en retient)

### 1.1 Les idées structurantes

| Idée de l'article | Ce que ça apporte |
|---|---|
| **Sémantique tournée contenu *et* système** | Le modèle décrit le monde (ontologie) **et** il est interprété à l'exécution par la plateforme : la connaissance n'est pas un commentaire, elle pilote. |
| **Quatre niveaux M3 → M0** (tableau 1 de l'article) | M3 = MOF ; M2 = métamodèles (VEHA, HAVE, *behave*) ; M1 = modèle d'un domaine (le laboratoire d'optique, le port de Brest) ; M0 = environnement instancié et exécuté. |
| **Un seul langage pour tout** | L'environnement, les agents et les activités sont décrits avec les mêmes concepts : « la définition de l'agent n'est pas séparée de la modélisation de l'environnement ». |
| **PIM → PSM** | Les modèles M1 et le fichier 3D M0 sont indépendants de la plateforme ; seule la couche « façade » (services 3D, gestion d'agents) est spécifique. |
| **Processus de développement en 3 étapes** (figure 3) | (1) l'expert modélise le domaine (M1) ; (2) le graphiste associe des objets 3D aux classes (fichier M0, qui référence M1) ; (3) l'utilisateur instancie, exécute et interagit. |

### 1.2 Les trois métamodèles et leur langage de contraintes

- **VEHA** (métamodèle de l'environnement ; l'article n'en développe pas l'acronyme) : types d'entités (`«entityClass»`), propriétés, **propriétés topologiques**
  (`TopAxis=VerticalUp`, `FrontAxis`…), relations de trois sortes (*conceptually related to*, *physically linked to*, *«composition»*), et
  **comportements réactifs** = machines à états rattachées à la classe (événements, transitions gardées, réactions : activer une autre machine,
  exécuter un *activity chart* d'actions élémentaires, ou un **comportement opaque** = code arbitraire). Exemple de l'article : le tiroir (`Drawer`)
  avec `Closed → SlidingOut → Open → SlidingIn`, déclenché par `PullEvent` / `PushEvent`.
- **HAVE** : activités collaboratives, décrites comme des **procédures** (diagrammes d'activité avec *swimlanes* = rôles). Concepts : organisation,
  `RoleClass` (interface stéréotypée : actions qu'un rôle doit pouvoir faire), **ressources** (entités du monde utilisables par un rôle), actions
  `CallAction` / `SendSignal` / `SendMessage`, **préconditions et postconditions** (faisabilité et effets) lisibles par les agents *et* journalisables.
- ***behave*** : agents (`AgentClass`) = entités incarnées avec perception, états internes, comportement ; communication par messages **FIPA-ACL**
  (`Request`, `Inform`) ; deux façons d'agir : exécuter une méthode, ou **poursuivre un but** (postcondition) en interrogeant la sémantique de l'environnement.
- **VRX-OCL** : OCL étendu pour contraintes **spatiales** (topologiques, projectives, métriques) : invariants (`self.legs->size() >= 3`),
  gardes de transitions (« le tiroir est *dans* la table »), pré/postconditions d'actions.

### 1.3 Ce qu'on ne reprend pas tel quel

MASCARET s'appuie sur **UML** (profils, XMI, un modeleur UML + un plugin 3D) et sur une plateforme multi-agents FIPA. Ici le runtime est du **JavaScript
(Node + three.js)** et il n'y a pas de modeleur UML dans la boucle. On garde donc la **structure conceptuelle** (couches, concepts, processus) et on la
sérialise en **JSON validé par schéma**, avec une équivalence documentée avec les stéréotypes UML (§ 3.3) pour qu'un import XMI reste possible plus tard.
C'est exactement le critère de la figure 1 de l'article : *beaucoup de recouvrement avec UML → on étend UML (scénario « UML ») ; peu → on crée un DSL (« YAML »)*.
Ici le domaine à couvrir (objets interactifs, états, procédures, rôles) recouvre largement celui de VEHA/HAVE : on **reste proche de MASCARET par les concepts**
et on **s'en écarte par la notation**.

---

## 2. Diagnostic : où en est l'application par rapport à MASCARET

L'application a déjà, **sans le dire**, des morceaux de chaque couche. Le tableau ci-dessous est le point de départ du processus de rétro-modélisation (§ 4).

| Couche MASCARET | Équivalent actuel | Où | Manque |
|---|---|---|---|
| **M0 — instances** | `world.objects` (Map d'objets avec `sel`), `world.users`, valeurs `exp` (trouvé, confiance, étiquette) | `server/world.js` | pas d'état comportemental explicite ; pas de lien vers un type |
| **M0 — fichier de scène** | `data/world.json`, export / import JSON de scène, import FBX/GLB multi-objets avec paramètres dans les noms | `server/store.js`, `server/admin.js`, `public/js/convert.js` ◆ | la scène est une **liste d'instances sans classe** |
| **M1 — modèle de domaine** | *implicite* : `defaultObject()` / `sanitizeObject()` = **un seul type universel** ; catégories `static`/`animated` ; `exp` | `public/js/shared.js` | pas de classes, d'héritage, de relations, de propriétés typées par domaine |
| **M2 — métamodèle** | *implicite* : les validateurs écrits à la main (`sanitizeObject`, `sanitizeMaterial`, `sanitizeAnim`, `sanitizeSettings`, `LIMITS`) | `public/js/shared.js` | non déclaratif : changer un concept = changer du code |
| **VEHA — comportements réactifs** | codés en dur : prise de contrôle / propriétaire unique (`World.select`), changement de forme (`SceneObjects.applyShape`), mélange de couleurs (`colormix.js` ◆), alerte « on me pointe » (`pointalert.js` ◆) | `world.js`, `scene.js` | pas de machine à états déclarée, non adaptables par l'admin |
| **HAVE — rôles / organisations** | rôles `player` / `monitor` / `admin` ; droit « éditeur » par jeton (`World.editors`, `hashToken`) | `server/index.js`, `server/admin.js` | pas de rôle métier, pas de procédure, pas de ressources |
| **HAVE — journal d'activités** | enregistreur + analyse (sélections, distances, immobilité, `param`, `point`) | `server/recorder.js`, `server/analysis.js` | événements **bas niveau** : pas de lien avec une procédure ni ses pré/post-conditions |
| ***behave* — agents** | aucun (seuls les humains) ; mais le protocole permet déjà à n'importe quel client d'être un joueur | `server/index.js` | agents, perception, but, messages |
| **VRX-OCL — contraintes** | validations ad hoc (`validateGlsl`, bornes `LIMITS`, `out-of-bounds`) | `shared.js`, `index.js` | pas de langage d'expression partagé, aucune contrainte spatiale |
| **Façade « 3D RIS services »** | `scene.js`, `controls.js`, `avatars.js`, `panel3d.js` ◆, `tooltip.js` ◆ | `public/js/` | non formalisée en interface |
| **Générateur d'environnement** | `buildObjects()` : trois anneaux d'objets codés en dur | `server/world.js` | pas de générateurs paramétrables |

Deux observations utiles pour la suite :

1. Le **protocole** (`select`, `hover`, `point`, `setParam`, `pose`…) est déjà un **catalogue d'événements** : c'est ce qui alimentera les
   machines à états sans toucher au client.
2. Le **serveur est déjà l'autorité** et valide tout (`sanitize*`, `takeToken`) : c'est l'endroit naturel pour un **moteur de comportements** (cohérence
   entre joueurs, enregistrement, agents).

---

## 3. Le métamodèle proposé : XR-VEM

> **Note (lot diagrammes)** : les diagrammes de ce § 3 sont ceux de la **conception d’origine** (phase 0), dessinés à la main ; ils sont **périmés** (il leur manque notamment `Device`, `byDevice`, `editableOn`, `enforceConstraints`, `enforceSteps` et toute la scène M0). Le diagramme à jour est **généré** depuis le code : page « Métamodèle M2 (classes) » du groupe « Diagrammes générés » de la documentation HTML (`npm run docs`), ou `npm run diagrams -- --m2` ; voir le § 30.

*XR Virtual Environment Metamodel* — six paquetages, chacun correspondant à un morceau de MASCARET.

```mermaid
flowchart TB
  subgraph M2["M2 — métamodèle XR-VEM (schéma JSON)"]
    CORE["core ≈ VEHA<br/>EntityClass, Property, Relation, Representation"]
    BEH["behavior ≈ VEHA réactif<br/>StateMachine, Event, Action"]
    ACT["activity ≈ HAVE<br/>Organisation, Role, Procedure"]
    AGT["agent ≈ behave<br/>AgentClass, Perception, Message"]
    CON["constraint ≈ VRX-OCL<br/>Expression, prédicats spatiaux"]
    PLT["platform<br/>Ports et liaisons PIM → PSM"]
  end
  M1["M1 — modèle de domaine<br/>data/domains/*.xrm.json"] --> M2
  M0F["M0 — fichier de scène<br/>data/scenes/*.xrs.json"] --> M1
  RUN["M0 — exécution<br/>World + moteurs"] --> M0F
  PLT --> RUN
```

### 3.1 Paquetage `core` (≈ VEHA, partie structure)

```mermaid
classDiagram
  class Domain { id, version, name, imports[] }
  class EntityClass { id, name, extends, abstract, stereotypes[] }
  class Property { name, type, default, range, unit, observable, writableBy[], topological }
  class Relation { kind, target, cardinality, role }
  class Representation { kind, shape, modelRef, material, anim, scaleRule }
  class InteractionProfile { selectable, blocksRay, hoverable, grabMode, morph }
  class Generator { id, kind, params, produces }
  Domain "1" *-- "*" EntityClass
  Domain "1" *-- "*" Generator
  EntityClass "1" *-- "*" Property
  EntityClass "1" *-- "*" Relation
  EntityClass "1" --> "0..1" Representation
  EntityClass "1" --> "0..1" InteractionProfile
  EntityClass --> EntityClass : extends
```

- **`EntityClass`** : un type d'objet du monde (`Cible`, `Tiroir`, `Chaise`…). `extends` donne l'héritage ; `abstract` interdit l'instanciation directe.
- **`Property`** : typée (`bool`, `int`, `float`, `string`, `enum`, `color`, `ref`), avec `default`, `range`, `unit`. `observable: true` ⇒ tout changement
  produit un événement ; `writableBy` liste les **rôles** autorisés (remplace le test « ce joueur tient-il l'objet ? » codé dans `World.setParam`).
  `topological` porte les axes (`TopAxis`, `FrontAxis`) et les volumes (zone, boîte englobante) comme `VEHA`.
- **`Relation`** : `composition` (le pied fait partie de la table), `physicallyLinked` (posé sur, accroché à), `relatedTo` (association conceptuelle), avec cardinalités.
- **`Representation`** : ce que l'application sait déjà dessiner — primitive ou `.glb`, matériau, animation (`defaultMaterial`, `defaultAnim`). C'est la **liaison
  PIM → PSM** : la classe dit *quoi*, la représentation dit *comment c'est montré*.
- **`InteractionProfile`** : regroupe aujourd'hui dispersés dans l'objet : `selectable`, `blocksRay`, `morph`.
- **`Generator`** : *n'existe pas dans MASCARET* ; ajout pour « générer des environnements » (§ 6.3). Anneaux, grilles, semis aléatoires sous contraintes.

### 3.2 Paquetages `behavior`, `activity`, `agent`, `constraint`

```mermaid
classDiagram
  class StateMachine { id, owner, initial }
  class State { name, onEnter[], onExit[], doing }
  class Transition { from, to, on, guard, effect[] }
  class Event { kind, name, payload }
  class Action { kind, args }
  StateMachine "1" *-- "*" State
  StateMachine "1" *-- "*" Transition
  Transition --> Event : on
  Transition --> Action : effect
  class Organisation { id, name }
  class Role { id, goals[], allowedActions[], actorKind }
  class ResourceClass { entityClass, usedBy[] }
  class Procedure { id, name, preconditions[], postconditions[] }
  class Step { id, role, action, pre[], post[], next[] }
  Organisation "1" *-- "*" Role
  Organisation "1" *-- "*" ResourceClass
  Organisation "1" *-- "*" Procedure
  Procedure "1" *-- "*" Step
  class AgentClass { extends, perception, goals[], behavior, languages[] }
  class Perception { radius, fov, filters[] }
  class Message { performative, sender, receiver, content }
  AgentClass --> Perception
  AgentClass --> Message
  class Expression { language, source, ast }
```

**Événements** (`Event.kind`) — la liste est **déjà celle du protocole** : `user.select`, `user.deselect`, `user.hover`, `user.point`, `user.param`,
`user.enter` / `user.leave` (zone), `signal` (message entre entités), `time` (minuterie), `property.changed`, `state.entered`.

**Actions élémentaires** (`Action.kind`) — ce que le serveur sait déjà faire, rendu déclaratif :
`setProperty`, `sendSignal`, `startMachine`, `playClip`, `setPresentation` (couleur, forme, halo), `spawn`, `despawn`, `move`, `notify` (toast / journal),
`grant` / `revoke` (rôle), `startStep` / `completeStep`, `opaque` (nom d'un script serveur **enregistré à l'avance**, jamais de code reçu du réseau) et — ajoutée en phase 2 — `refuse` (rejet motivé d'un événement).
**Exécutables depuis la phase 2** : `setProperty`, `notify`, `setPresentation`, `sendSignal`, `startMachine`, `opaque`, `refuse` ; les autres sont décrites par le M2 mais refusées dans une machine active (§ 13).

**Contraintes** (`Expression`) — voir § 3.4.

### 3.3 Équivalence avec UML / MASCARET

| XR-VEM | MASCARET / UML |
|---|---|
| `EntityClass` | classe stéréotypée `«entityClass»` |
| `Property.topological` | `«topological Property»` (`TopAxis=VerticalUp`) |
| `Relation.kind = composition` | association `«composition»` |
| `Relation.kind = physicallyLinked` | association spécialisée « physically linked to » |
| `StateMachine` (portée par la classe) | machine à états UML, explicitement rattachée à l'`entityClass` |
| `Action.kind = opaque` | « comportement opaque » |
| `Organisation`, `Role`, `ResourceClass` | collaboration / organisation, `RoleClass` |
| `Procedure` | diagramme d'activité avec *swimlanes* = rôles |
| `Step.action` | `CallAction` / `SendSignal` / `SendMessage` |
| `AgentClass` | classe héritant de la classe `Agent` du métamodèle *behave* |
| `Message.performative` | `Request` / `Inform` FIPA-ACL |
| `Expression` | VRX-OCL |
| fichier `.xrm.json` (M1) / `.xrs.json` (M0) | export XMI du modèle de domaine / fichier 3D référençant le modèle |

Un **profil UML** (stéréotypes ci-dessus) permettrait plus tard d'écrire M1 dans un modeleur (Papyrus, Modelio) et de convertir l'XMI exporté en `.xrm.json`.

### 3.4 Contraintes : un petit langage d'expressions, sûr par construction

Même politique que `validateGlsl` (« ne jamais exécuter du texte reçu ») : **grammaire minuscule, analysée en AST, évaluée par un interpréteur à budget borné**,
jamais `eval` ni `Function`.

```text
# invariant (M1)                         context Table inv:  self.legs->size() >= 3
# garde d'une transition                 [inside(self, zone('Salle'))]
# précondition d'une étape               not found(target) and role(actor) = 'Participant'
# spatial                                distance(a, b) < 1.5     near(a, b, 0.5)     between(a, b, c)     inside(a, box)
```

- Variables : `self`, `actor`, `event`, propriétés de l'entité, `world`.
- Fonctions **blanches** : `size`, `exists`, `forAll`, `distance`, `near`, `inside`, `between`, `above`, `leftOf`, `isState`, `role`, `count`.
- Limites : longueur, profondeur, nombre d'évaluations par événement — comme les limites de boucles du GLSL.
- Le même module sert **serveur et clients** (comme `shared.js`) : l'admin voit l'erreur de syntaxe en direct.
- *Réalisé en phase 2 (§ 13)* : le langage final diffère de cette esquisse — pas de `forAll` ni de `between` / `leftOf` (aucun consommateur ; pas de lambda), mais `abs`, `min`, `max`, `implies`, `->` et `[ ]` ; `role(actor)` renvoie le premier rôle, `role(actor, 'R')` teste un rôle. Liste exacte : [09](09-comportements-et-contraintes.md) § 1.3.

### 3.5 M1 puis M0 : un exemple complet

**M1 — `data/domains/recherche-de-cibles.xrm.json`** (modèle de domaine, écrit une fois par l'expert) :

```json
{
  "format": "xr-vem-domain", "version": 1, "id": "recherche-de-cibles", "name": "Recherche de cibles",
  "classes": [
    { "id": "Interactable", "abstract": true,
      "interaction": { "selectable": true, "blocksRay": true, "hoverable": true, "morph": true },
      "machine": "SelectionMachine" },
    { "id": "Cible", "extends": "Interactable",
      "properties": [
        { "name": "found",  "type": "bool", "default": false, "observable": true, "writableBy": ["Participant", "Admin"] },
        { "name": "level",  "type": "int",  "range": [0, 5], "default": 0, "writableBy": ["Participant", "Admin"] },
        { "name": "tag",    "type": "enum", "values": ["none", "target", "decoy", "neutral"], "default": "none" }
      ],
      "representation": { "kind": "primitive", "shape": "icosa", "material": { "type": "standard", "color": "#ffcc55" } },
      "constraints": [ "self.level >= 0 and self.level <= 5" ] },
    { "id": "Decor", "interaction": { "selectable": false, "blocksRay": true },
      "representation": { "kind": "model", "modelRef": "{{instance.model}}" } }
  ],
  "machines": [
    { "id": "SelectionMachine", "initial": "Libre",
      "states": [ { "name": "Libre" }, { "name": "Tenu", "onEnter": [ { "kind": "setPresentation", "halo": "{{holder.color}}" } ] } ],
      "transitions": [
        { "from": "Libre", "to": "Tenu",  "on": "user.select",   "effect": [ { "kind": "setProperty", "target": "self.holder", "value": "event.user" } ] },
        { "from": "Tenu",  "to": "Tenu",  "on": "user.select",   "guard": "world.selectionMode = 'takeover'",
          "effect": [ { "kind": "notify", "to": "self.holder", "text": "{{event.user.name}} vous a pris {{self.label}}" },
                      { "kind": "setProperty", "target": "self.holder", "value": "event.user" } ] },
        { "from": "Tenu",  "to": "Libre", "on": "user.deselect", "guard": "self.holder = event.user" },
        { "from": "Tenu",  "to": "Libre", "on": "user.leave",    "guard": "self.holder = event.user" }
      ] }
  ],
  "organisation": {
    "roles": [ { "id": "Participant", "actorKind": "human", "allowedActions": ["Chercher", "Evaluer"] },
               { "id": "Admin", "actorKind": "human" } ],
    "procedures": [ { "id": "TrouverLesCibles", "steps": [
      { "id": "Chercher", "role": "Participant", "action": "user.select", "on": "Cible",
        "post": ["self.holder = actor"] },
      { "id": "Evaluer",  "role": "Participant", "action": "setProperty:found", "on": "Cible",
        "pre": ["self.holder = actor"], "post": ["self.found"], "next": ["Chercher"] } ] } ] },
  "generators": [ { "id": "anneaux", "kind": "ring", "params": { "rings": [[8, 3.2, 1.0], [10, 6.0, 1.1], [6, 9.0, 1.3]] }, "produces": "Cible" } ]
}
```

**M0 — `data/scenes/essai-1.xrs.json`** (instanciation, référence le M1 comme le fichier 3D de MASCARET référence l'XMI) :

```json
{
  "format": "xr-vem-scene", "version": 1, "domain": "recherche-de-cibles",
  "settings": { "floorRadius": 18, "selectionMode": "takeover", "colorMix": "additive" },
  "generate": [ { "generator": "anneaux" } ],
  "instances": [
    { "id": "obj-30", "class": "Decor", "label": "VirtualCity", "p": [-1, 15, 2.75], "s": 24.49,
      "model": "m-8820c1ab", "overrides": { "interaction": { "blocksRay": false } } },
    { "id": "obj-31", "class": "Cible", "label": "Cible A", "p": [4.2, 1.2, -10.7], "values": { "tag": "target" } }
  ],
  "assignments": [ { "role": "Participant", "who": "any-player" }, { "role": "Admin", "who": "admin" } ]
}
```

L'état d'exécution (propriétaire, état courant de chaque machine, étape de procédure en cours) n'est **pas** dans ce fichier : c'est de l'M0 « vivant »,
sauvegardé à part comme `world.json` aujourd'hui.

### 3.6 Instanciable *et* adaptable : comment ?

| Besoin | Mécanisme |
|---|---|
| **Instancier** un domaine plusieurs fois | un M1, N scènes M0 ; paramètres d'instance (`values`, `overrides`) ; générateurs paramétrables |
| **Adapter** sans toucher au code | tout est donnée : classes, machines, procédures, contraintes, rôles, générateurs ; rechargement à chaud côté admin |
| **Étendre un domaine** | `extends` (héritage de classes), `imports` (un domaine en importe un autre), **profils** : un M1 peut déclarer de nouveaux stéréotypes et propriétés sans changer le M2 (analogue des profils UML) |
| **Spécialiser le comportement** | surcharge de `machine`, de `guard`, de procédure par classe fille ; `opaque` pour le cas rare, nommé et enregistré côté serveur |
| **Évoluer** | `version` + migrations : un M1 plus ancien est converti à l'ouverture (comme `legacyDecor()` dans `world.js` pour l'attribut `blocksRay`) |
| **Rester sûr** | validation par schéma **puis** validation sémantique serveur (références, cycles, bornes, budget des expressions) — la même rigueur que `sanitizeObject` |

---

## 4. Le processus : modéliser à partir de l'environnement existant

C'est la **rétro-modélisation** : on ne part pas d'une page blanche, on **extrait le modèle implicite** du code et des données, on le déclare, puis on
fait pointer l'application sur ce modèle. Sept étapes, chacune vérifiable.

```mermaid
flowchart TD
  A["1. Inventaire<br/>schéma, protocole, scènes, journaux"] --> B["2. Élévation vers M2<br/>concepts → métaclasses"]
  B --> C["3. Inférence du M1 brouillon<br/>classes, propriétés, machines, rôles"]
  C --> D["4. Génération du M0<br/>world.json → .xrs.json + classId"]
  D --> E["5. Boucle de vérification<br/>M1 + M0 ⇒ même monde ?"]
  E -->|écart| C
  E -->|identique| F["6. Bascule progressive<br/>le code lit le modèle"]
  F --> G["7. Ouverture<br/>édition du modèle, nouveaux comportements"]
```

### Étape 1 — Inventaire (déjà fait dans le § 2)
Sources : `shared.js` (schéma), `index.js` + README (protocole), `world.json` (instances), `recorder.js` (événements réels), `world.js` (règles).

### Étape 2 — Élévation vers le M2
Chaque morceau de code qui *décide* quelque chose devient un concept déclaratif : un `if` sur `selectionMode` → `Transition.guard` ; une constante
(`MAX_OBJECTS`, `LIMITS`) → `Property.range` / contrainte ; un message du protocole → `Event.kind`.

### Étape 3 — Inférence du M1 brouillon
Algorithme proposé, exécutable sur `world.json` :

1. **Classes par regroupement** : on regroupe les objets par signature `(kind, shape | modèle, category, selectable, blocksRay, morph, signature d'animation)`.
   Les 24 objets d'origine donnent par exemple 7 classes `Forme-box`, `Forme-sphere`…, chacune avec animation de rotation lente.
2. **Hiérarchie** : les attributs communs (`selectable`, `blocksRay`, `morph`) montent dans une classe abstraite `Interactable` ; les décors non sélectionnables dans `Decor`.
3. **Propriétés** : `exp.found / level / tag` → propriétés de `Cible` ; `s`, `p`, `r` restent des propriétés de placement (M0), pas de classe.
4. **Machines** : le comportement de sélection actuel est **extrait à la main** (c'est la seule vraie logique métier du `World`) — voir le diagramme ci-dessous.
5. **Rôles** : `player` → `Participant`, `admin` → `Admin`, droit « éditeur » → rôle `Editeur` (ressource : le pupitre).
6. **Procédure** : le protocole expérimental implicite (« trouver la cible, régler la confiance, l'étiqueter ») → procédure `TrouverLesCibles`.
7. **Générateurs** : `buildObjects()` → générateur `ring`.

```mermaid
stateDiagram-v2
  [*] --> Libre
  Libre --> Tenu: user.select
  Tenu --> Tenu: user.select [mode = takeover] / notifier l'ancien propriétaire
  Tenu --> Tenu: user.select [mode = exclusive] / refuser busy
  Tenu --> Libre: user.deselect [par le propriétaire]
  Tenu --> Libre: user.leave [le propriétaire part]
  Tenu --> Libre: property.changed selectable = false
```

C'est **exactement** la machine à états du tiroir de l'article (figure 5), appliquée à la sélection : le modèle actuel est déjà un VEHA qui s'ignore.

### Étape 4 — Génération du M0
Un script (`tools/derive-domain.mjs`, à écrire) lit `world.json` et produit : le M1 brouillon, un `.xrs.json` où chaque objet porte `class` et `values`.
Les objets sans classe reconnue reçoivent `class: "Legacy"` : **rien n'est perdu**.

### Étape 5 — Boucle de vérification (le garde-fou)
On **reconstruit** le monde à partir de M1 + M0 et on le compare, champ à champ, à l'ancien `world.json` (mêmes ids, positions, matériaux, `exp`).
Les suites `test/admin.test.mjs`, `test/qol.test.mjs`, `test/recording.test.mjs` rejouées sur le monde reconstruit servent de **test de non-régression comportemental**.

### Étape 6 — Bascule progressive
Le code lit le modèle derrière une option (`DOMAIN=recherche-de-cibles`). Sans option : comportement actuel inchangé. On migre un comportement à la fois (sélection d'abord).

### Étape 7 — Ouverture
L'admin édite classes, états, procédures ; on ajoute des domaines (laboratoire, tiroir de l'article…) **sans nouvelle ligne de JavaScript** dans le cas courant.

---

## 5. Architecture d'exécution

```mermaid
sequenceDiagram
  participant C as Client (three.js)
  participant S as Serveur index.js
  participant B as BehaviorEngine
  participant A as ActivityEngine
  participant W as World (M0)
  participant R as Recorder
  C->>S: select { id }
  S->>B: dispatch(user.select, entity, actor)
  B->>W: lit l'état + les propriétés
  B->>B: évalue la garde (Expression)
  B->>W: applique les effets (setProperty, setPresentation)
  B-->>S: changements (état, propriétés, notifications)
  S->>A: notify(event) — pré/post des étapes
  S->>R: record(event, state, step)
  S-->>C: estate / objUpdate / notify (diffusion)
```

- **Autorité serveur conservée** : les clients n'exécutent jamais une machine ; ils reçoivent l'état et le *présentent*.
- **Présentation pilotée par le modèle** : `SceneObjects.refresh()` lit `presentation` (halo, forme, échelle) envoyée avec l'état, au lieu de décider lui-même
  (c'est le chemin de `applyShape`, `colormix` aujourd'hui).
- **Un moteur, trois consommateurs** : joueurs humains, administrateurs, agents partagent le même canal d'événements.

---

## 6. Interfaces et fichiers à modifier

### 6.1 Nouveaux fichiers

| Fichier | Rôle |
|---|---|
| `public/js/metamodel.js` | **M2** : constantes, `defaultClass()`, `sanitizeClass()`, `sanitizeDomain()`, `sanitizeScene()` — *partagé serveur / navigateur*, dans l'esprit de `shared.js` |
| `public/js/expr.js` ✅ | langage de contraintes : analyseur, AST, évaluateur à budget, bibliothèque de prédicats spatiaux (§ 3.4) — phase 2, § 13 |
| `server/domain.js` | chargement et indexation des M1 : héritage résolu, références vérifiées, instanciation de classes → objets |
| `server/behavior.js` ✅ | **BehaviorEngine** : machines à états par entité, file d'événements, exécuteur d'actions — phase 2, § 13 |
| `server/activity.js` ✅ | **ActivityEngine** : procédures, étapes, rôles, pré/post-conditions, journal d'exécution — phase 3, § 14 |
| `server/agents.js` ✅ | **AgentRuntime** : agents côté serveur (§ 6.5) — phase 4, § 15 |
| `server/generators.js` ✅ | générateurs d'environnement (`ring`, `grid`, `scatter` ; `fromTemplate` non réalisé) — phase 5, § 16 |
| `server/actions.js` ✅ | registre des **comportements opaques** (liste blanche de fonctions nommées) — phase 2 |
| `data/domains/*.xrm.json`, `data/scenes/*.xrs.json` | M1 et M0 (non versionnés par défaut, comme `data/`) |
| `tools/derive-domain.mjs` | rétro-modélisation (§ 4, étapes 3–4) |
| `tools/xmi-to-xrm.mjs` + `xmi-lib.mjs` + `xml-safe.mjs` ✅ | import d'un XMI UML → `.xrm.json` (phase 1b, § 12) |
| `public/js/modeleditor.js` + panneau dans `admin.html` | éditeur de M1 dans l'interface d'administration |
| `test/metamodel.test.mjs` ✅, `expr.test.mjs` ✅, `behavior.test.mjs` ✅, `equivalence.test.mjs` ✅, `activity.test.mjs` ✅, `activity-e2e.test.mjs` ✅, `agents.test.mjs` ✅, `agents-e2e.test.mjs` ✅, `generators.test.mjs` ✅, `generators-e2e.test.mjs` ✅ | tests, avec la même méthode (serveur éphémère, joueurs simulés) |
| `docs/07-…` | guide de modélisation de domaine |

### 6.2 Fichiers existants à modifier

| Fichier | Modification | Pourquoi |
|---|---|---|
| `public/js/shared.js` | `defaultObject()` gagne `classId`, `state`, `values` ; `sanitizeObject()` valide **contre la classe** quand elle est fournie ; garde le comportement actuel sans classe (`Legacy`) | passage de « type universel » à « instance d'une classe » ; compatibilité ascendante |
| `server/world.js` | `World` reçoit un `Registry` de classes ; `addObject` instancie depuis une classe ; `select`/`deselect`/`setParam`/`setPointing` **délèguent** au `BehaviorEngine` ; `buildObjects()` devient le générateur `ring` ; `legacyDecor()` devient une migration de version | le `World` ne contient plus de règles métier |
| `server/index.js` | table de dispatch : chaque message du protocole → `dispatch(Event)` ; nouveaux messages (`estate`, `notify`, `step`, `agent`) ; démarrage des moteurs ; `slog`/`rec.record` alimentés depuis les moteurs | point d'entrée unique des événements |
| `server/admin.js` | `a:class*`, `a:machine*`, `a:procedure*`, `a:domain` (charger / valider / activer) ; HTTP `/api/admin/domain` (GET / POST / validate), `/api/admin/scene3` ; `a:set` valide contre la classe | l'admin édite le modèle |
| `server/store.js` | `loadDomain()`, `saveDomain()`, `listDomains()` ; écritures atomiques déjà en place | persistance M1 / M0 |
| `server/recorder.js`, `server/analysis.js` | nouveaux événements : `state`, `step.start` / `step.end` (avec `procedureId`, `role`, résultat des conditions), `signal`, `agent.msg` ; **analyse par procédure** (durée, réussite, détours) | HAVE : les procédures sont journalisées pour l'analyse, comme dans l'application Gaspar de l'article |
| `public/js/scene.js` | `apply(def)` lit `def.representation` et `def.presentation` ; `refresh()` applique la présentation serveur ; retrait de la logique de morph codée en dur | façade « 3D RIS services » |
| `public/js/controls.js` | interactions déclarées par `InteractionProfile` de la classe ; génère des événements neutres (le serveur décide) | |
| `public/js/tooltip.js` ◆ | panneau **généré** depuis `Property` (au lieu des trois champs `found` / `level` / `tag` fixes) : bool → bouton, int bornée → − / +, enum → liste cyclique ; respecte `writableBy` | une classe = une interface |
| `public/js/panel3d.js` ◆ | boutons « Ajouter » **générés** depuis les classes instanciables du domaine | |
| `public/js/main.js` | gestionnaires `estate`, `notify`, `step` ; affichage de l'étape courante (HUD) | |
| `public/js/hud.js`, `public/js/menu.js` ◆ | panneau « Tâche en cours » : étape, rôle, préconditions manquantes | HAVE côté utilisateur |
| `public/js/admin.js`, `public/admin.html` | onglet **Modèle** : arbre de classes, éditeur de propriétés / machines / procédures, validation en direct des expressions ; inspecteur d'objet affiche les propriétés **de sa classe** | |
| `public/js/convert.js` ◆, `public/js/sceneparams.js` ◆ | clé `class=` dans les noms de nœuds (`Chaise__class=Siege__found=1`) ; l'assistant « Scène 3D… » associe chaque nœud à une classe | **étape 2 du processus MASCARET** : le graphiste lie la géométrie au modèle |
| `public/js/monitor.js` | vue des procédures en cours (étape, acteurs, blocages) ; état des machines | |
| `public/js/net.js` | aucune modification de fond : le protocole reste JSON ; nouveaux types de messages seulement | |
| `README.md`, `docs/01-guide-architecture.md`, `docs/04-administration.md` | sections modèle / domaine / procédures | |

### 6.3 Interfaces (contrats) à définir

**a) Port de rendu (façade « 3D RIS services »)** — ce que le client doit savoir faire, indépendamment de three.js :

```ts
interface RenderPort {
  spawn(entity: EntityState): void;               // représentation + placement
  update(id: string, patch: Partial<EntityState>): void;
  setPresentation(id: string, p: { halo?: string[]; shape?: string; scale?: number; emphasis?: string }): void;
  playClip(id: string, clip: string, atServerTime: number): void;
  remove(id: string): void;
  raycast(origin: Vec3, dir: Vec3): Hit | null;   // objets, décor, joueurs, interface
}
```

**b) Moteur de comportements** (serveur) :

```ts
interface BehaviorEngine {
  load(domain: Domain): void;
  dispatch(event: { kind: string; entity?: string; actor?: ActorRef; payload?: any }): Result;
  stateOf(entityId: string): { machine: string; state: string };
  onChange(cb: (c: Change) => void): void;      // → broadcast, enregistreur
}
type Result = { ok: true; changes: Change[] } | { ok: false; reason: string; owner?: string };   // même forme que World.select aujourd'hui
```

**c) Moteur d'activités** :

```ts
interface ActivityEngine {
  start(procedureId: string, assignments: Record<RoleId, ActorRef[]>): ProcedureRun;
  feasible(step: StepId, actor: ActorRef): { ok: boolean; missing: string[] };   // préconditions : lisible par humains et agents
  notify(event: Event): void;                                                    // fait avancer les étapes dont la postcondition devient vraie
}
```

**d) Évaluateur de contraintes** : `evaluate(expr, ctx, {maxSteps}) → { ok, value | error }`, **pur**, sans effet de bord (comme VRX-OCL : « l'évaluation informe sur l'état du système mais n'a pas d'effet »).

**e) Protocole WebSocket (additions)** — tout le reste est inchangé :

| Sens | Message | Contenu |
|---|---|---|
| serveur → clients | `estate` | `{ id, machine, state, presentation }` |
| serveur → client | `notify` | `{ level, text, entity? }` (remplace les `log` ad hoc de prise de contrôle) |
| serveur → clients | `step` | `{ run, step, role, status, missing? }` |
| client → serveur | `act` | `{ id, action, args }` (action déclarée par la classe, validée par le serveur) |
| agent ↔ serveur | `agent` | `{ performative: 'request' \| 'inform', to, content }` |
| admin | `a:domain`, `a:class`, `a:machine`, `a:procedure`, `a:instantiate` | édition et instanciation |

### 6.4 Générer des *environnements*

Trois leviers, du plus simple au plus ambitieux :

1. **Instanciation** : `scene.generate[]` appelle un `Generator` (anneaux, grille, semis) avec ses paramètres ; les **contraintes** du domaine filtrent les placements
   (`inside(self, zone)`, `distance(self, other) > 0.5`). C'est l'actuel `buildObjects()` rendu configurable.
2. **Import 3D guidé par le modèle** : l'assistant « Scène 3D… » (déjà en place) mappe nœuds FBX/GLB → classes, lit les valeurs dans les noms ou propriétés personnalisées.
3. **Génération assistée** *(optionnel)* : décrire un environnement en langage naturel, faire produire un `.xrm.json` / `.xrs.json` par un modèle de langage, puis **le soumettre à la même
   validation** (schéma + sémantique + budget d'expressions). Le fait que le M1 soit des données validées, et non du code, est ce qui rend cela raisonnable.

### 6.5 Générer des *comportements*

| Comportement | Comment |
|---|---|
| **Réactif d'un objet** | machine à états de la classe (§ 3.5) : *aucun code* ; ex. tiroir `Closed ↔ Open` sur `user.select` |
| **Règle de présentation** | `onEnter` d'un état → `setPresentation` ; remplace le morph / halo / mélange de couleurs codés en dur |
| **Scénario collaboratif** | procédure à rôles et conditions ; avancement automatique quand les postconditions deviennent vraies |
| **Protocole expérimental** | procédure + propriétés observables → le journal contient directement les *résultats* (« cible trouvée par X en Y s ») |
| **Agent** | `AgentClass` hérite d'`EntityClass` ; **réalisé comme un joueur virtuel côté serveur** : il passe par les mêmes `dispatch(...)` que les humains (pas de chemin spécial), perçoit via requêtes sur le monde (rayon, champ de vue), choisit parmi ses étapes faisables, se déplace par `teleport` / marche et est représenté par `avatars.js` (les poses sont émises par le serveur). Communication `request` / `inform` sur le même WebSocket |
| **Comportement opaque** | uniquement par **nom** dans `server/actions.js` ; jamais de code venant d'un client ou d'un fichier |

---

## 7. Ce qu'il faudrait lire dans l'article de 2004

Pour affiner le M2 sans inventer, il faudrait y vérifier (j'indique ce que je cherche, pas ce qu'il contient) :

- la **définition originelle d'activité, d'organisation et de rôle** dans le contexte pédagogique (le § 3.4 de l'article de 2012 n'en donne qu'un résumé) ;
- l'architecture du **système de tutorat** (MATS / Pegase) : ce qu'un agent pédagogique observe et décide — utile si l'application évolue vers le suivi d'apprentissage ;
- comment la **faisabilité** d'une action était évaluée à l'exécution (pour calibrer `feasible()`).

Si vous me fournissez l'article de 2004, je mettrai à jour les paquetages `activity` et `agent` en conséquence.

---

## 8. Plan de mise en œuvre (progressif, chaque phase livrable)

| Phase | Contenu | Résultat visible | Effort |
|---|---|---|---|
*(Plan **ajusté d'après les décisions du § 9** : agents conçus dès la phase 1, import XMI inclus, édition du M1 par fichiers d'abord.)*

| Phase | Contenu | Résultat visible | Effort |
|---|---|---|---|
| **0** ✅ | `metamodel.js`, `tools/derive-domain.mjs`, M1 brouillon du monde actuel, boucle de vérification | le monde actuel **décrit** par un modèle ; zéro changement de comportement | M |
| **1** ✅ | classes + héritage, instanciation, `classId` dans les objets, inspecteur / tooltip générés depuis les propriétés ; **`AgentClass` et `ActorRef` (humain \| agent) dans le M2 et dans les interfaces dès maintenant** | « une classe = une interface » ; import 3D lié aux classes ; le modèle ne suppose jamais « acteur = humain » | M |
| **1b** ✅ | **profil UML (stéréotypes) + `tools/xmi-to-xrm.mjs`** : import d'un XMI Papyrus / Modelio / MASCARET → `.xrm.json`, avec rapport de ce qui n'a pas pu être converti | un M1 écrit dans un modeleur UML devient un domaine chargeable | M |
| **2** ✅ | `expr.js` (contraintes) + `behavior.js` (machines) ; migration de la sélection | comportements éditables sans code ; la prise de contrôle devient un modèle | L |
| **3** ✅ | `activity.js` : rôles, procédures, pré/post, HUD « tâche en cours », **journal et analyse par procédure** (priorité : expérimentation) | protocoles expérimentaux déclaratifs et mesurés (qui a trouvé quoi, en combien de temps, avec quels détours) | L |
| **4** ✅ | `agents.js` : agents serveur, perception, communication (le socle d'interface existe depuis la phase 1) | participants virtuels guidés par le modèle, mêmes événements que les humains | L |
| **5** ✅ | `generators.js` ; éditeur graphique de modèle dans l'admin (**reporté** : le M1 est édité par fichiers et validé par schéma) | environnements générés, déterministes (graine), prévisualisés et appliqués depuis l'administration ; édition confortable plus tard | M |
| **6** *(optionnel)* | génération assistée, multi-domaines | | M |

**Risques et garde-fous.** (1) *Sur-modélisation* : on commence par ce qui existe déjà (phase 0 ne change rien). (2) *Performance* : les machines
s'évaluent sur événement, pas à chaque image ; budget d'expressions borné. (3) *Sécurité* : aucune exécution de texte reçu ; actions opaques nommées ;
administration toujours limitée à la machine locale. (4) *Compatibilité* : `Legacy` + migrations de version, jeux de tests existants rejoués à chaque phase.

## 9. Décisions prises (réponses aux questions ouvertes)

| # | Question | Décision | Conséquences sur la conception |
|---|---|---|---|
| 1 | Notation | **JSON + import XMI** | le M2 reste en JSON ; on définit en plus un **profil UML** (table du § 3.3 promue en spécification) et un convertisseur `tools/xmi-to-xrm.mjs` (phase 1b) qui lit l'XMI exporté par un modeleur UML et produit un `.xrm.json` + un **rapport de conversion** (éléments non reconnus, stéréotypes manquants). Le convertisseur est **tolérant** (ignore ce qu'il ne comprend pas) et **sûr** (aucun XML externe, pas d'entités DTD, taille bornée, comme pour l'import `.glb`) |
| 2 | Agents | **tout de suite** | `AgentClass` et `ActorRef = { kind: 'human' \| 'agent', id }` figurent dans le M2 et dans **toutes** les interfaces dès la phase 1 : `BehaviorEngine.dispatch`, `ActivityEngine.feasible`, `writableBy`, `assignments` ne supposent jamais un acteur humain. Le moteur d'agents lui-même (perception, buts, messages) arrive en phase 4, mais n'impose plus de refonte |
| 3 | Qui édite le M1 | **développeur** | priorité à la validation par schéma, aux messages d'erreur précis (chemin JSON + cause) et à `tools/derive-domain.mjs` ; l'éditeur graphique de l'admin est reporté en phase 5 |
| 4 | Portée | **expérimentation** | priorité à `activity` + journal : chaque exécution de procédure produit des enregistrements exploitables (`step.start` / `step.end`, résultat des conditions, acteur, durée), et l'analyse (`analysis.js`) calcule par procédure : réussite, durée, détours, ordre des étapes. Le module tuteur (MATS/Pegase) est **hors périmètre** |
| 5 | Persistance de l'exécution | **repartir de l'état initial** | M1 + M0 suffisent à recréer le monde : aucun sérialiseur d'états de machines ni de procédures. Les **résultats** vivent uniquement dans les enregistrements (`data/recordings/`). Simplifie les tests (essais reproductibles) ; `world.json` ne porte plus que la scène, pas l'état *(lot 1 : `DOMAIN_RESET` et le changement de domaine à chaud rendent cette option explicite ; voir § 18.3)* |

### 9.1 Points qui découlent de ces décisions

- **Reproductibilité des essais** : démarrage depuis l'état initial + horloge serveur déjà synchronisée (`animation.js`) + générateurs **déterministes** (graine dans la scène M0 : `generate[].seed`).
  Deux essais sur le même M0 produisent donc le même monde.
- **Agents et expérimentation** : un agent est enregistré comme un participant (`ActorRef.kind = 'agent'`), distinguable dans l'analyse — utile pour comparer humains et agents sur la même procédure.
- **Import XMI** : le convertisseur étant la seule porte d'entrée de fichiers XML, il fait l'objet d'un test dédié (`test/xmi.test.mjs`) avec des XMI hostiles (entités externes, profondeur excessive, fichier énorme).
- **À reporter à une autre décision** : le format précis du **profil UML** dépend du modeleur retenu (Papyrus, Modelio ou le modeleur MASCARET d'origine). *Phase 1b : le profil est spécifié dans [08](08-profil-uml-et-import-xmi.md) de façon indépendante du modeleur et le convertisseur est tolérant ; il reste à l'ajuster sur de vrais exports quand le modeleur sera choisi (§ 12).*

---

## 10. Phase 0 : ce qui a été réalisé, et les écarts avec ce document

**Livré** : `public/js/metamodel.js` (M2 + validation + héritage + instanciation), `tools/derive-lib.mjs` et `tools/derive-domain.mjs` (rétro-modélisation et vérification),
`domains/monde-initial.xrm.json` / `.xrs.json` (exemple versionné), `test/metamodel.test.mjs` (78 vérifications), scripts `npm run derive`, `derive:example`, `test:metamodel`.
**Aucun fichier du serveur ni du client n'est modifié** : comportement strictement identique.

| Prévu dans ce document | Réalisé | Pourquoi |
|---|---|---|
| fichiers `data/domains/*.xrm.json` et `data/scenes/*.xrs.json` | M1 et M0 **côte à côte** dans un même dossier (`--out`, défaut `data/derived/`) ; exemple versionné dans `domains/` | un modèle et sa scène voyagent ensemble ; `data/` n'est pas versionné |
| `server/domain.js` | `public/js/metamodel.js` (validation, héritage, instanciation) | module pur, partagé serveur / navigateur / outils, comme `shared.js` ; `server/domain.js` viendra en phase 1 avec le chargement |
| rejeu des suites de tests sur le monde reconstruit (§ 4, étape 5) | **comparaison exacte** du monde reconstruit à l'original (champ à champ, ordre compris), après normalisation par `World.loadJSON` | plus stricte : un monde identique fait nécessairement passer les mêmes suites |
| `server/generators.js` | générateur « anneaux » **déclaré** (paramètres) et non exécuté | exécution = phase 5 ; les instances sont listées dans la scène |
| langage d'expressions (`expr.js`) | expressions = textes bornés, validés seulement quant à la longueur et aux caractères de contrôle | évaluateur = phase 2 ; `<` et `>` sont permis dans les expressions, interdits dans les textes affichables |
| `Property.writableBy` appliqué | déclaré et vérifié (rôles existants), **non appliqué** : `World.setParam` garde sa règle | phase 1 — **fait en phase 1** (§ 11) |

**Ce que la vérification a déjà attrapé** : au premier essai l'outil écrivait les instances regroupées par classe et non dans l'ordre d'origine ; la comparaison a
signalé `objects[1].id : obj-1 ≠ obj-7`. C'est exactement le rôle du garde-fou prévu à l'étape 5.

**Mesures** : 24 objets d'origine → 7 classes concrètes + 2 mères, 17 instances avec surcharges, round-trip exact. Sur le `data/world.json` du développeur
(35 objets dont 4 modèles et des décors) : 19 classes concrètes + 3 mères, round-trip exact.

---

## 11. Phase 1 : ce qui a été réalisé, et les écarts avec ce document

**Le serveur lit le modèle.** `DOMAIN=<fichier .xrm.json>` charge le domaine (M1) et sa scène (M0, le `.xrs.json` du même nom, ou `DOMAIN_SCENE=`). **Sans l'option, rien ne change** :
les objets sont de classe implicite *Legacy*, `world.json` n'a aucun champ de plus, et les suites existantes passent sans modification de leurs attentes.

### Livré

| Élément | Où | Contenu |
|---|---|---|
| Chargement | `server/domain.js` (**nouveau**) | `loadDomainFiles`, validation (`validateDomain` / `validateScene`), classes résolues (héritage), `pickClass`, `newObjectBase`, `mayWrite`, `describe()` (vue client). Erreur de modèle → `DomainError` (fichier, chemin JSON, cause) : le serveur s'arrête **avant** d'écouter (code 1) |
| `classId`, `values` | `shared.js`, `world.js` | `classId` absent = Legacy ; `values` = valeurs des propriétés sans champ historique. Aucun des deux n'est écrit quand il est inutile : le JSON d'un monde sans domaine est **octet pour octet** celui d'avant |
| Valeurs validées | `world.js` (`setParam`, `updateObject`, `checkPatch`, `reconcile`) | une propriété doit exister dans la classe, être modifiable par l'acteur et valide (type, intervalle, énuméré) : **refus** (`invalid`, `forbidden`, `unknown-property`), jamais de correction silencieuse. Au **chargement** d'un fichier, une valeur invalide est ramenée dans la classe (bornée, sinon défaut) et une classe inconnue devient *Legacy* (remarque dans le journal) |
| `writableBy` appliqué | `world.js`, `metamodel.js` | rôles : `player` → **Participant** (+ **Editeur** si l'administrateur a donné le droit du pupitre), `admin` → **Admin**, `monitor` → **Moniteur**. Liste vide = personne |
| Acteurs | `metamodel.js`, `world.js` | `ActorRef = { kind: 'human' \| 'agent', id }` + `roles` dans `setParam`, `updateObject`, `Domain.mayWrite`. Un rôle `actorKind: 'human'` n'est jamais tenu par un agent (testé). Le moteur d'agents reste la phase 4 |
| Interfaces générées | `tooltip.js`, `panel3d.js`, `admin.js` | info-bulle : bool → bouton, entier / décimal borné → − / +, énuméré → liste cyclique, texte / couleur / référence affichés ; pupitre : un bouton par classe instanciable (pages de 9) ; inspecteur : propriétés de la classe de l'objet, sélecteur de classe, rôle `Admin` respecté (lecture seule sinon) ; en-tête : sélecteur de classe à l'ajout |
| Import 3D | `sceneparams.js`, `convert.js`, `admin.js` | `class=` dans le nom du nœud ; clés inconnues gardées (`extra`) puis rattachées aux propriétés de la classe (`parseValueFor`) ; la fenêtre « Scène 3D… » a une colonne *Classe* et reprend l'interaction de la classe |
| Protocole | `index.js`, `admin.js` | `welcome` et `admin:init` : `domain` (classes : propriétés et interaction, **jamais la représentation**, qui peut porter du GLSL) ; `welcome.roles`, `perm.roles` ; `addObject { classId }` ; `a:add { classId }` ; `a:set { classId }` (changer de classe) ; `deny` : `forbidden`, `unknown-class`, `abstract-class` ; `setParam` : clé jusqu'à 40 caractères, valeur de tout type simple |
| M2 | `metamodel.js` | `Property.label`, `valueLabels`, `display: 'stars'` (libellés et présentation des interfaces générées) ; `legacyClass()` ; `getPropValue` / `setPropValue` ; `coerceValue` ; `rolesForSession`, `effectiveRoles`, `canWriteProp` |
| Tests | `test/metamodel.test.mjs` (141, dont 63 nouvelles), `test/domain.test.mjs` (**nouveau**, 56) | voir `npm test` |

### Décisions prises en cours de route (à valider)

1. **Où vivent les valeurs sans champ historique.** Seules `found`, `level`, `tag` avaient un champ (`exp`). Les autres propriétés d'une classe vivent dans `values: { nom: valeur }` de l'objet ; `legacyPath` reste le pont. Deux rangements, une seule lecture (`getPropValue`).
2. **`writableBy` remplace la règle « seules found / level / tag », pas la règle « propriétaire »** : `setParam` exige toujours que le joueur **tienne** l'objet. C'est la garde de la machine de sélection (`self.holder = actor`) ; elle sera déclarative en phase 2. Les deux conditions s'appliquent donc : propriétaire **et** rôle autorisé.
3. **Strict pour les classes du domaine, indulgent pour Legacy.** Une valeur hors intervalle est refusée pour une classe du domaine (exigence) ; la classe *Legacy* garde le comportement d'avant (confiance 99 → 5, énuméré inconnu ignoré) parce que « sans option, strictement identique » et que `test/qol.test.mjs` l'exige (`lenient: true` dans `legacyClass()`).
4. **`world.json` avec un domaine.** S'il existe, il est relu (la scène éditée survit au redémarrage, comme avant) ; sinon le monde est la scène M0. Il porte `domain: <id>` ; un fichier écrit pour un autre domaine, ou sans domaine, est lu avec des objets *Legacy* pour ceux dont la classe est inconnue (avertissement au démarrage). **Pour repartir de l'état initial du domaine : supprimer `world.json`.** C'est un écart avec la décision n° 5 du § 9 (« on repart de l'état initial ») : celle-ci vise l'état d'**exécution** (machines, procédures — qui n'existent pas encore), pas la scène éditée ; à reprendre en phase 2 si l'on veut des essais reproductibles par défaut (option `DOMAIN_RESET` ?).
5. **Classe immuable ? Non.** L'administrateur peut changer la classe d'un objet (`a:set { classId }`) : les valeurs sont ramenées dans la nouvelle classe, la représentation de l'objet est gardée. Un objet *Legacy* peut ainsi être rattaché à une classe.
6. **Création = indulgence, modification = rigueur.** `addObject` complète une demande avec les valeurs de la classe et écarte ce qui ne lui convient pas (une copie, un import contiennent toujours tout) ; `setParam` et `a:set` refusent.
7. **Le pupitre n'ajoute que des classes concrètes et sélectionnables** (les décors, comme avant, se gèrent depuis l'administration).

### Ce qui n'est PAS fait (et pourquoi)

- `Role.allowedActions` (`addObject`, `setParam`…) n'est pas appliqué : le droit du pupitre reste `World.isEditor` (phase 3, avec les procédures). *(Appliqué depuis le lot 2 : § 20 et [16](16-droits-par-role.md).)*
- Les contraintes de classe (`constraints`) et les gardes restent des textes non évalués (phase 2). Les machines, procédures, agents et générateurs sont validés, pas exécutés.
- Pas d'édition de modèle dans l'administration (le M1 s'écrit à la main, § 9 n° 3) ; pas de rechargement à chaud : il faut redémarrer le serveur.
- Les propriétés `string` / `color` / `ref` s'affichent dans l'info-bulle sans pouvoir y être modifiées (pas de clavier en VR) ; elles se modifient dans l'inspecteur.
- Un monde déjà dérivé (`tools/derive-lib.mjs`) ne gère que les trois propriétés historiques : `values` n'est pas rétro-modélisé.
- Vérification dans un casque : **non faite** (navigateur de bureau seulement : info-bulle, pupitre et inspecteur, clics à la souris).
- Import XMI : fait en phase 1b (§ 12).

---

## 12. Phase 1b : ce qui a été réalisé, et les écarts avec ce document

**Un modèle UML devient un domaine.** `npm run xmi -- modele.xmi --out dossier --name id` lit un XMI UML 2.x et écrit `id.xrm.json` (M1), `id.xrs.json` (M0 : vide, ou une instance par classe
avec `--demo-scene`), `id.conversion.json` / `.txt` (rapport). La sortie passe `npm run derive -- --verify` et se charge par `DOMAIN=…` (vérifié avec un serveur éphémère).
**Aucun fichier du serveur ni du client n'est modifié** : le comportement de l'application est inchangé, avec ou sans `DOMAIN`.
Spécification complète (stéréotypes, étiquettes, ce qui est converti ou non, sécurité, exemple) : **[08 — profil UML et import XMI](08-profil-uml-et-import-xmi.md)**.

### Livré

| Élément | Où | Contenu |
|---|---|---|
| Analyseur XML borné | `tools/xml-safe.mjs` (**nouveau**, sans dépendance) | pas de DTD, pas d'entité (5 prédéfinies + références numériques), analyse itérative, bornes de taille / profondeur / nombre / longueurs, encodages contrôlés, erreurs avec ligne et colonne, `Map` au lieu d'objets (noms piégés) |
| Convertisseur | `tools/xmi-lib.mjs` (**nouveau**) | `convertXmi` (XMI → M1 + M0 + rapport), `domainToXmi` (exporteur minimal), `formatReport`, `sanitizeId` |
| Ligne de commande | `tools/xmi-to-xrm.mjs`, `npm run xmi` | import, `--export`, `--demo-scene`, `--writable-by`, `--no-standard-roles`, `--max-size`, `--dry`, `--json` ; codes de sortie 0 / 1 / 2 |
| Profil UML | [docs/08](08-profil-uml-et-import-xmi.md) | la table du § 3.3 promue en spécification : `«entityClass»`, `«xrProperty»`, `«topologicalProperty»`, `«composition»`, `«physicallyLinked»`, `«xrMachine»`, `«roleClass»`, `«agentClass»`, `«xrDomain»` et leurs valeurs étiquetées |
| Fixtures | `test/fixtures/xmi/` | deux XMI **écrits à la main** (style Papyrus, style Modelio) + deux hostiles (XXE, « billion laughs ») |
| Tests | `test/xmi.test.mjs` (**244**), `npm run test:xmi`, chaîné dans `npm test` | analyseur, hostiles, conversion, cas limites, 500 mutations, CLI, round-trip, serveur éphémère |

### Décisions prises en cours de route (à valider)

1. **Un analyseur XML maison plutôt qu'une dépendance** (consigne : pas de dépendance sans nécessité). ~300 lignes ; le prix est qu'il ne gère pas tout XML (pas de DTD, pas d'entités personnalisées, pas de XML 1.0 exotique) — un XMI de modeleur n'en a pas besoin.
2. **Les signaux UML deviennent `on: "signal"` + une garde textuelle** `event.name = 'NomDuSignal'` : le métamodèle n'a pas de champ « nom de signal » dans une transition et la phase ne devait pas le modifier. Convention à confirmer avec l'évaluateur (phase 2).
3. **Les actions s'écrivent dans le corps des `OpaqueBehavior`** (`setProperty target="self.etat" value="Ouvert"`, une par ligne) ; un comportement nommé au corps non reconnu devient une action `opaque` (le « comportement opaque » de MASCARET).
4. **Rôles standard ajoutés par défaut** (`Participant`, `Editeur`, `Admin`, `Moniteur` s'ils manquent) et **droits par défaut `Participant, Admin`** pour une propriété sans étiquette `writableBy` : ce sont les rôles que tiennent les sessions du serveur ; sans eux un modèle UML « brut » donnerait des propriétés que personne ne peut écrire. Désactivable (`--no-standard-roles`, `--writable-by`).
5. **Tolérance bornée par la validité** : le domaine produit passe toujours `validateDomain`. Une garde ou une contrainte trop longue est **ignorée, jamais tronquée** (un texte coupé serait faux) ; en dernier recours une valeur invalide est retirée et inscrite dans `repairs`.
6. **L'agent n'est pas aussi une classe** : `«agentClass»` produit une entrée de `agents[]` (`extends` = sa classe parente d'entité), pas de `classes[]`.
7. **Une scène est produite** (vide, ou de démonstration) parce que `DOMAIN=` et `--verify` en demandent une ; les `InstanceSpecification` UML ne sont pas converties en instances.
8. **`«roleClass»` s'applique à `Class` ou `Interface`** (les modeleurs modélisent un rôle comme une interface).

### Ce qui n'est PAS fait (et pourquoi)

- **Aucun XMI réel** (Papyrus, Modelio, MASCARET) n'a été lu : les deux fixtures sont écrites d'après la structure connue d'UML 2.x / XMI 2.x et d'EMF UML2, **pas** copiées d'un export. Le convertisseur est tolérant sur les variantes prévisibles (préfixes d'espaces de noms, `href` ou `idref`, `ownedBehavior` ou `context`…), mais **le premier vrai export demandera probablement des ajustements**. Le modeleur n'étant pas choisi, le profil n'a pas été construit dans un outil.
- Hors périmètre, non convertis et signalés : procédures (`Activity`, phase 3), générateurs (phase 5), instances (`InstanceSpecification`), régions multiples et états composites, héritage multiple, `doActivity`.
- Les gardes, contraintes, buts restent des **textes non évalués** (phase 2). Aucun comportement du serveur n'a changé.
- L'exporteur est **minimal** (pas de diagramme) et n'exporte ni procédures ni générateurs ; une cardinalité `*` seule revient en `0..*`.
- Pas de limite de **temps** d'analyse : le coût est linéaire (mesuré : 100 000 éléments en moins de 3 s) mais pas plafonné en secondes.
- Non vérifié : la lecture d'un fichier modifié pendant l'import ; les très gros modèles réels (le plafond est 200 classes, comme pour tout domaine).

---

## 13. Phase 2 : ce qui a été réalisé, et les écarts avec ce document

**La prise de contrôle des objets est un modèle.** Avec `DOMAIN=domains/monde-initial.xrm.json`, la machine `SelectionMachine` (maintenant `status: "active"`) décide à la place de `World.select` / `deselect` /
`removeUser`, et `index.js` traduit son résultat vers les **mêmes messages** (`sel` avec `prev`, `deny` avec `reason` / `owner`) : le client est inchangé. **Sans `DOMAIN`, ou avec une machine seulement `declared` : comportement
strictement identique** (vérifié par `test/equivalence.test.mjs`). Spécification complète : **[09 — comportements et contraintes](09-comportements-et-contraintes.md)**.

### Livré

| Élément | Où | Contenu |
|---|---|---|
| Langage d'expressions | `public/js/expr.js` (**nouveau**, pur, sans import) | analyseur → arbre → évaluateur à budget ; racines `self actor event world holder` et 12 fonctions en liste blanche (`size exists count isState role distance near above inside abs min max`) ; accès au prototype refusés ; erreurs avec position ; modèles de texte `{{…}}` ; arguments d'actions |
| Validation | `public/js/metamodel.js` | `validateDomain` **analyse** gardes, contraintes, pré / post, buts et arguments d'actions (erreur = chemin JSON + position) ; **avertissements** pour les références inconnues ; actions non exécutables **refusées** dans une machine active ; `IMPLEMENTED_ACTIONS`, `ARG_MODES`, `REQUEST_EVENTS` |
| Moteur | `server/behavior.js` (**nouveau**) | `BehaviorEngine` : une instance de machine par entité, événements `user.select` / `user.deselect` / `user.leave` / `user.param` / `property.changed` / `state.entered` / `signal` / `time`, file FIFO, actions déclaratives et opaques, cascades **bornées**, dispatch **tout ou rien** |
| Actions opaques | `server/actions.js` (**nouveau**) | registre nommé (`noop`, `increment`, `toggle`) ; une action retourne des *demandes* validées par le moteur |
| Serveur | `server/index.js`, `server/world.js` | délégation de `select` / `deselect` / départ / `selectable = false` ; messages `estate`, `notify`, `welcome.states` ; enregistrement `state` / `prop` ; minuterie `time` seulement si une machine en a besoin ; crochet `World.hooks.objectChanged` |
| Modèle d'exemple | `tools/derive-lib.mjs` → `domains/monde-initial.xrm.json` | `SelectionMachine` active, 9 transitions (les refus sont des transitions `refuse`) |
| Client | `public/js/main.js` | prise en compte **facultative** de `estate` / `notify` / `welcome.states` (journal, état mémorisé) ; rien n'en dépend |
| Tests | `expr.test.mjs` (170), `behavior.test.mjs` (101), `equivalence.test.mjs` (25) | voir `npm test` (10 suites) |

### Décisions prises en cours de route (à valider)

1. **`refuse` : une action de plus au M2.** Le protocole historique renvoie des raisons (`busy` + propriétaire, `not-owner`, `already-selected`, `not-selected`) ; la machine du § 3.5 n'avait que `notify`. Une transition dont l'effet est `refuse` rejette l'événement et annule tout. Contrainte validée : seule action de la transition, qui reste dans son état.
2. **`not-selectable` et `unknown-object` ne sont pas dans la machine** : le premier vient du *profil d'interaction* de l'entité (`selectable`, § 3.1), le second de l'absence de l'entité. La machine ne parle que de propriété et d'état.
3. **`holder` est `o.sel`.** Le propriétaire reste stocké comme avant (le client, `setParam`, le monitoring et l'enregistrement le lisent) ; `self.holder` en est une vue (un acteur, ou `null`). Un acteur est donc stocké par son **identifiant** : les identifiants d'humains et d'agents doivent être distincts.
4. **`value` d'un `setProperty` : littéral par défaut.** `"EnSortie"`, `"#ff0000"` sont des littéraux ; une expression s'écrit `"{{…}}"` ou commence par une racine suivie de `.` (`event.user`). C'est la règle qui laisse l'import XMI (`value="EnSortie"`) valide et qui évite d'exiger des guillemets doubles dans le JSON (§ 1.7 de [09](09-comportements-et-contraintes.md)).
5. **Équivalence = messages du protocole existant.** Les messages `estate` / `notify` / `welcome.states` et les événements d'enregistrement `state` / `prop` sont **ajoutés** (et filtrés par le test) ; tout le reste est identique, à l'ordre des clés JSON près (l'objet d'une classe est construit dans un autre ordre que celui d'avant : sans signification).
6. **L'état initial n'exécute pas `onEnter`**, et une transition vers le même état sort et rentre (sémantique externe d'UML) — ce qui permet à `Tenu → Tenu` de recalculer le halo quand le propriétaire change.
7. **Un événement « requête » sans transition applicable est refusé** (`not-allowed`) ; un événement « notification » (`signal`, `time`, `property.changed`…) sans transition est ignoré.
8. **Garde en erreur = garde fausse** (avec un diagnostic), alors qu'une **action** en erreur **annule le dispatch** : une erreur de lecture ne doit pas empêcher d'autres transitions, une erreur d'écriture ne doit pas laisser un état à moitié modifié.
9. **`not a = b` signifie `not (a = b)`** et le chaînage de comparaisons est interdit : choix de lisibilité (écart avec OCL, où `not` est plus serré).
10. **`->` et `<>`** (OCL) sont acceptés parce que les XMI de modeleurs les produisent (fixtures de la phase 1b) ; `==`, `&&`, `||`, `!` sont refusés avec un conseil.
11. **Les propriétés d'une classe ne peuvent pas masquer les champs prédéfinis** (`state`, `id`, `holder`…) : avertissement, et le champ prédéfini l'emporte.
12. **Tests de la phase 1b modifiés** (deux, dans `test/xmi.test.mjs`) : le domaine « riche » utilisait une contrainte `self.x < 2.5 & self.x > -1.5` (esperluette, pas du langage) et une garde sur `self.m` / `event.x` (références inconnues) ; il décrit maintenant `self.x < 2.5 and self.texte != 'a & b'` (l'esperluette reste testée, dans un texte) et des références valides ; le nombre de transitions de `monde-initial` passe de 6 à 9.

### Ce qui n'est PAS fait (et pourquoi)

- **Actions 3D** (`playClip`, `spawn`, `despawn`, `move`), rôles (`grant`, `revoke`) et étapes (`startStep`, `completeStep`) : décrites par le M2, **refusées** dans une machine active (les étapes arrivent avec la phase 3 ; pour les autres, aucun besoin identifié à ce jour).
- **Procédures, rôles exécutés, `ActivityEngine`** : phase 3. Les préconditions / postconditions de procédure sont **analysées** (syntaxe, références) mais pas évaluées.
- **Contraintes de classe** (`constraints`) : analysées, **pas évaluées** (aucun consommateur en phase 2 : elles serviront à l'éditeur, au moteur d'activités et aux générateurs).
- **Buts d'agents** : analysés ; le moteur d'agents est la phase 4.
- **Règle du propriétaire de `setParam`** : toujours dans `World.setParam` (elle lit `o.sel`, donc cohérente). Elle deviendra une garde avec la phase 3.
- **Survol et pointage** (`user.hover`, `user.point`) : pas dans le moteur.
- **Persistance de l'état des machines** : aucune (décision n° 5 du § 9). Rechargement à chaud du modèle : toujours non.
- **Édition de machines dans l'administration** : non (le M1 s'écrit par fichiers).
- **Casque (VR)** : non vérifié. Navigateur de bureau : le client charge `expr.js` et se connecte à un serveur `DOMAIN=` sans erreur de console ; la prise de contrôle n'a pas été jouée à la main dans l'interface (couverte par l'équivalence de protocole).
- **Mesure de charge** : `select` / `deselect` ≈ 0,01 ms sur 200 objets ; non mesuré avec beaucoup de machines temporelles.

---

## 14. Phase 3 : ce qui a été réalisé, et les écarts avec ce document

**Les procédures sont suivies et mesurées.** Avec un domaine qui déclare `organisation.procedures`, le serveur instancie un `ActivityEngine` (`server/activity.js`) : il suit chaque exécution étape par étape, journalise dans
l'enregistrement et alimente l'analyse. Il **observe sans jamais refuser** une action (pas d'*enforcement*). **Sans `DOMAIN` (ou sans procédure) : aucun moteur, aucun message, aucun événement, aucune colonne en plus**
(`test/activity-e2e.test.mjs` § 5, `test/equivalence.test.mjs`). Spécification complète, modèle d'exécution, formats : **[10 — activités et procédures](10-activites-et-procedures.md)**.

### Livré

| Élément | Où | Contenu |
|---|---|---|
| Moteur | `server/activity.js` (**nouveau**) | exécutions **individuelles** (défaut : une par participant) ou **partagées** ; `feasible(étape, acteur) → { ok, missing[] }` ; `notify(événement)` fait avancer l'étape dont l'action est observée et dont la postcondition est vraie ; détours (`repeat`, `out-of-order`, `off-model`, `role`), essais ratés, blocages, délai limite, arrêt, abandon au départ ; rôles de session + `scene.assignments` ; acteurs `ActorRef` humain / agent (`registerAgent`) |
| Métamodèle | `public/js/metamodel.js` | procédure : `mode`, `autoStart`, `timeLimitSec`, `entry` ; étape : `description`, `preText` (texte lisible des préconditions) ; clés inconnues signalées ; `parseStepAction` |
| Serveur | `server/index.js`, `server/admin.js` | notifications après `select`, `deselect`, `setParam` ; arrivée / départ ; messages `step` ; `/api/proc` (GET, `start`, `stop`) ; `a:procedure` ; `activity` dans `/api/state` ; minuterie 1 s |
| Journal | `server/recorder.js` | en-tête `{type:'procedures'}` (le modèle) ; événements `procedure.start/end`, `step.start/ready/end/attempt/detour/blocked` ; exécutions déjà en cours reprises au démarrage de l'enregistrement ; `/api/rec/<id>/procedures.csv` et `steps.csv` |
| Analyse | `server/analysis.js` | `procedureStats` : par exécution, procédure, étape, acteur et genre d'acteur ; `procedures.csv`, `steps.csv` ; colonnes `actor_kind`, `proc_*` **ajoutées à la fin** de `joueurs.csv` seulement s'il y a des procédures |
| Client | `public/js/main.js`, `hud.js`, `index.html` | panneau « Tâche en cours » (HTML à l'écran, carte fixée à la tête en VR, jamais cliquable) |
| Monitoring | `public/js/monitor.js`, `monitor.html` | section « Procédures » (démarrer / arrêter, exécutions en cours : acteur humain ou agent, étape, état, détours) ; analyse : tableaux par procédure / étape / acteur / exécution |
| Exemple | `tools/derive-lib.mjs` → `domains/monde-initial.xrm.json` | `TrouverLesCibles` : Chercher → Evaluer → Etiqueter (voir écarts) |
| Tests | `activity.test.mjs` (**97**), `activity-e2e.test.mjs` (**46**) | voir `npm test` (12 suites) |

### Décisions prises en cours de route (à valider)

1. **Exécution individuelle par défaut, partagée en option** (`mode`). Individuelle : chaque participant a SON exécution, indépendante : c'est ce qu'il faut pour comparer des personnes (ou des agents) sur la même tâche. Partagée : une seule exécution, n'importe qui tenant le rôle peut faire l'étape, les arrivants la rejoignent. Le coût de la seconde était faible (une exécution = un ensemble d'acteurs).
2. **Une exécution se termine** par : succès (étape sans suite accomplie, ou postconditions de la procédure vraies), `stopped`, `abandoned` (le dernier acteur part), `timeout` (`timeLimitSec`). Une boucle du modèle (`A → B → A`) ne se termine donc que par arrêt, délai ou postcondition de procédure.
3. **Les `pre` ne sont pas évaluées « avant l'action » mais en continu** : le moteur réévalue la faisabilité de chaque étape active après chaque événement et chaque seconde ; la précondition rapportée par `step.end` est celle **juste avant** l'action. Sinon `self.holder = actor` serait fausse pour l'étape « désélectionner ».
4. **Une action refusée par le serveur n'est pas un événement** : le moteur n'est prévenu que des actions acceptées. Un détour est donc une action *possible* mais hors procédure.
5. **Une étape bloquée** = active, jamais faisable (précondition jamais satisfaite) ; signalée après 30 s (`step.blocked`) et, à la fin de l'exécution, par `procedure.end.pending` : l'analyse lit les deux.
6. **Un événement par action** : `setParam` produit `user.param` ; l'action d'étape `setProperty:found` (ou `property.changed:found`, `user.param:found`) l'observe. Les changements de propriété **faits par le modèle** (machines) ne sont pas des actions de l'acteur : ils ne font avancer aucune étape, mais déclenchent une réévaluation.
7. **`pre` / `post` avec `self`** = l'entité visée (`on`, sous-classes comprises) : une étape est faisable s'il existe **au moins une** entité qui satisfait toutes les `pre` (`candidates`) ; `missing` décrit l'entité la plus proche de les satisfaire. Texte lisible : `preText[i]`, à défaut l'expression.
8. **Les rôles d'un acteur** = ceux de sa session (`Participant`, `Editeur`) + `scene.assignments` (`any-player`, `any-agent`, `editor`, `admin`, `monitor`, `user:<id>`, `agent:<id>`, `name:<pseudo>`), filtrés par genre (`actorKind`).
9. **Rien n'est persisté** (décision n° 5 du § 9) ; l'API HTTP des procédures suit la règle du monitoring (machine serveur, pas d'autre site, en-tête `X-Requested-With`).

### Écarts avec ce document et avec le plan

- **L'exemple `TrouverLesCibles` a changé** : le § 3.5 (esquisse) bouclait `Evaluer → Chercher` sans fin ; une tâche *mesurable* doit finir. Elle est maintenant `Chercher → Evaluer → Etiqueter`, **une cible par exécution** (relancer pour une autre). Chercher « N cibles » dans une seule exécution demanderait une fonction d'agrégation dans `expr.js` (non prévue : pas de lambda). Elle ne démarre pas toute seule (`autoStart: false`) pour que l'équivalence avec le monde sans procédure reste exacte.
- **`Role.allowedActions` n'est toujours pas appliqué** *(il l'est depuis le lot 2, § 20)*, et la **règle du propriétaire de `setParam`** reste dans `World.setParam` : ce serait de l'*enforcement*, hors périmètre.
- **Les actions de l'administrateur ne sont pas observées** : seuls les joueurs (et, plus tard, les agents) font avancer les étapes ; le rôle `Admin` / `Moniteur` existe pour `feasible` et les affectations. `startStep` / `completeStep` (actions de machine) restent non exécutables.
- **Admin : pas d'interface** pour démarrer / arrêter (le message `a:procedure` existe ; l'interface est dans le monitoring).
- **Les préconditions de procédure** (`preconditions`) sont évaluées au démarrage (refus motivé) ; les `postconditions` après chaque étape.
- **Les agents** : le moteur d'agents est la phase 4 ; ici seul le socle est prêt et **testé avec des acteurs simulés** (`registerAgent`, `actor.kind = 'agent'` dans le journal et l'analyse).
- **Import XMI** : les procédures ne sont toujours pas converties (`Activity` UML).

### Ce qui n'est PAS fait / PAS vérifié

- **Casque (VR) : non vérifié.** La carte « Tâche en cours » en VR (`hud.js`, fixée à la caméra, `raycast` vide, hors des listes de cibles) n'a été vue ni dans un casque ni en mode WebXR émulé ; sa lisibilité et son emplacement (en haut à gauche) sont à juger sur matériel. À l'écran (navigateur intégré) : panneau et monitoring vérifiés sur des copies de données.
- **Charge** : non mesurée (réévaluation des étapes actives à chaque action : O(exécutions × étapes actives × objets de la classe) ; bornée à 200 entités et 500 nœuds d'expression, faible pour une vingtaine de participants).
- **Redémarrage** : aucune reprise (volontaire) ; une exécution en cours à l'arrêt du serveur n'a pas de `procedure.end` : l'analyse la marque `interrupted`.

---

## 15. Phase 4 : ce qui a été réalisé, et les écarts avec ce document

**Des agents virtuels, réalisés comme des joueurs côté serveur.** Un agent (`AgentClass` du M1, instancié par `agents[]` de la scène ou par l'administration) entre dans `world.users` avec `actorKind: "agent"`, agit par les **mêmes messages** que les clients
(`pose`, `hover`, `select`, `deselect`, `setParam`, `log`), traités par **la même fonction du serveur**, perçoit le monde dans un rayon et un champ de vue, suit une procédure (étape faisable), poursuit des buts simples, réagit par une machine à états,
et dialogue en `request` / `inform`. **Sans `DOMAIN`, ou sans agent instancié : aucun agent, aucun message, aucun événement, aucune colonne en plus** (`test/agents-e2e.test.mjs` § 7, suites d'équivalence).
Spécification complète : **[11 — agents](11-agents.md)**.

### Livré

| Élément | Où | Contenu |
|---|---|---|
| Moteur d'agents | `server/agents.js` (**nouveau**) | `AgentRuntime` : vie des agents (`spawn`, `remove`, `pause`, `start`), tick à 10 Hz **à budget** (6 décisions par tick, à tour de rôle, 8 ms), plans (`goto`, `turn`, `face`, `wait`, `act`), perception (`perceive`), mode `procedure` / `goal` / `wander` / `idle`, graine (`mulberry32`, `hash32`), trace, messages |
| Joueur virtuel | `server/world.js`, `server/index.js` | `World.addAgent`, `inZone`, rôles supplémentaires d'agent (`rolesOf`) ; connexion **virtuelle** (`send` remet les messages directs à l'agent) ; `agentHost` : `join`, `act` (= `handleClientMessage`), `leave` ; pose d'un agent hors zone **refusée** ; message `agent` |
| Machine d'agent | `server/behavior.js`, `server/actions.js` | `BehaviorEngine.host` / `unhost` / `hosts` : une entité **hébergée** (ni objet du monde ni diffusée) exécute la machine `behavior` ; demandes `intent` ; actions opaques `agentMode`, `agentGoto`, `agentSelect`, `agentDeselect`, `agentSay` |
| Activités | `server/activity.js` | `activeStepsFor(acteur)` (étapes actives + faisabilité) et `simulatePost(...)` (postconditions sous hypothèse, évaluation pure) |
| Métamodèle | `public/js/metamodel.js` | classe d'agent : `mode`, `locomotion`, `speed`, `description` ; scène : `agents[]` (`id`, `class`, `name`, `seed`, `role`, `at`, `autoStart`) et `seed`, erreurs précises ; **messages ACL** : `validateAclMessage` (vocabulaire blanc, bornes, refus des performatives inconnues) |
| Enregistrement et analyse | `server/recorder.js`, `server/analysis.js` | `actorKind: "agent"` sur tout événement d'un agent (même format qu'un humain), `agent.msg`, `agent.state` ; `users[i].kind`, bloc `agents` (comparaison humains / agents par procédure : réussite, durée, détours, marche pendant l'exécution) ; colonne `actor_kind` seulement si des agents sans procédure |
| Interfaces | `public/js/avatars.js`, `main.js`, `monitor.js`, `admin.js`, `admin.html`, `monitor.html` | avatar d'agent (pastille « AGENT », corps, antenne), messages d'agent dans le journal du joueur, section « Agents » du monitoring et tableau « Humains et agents » dans l'analyse, panneau « Agents » de l'administration (`a:agent`) |
| Exemples | `domains/monde-initial.*` (classe `Chercheur` déclarée), `domains/monde-agents.*` (**nouveau** : 3 agents, 3 comportements) | `tools/derive-lib.mjs` déclare `Chercheur` ; `xmi-lib.mjs` porte `mode`, `locomotion`, `speed`, `description` en étiquettes de `«agentClass»` |
| Tests | `agents.test.mjs` (**171**), `agents-e2e.test.mjs` (**57**) | voir `npm test` (14 suites) |

### Décisions prises en cours de route (à valider)

1. **Un agent est un joueur, pas un client du monde.** Ses actions passent par `handleClientMessage` (connexion virtuelle) : c'est ce qui garantit « mêmes règles » (propriétaire, droits, zone, débit, événements, enregistrement) sans réécrire ces règles. Le prix : le serveur
   a une notion de connexion sans socket (`conn.virtual`) ; `send` lui remet les messages **directs** (objets) et ignore les diffusions (chaînes) ; `snapshot()` et la boucle des poses la connaissent.
2. **Identifiants stables `ag-<id>`**, distincts de `u<n>` : les humains gardent leurs numéros, et une même scène donne les mêmes identifiants (reproductibilité, `scene.assignments` `agent:<id>`). Le genre « agent » n'est attribué **que** par `World.addAgent`.
3. **La personne de l'agent est une entité « hébergée »** dans le `BehaviorEngine` (plutôt qu'un second moteur de machines) : la machine est celle du modèle, avec ses gardes et son annulation ; elle n'est pas diffusée aux clients.
   Une machine **demande** par des actions opaques (`agentGoto`…) qui retournent des *intentions* ; elles ne sont exécutées que si le dispatch aboutit.
4. **Le perçu borne l'action, la faisabilité vient du modèle.** `feasible` lit tout le monde (c'est le modèle) ; l'agent ne choisit que parmi ce qu'il **perçoit** (ou tient). Sinon il explore. L'écart avec un humain (qui cherche des yeux) est donc **mesurable**.
5. **Valeur d'une propriété par simulation des postconditions** (`simulatePost`) : l'agent n'a pas de table de valeurs « correctes » ; il essaie les valeurs possibles de la propriété et garde celles pour lesquelles les `post` de l'étape deviennent vraies. Même mécanisme pour les buts.
6. **Les buts sont minimaux** : une écriture de propriété qui rend tous les buts vrais pour un objet perçu. Un planificateur (séquences, buts multi-objets) demanderait des agrégats dans `expr.js` ; hors périmètre.
7. **Pas de réparation.** Un agent qui perd l'objet qu'il tenait reste *bloqué* (étape infaisable) au lieu de le reprendre : c'est un résultat à mesurer, pas à masquer. Les agents se coordonnent seulement sur la cible visée (pas la même cible au même moment).
8. **`role` d'un agent s'ajoute à `Participant`** (au lieu de le remplacer) : un agent avec un rôle `Robot` garde les droits des participants. Un rôle `actorKind: "human"` est refusé (scène et administration).
9. **Zone navigable : refus par le serveur pour les agents seulement.** Pour un humain c'est son client qui borne la téléportation (le protocole d'avant n'a aucun contrôle de pose : le changer aurait modifié le comportement sans agent).
10. **Graine** : `agents[].seed`, sinon `hash("<scene.seed>:<id>")` ; position de départ tirée dans la graine ; horloge et chronomètre injectables. La reproductibilité vise la **suite d'actions** (même avec l'horloge réelle), pas les instants exacts.
11. **Modification de tests existants : aucune.** Le test d'aller-retour XMI de `monde-initial` a été **satisfait** en étendant l'import / export XMI aux nouveaux champs d'agent (étiquettes), pas en l'assouplissant. `domains/monde-initial.*` change (la classe `Chercheur` est déclarée) ; `test/metamodel.test.mjs` vérifie qu'il est à jour avec `derive-lib`.

### Écarts avec ce document et avec le plan

- **§ 3.2 / § 6.5** : les poses viennent bien du serveur et `avatars.js` affiche l'agent ; en revanche il n'a **pas de manettes** (`c: []`) : l'avatar est une tête avec un corps et une antenne, pas de rayon visible.
- **§ 6.3 (e)** : le message `agent` est celui prévu (`performative`, `to`, `content`) ; `re` (identifiant de conversation) est **ajouté**, et le serveur répond `agentError` en cas de refus. L'expéditeur n'est jamais dans le message.
- **`inform { property|state }`** : un `inform` **reçu** par un agent est transmis à sa machine (signal `message`) ; les agents émettent `inform { state … }` (`at`, `arrived`, `selected`, `refused`, `say`…) ; `inform { property }` est accepté par le vocabulaire mais aucun agent n'en émet.
- **Agents dans l'import XMI** : `mode`, `locomotion`, `speed`, `description` sont portés par des étiquettes de `«agentClass»` ; `goals` et `behavior` l'étaient déjà (phase 1b).
- **Procédures** : un agent ne démarre pas de procédure ; il participe à celles qui démarrent (administration, monitoring, API, `autoStart`).
- **Rôles** : `Role.allowedActions` n'est toujours **pas appliqué** (voir § 14) ; seul `writableBy` l'est. *(Appliqué depuis le lot 2, § 20.)*

### Ce qui n'est PAS fait / PAS vérifié

- **Casque (VR) : non vérifié.** L'avatar d'agent (pastille, corps translucide, antenne) et l'affichage des messages d'agent en bulle n'ont été vus qu'**dans le navigateur de bureau intégré** (sur des copies de données) ; sa lisibilité à distance en VR est à juger sur matériel.
- **Charge** : mesurée une fois, hors réseau (mini-hôte, Node, 200 objets, **20 agents** dont 7 « but » et 13 « procédure », 600 ticks, **sans** plafond de décisions) : durée d'un tick **médiane 1,6 ms, p95 9,4 ms, p99 14 ms, max 16 ms** (décisions, déplacements et poses compris). Avec le budget par défaut (6 décisions, 8 ms) la durée d'un tick est bornée à ≈ 8 ms + une décision ; non mesurée avec le serveur réseau complet ni sur un PC modeste / un casque autonome comme serveur.
- **Masquage par le décor** : approximation par sphères (documentée) ; non comparée à un vrai lancer de rayon.
- **Agents et procédures partagées** : fonctionne (exécution partagée ouverte aux agents) mais couvert seulement par les tests d'exécution individuelle de bout en bout.
- **Pas de persistance** des agents (décision n° 5 du § 9) ; pas d'édition d'agent dans l'administration au-delà de l'ajout / pause / retrait ; pas de rechargement à chaud du modèle *(fait au lot 1 : § 18)*.
- **Pas de LLM, d'apprentissage, de FIPA-SL, de plateforme multi-agents externe** (hors périmètre).

---

## 16. Phase 5 : ce qui a été réalisé, et les écarts avec ce document

**Les générateurs s'exécutent.** Les types `ring`, `grid` et `scatter` déclarés par le M1 produisent des instances de façon **déterministe** (graine) ; la scène les lance par `generate[]` avant d'ajouter ses `instances` ; l'administration les prévisualise et les applique (annulable) ;
`npm run generate` les exécute hors serveur. **Sans `DOMAIN` (ou sans `generate[]`) : rien ne change** (`test/generators-e2e.test.mjs` § 6 : les 24 objets servis sont identiques *octet pour octet* à ceux de `World.buildObjects()`).
Spécification complète : **[12 — générateurs](12-generateurs.md)**.

### Livré

| Élément | Où | Contenu |
|---|---|---|
| Générateurs | `server/generators.js` (**nouveau**, pur) | lecture **champ par champ** des paramètres (erreurs avec chemin JSON) ; `ring` / `grid` / `scatter` ; *specs* (tirage, suite, liste) ; contraintes par expressions (`self`, `other`, `world`, `event`) à budget ; `minDistance` ; zone navigable et `LIMITS` ; `maxAttempts`, `onReject` ; `runGenerator`, `expandScene`, `validateGeneratorDecl`, `describeGenerators`, `seedFor` |
| Aléa | `public/js/prng.js` (**nouveau**) | `hash32`, `mulberry32` (déplacés de `server/agents.js`, qui les réexporte : graines des agents inchangées) |
| Métamodèle | `public/js/metamodel.js` | `instanceToObject` (extrait de `buildWorld`, même résultat) ; les paramètres d'un générateur acceptent un niveau d'imbrication de plus |
| Expressions | `public/js/expr.js` | **nouvelle racine `other`** (valait « variable inconnue » ; ailleurs elle vaut `null`) |
| Chargement | `server/domain.js` | tout générateur déclaré est validé, les entrées `generate[]` sont exécutées : erreur = `DomainError` (serveur non démarré) ; `initialWorld()` = objets générés puis instances explicites ; `generators()` pour l'administration |
| Administration | `server/admin.js`, `server/world.js`, `public/js/admin.js`, `admin.html` | `a:generate` (aperçu, application en fusion / remplacement, annuler / rétablir), `World.restoreObjects` ; panneau « Générateurs », aperçu sur le plan, entrée « génération » dans l'historique ↶ ↷ |
| Outil | `tools/generate.mjs`, `npm run generate` | `--seed`, `--generator`, `--dry`, `--out`, `--scene-out`, `--json` ; résumé et **empreinte** du monde |
| Exemples | `domains/anneaux-genere.*` (**nouveau**), `domains/monde-initial.*`, `domains/monde-agents.*` | la scène génère 24 objets (graine 42) ; le générateur « anneaux » de `monde-initial` / `monde-agents` devient exécutable |
| Tests | `generators.test.mjs` (**221**), `generators-e2e.test.mjs` (**58**) | voir `npm test` (16 suites) |

### Décisions prises en cours de route (à valider)

1. **Les 24 objets d'origine sont reproduits exactement par un générateur configuré** (classes de forme à tour de rôle, paliers de hauteur, formules de vitesse et de phase), **démontré par un test** (monde généré ≡ monde d'origine, champ à champ). La scène `monde-initial` garde néanmoins ses 24 instances **listées** (aller-retour exact de `npm run derive`) ; `derive-lib` déclare le générateur **seulement après l'avoir exécuté et comparé**.
2. **Graine** : entrée de scène > générateur > dérivée de « scène:identifiant ». Les positions sont arrondies au centimètre ; la preuve inter-machines est une **empreinte SHA-256 de référence** dans le test (pas une comparaison entre deux machines réelles : voir « non vérifié »).
3. **`other` est une racine du langage d'expressions** (une ligne dans `expr.js`, une assertion du test de la phase 2 mise à jour : la liste des racines). Alternative écartée : un champ ad hoc (`pairwise: [...]`) : l'exemple du § 6.4 (`distance(self, other) > 0.5`) serait devenu une autre syntaxe. Une contrainte qui nomme `other` doit être vraie **pour tous** les autres objets.
4. **`self.p.y` n'est pas supporté** (une position est une liste ; pas d'accès par nom sur une liste) : `self.p[1]`, ou `self.y`. Écart avec l'exemple du cahier des charges.
5. **Les ids générés** commencent à `obj-0` en sautant les ids explicites (au chargement) ou à `world.nextObj` (administration). L'ordre des objets du monde : générés d'abord.
6. **Un placement impossible est une erreur** (jamais tronqué) ; `onReject: "skip"` est un choix explicite et le rapport compte les abandons.
7. **Fusionner les mêmes anneaux sur eux-mêmes est refusé** par la contrainte de distance (constaté dans l'administration) : c'est voulu ; l'administrateur règle les paramètres (rayons) ou remplace.
8. **`params` d'une requête d'administration remplace** ceux du modèle (il n'est pas fusionné) : le panneau envoie toujours le JSON complet.
9. **Annuler / rétablir une génération passe par le serveur** (historique des 8 dernières) : les objets reviennent **avec leurs ids**, donc les entrées plus anciennes de l'historique de l'administration restent valides. Les modifications faites hors historique entre-temps (un joueur éditeur qui ajoute un objet) ne sont pas annulées.
10. **Tests existants modifiés : un seul** — l'assertion de `test/expr.test.mjs` sur la liste des racines (ajout de `other`). `domains/monde-initial.xrm.json` et `domains/monde-agents.xrm.json` changent (générateur exécutable) ; `test/metamodel.test.mjs` vérifie toujours que le premier est à jour avec `derive-lib`.

### Ce qui n'est PAS fait (et pourquoi)

- **`fromTemplate`** : non réalisé (hors périmètre « si cela dérape »). `GENERATOR_KINDS` reste `ring`, `grid`, `scatter`.
- **Contraintes de classe** (`constraints` du M1) : toujours **non évaluées** (les générateurs n'utilisent que les leurs).
- **Éditeur graphique de modèle** : reporté (décision de l'utilisateur) ; le panneau n'édite que les paramètres d'un générateur (JSON brut, validé par le serveur).
- **Import XMI** : les générateurs ne sont toujours pas convertis (hors profil).
- **Pas d'échantillonnage de Poisson** (semis par rejet), pas de relation entre générateurs (au-delà de la prise en compte des objets déjà placés).
- **Pas de persistance** du paramétrage appliqué depuis l'administration (les objets le sont, dans `world.json`, comme tout objet) ; pas de rechargement à chaud du modèle *(fait au lot 1 : § 18)*.

### Non vérifié

- **Déterminisme entre machines réelles** : le code n'emploie que des entiers 32 bits, une division exacte, `Math.sin` / `cos` (arrondies au centimètre) et `toFixed` ; l'empreinte de référence a été calculée sur Windows / Node 26 et vérifiée par le test ; **jamais comparée sur un autre système ou une autre version de Node**.
- **Casque (VR)** : aucun changement côté client joueur ; non concerné, non vérifié.
- **Charge** : 200 objets avec 8 contraintes à deux objets atteignent le budget (erreur claire) ; non mesuré en temps sur une machine modeste.
- **Panneau d'administration** : vérifié dans le navigateur intégré, sur une copie de `data/` (aperçu, erreur de fusion, remplacement avec confirmation, annuler / rétablir par ↶ ↷) ; pas de test automatisé de l'interface (seulement du protocole).

---

## 17. Bilan des phases 0 à 5

| Phase | Ce qui existe maintenant | Garde-fou |
|---|---|---|
| 0 | M2 (`metamodel.js`), rétro-modélisation, boucle de vérification | round-trip exact du monde d'origine |
| 1 / 1b | classes, propriétés typées, `writableBy`, interfaces générées, `ActorRef` humain / agent ; import XMI borné | monde identique sans `DOMAIN` ; documents XMI hostiles |
| 2 | langage d'expressions sûr, machines à états exécutées (la sélection est un modèle) | suite d'équivalence de protocole |
| 3 | procédures, rôles, faisabilité, journal et analyse par procédure | rien d'ajouté sans procédure |
| 4 | agents virtuels côté serveur (mêmes messages que les humains), graine | rien d'ajouté sans agent |
| 5 | générateurs déterministes, contraintes de placement, panneau d'administration, outil | rien d'ajouté sans `generate[]` ; empreinte de référence |

Constantes du chantier : **M1 / M0 en fichiers** (pas d'éditeur graphique), **tout ce qui vient d'un fichier ou du réseau est relu et borné** (jamais `eval`), **état d'exécution non persisté**, **reproductibilité par graine** (générateurs, agents), **16 suites de test** chaînées dans `npm test`.
Reste de l'ensemble : éditeur graphique du M1, génération assistée par modèle de langage, multi-domaines (phase 6, optionnelle), ~~`Role.allowedActions` appliqué~~ (fait au lot 2, § 20), vérification en casque et sur plusieurs machines.

---

## 18. Lot 1 : rechargement à chaud et bibliothèque de domaines — ce qui a été réalisé, et les écarts

**Un domaine se charge, se recharge et se change pendant que le serveur tourne.** Le serveur n'a plus besoin d'être redémarré pour changer de domaine ou pour voir une modification faite à la main d'un `.xrm.json` ; les joueurs restent connectés. Une **bibliothèque** liste (et valide, sans charger) les domaines
des dossiers configurés ; l'administration les désigne **par identifiant, jamais par chemin**. Spécification complète : **[14 — rechargement et bibliothèque de domaines](14-rechargement-et-bibliotheque-de-domaines.md)**. **Sans `DOMAIN`, et tant qu'aucun changement n'est demandé, le serveur se comporte comme avant**
(les 16 suites précédentes passent **sans modification**).

### 18.1 Livré

| Élément | Où | Contenu |
|---|---|---|
| Hôte de domaine | `server/domainhost.js` (**nouveau**) | `createDomainHost` : `change` (`load` / `reload` / `none`, `state`, `force`), `validate`, `status`, `handle` ; `createEngines` (construit sans brancher) ; sauvegardes (`writeBackup`, `pruneBackups`, `listBackups`) ; **retour arrière** si une erreur inattendue survient après la validation |
| Bibliothèque | `server/domainlib.js` (**nouveau**) | `DomainLibrary` (scan des dossiers configurés, `resolve(id)` **dans la liste**, `inspect` avec cache par date / taille, `load`) ; `boundedReader` (2 Mo, confiné par `realpath`) |
| Monde | `server/world.js` | `World.candidate(domain, { keepFrom })` (monde construit à part), `adopt(candidat)` (seule étape qui modifie, sans échec possible) |
| Chargement | `server/domain.js` | `loadDomainFiles(model, scene, { read })` : lecteur injectable (le comportement par défaut est inchangé) |
| Serveur | `server/index.js` | création des moteurs extraite (`makeEngines`, `installEngines`, `wireBehavior`, `onActivityEmit`) et **réutilisée au démarrage** ; minuteries toujours créées (elles regardent le moteur en service) ; `DOMAINS_DIR`, `DOMAIN_RESET`, `DOMAIN_BACKUPS` ; `announceDomainChange` ; champ `domain` dans l'état du monitoring (seulement avec un domaine) |
| Administration | `server/admin.js`, `public/admin.html`, `public/js/admin.js` | `a:domain` + `GET` / `POST /api/admin/domain` ; les moteurs (procédures, agents) sont lus par accesseurs ; encadré « Domaine » et fenêtre « Domaines de modèle » (liste, validation visible, confirmation explicite, erreurs lisibles, sauvegardes) |
| Joueur | `public/js/main.js` | `domainChanged` : classes, objets, états, rôles, pupitre 3D, info-bulle, « Tâche en cours » ; sans rechargement ni coupure |
| Monitoring | `public/monitor.html`, `public/js/monitor.js` | « Domaine » dans l'en-tête ; statut `domain-changed` |
| Enregistrement | `server/recorder.js`, `server/analysis.js` | `addProcedures`, événement `domain.change`, `parseRecording` fusionne les en-têtes de procédures, `analysis.domainChanges` (absent sans changement) |
| Tests | `domain-reload.test.mjs` (**95**), `domain-reload-e2e.test.mjs` (**99**) | voir `npm test` (18 suites) |

### 18.2 Décisions prises en cours de route (à valider)

1. **Un seul objet `World`, dont le domaine change** (`adopt`), plutôt qu'un nouveau monde : l'administration, l'enregistreur, les agents et les connexions gardent leurs références. En contrepartie, **les moteurs sont recréés** à chaque changement (ils sont sans état persistant : décision n° 5).
2. **Tout ce qui peut échouer se fait avant** (chargement, validation, générateurs, machines, monde candidat, moteurs, **sauvegarde**) ; un échec n'a **aucun effet** (testé : monde, agents, procédures, joueurs, `world.json`, sauvegardes, enregistrement strictement inchangés). Le **retour arrière** couvre le cas résiduel d'une panne inattendue ensuite.
3. **Consigne « option explicite *repartir de l'état initial du domaine* (par défaut : remplacer par la scène M0 du nouveau domaine) » : lue ainsi.** Les deux formules désignent la même chose (`state: "scene"`, défaut). J'ai ajouté l'alternative qui manquait : **`state: "keep"`** (garder les objets actuels, ramenés dans les classes du nouveau domaine), utile pour recharger un modèle modifié
   sans perdre une scène éditée. **À valider** : si une troisième politique était voulue (par exemple « reprendre le dernier `world.json` sauvegardé pour ce domaine »), elle n'existe pas.
4. **L'écart avec la décision n° 5 est supprimé** pour le démarrage : `DOMAIN_RESET=1` (évoqué en phase 1, jamais fait) repart de la scène du domaine, **avec sauvegarde** de l'ancien `world.json`. Sans cette option, le comportement d'avant est conservé (la scène éditée survit au redémarrage) : c'est un choix, pas un oubli (docs/14 § 4.2).
5. **Sauvegarde = le monde en mémoire + une méta** (`backups/<horodatage>/world.json` + `meta.json`), **pas** les fichiers M1 / M0 (ils appartiennent au développeur, sous git) : c'est ma lecture de « la scène éditée ». 10 conservées ; **pas de bouton de restauration** (procédure manuelle).
6. **Enregistrement en cours : les deux options de la consigne, combinées** : refus par défaut, `force` explicite qui consigne `domain.change` et laisse l'enregistrement continuer. Un enregistrement séparé avant / après reste la méthode propre (identifiants d'objets réutilisés).
7. **Statut de procédure `domain-changed`** (nouvelle valeur de `procedure.end.status`, côté joueur « interrompue (le domaine a changé) ») : une procédure interrompue n'est ni `stopped` (arrêt demandé) ni `abandoned` (l'acteur part).
8. **Identifiant de bibliothèque `<étiquette du dossier>/<nom>`** et recherche **dans la liste** (jamais de chemin construit) ; `<DATA_DIR>/derived/` toujours ajouté (c'est la sortie par défaut de `npm run derive` et `npm run xmi`).
9. **Le monde « sans domaine » est une cible** (`none`) ; avec `state: "scene"` il redonne les 24 objets d'origine, avec `keep` il garde les objets en les ramenant à Legacy.
10. **Les minuteries des moteurs existent toujours** (au lieu de `if (activity) setInterval(...)`) pour suivre les moteurs changeants ; sans moteur, elles ne font rien (aucun effet observable).
11. **L'ordre des abonnés du moteur de comportements est conservé** (le serveur s'abonne avant la création des agents) grâce à `wireBehavior` : le lot ne change pas l'ordre des événements.
12. **Tests existants modifiés : aucun.** Fichiers existants modifiés : `index.js` (refactor des moteurs, sans changement de comportement), `admin.js`, `world.js`, `domain.js`, `recorder.js`, `analysis.js`, `main.js`, `monitor.*`, `admin.*`, `package.json`.

### 18.3 Ce qui n'est PAS fait (et pourquoi)

- **Restauration d'une sauvegarde depuis l'interface** : faite par le lot « correctifs » (docs/14 § 5 bis).
- **Éditeur graphique du M1, multi-domaines (plusieurs mondes ou imports), génération assistée par modèle de langage, `Role.allowedActions` (fait au lot 2), nouvelles actions 3D** : hors périmètre du lot.
- **Migration des agents / procédures** à travers un changement : tout repart de zéro (décision n° 5).
- **Surveillance des fichiers** (rechargement automatique quand un fichier change) : le rechargement est demandé par l'administrateur.

### 18.4 Non vérifié

- **Casque (VR)** : jamais vu dans un casque ; vérifié dans le navigateur intégré (bureau) sur une copie de `data/` : encadré et fenêtre « Domaines », confirmation, changement `Legacy → monde-agents → anneaux-genere` avec un joueur connecté (même identifiant, 24 objets de classes, **pupitre 3D passé de 8 à 4 boutons**, journal à l'écran, agent « Robbie » entré puis parti, monitoring qui affiche le domaine, erreurs d'un domaine cassé affichées en rouge avec fichier et chemin JSON).
  L'**info-bulle** n'a pas été capturée à l'image après le changement (je l'ai vérifiée par son état : propriétés générées de la classe `Balise`).
- **Liens symboliques** : le contrôle est testé **sous Windows seulement** (le test s'ignore si le système interdit la création du lien) ; jamais sous Linux / macOS.
- **Charge** : changement mesuré avec 24 objets, 3 agents ; non mesuré avec 200 objets, 20 agents et de nombreux joueurs (le changement est synchrone).
- **Interface d'administration** : vérifiée à la main, pas de test automatisé de l'interface (seulement du protocole).

---

## 19. Lot A : réalisé et écarts (stéréotype utilisateur-système, étape 1)

**Savoir de quel système l'utilisateur se sert, l'enregistrer et l'analyser, sans rien changer au comportement.** Spécification complète : **[15 — l'appareil de l'utilisateur](15-appareil-utilisateur-systeme.md)** ; conception d'ensemble et étapes suivantes : [todo/stereotype-utilisateur-systeme.md](../todo/stereotype-utilisateur-systeme.md).
Les 18 suites précédentes passent **sans modification** ; 2 suites s'ajoutent (20).

### 19.1 Livré

| Élément | Où | Contenu |
|---|---|---|
| Vocabulaire et détection | `public/js/system.js` (**nouveau**) | `KINDS`, `MODES`, `CAPS` (fermés) ; `normalizeSystem`, `capsFor`, `systemForMode`, `detectSystem(env)` (pur, injectable), `readEnv(window)` |
| Client | `public/js/main.js` | `system` dans `hello` et dans chaque `mode` ; redéclaration si la sonde WebXR change la classe ; `device: 'desktop'` et `ua` envoyés comme avant |
| Serveur | `server/index.js`, `server/agents.js` | `user.system = { kind, mode, caps, declared }` ; événement `system` si la classe change ; `system` dans `/api/state` (clients qui en ont un) ; agents : `system: null` ; messages diffusés inchangés |
| Enregistrement | `server/recorder.js` | `kind` / `caps` dans `join` (y compris joueurs déjà connectés) et `mode` ; événement `system` |
| Analyse | `server/analysis.js` | par joueur `system`, `modeSec` ; `byDevice` (classe puis mode) ; colonnes CSV `device_kind`, `mode_desktop_s`, `mode_vr_s`, `mode_ar_s` en fin — **seulement** si l'enregistrement contient un appareil |
| Monitoring | `public/js/monitor.js`, `public/monitor.html` | colonne « Appareil », section « Par appareil et par mode » |
| Tests | `system.test.mjs` (**92**), `system-e2e.test.mjs` (**72**) | voir `npm test` (20 suites) |

### 19.2 Décisions prises en cours de route (à valider)

1. **Ordinateur relié à un casque** : en entrant en VR le client déclare `xr-headset`, au retour à la page 2D il redéclare sa classe de base (`computer`). Le temps en VR est donc attribué à `xr-headset` dans `byDevice`. Alternative non retenue : garder `computer` et ne mettre que le mode à `vr` (le consigne disait « une session `immersive-vr` implique `xr-headset`»).
2. **AR** : la classe est conservée, seul le mode change (décision n° 4 du todo).
3. **`unknown` et `agent`** : deux groupes de `byDevice` hors vocabulaire fermé, pour les joueurs sans déclaration (client ancien, déclaration invalide) et les agents ; `unknown` ≠ `other` (`other` est une déclaration).
4. **Événement `system`** seulement si la classe **change** après une première déclaration ; un premier `kind` arrivé par un message `mode` (client sans `hello.system`) n'en produit pas (le `mode` porte déjà `kind`).
5. **Une exécution de procédure compte pour la période où elle commence** ; une période = (classe, mode) d'un joueur ; la marche aux frontières n'est comptée dans aucune période (< 1 s de marche par changement).
6. **Capacités = estimations par classe et par mode** (`capsFor`), affinées côté client (portable tactile : `pointer:touch` en plus ; sans `navigator.vibrate` : pas de `haptics`). Rien n'en dépend côté serveur.
7. **Règle 6 de détection** (agent inconnu + WebXR immersif + pas de toucher → casque) : choix du lot, pas dans la consigne ; elle n'agit que sur un agent non reconnu.
8. **Tests existants modifiés : aucun** (`package.json` : deux suites ajoutées à `npm test`, script `test:system`). Fichiers existants modifiés : `index.js`, `agents.js`, `recorder.js`, `analysis.js`, `main.js`, `monitor.*`.

### 19.3 Ce qui n'est PAS fait (hors périmètre)

Appareil lisible par les expressions (`actor.device`), `Role.deviceKinds`, import XMI du stéréotype `«systemUser»` (**faits au lot B, § 22**), interaction ou représentation par appareil, agents qui simulent un appareil, banc d'essai (étapes 3 et 4). Distinction entre casques : volontairement absente.

### 19.4 Non vérifié

- **Casque, iPhone, iPad, tablette Android réels** : jamais. Les règles de détection sont testées sur des agents utilisateurs plausibles écrits à la main ; vérifié en vrai sur le navigateur de bureau (`computer`) et sur l'émulation mobile du navigateur intégré (agent Android, points de contact, pointeur grossier → `smartphone`). La session VR n'a pas été **entrée** : le message `mode vr` a été simulé (monitoring : « VR », « casque XR »).
- **Détection d'un casque d'un modèle inconnu** (règle 6) : jamais vue.
- **Charge** : aucune mesure (le calcul `byDevice` découpe chaque joueur en périodes ; non mesuré sur un très long enregistrement).

---

## 20. Lot 2 : réalisé et écarts (application de `Role.allowedActions`)

**La liste d'actions d'un rôle, jusqu'ici déclarée et validée, est appliquée par le serveur à tout acteur** (joueurs, agents, administration, monitoring). Spécification complète : **[16 — les droits par rôle](16-droits-par-role.md)**.
Décision de l'utilisateur : liste **absente ou vide = tout est permis** (les modèles existants, ceux d'XMI et le monde sans domaine continuent de fonctionner) ; liste **non vide = seulement ces actions**.
Les 20 suites précédentes passent ; **deux attentes de test ont changé** (§ 20.2, n° 9) ; 2 suites s'ajoutent (22).

### 20.1 Livré

| Élément | Où | Contenu |
|---|---|---|
| Vocabulaire fermé, règle, matrice | `public/js/metamodel.js` | `PLAYER_ACTIONS`, `ADMIN_ACTIONS`, `MONITOR_ACTIONS`, `CONTROLLED_ACTIONS`, `UNCONTROLLED_MESSAGES`, `NEVER_REFUSED` ; `allowedActionsOf`, `canDo`, `mayDo`, `actionsOf` ; `roleMatrix(domain)` (pure) ; `standardRoles()` ; avertissement de validation sur un nom inconnu |
| Serveur | `server/domain.js`, `server/world.js` | `Domain.mayDo / actionsOf / restrictedRoles` ; `World.mayDo / actionsOf / withAssignments / whoMatches` (rôles de session **+ affectations de scène**) ; `MONITOR_ACTOR`, `HTTP_MONITOR_ACTOR` |
| Application | `server/index.js`, `server/admin.js` | `authorize` / `forbid` : un seul chemin pour joueurs **et agents** (`handleClientMessage`) ; administration (messages `a:*`, routes `/api/admin/models` et `/api/admin/scene`) ; monitoring (`observe` : WebSocket « monitor » et `/api/state` ; `record` : `/api/rec` ; `a:procedure` : `/api/proc`) ; `deny` `forbidden` + `action`, journal, événement `deny`, seau à jetons ; ligne « Droits » au démarrage et au changement de domaine |
| Client | `public/js/main.js`, `controls.js` | `actions` dans `welcome`, `domainChanged`, `perm` ; pupitre caché, info-bulle en lecture seule, sélection / survol / pointage / couleur / pseudo non envoyés |
| Outils | `tools/roles.mjs`, `tools/derive-lib.mjs`, `tools/xmi-lib.mjs` | `npm run roles` ; listes d'actions **complètes** dans les rôles standard (rétro-modélisation et XMI) |
| Domaines | `domains/*.xrm.json` | rôles régénérés avec les listes complètes |
| Tests | `permissions.test.mjs` (**70**), `permissions-e2e.test.mjs` (**65**) | voir `npm test` (22 suites) |

### 20.2 Décisions prises en cours de route (à valider)

1. **Nom hors vocabulaire : avertissement, pas erreur.** Une erreur rendrait inchargeables les modèles et XMI existants (`observer`, `Chercher`, `setProperty:note`). Revers : une liste **non vide sans aucune action connue** interdit tout à ce rôle ; un second avertissement le dit.
2. **Un rôle non défini par le modèle n'est pas restreint** (cohérent avec `effectiveRoles`) ; **un acteur sans aucun rôle effectif ne peut rien** (échec fermé, comme `writableBy`). À valider.
3. **Les affectations de scène (`assignments`) comptent** pour les droits : la règle `whoMatches` a été déplacée du moteur d'activités vers `World` (le moteur la délègue).
4. **Anti-verrouillage : seul `a:domain` est « jamais refusé »** (au rôle `Admin`) ; l'interface d'administration observe toujours (sa WebSocket n'est pas soumise à `observe`). Les routes HTTP du monitoring ne distinguent pas monitoring et administration : droits = **union Moniteur + Admin**.
5. **Familles d'administration ajoutées** à la liste de la consigne : `a:duplicate`, `a:reset`, `a:model`, `a:scene` (le code traite ces messages / routes ; `a:modelDelete` est la famille `a:model`). Lecture seule (export, listes) : non contrôlée.
6. **Ordre des refus** : `forbidden` d'abord pour les messages de joueur ; pour `addObject` / `removeObject`, `not-editor` **d'abord** (sinon tout joueur ordinaire recevrait `forbidden` au lieu de `not-editor` : comportement observable modifié).
7. **`actions` : clé absente = tout.** Sans domaine ou avec un rôle sans restriction, `welcome` / `perm` sont **identiques** à ceux d'avant (pas de champ `actions: null`).
8. **Listes d'origine complétées** (`standardRoles()`) : `Participant` gagne `hover`, `point`, `setColor`, `rename`, `agent` ; `Admin` toutes les familles ; sinon appliquer les anciennes listes aurait retiré ces actions aux joueurs. **Les domaines dérivés avant le lot 2 gardent l'ancienne liste et seraient restreints** (docs/16 § 3, migration).
9. **Deux tests existants modifiés.** (a) `xmi.test.mjs`, domaine « riche » de l'aller-retour : ses actions libres (`observer`, `setProperty:note`, `move`) provoquaient maintenant des avertissements alors que le test exige « aucun avertissement » ; elles sont remplacées par des noms du vocabulaire (`select`, `setParam`, `hover`). Le comportement testé (aller-retour exact) est inchangé ; le nouvel avertissement est vérifié dans `permissions.test.mjs`. (b) `agents-e2e.test.mjs`, « sans agent : les messages n'ont aucune trace d'agent » (recherche de la chaîne `"agent"` dans les messages reçus) : le message de bienvenue porte désormais `actions`, dont l'élément `agent` est un nom du vocabulaire des droits (envoyer un message à un agent), pas une trace d'agent ; le test écarte le champ `actions` avant de chercher.
10. **Seau à jetons sur le compte rendu** des refus (journal, enregistrement) : le refus lui-même n'est jamais limité.
11. Fichiers existants modifiés : `index.js`, `admin.js`, `world.js`, `domain.js`, `activity.js` (délégation de `whoMatches`), `agents-e2e.test.mjs`, `xmi.test.mjs`, `metamodel.js`, `main.js`, `controls.js`, `derive-lib.mjs`, `xmi-lib.mjs`, `package.json`, `domains/*.xrm.json`.

### 20.3 Ce qui n'est PAS fait (hors périmètre)

Droits dépendant de l'appareil (`Role.deviceKinds`), enforcement bloquant des procédures, éditeur graphique du modèle, banc d'essai (lot 3, qui s'appuiera sur `roleMatrix`), droits par objet ou par classe autres que `writableBy`.

### 20.4 Non vérifié

- **Casque (VR)** : jamais. Navigateur intégré (bureau), serveur sur une copie de `data/` et une bibliothèque de domaines temporaire, **par l'état du client** (`window.__xr`), pas par capture d'image : joueur éditeur dont le rôle n'a que `removeObject` → `panel.visible = false` ; `Participant` sans `setParam` → info-bulle de l'objet tenu **non interactive** (lecture seule) ; changement de domaine à chaud vers un domaine complet → pupitre visible et info-bulle interactive ; `Participant` sans `select` → rien n'est envoyé au clic, et un `select` forgé est refusé `forbidden` (journal du serveur). La gâchette des manettes passe par le même `toggleObject` mais n'a pas été essayée ; l'aspect visuel de l'info-bulle en lecture seule n'a pas été regardé.
- **Charge** : le contrôle est une recherche dans une courte liste par message (jamais mesurée sous charge réelle ; `hover` à 15 Hz × joueurs × agents).
- **Interface d'administration** (écran) : le serveur renvoie `admin:error` et `deny` ; l'écran n'a pas été regardé avec un rôle `Admin` restreint.

---

## 21. Lot 3 : réalisé et écarts (banc d’essai de domaine et rôle MetaAdmin)

**Tester un environnement complet avant de le charger pour de bon, et le jouer « en tant que » un rôle ou un type d’appareil.** Spécification complète : **[17 — banc d’essai et MetaAdmin](17-banc-d-essai-metaadmin.md)**.
Les 22 suites précédentes passent (une attente modifiée, § 21.2 n° 9) ; 3 suites s’ajoutent (25). **En fonctionnement normal (aucun banc lancé, aucun billet), le serveur se comporte comme avant.**

### 21.1 Livré

| Élément | Où | Contenu |
|---|---|---|
| Vérification par couche | `server/domaincheck.js`, `server/domaincheck-model.js` (**nouveaux**) | 8 couches (structure, instanciation + contraintes de classe, rôles et droits, comportements + simulation, procédures, agents, interfaces, appareils) ; constats `{ level, code, where, message, advice }` ; rapport JSON et texte ; part **statique pure** partagée par l’interface, la ligne de commande et les tests |
| Exécution et bac à sable | `server/bench.js` (**nouveau**) | `runBench`, `createBenchService` : serveur éphémère (processus fils, loopback, données temporaires, commande fixe, identifiant de bibliothèque), clients et agents simulés, délai global, **un seul banc à la fois**, arrêt et nettoyage garantis |
| Sessions de test | `server/testsession.js` (**nouveau**), `server/index.js`, `server/world.js`, `server/activity.js`, `public/js/system.js` | billets à usage unique et à durée courte (empreinte seule gardée) ; rôles forcés (`rolesOf`, `isEditor`, `withAssignments`, `ActivityEngine.resolve`) ; appareil forcé ; `welcome.test`, `testEnded` |
| MetaAdmin | `server/admin.js`, `server/index.js`, `public/js/metamodel.js` | `a:bench`, `a:testsession` (`META_ACTIONS`), rôle `MetaAdmin`, connexion `?role=admin&level=meta`, `admin:level` ; `META_ADMIN_ACTOR` |
| Enregistrement et analyse | `server/recorder.js`, `server/analysis.js` | `join.test`, `users[].test`, `meta.testUsers`, colonne CSV `test`, `?excludeTest=1` |
| Interface | `public/js/admin.js`, `public/admin.html`, `public/js/main.js`, `public/index.html`, `public/js/monitor.js` | panneau « Banc d’essai » (domaine, couches, progression, rapport dépliable, exports, « Charger pour de bon », « Jouer en tant que… ») ; badge « SESSION DE TEST » ; marque TEST dans le monitoring |
| Ligne de commande | `tools/bench.mjs` | `npm run bench -- domaine.xrm.json [--json] [--layers a,b,c] [--static]` ; codes 0 / 1 / 2 |
| Tests | `domaincheck.test.mjs` (**81**), `bench-e2e.test.mjs` (**63**), `testsession-e2e.test.mjs` (**45**) | voir `npm test` (25 suites) |

### 21.2 Décisions prises en cours de route (à valider)

1. **MetaAdmin = niveau de la connexion d’administration** (`?level=meta`), pas une authentification de plus : mêmes frontières de confiance que l’administration (c’était la consigne). Il sépare les **rôles dans le modèle** (un domaine peut restreindre `MetaAdmin`), il ne défend pas contre quelqu’un qui a déjà accès à l’administration. Aucune route HTTP pour le banc ou les billets.
2. **`MetaAdmin` n’est pas dans `standardRoles()`** : l’y mettre changeait les domaines versionnés et plusieurs attentes (4 rôles). Un rôle non défini n’est pas restreint (règle du lot 2) : le banc est permis par défaut ; un domaine le restreint en déclarant le rôle. `a:domain` reste « jamais refusé » à `Admin` (`NEVER_REFUSED` inchangé).
3. **`a:bench` / `a:testsession` dans un groupe `meta`** (`META_ACTIONS`), pas dans `ADMIN_ACTIONS` : le rôle standard `Admin` (« toutes les actions d’administration ») ne les reçoit pas.
4. **Comportements : la simulation d’événements (sélection, désélection, départ, paramètre, signal, minuterie) est jouée dans le même processus**, contre le vrai `BehaviorEngine`, sur un monde candidat neuf et une horloge factice, et non dans le serveur éphémère : un signal ou la minuterie ne s’y injectent pas depuis le réseau, et l’horloge factice rend le test exact et instantané. **Écart avec la consigne** (« couches dynamiques dans le serveur éphémère ») : le serveur éphémère rejoue en plus le **protocole réel** (sélection, désélection, départ) sur un objet de chaque classe à machine. Rien de vivant n’est touché dans les deux cas.
5. **Procédures jouées par des agents** (« participants simulés ») : le serveur éphémère reçoit une copie du modèle avec une classe d’agent `BancEssai` ajoutée (téléportation, vision totale). Choix : les classes d’agent du domaine sont testées par la couche *Agents* ; les procédures, elles, ont besoin d’un participant rapide et indépendant. **Pas de client scripté « humain »** : une étape réservée aux rôles humains n’est pas jouée (avertissement explicite).
6. **Horloge non accélérée** : le serveur n’a pas d’horloge injectable ; seul le déplacement est accéléré. Durée d’un banc complet : ≈ 14 s (8 s d’observation des agents).
7. **`XR_SANDBOX=1`** : variable lue par `index.js` et `admin.js`, qui soustrait l’administration **du serveur éphémère** aux droits du domaine candidat (sans quoi un domaine à `Admin` restreint empêcherait le banc de le piloter). Ajout nécessaire à « même code que le vrai serveur » ; sans la variable, aucun effet. `BIND_HOST` (défaut `0.0.0.0`) est ajouté pour la même raison : écoute en boucle locale.
8. **Une contrainte de classe violée est un échec** (le moteur ne l’impose pas, mais l’état initial incohérent avec un invariant du modèle est une erreur de modèle) ; non évaluable : avertissement.
9. **Rôles forcés = exactement ceux demandés** : ni les rôles de session, ni le droit d’éditeur donné par `a:grant`, ni les **affectations de scène** ne s’y ajoutent. Un appareil forcé fixe la classe (le message `mode` avec une autre classe est ignoré) ; le **mode** d’affichage, lui, suit les vrais messages `mode` du client. Une session de test **prend fin au changement de domaine**.
10. **Le billet vient avec une adresse `/?ticket=`** ouverte dans un onglet ; une reconnexion n’est jamais une session de test (badge « TERMINÉE »).
11. **Garde de sécurité du lot A conservée telle quelle** (`system.test.mjs`, analyse statique : aucun code serveur ne lit l’appareil pour décider). Pour y satisfaire sans l’affaiblir, les gestes du lot 3 qui manipulent une déclaration d’appareil vivent dans `public/js/system.js` (`declarationFields`, `withoutDeclaration`, `forceDevice`, `forcedDeviceView`, `recordedDevice`, `describeForcedDevice`) et le champ de la demande de billet s’appelle `device` (le `hello` garde `system`).
12. **Tests existants modifiés : un seul** — `permissions.test.mjs` : `CONTROLLED_ACTIONS` est maintenant « joueurs + administration + monitoring **+ niveau modèle** » (le vocabulaire gagne `a:bench` et `a:testsession`) ; la convention « préfixe `a:` » s’étend à `META_ACTIONS`. Rien d’autre n’a changé.
13. **Domaines versionnés vérifiés** : `npm run derive:example` régénère `monde-initial` à l’identique ; les trois domaines ont les listes complètes du lot 2 ; le banc de chacun **réussit avec le statut « ok »** (aucun avertissement, seulement des remarques d’information). La remarque « domaines dérivés avant le lot : à régénérer » est détectée par la couche *Rôles* (liste du `Participant` plus courte que l’originale).

### 21.3 Ce qui n’est PAS fait (hors périmètre)

Plusieurs mondes simultanés, génération assistée par modèle de langage, éditeur graphique du modèle, interaction par appareil (étapes 2 à 4), `Role.deviceKinds`, enforcement bloquant des procédures, nouvelles actions 3D. Ni restauration de sauvegarde depuis l’interface, ni client scripté « humain » dans les procédures, ni horloge accélérée.

### 21.4 Non vérifié

- **Casque, smartphone, tablette réels** : jamais. « Jouer en tant que… » a été vu dans le navigateur intégré (copie de `data/`, domaine `monde-agents`) : billet créé depuis le panneau, onglet ouvert, badge « SESSION DE TEST · rôle : Participant · appareil : smartphone / desktop », rôles et actions effectives lus dans l’état du client, appareil enregistré par le serveur et marque TEST au monitoring — avec l’émulation `mobile` du navigateur (agent utilisateur Android) ; **pas** dans un vrai téléphone ; l’**aspect** du badge sur un petit écran n’a été corrigé qu’après une capture (non revue).
- **Un rôle restreint « vu à l’écran »** : le refus de `select` pour un rôle `Lecteur` est vérifié côté serveur (protocole), pas par une capture du client.
- **Charge** : le banc a été mesuré sur trois domaines de 24 objets, 1 à 3 agents ; jamais sur 200 objets et 20 agents (la fenêtre de 8 s et le budget du moteur d’agents y seraient à surveiller).
- **Linux / macOS** : processus fils, `kill` et suppression de dossier testés sous **Windows** seulement.
- **Interface** : pas de test automatisé du panneau (le protocole et le rapport le sont) ; les boutons « Exporter », « Charger pour de bon » et « Annuler » n’ont pas été essayés à la souris.

---

## 22. Lot B : réalisé et écarts (stéréotype utilisateur-système, étape 2 : l'appareil dans le modèle)

**Le domaine (M1) peut déclarer des classes d'appareil et limiter un rôle à certains appareils ; les expressions lisent l'appareil.** Spécification complète : **[15 § 9](15-appareil-utilisateur-systeme.md)**. Décisions de l'utilisateur appliquées : **le périphérique déclaré ne donne jamais de privilège** (il retire ou adapte), pas d'`allowedActions` par classe d'appareil (les droits restent liés au rôle seul), `tablet` distincte de `smartphone`, AR = classe conservée avec `mode = ar`, casques non distingués, `event.device` rempli par le serveur.

### 22.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| M1 | `public/js/metamodel.js` | `devices[]` (`DeviceClass` : `id`, `kind`, `extends`, `capabilities`, `tags`, `description`) et `Role.deviceKinds`, validés avec chemin JSON + cause ; `resolveDevice`, `resolvedDevices`, `deviceChain`, `unreachableRoles` ; héritage `extends` (cycles et `kind` incompatible refusés) |
| Droits | `public/js/metamodel.js` | `heldFromDevice`, `effectiveRoles` (filtre d'appareil), `roleFilterByDevice`, `inactiveRolesOf` ; `roleMatrix` expose `deviceKinds` |
| Appareil lu pour un droit | `public/js/system.js` | `deviceOf(user)` : **la seule** lecture de `user.system` par les droits (copie normalisée) |
| Expressions | `public/js/expr.js` | fonction `hasCap` (13e de la liste blanche), erreur d'analyse `unknown-capability` ; budget et sûreté inchangés |
| Moteurs | `server/world.js`, `activity.js`, `behavior.js`, `agents.js` | `actor.device` (objet ou `null`), `event.device` rempli par le serveur, rôles lus filtrés par appareil, agents sans appareil |
| Serveur | `server/index.js`, `admin.js`, `domain.js` | refus `forbidden` avec `cause: 'device'`, `inactiveRoles` dans `welcome` / `domainChanged` / `perm`, `perm` quand un changement de mode change les droits, journal de démarrage |
| Client | `public/js/main.js` | message de refus et ligne de journal expliquant le rôle non tenu (aucune adaptation d'interface) |
| XMI | `tools/xmi-lib.mjs` | stéréotype `«systemUser»` (`Class` ou `Actor`), étiquette `deviceKinds` de `«roleClass»`, import tolérant, export et aller-retour |
| Banc d'essai | `server/domaincheck-model.js`, `server/bench.js` | couche « appareils » : cohérence rôles / appareils, expressions ; partie dynamique adaptée à un modèle qui dépend de l'appareil |
| Outil | `tools/roles.mjs` | indique les rôles tenus par appareil |
| Exemple | `docs/guide/exemples/labo-appareils.*` | quatre appareils, un rôle limité, `hasCap` dans une précondition |
| Tests | `device-model.test.mjs` (**137**), `device-model-e2e.test.mjs` (**51**) | voir `npm test` (31 suites) |

### 22.2 Le point délicat : retirer un rôle sans jamais élargir les droits

Les droits sont l'union des rôles ; une liste d'actions vide veut dire « tout » ; un rôle inconnu n'est pas restreint ; aucun rôle effectif veut dire « rien ». Le filtre d'appareil retire le rôle de la liste des rôles effectifs (il ne le vide pas, il ne le remplace pas), si bien que les droits **ne peuvent que diminuer** ; un acteur privé de tous ses rôles a `actions: []`. Propriété vérifiée sur plus de 700 combinaisons ; détail en [15 § 9.3](15-appareil-utilisateur-systeme.md).

### 22.3 Écarts avec la fiche (`todo/stereotype-utilisateur-systeme.md`)

1. **`actor.device` devient un objet** (avant : la chaîne `desktop` / `xr`, jamais documentée comme lisible). Seul changement visible hors domaines qui déclarent des appareils ; signalé par le banc d'essai.
2. **`Role.deviceKinds` cite les classes du vocabulaire**, pas les `id` de `devices[]`.
3. **Non déclaré = rôle limité non tenu ; agent et interface = tenus comme avant.**
4. **Pas de `Property.editableOn`, `interaction.byDevice`, `AgentClass.simulates`** (étapes 3 et 4, volontairement non faits ; `editableOn` et `byDevice` sont faits au lot C, § 23).
5. **Un test du lot A modifié à dessein** (`system.test.mjs` § 6 : la règle « world.js ne connaît pas l'appareil » devient « il ne le lit que par `deviceOf` »), un du lot 3 (`domaincheck.test.mjs` § 11) et la liste blanche de fonctions (`expr.test.mjs`).

### 22.4 Non vérifié

Aucun casque ni téléphone réels ; aucun modeleur UML réel pour `«systemUser»` ; l'interface du joueur avec un rôle non tenu (seulement le protocole).

## 23. Lot C : réalisé et écarts (stéréotype utilisateur-système, étape 3 : l'interaction s'adapte à l'appareil)

**Le domaine (M1) peut régler l'interaction par classe d'appareil et exiger des capacités pour modifier une propriété ; le client applique ces réglages ; l'aide suit la classe d'appareil et le mode.** Spécification complète : **[15 § 10](15-appareil-utilisateur-systeme.md)**. Règle inchangée : l'appareil est déclaré par le client, il **adapte ou restreint, il ne donne jamais un droit**. Sans domaine qui les déclare, le comportement est identique à celui d'avant.

### 23.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| M1 | `public/js/metamodel.js` | `interaction.byDevice` (liste blanche de 9 réglages bornés ; clés : classes du vocabulaire ou `devices[]`), `Property.editableOn` ; `INTERACTION_SETTINGS`, `checkInteractionSetting`, `sanitizeInteraction`, `withInteractionDefaults`, `interactionFor` (héritage `extends`, capacités), `editableOnDevice`, `missingCaps` |
| Serveur | `server/domain.js`, `world.js`, `index.js` | `mayEditOn` ; `setParam` refusé `forbidden` / `cause: 'capability'` (journal, enregistrement) ; `interaction` dans `welcome` / `domainChanged` / `perm` (seulement s'il y en a) ; `perm` quand un changement de mode change les réglages ; journal de démarrage |
| Client | `tooltip.js`, `panel3d.js`, `controls.js`, `scene.js`, `main.js`, `help.js`, `index.html` | échelle de l'info-bulle et du pupitre, hauteur, retour de survol, `morph`, pointage au réticule, vitesses ; règle de modifiabilité **remplacée** par `editableOnDevice` ; saisie de texte ; aide selon classe et mode |
| Banc d'essai | `server/domaincheck-model.js`, `bench.js` | réglages inconnus, propriétés qu'aucun appareil ne peut modifier (avertissements) ; partie dynamique : réglages servis et refus par capacité |
| XMI | `tools/xmi-lib.mjs` | `editableOn` (étiquette de «xrProperty»), `interactionByDevice` (JSON, étiquette de «xrDomain») ; aller-retour identique |
| Exemple | `docs/guide/exemples/labo-interaction.*` | smartphone, casque, `casque-mains`, Note à `text-input` |
| Tests | `interaction-device.test.mjs` (**138**), `interaction-device-e2e.test.mjs` (**60**) | voir `npm test` (33 suites) |

### 23.2 Écarts avec la fiche

Détail : [15 § 10.8](15-appareil-utilisateur-systeme.md). En bref : `byDevice` au niveau du **domaine** (pas de la classe) ; `editableOn` = capacités exigées **toutes**, **vide = règle d'avant** (une chaîne reste en lecture seule tant que le domaine ne déclare pas `editableOn`) ; `pointing: 'ray'` = centre de l'écran en 2D ; pas de joystick tactile ; un test existant modifié (`domaincheck.test.mjs` § 11) ; lignes « manettes » du tableau Commandes cachées sur smartphone / tablette.

### 23.3 Non vérifié

*(Le défaut préexistant `writableBy` cité ici est corrigé au lot E, § 25.)* Aucun casque, téléphone ni tablette réels ; l'émulation « tablette » du navigateur intégré n'est pas détectée comme tablette ; VR et AR jamais vus. Défaut préexistant non corrigé : `Property.writableBy` ne tient pas compte des rôles assignés par la scène (voir [15 § 10.9](15-appareil-utilisateur-systeme.md)).


## 24. Lot D : réalisé et écarts (stéréotype utilisateur-système, étape 4 : procédures, agents, banc d'essai)

**Une étape de procédure peut exiger un appareil (observé, jamais imposé), une classe d'agent peut en simuler un, l'analyse compare les procédures par appareil et par mode, et le banc d'essai joue « en tant que casque XR » avec un appareil forcé et marqué.** Spécification complète : **[15 § 11](15-appareil-utilisateur-systeme.md)**. L'appareil est maintenant **complet** (étapes 1 à 4) ; il ne donne **jamais** un droit.

### 24.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| M1 | `public/js/metamodel.js` | `deviceKinds` / `requiresCaps` sur `Procedure` et `Step` (cumul ET : classes = intersection, capacités = union), `AgentClass.simulates` ; `stepNeeds`, `mergeNeeds`, `deviceFitness` (états `free`, `ok`, `mismatch`, `undeclared`) |
| Vocabulaire | `public/js/system.js` | `simulatedDevice`, `simulatedLocomotion`, `hasDevice`, `kindLabel` |
| Procédures | `server/activity.js` | faisabilité avec l'appareil (`baseOk`), `step.start.device`, `step.end.device`, événement `step.device`, `procedure.end.offDevice`, `needs` dans l'en-tête |
| Agents | `server/agents.js`, `world.js`, `behavior.js`, `index.js` | appareil simulé (fiche, `actor.device`, rôles à `deviceKinds`), locomotion déduite, `speedScale` / `lookSpeed` / `hoverFeedback`, monitoring, `join.simulates` |
| Analyse | `server/analysis.js` | `procedures[].byDevice`, `runs[].devices`, `byDevice.simulated`, `byDevice.forced`, `offDevice`, colonnes CSV conditionnelles |
| Banc d'essai | `server/domaincheck-model.js`, `bench.js`, `public/js/admin.js` | 10 constats statiques, participants simulés qui simulent un appareil, billet forcé joué dans le serveur éphémère, menu d'appareil et raccourcis |
| Session de test | `server/index.js` | marque `forced`, mode forcé qui tient |
| Client / monitoring | `main.js`, `monitor.js` | badge « appareil FORCÉ », « (forcé) », « (simulé) », tableau « Procédures par appareil et par mode » |
| XMI | `tools/xmi-lib.mjs` | étiquette `simulates` de «agentClass» (aller-retour identique) ; exigences de procédure hors XMI (pas de profil de procédure) |
| Exemple | `docs/guide/exemples/labo-casque.*`, `empreinte-agents.mjs`, `comparer-appareils.mjs` | + chapitre 6 § 8 du guide (sorties rejouées) |
| Tests | `procedure-device.test.mjs` (**132**), `procedure-device-e2e.test.mjs` (**51**), `fixtures/agent-harness.mjs` | voir `npm test` (35 suites) |

### 24.2 Écarts avec la fiche

Détail : [15 § 11.9](15-appareil-utilisateur-systeme.md). En bref : exigences cumulées procédure ET étape ; l'étape n'est **pas** bloquée (seuls les agents l'évitent) ; `simulates` = une des cinq classes (pas un `id` de `devices[]`) ; agent sans `simulates` : rôles tenus comme au lot B ; **mode forcé qui tient** dans une session de test ; exigences de procédure hors XMI. Tests existants modifiés à dessein : `system-e2e.test.mjs` § 7 (champs nouveaux retirés de la comparaison) et `interaction-device.test.mjs` § 9 (`agents.js` lit les réglages) ; aucune attente d'équivalence.

### 24.3 Non vérifié

Aucun casque, téléphone ni tablette réels ; un appareil forcé ou simulé n'est pas un appareil. L'interface d'administration (menu, raccourcis, boutons grisés, billet, badge) a été regardée à la main, pas testée automatiquement. Défaut préexistant non corrigé : `Property.writableBy` ignore les rôles assignés par la scène (§ 23.3).

## 25. Lot E : réalisé et écarts (`writableBy` et rôles de scène ; représentation par appareil)

**Le défaut préexistant « `writableBy` ignore les rôles affectés par la scène » est corrigé (une seule résolution des rôles effectifs pour les droits d'agir et d'écrire), et le domaine peut régler la qualité du rendu par classe d'appareil (`representation.byDevice`), appliquée par le client sans toucher à l'état partagé.**

### 25.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| Correctif | `server/world.js`, `server/index.js`, `server/bench.js`, `public/js/main.js` | `World.effectiveRolesOf` / `mayWrite` (même résolution que `mayDo`), utilisés par `setParam` et `checkPatch` ; champ `effectiveRoles` (absent s'il égale `roles`) dans `welcome` / `domainChanged` / `perm` ; info-bulle et banc dynamique lisent les rôles effectifs |
| Exemples | `labo-interaction.xrm.json`, `labo-casque.xrm.json` | contournement `Participant` retiré de `writableBy` ; empreintes `26fcf322` / `615ff158` inchangées |
| M1 | `public/js/metamodel.js` | `representation.byDevice` (liste blanche de 4 réglages bornés : `maxPixelRatio`, `xrScale`, `materials`, `animations`) ; `REPRESENTATION_SETTINGS`, `representationFor`, `hasDeviceRepresentation`, `withRepresentationDefaults` ; lecture et résolution **communes** avec `interaction.byDevice` (`readByDevice`, `byDeviceFor`) |
| Serveur | `server/domain.js`, `index.js` | `Domain.representationFor` ; champ `representation` (partiel, absent sans bloc) avec les droits ; `perm` au changement de mode ; journal de démarrage |
| Client | `public/js/materials.js`, `scene.js`, `main.js` | `createMaterial(def, 'light')`, `lightenOriginal`, `SceneObjects.setRepresentation` (matériaux refaits, mouvements et clips), `applyRepresentation` (rapport de pixels plafonné, résolution XR entre deux séances, ligne de journal locale) |
| Banc d'essai | `server/domaincheck-model.js`, `bench.js` | réglage inconnu = avertissement, entrée vide, classe non déclarée ; vérification dynamique de la qualité servie |
| XMI | `tools/xmi-lib.mjs` | étiquette JSON `representationByDevice` ; aller-retour identique |
| Exemple | `docs/guide/exemples/labo-interaction.*` | smartphone, tablette, casque ; Lentille vernie, Miroir métallique et animé ; chapitre 6 § 7 du guide |
| Tests | `writableby.test.mjs` (**55**), `writableby-e2e.test.mjs` (**33**), `representation.test.mjs` (**99**), `representation-e2e.test.mjs` (**50**) | voir `npm test` (39 suites) ; chacune échoue sans le code du lot |

### 25.2 Écarts avec la fiche

Détail : [15 § 12.9](15-appareil-utilisateur-systeme.md). En bref : bloc `representation` **séparé** de `interaction` (le rendu n'est pas de l'interaction), **pas de réglage d'ombres** (aucune ombre dessinée) ni d'anticrénelage (fixé à la création du contexte), `maxPixelRatio` = plafond, `xrScale` effectif d'une séance à l'autre, `animations: 'reduced'` = clips arrêtés mais mouvements calculés conservés ; `checkPatch` (administration) lit aussi les rôles effectifs.

### 25.3 Non vérifié

Aucun casque, téléphone ni tablette réels ; vu à la main dans le navigateur intégré : ordinateur et émulation mobile (plafond de rapport de pixels, matériaux, journal, info-bulle d'édition) ; **non vu** : `animations` à l'œil (1 image par seconde dans le navigateur intégré), `xrScale` et VR, tablette. Le gain réel des niveaux de qualité n'a pas été mesuré. Voir [15 § 12.10](15-appareil-utilisateur-systeme.md).

## 26. Lot G : réalisé et écarts (génération assistée par modèle de langage, variante A)

**Variante A seule (décision de l’utilisateur) : un outillage hors application qui prépare la consigne à coller dans l’assistant de son choix, vérifie la réponse collée comme un document hostile et renvoie un retour d’erreurs à recoller. L’application n’appelle aucun modèle, ne demande aucune clé et n’envoie rien.** Usage pas à pas : [18](18-generation-assistee.md) ; fiche : [`todo/generation-assistee.md`](../todo/generation-assistee.md).

### 26.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| M2 exporté | `public/js/metamodel.js` | `M2_KEYS` (clés permises des 26 concepts, mêmes listes que les avertissements « clé inconnue » du validateur), `M2_STRICT_ONLY`, `M2_BOUNDS`, `ARG_NAME`, `CARDINALITY` : constantes qui remplacent les listes et bornes écrites en ligne (refactorisation sans changement de comportement : `metamodel.test.mjs` et `equivalence.test.mjs` inchangés et verts) |
| Schéma JSON | `tools/m2-schema.mjs`, `tools/json-schema-lite.mjs` | domaine et scène en JSON Schema draft 2020-12, **construits** depuis ces constantes (un concept dont les clés diffèrent de `M2_KEYS` fait échouer la construction) ; validateur maison du sous-ensemble employé ; `npm run m2-schema` |
| Consigne | `tools/llm-prompt.mjs` | rôle, format, 12 règles (fonctions de `expr.js`, actions de `server/actions.js`, vocabulaires et bornes du M2), résumé tiré du schéma (ou schéma complet avec `--schema`), 3 exemples relus des domaines versionnés, description bornée ; taille affichée et bornée (60 000) ; `npm run llm-prompt` |
| Vérification | `tools/llm-lib.mjs`, `tools/llm-check.mjs` | lecture et extraction bornées (`LLM_LIMITS`), refus de `__proto__` / `constructor` / `prototype`, repérage de code (JavaScript, GLSL), actions opaques enregistrées, `validateDomain` + `validateScene` + schéma, banc d’essai statique ; rapport, retour d’erreurs (chemin, cause, consigne de correction), écriture seulement si valide, dans un dossier de sortie (`generation-sortie/` par défaut, ignoré par Git, jamais d’écrasement sans `--force`), rien n’est chargé ; `npm run llm-check` |
| Mesure | `tools/llm-eval.mjs` | taux valides au premier essai et après réparation sur un dossier de cas ; signale les réponses écrites à la main ; `npm run llm-eval` |
| Jeu d’essai | `docs/guide/exemples/generation/` | 9 descriptions et 14 réponses **écrites à la main** (valide d’emblée, corrigée après 1 ou 2 retours, hostiles, texte libre) avec `attendu.json` |
| Tests | `m2-schema.test.mjs` (**160**), `llm.test.mjs` (**117**), `llm-e2e.test.mjs` (**21**), garde `no-network.mjs` | voir `npm test` (42 suites) ; chacune échoue sans le code du lot ; aucun appel réseau (garde chargée dans le test **et** dans chaque outil lancé) |

### 26.2 Écarts avec la fiche

- **Schéma plus strict que le validateur** : clé inconnue refusée (le validateur l’ignore avec un avertissement, ou en silence pour `M2_STRICT_ONLY`), `shader.code` et préréglage `custom` exclus, bornes de matériaux et de réglages (que `shared.js` ramènerait en silence) refusées. Ce qui reste au seul validateur : expressions, références croisées, règles entre champs (liste testée dans `test/m2-schema.test.mjs` § 5, détail en [18 § 2](18-generation-assistee.md)).
- **Actions opaques** contrôlées dans **toutes** les machines de la réponse (le chargeur ne les vérifie que dans les machines actives) ; une couche du banc statique en échec rend la réponse non valide, un avertissement du banc reste un avertissement.
- **Équivalence** : une seule attente modifiée, `test/guide.test.mjs` attend les documents 00 à **18** (au lieu de 17) pour le nouveau document 18.
- Étape 3 de la fiche (mesure réelle) **préparée** seulement : `llm-eval` et la marche à suivre ([18 § 6](18-generation-assistee.md)) ; variante B non commencée (décision à venir).

### 26.3 Non vérifié

**Aucun vrai modèle de langage n’a été interrogé** : les taux de `llm-eval` sur le jeu d’essai (22 % puis 67 %) ne disent rien d’un assistant réel ; la consigne n’a été essayée par aucun. Le domaine produit par l’exemple rejoué a été chargé par le serveur (`DOMAIN=`, données temporaires) et passé au banc complet, mais pas regardé dans un navigateur ni un casque. Le garde-fou « écriture hors du dossier de sortie » est redondant avec le contrôle des identifiants (aucune mutation ne l’atteint).

## 27. Lot M1 : réalisé et écarts (contraintes de classe imposées par le moteur)

**Les `constraints` d'une classe, jusqu'ici analysées et évaluées par le banc d'essai seulement, peuvent être IMPOSÉES par le serveur : opt-in par la classe (`enforceConstraints: true`). Sans cette clé, rien ne change.** Description complète : [09](09-comportements-et-contraintes.md) § 9 ; guide : [chapitre 5](guide/05-environnements-domaines.md) (« Imposer une contrainte »).

### 27.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| M2 | `public/js/metamodel.js`, `tools/m2-schema.mjs` | clé de classe `enforceConstraints` (booléen ; gardée seulement si vraie ; avertissement sans contrainte) ; ajoutée à `M2_KEYS.class` et au schéma JSON |
| Compilation et contrôle | `server/constraints.js` (nouveau), `server/domain.js` | `compileEnforced` (classe → contraintes imposées ; une contrainte est imposée par la classe qui la **déclare**, pour elle et ses filles ; identifiant `Classe.constraints[j]` ; drapeau « lit `world` ») ; `checkConstraints` (évaluation `expr.js`, 2 000 nœuds par contrainte, 100 000 par contrôle ; satisfaite seulement si `true`) ; `Domain.enforced`, `Domain.enforcing` |
| Monde | `server/world.js` | contrôle sur l'état APRÈS changement, retour exact à l'état d'avant en cas de violation : `setParam` (joueur, agent), `updateObject` (`a:set`, tout le patch), `addObject` (identifiant rendu) ; `violationsIfAdded` (génération, sur un monde à part) ; `assertConstraints` : état initial (constructeur), monde conservé (`candidate` avec `keepFrom`), `world.json` relu (index.js) → `DomainError` (chemin + contrainte) ; option `checkConstraints: false` pour le banc ; vues : celles du moteur en service (`world.views`), sinon un moteur privé |
| Machines | `server/behavior.js` | à la fin d'un dispatch, contrôle des entités dont une propriété ou l'état a changé (et des contraintes qui lisent `world`) ; violation → annulation comme une action en échec (`action-failed` + `cause`, `constraint`, `entity`) ; diagnostic avec `cause` |
| Serveur, administration, client | `server/index.js`, `server/admin.js`, `public/js/main.js` | `deny` avec `cause: 'constraint'`, `constraint`, `message` (et `action`, `property` pour un réglage) ; journal (`interaction`, `constraint`, `admin`) ; enregistrement `deny` (joueur, agent, administration, génération) ; génération refusée avant tout changement (aperçu compris) ; démarrage arrêté (code 1) si l'état initial ou `world.json` viole, avec le conseil `DOMAIN_RESET=1` ; le client affiche le message (journal, bulle en casque) |
| Banc d'essai | `server/domaincheck.js`, `server/domaincheck-model.js`, `server/bench.js` | statique : `constraint-enforced` (erreur, « le serveur refusera de charger ») distinct de `constraint-violated` ; simulation : annulation par contrainte = info `sim-constraint-refusal` ; dynamique : réglages violants prévus par un monde local et rejoués sur le serveur éphémère (`enforced-checked`, `enforced-not-refused`, `enforced-wrongly-refused`) ; part dynamique non jouée si l'état initial viole |
| XMI | `tools/xmi-lib.mjs` | étiquette `enforceConstraints` de «entityClass» (import, avertissement si illisible, export) ; aller-retour testé |
| Exemple | `docs/guide/exemples/labo-contraintes.xrm.json` / `.xrs.json` | le laboratoire du guide : contrainte imposée sur `Lentille` (« réglée ⇒ ≤ 25 °C ») avec une machine qui réchauffe la lentille prise, contrainte observée sur `Miroir` ; passe le banc (« ✔ OK », 4 refus prévus et obtenus sur 6 réglages) |
| Tests | `test/constraints.test.mjs` (**49**), `test/constraints-e2e.test.mjs` (**31**, relancé 3 fois) | `npm test` passe à 44 suites ; script `npm run test:constraints` ; chaque nouveau test échoue sans le code du lot (vérifié sur une copie de l'arbre d'avant le lot, avec les seuls nouveaux tests et l'exemple : unitaire 14 échecs puis arrêt sur exception, e2e 23 échecs sur 31 ; ce qui passe encore, ce sont les cas d'équivalence et d'acceptation) |

### 27.2 Décisions et écarts

- **Forme de l'opt-in** : une clé **de classe** plutôt qu'un drapeau par contrainte (qui aurait changé le format texte des contraintes, l'XMI et le schéma) ou un réglage de domaine (trop grossier) — raisons détaillées en [09](09-comportements-et-contraintes.md) § 9.1.
- **Refus prudent** : une contrainte imposée **non évaluable** (erreur de type, budget) compte comme violée — le banc d'essai, lui, n'en fait qu'un avertissement pour une contrainte observée.
- **État initial** : refus au chargement (comme un modèle invalide), y compris un `world.json` sauvegardé qui violerait une contrainte devenue imposée (le serveur s'arrête et conseille `DOMAIN_RESET=1`). Le contrôle est fait par `World` (constructeur, `candidate`), pas par `loadDomainDocs` : `npm run derive -- --verify` ne le voit pas.
- **Raisons de refus** : un réglage refusé garde la raison `invalid` (la valeur ne convient pas) ; une transition, `action-failed` ; la cause est dans le champ `cause`. Champs ajoutés **seulement** quand un domaine impose une contrainte (règle « on n'ajoute que si un domaine le déclare »).
- **Génération** : l'état final est contrôlé sur un monde à part, puis les objets sont ajoutés **sans** recontrôle un à un (un état intermédiaire peut violer une contrainte qui lit `world`) ; **annuler / rétablir** une génération n'est pas recontrôlé.
- **Agents** : ils ne prévoient pas les contraintes imposées (ils essaient, sont refusés comme un joueur, et écartent l'objet comme pour tout refus).
- **Équivalence** : aucune attente de test existante modifiée ; sans `enforceConstraints`, aucun contrôle n'a lieu (`Domain.enforcing` faux).

### 27.3 Non vérifié

L'affichage du refus côté joueur (journal, bulle en casque) et le message dans l'interface d'administration n'ont été vus **ni dans un navigateur ni dans un casque** (vérifiés par les messages du protocole seulement). Coût du contrôle sous charge non mesuré (en particulier une contrainte qui lit `world` sur beaucoup d'objets). Étiquette XMI jamais lue depuis un vrai modeleur UML.

## 28. Lot M2 : réalisé et écarts (procédures imposées)

**Une procédure, jusqu'ici seulement observée (les actions hors procédure étaient comptées comme des détours), peut être IMPOSÉE : opt-in par la procédure (`enforceSteps: true`). Pendant une de ses exécutions, une sélection, une désélection ou un réglage d'un participant qu'aucune étape active n'attend est refusé. Sans cette clé, rien ne change.** Description complète : [10](10-activites-et-procedures.md) § 11 ; guide : [chapitre 5](guide/05-environnements-domaines.md) (« Imposer une procédure »).

### 28.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| M2 | `public/js/metamodel.js`, `tools/m2-schema.mjs` | clé de procédure `enforceSteps` (booléen ; gardée seulement si vraie) ; `ENFORCED_ACTIONS` (select, deselect, setParam) et `isEnforceableStep` ; avertissement pour une étape imposée dont l'action n'est pas contrôlable ; schéma JSON |
| Moteur | `server/activity.js` | `enforcing` ; `permits(ev)` examine l'action **avant** qu'elle soit appliquée : acteur concerné = participant d'une exécution en cours d'une procédure imposée qui tient un de ses rôles ; permise si une étape active l'attend (action, classe `on`, rôle de l'étape, préconditions pour cette entité, appareil si l'étape en exige un) ; sinon `{ procedure, run, steps, step?, message, device? }` ; compteur `refusals` (exécution, `procedure.end`, vue d'ensemble) ; `definitions()` et `overview()` marquent `enforceSteps` |
| Serveur, client | `server/index.js`, `public/js/main.js` | `procedureGate` sur `select`, `deselect`, `setParam` (joueurs et agents : même chemin), après les droits du rôle, avant le monde ; `deny` `forbidden` + `cause: 'procedure'`, `procedure`, `steps`, `step?`, `property?`, `message` ; journal (catégorie `procedure`, limité par joueur) ; enregistrement `deny` (+ `runId`, `device`) ; journal de démarrage « imposée » et de fin « N action(s) refusée(s) » ; le client affiche le message (journal, bulle en casque) |
| Agents | `server/agents.js` | un refus de procédure met la cible de côté dès le premier refus et abandonne le reste du plan (prendre, régler ; lâcher reste tenté) : pas de boucle ; un agent en mode `procedure` n'est jamais refusé (il ne choisit que des étapes faisables) |
| Analyse | `server/analysis.js` | seulement pour une procédure imposée : `refusals`, `refusalList` par exécution, `refusals` par étape (pendant qu'elle était active), `refusalStats { total, byStep, byDevice, byAction }` par procédure, `refusals` dans `byActor` / `byKind` ; colonne `refusals` à la fin de `procedures.csv` et `steps.csv` |
| Banc d'essai | `server/domaincheck-model.js`, `server/bench.js` | statique : `enforced-dead-end` (erreur : étape imposée qu'aucun participant ne peut faire), `enforced-no-time-limit`, `enforced-step-uncontrollable` (avertissements) ; couche appareils : « REFUSÉE » au lieu d'« observé » pour une étape imposée ; dynamique : `dynEnforcedSteps` (hors étape refusé, attendu accepté, appareil inadapté refusé) |
| XMI | — | les procédures n'ont pas de profil UML : `enforceSteps` reste dans le M1 JSON (documenté en [10](10-activites-et-procedures.md) § 11.1) |
| Exemple | `docs/guide/exemples/labo-procedure.xrm.json` / `.xrs.json` | `Calibrer` (prendre, régler, poser ; imposée), `InspectionVR` (imposée, exige un casque), contrainte imposée du lot M1 sur `Lentille`, un agent `OperateurPoste` ; banc « ⚠ » (avertissements attendus : liste du rôle `Participant` restreinte, agent ordinateur qui ne peut pas faire l'inspection en casque), procédures « ✔ » : 2/2 hors étape refusés, 2/2 attendus acceptés, appareil inadapté refusé ; empreinte d'agents `91789452` (4 actions, succès) |
| Tests | `test/procedure-enforce.test.mjs` (**67**), `test/procedure-enforce-e2e.test.mjs` (**37**, relancé 3 fois) | `npm test` passe à 46 suites ; script `npm run test:procedure-enforce` ; chaque nouveau test échoue sans le code du lot (vérifié sur une copie de l'arbre d'avant le lot avec les seuls nouveaux tests et l'exemple : la suite unitaire s'arrête à l'import — et, avec les seuls fichiers M2 du lot, sur l'exception du premier appel à `permits` après les 10 vérifications du méta-modèle — ; e2e 17 échecs sur 27 avant l'exception, ce qui passe encore étant les cas d'acceptation et d'équivalence) |

### 28.2 Décisions et écarts

- **Forme de l'opt-in** : une clé **de procédure**, pas d'étape : le refus porte sur l'ensemble des étapes actives d'une exécution ; même logique que `enforceConstraints` (qui déclare la règle décide qu'elle est imposée) — [10 § 11.1](10-activites-et-procedures.md).
- **Actions contrôlées** : sélection, désélection, réglage seulement (ce que les étapes savent observer) ; le pupitre de l'éditeur, les machines, l'administration et le MetaAdmin ne sont jamais contrôlés.
- **« Permis »** : une étape active l'attend avec rôle, classe, préconditions et appareil ; la postcondition n'est **pas** exigée (une tentative ratée reste une tentative). Plusieurs exécutions imposées : il suffit d'**une** étape active de l'une d'elles.
- **Ordre des contrôles** : droits du rôle → procédure → règles du monde → contraintes imposées ; un objet inconnu n'est pas examiné par la procédure (raison habituelle du monde). Conséquence : une action hors étape **et** contraire à une règle du monde (non-propriétaire, valeur invalide) est refusée avec la cause `procedure`.
- **Réglage sans changement** : examiné avant d'être appliqué, il est refusé hors étape (avant, il était silencieux).
- **Raison** : `forbidden` (comme un droit) ; la cause est dans `cause` ; champs ajoutés seulement quand un domaine impose une procédure.
- **Analyse** : un refus compte pour **chaque** étape active à ce moment-là (`byStep` peut donc dépasser `total` en cas de branches parallèles) ; l'appareil vient du `deny` (classe déclarée), `agent` pour un agent sans appareil simulé.
- **Écart trouvé en écrivant l'exemple** : procédure imposée + contrainte imposée peuvent **bloquer** un participant (il tient une lentille trop chaude : « régler » est refusé par la contrainte, « poser » par la procédure). Testé et documenté ([10 § 11.6](10-activites-et-procedures.md)) ; non résolu (délai, arrêt ou administration seulement) ; le banc d'essai ne le prévoit pas.
- **Équivalence** : aucune attente de test existante modifiée ; sans `enforceSteps`, `permits` n'est même pas appelé (`activity.enforcing` faux) ; empreintes d'agents `26fcf322` (`monde-agents`) et `615ff158` (`labo-casque`) inchangées.

### 28.3 Non vérifié

Le message de refus côté joueur (journal, bulle en casque) et dans le monitoring n'a été vu **ni dans un navigateur ni dans un casque** (vérifié par les messages du protocole seulement). Les refus d'un joueur réel sur une étape exigeant un casque n'ont été joués qu'avec des appareils **déclarés** par des clients simulés. Coût du contrôle sous charge (beaucoup d'exécutions individuelles en parallèle) non mesuré. Agents réactifs (machines `agentSelect`) refusés par une procédure : couverts par la même règle que les agents à but, non testés à part.

## 29. Lot M3 : réalisé et écarts (actions 3D des machines)

**Les actions 3D décrites par le M2 depuis la phase 1 (`move`, `spawn`, `despawn`, `playClip`), refusées jusqu'ici dans une machine active, s'exécutent. L'opt-in est la déclaration de l'action dans une machine active (avant : erreur de chargement) : un domaine qui ne les utilise pas se comporte à l'identique.** Description complète : [09](09-comportements-et-contraintes.md) § 10 ; guide : [chapitre 5](guide/05-environnements-domaines.md) (« Faire bouger la scène »).

### 29.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| M2 | `public/js/metamodel.js` | `IMPLEMENTED_ACTIONS` + `move`, `spawn`, `despawn`, `playClip` ; `ACTIONS_3D` (arguments permis de chacune) et `ARG_MODES` ; dans une machine **active** : argument inconnu, coordonnée manquante, `class` absente / inconnue / abstraite, `clip` absent, `relative` / `once` non booléens = erreurs avec chemin ; une machine seulement déclarée reste libre (comme avant) |
| Moteur | `server/behavior.js` | `execMove` (absolu / relatif, borné aux limites des objets, arrondi au mm), `execSpawn` (`World.addObject` de la classe, à la position de `at` décalée, libellé à gabarit, instance de machine démarrée), `execDespawn` (objet, instance et vue retirés ; `heldBy` si tenu avant l'événement), `execClip` (modèle animé seulement ; `once` + `clipAt`) ; annulation exacte (identifiant rendu, ordre de la scène rétabli) ; bornes `spawns` / `despawns` (8) par dispatch ; une entité qui se retire n'émet plus d'état ; `compileMachines` recontrôle arguments et classe ; contraintes imposées (M1) contrôlées sur l'objet apparu et, après un retrait, celles qui lisent `world` |
| Serveur | `server/index.js` | `objUpdate` (move, clip), `objAdd` (spawn), `objRemove` (despawn) ; enregistrement `scene` (`op` add / remove / move / clip, `cause: "model"`, `by`) et `deselect` `cause: "despawn"` pour le détenteur ; journal (catégorie `behavior`) ; sauvegarde du monde ; sélection d'un objet retiré par la machine : ni `sel` ni enregistrement de sélection |
| Client | `public/js/shared.js`, `scene.js`, `main.js` | `sanitizeAnim` garde `once` / `clipAt` valides (absents sinon : format d'avant) ; clip joué une fois depuis `clipAt` (heure du serveur) puis figé ; le glissement d'un `move` est celui qui existait pour l'administration |
| Analyse | `server/analysis.js` | `modelActionStats` / `modelActions` (seulement si présent) : nombres, apparitions par classe, durée de vie par objet |
| Banc d'essai | `server/domaincheck-model.js`, `server/bench.js` | statique : `move-out-of-world` (erreur), `spawn-never-removed`, `spawn-on-time`, `clip-not-animated` (avertissements), `actions-3d` (information) ; dynamique : objet retiré pendant le scénario, classes apparues jouées à leur tour, bilan `actions-3d-observed` |
| Génération assistée | `tools/llm-prompt.mjs` | la consigne liste les arguments permis des actions 3D (le schéma et la liste des actions exécutables en dérivent déjà) |
| XMI | — | rien à changer : une action est une ligne `kind clé=valeur` ; aller-retour des quatre actions testé |
| Exemple | `docs/guide/exemples/labo-actions3d.xrm.json` / `.xrs.json` | tiroir qui glisse (`move`), distributeur (`spawn`), échantillon jeté (`despawn`) ; banc ✔ « 2 apparitions (spawn), 1 disparition (despawn), 1 objet déplacé(s) (move) » |
| Tests | `test/actions3d.test.mjs` (**54**), `test/actions3d-e2e.test.mjs` (**25**, relancé 3 fois) | `npm test` passe à 48 suites ; `npm run test:actions3d` ; sans le code du lot (copie de l'arbre d'avant avec les seuls nouveaux tests et l'exemple) : la suite unitaire s'arrête à l'import ; avec le seul méta-modèle du lot, 20 échecs sur les 35 premières vérifications avant l'exception (les 14 qui passent sont la validation, c'est-à-dire le méta-modèle fourni, plus un refus attendu) ; e2e : 23 échecs sur 25 (passent : tenir un objet, aucune couche du banc en erreur) |

### 29.2 Décisions et écarts

- **Opt-in** : aucune clé nouvelle ; c'est l'usage de l'action dans une machine active, jusqu'ici une erreur de chargement. Aucun domaine qui se chargeait avant ne change.
- **Trois attentes de tests existants modifiées** (justification : elles affirmaient que ces actions étaient refusées) : `test/behavior.test.mjs` (deux chargements refusés : `playClip`, `spawn`, `despawn` remplacées par `grant`, `revoke`, `startStep`, toujours non exécutables ; le nombre d'actions exécutables passe de 7 à 11) et `test/expr.test.mjs` (§ 14 : même remplacement, liste des actions exécutables). Le jeu d'essai de la génération assistée (`generation/03-musee-vitrine/reponse-1.txt`, écrit à la main) utilisait `playClip` comme exemple d'action non exécutable : remplacée par `grant` (et la phrase de `reponse-2.txt`) ; la mesure `llm-eval` est inchangée (3 erreurs, réparé à l'essai 2).
- **`move` sans durée** : le saut est lissé par le client comme un déplacement de l'administration ; ni rotation ni échelle.
- **`spawn` relatif à une entité** (`at`, défaut `self`) plutôt qu'en coordonnées absolues : un distributeur, une graine, un objet qui se divise ; pas de variable pour viser l'objet créé.
- **Position hors du monde : échec, jamais ramenée** : une coquille se voit (et le banc l'annonce quand la coordonnée est littérale).
- **`playClip` sur une primitive : échec** (et annulation de l'événement) plutôt qu'ignoré ; le nom du clip n'est pas vérifié (le serveur ne lit pas les modèles).
- **Sélection d'un objet aussitôt retiré** : requête acceptée sans `sel` ni enregistrement de sélection (rien à tenir) ; seul le retrait est enregistré, avec l'acteur.
- **Droits** : aucune action de joueur nouvelle ; les actions 3D sont celles du modèle (comme `setProperty`).

### 29.3 Non vérifié

Le **glissement** du tiroir et le **clip joué une fois** n'ont été vus dans **aucun** navigateur ni casque : seuls les messages du protocole sont vérifiés ; aucun modèle importé avec des clips n'a servi (le calcul de l'image d'un clip « une fois » côté client n'est pas testé). Casque, téléphone, tablette jamais essayés. Coût d'une scène remplie par des `spawn` (jusqu'à 200 objets) non mesuré. Un `despawn` pendant une procédure ou par un agent n'a pas été joué à part (même chemin que le retrait par l'administration).

## 30. Lot diagrammes : réalisé et écarts

**Les diagrammes sont désormais GÉNÉRÉS depuis les sources de vérité (le domaine validé, `M2_KEYS`, les `import` du code), jamais dessinés à la main : ils ne peuvent plus diverger.** Les diagrammes de conception du § 3, dessinés à la phase 0, étaient périmés (il leur manquait `Device`, `byDevice`, `editableOn`, `enforceConstraints`, `enforceSteps` et toute la scène M0) ; ils sont gardés pour l’histoire, avec une note. Comme dans MASCARET (et l’article PRISME), l’expert du domaine lit des classes et des machines à états, l’ergonome des activités en couloirs par rôle. Guide : [chapitre 8](guide/08-reference-rapide.md) § 7.

### 30.1 Ce qui a été fait

| Élément | Où | Contenu |
|---|---|---|
| Outil | `tools/diagrams.mjs`, `npm run diagrams` | `<domaine.xrm.json>` : lecture bornée (2 Mo), **validation par `validateDomain` d’abord** (refus clair, code 1, aucun diagramme), puis une page Markdown : `classDiagram` (classes, « abstraite », stéréotypes, propriétés `+nom type = défaut unité · min…max`, ✎ `writableBy`, ⌨ `editableOn`, « observable », héritage, relations avec cardinalité et rôle, contraintes en note IMPOSÉES / observées, machine liée, classes d’appareil, agents, générateurs) ; un `stateDiagram-v2` par machine (états, entrée / sortie, transitions `événement · si garde · ⇒ effets`) ; un `flowchart` par procédure avec un sous-graphe par rôle (étapes, `next`, pré / postconditions, `preText`, `deviceKinds`, `requiresCaps`, `enforceSteps`, durée limite). `--m2` et `--components` ; `--out` |
| M2 | `tools/diagrams.mjs` (`m2Diagram`, `M2_ASSOCIATIONS`) | un `classDiagram` dont les classes sont les concepts de `M2_KEYS` (26), les attributs leurs clés ; une table de 47 associations (composition ou référence, cardinalité) placée **dans l’outil**, pas dans `metamodel.js` ; une association qui cite un concept ou une clé inexistants fait échouer la production ; annotations « M1 » / « M0 » |
| Composants | `tools/diagrams.mjs` (`componentGraph`) | `import` statiques, `export … from`, `import('…')` littéraux de `server/`, `public/js/`, `tools/` : 62 modules, 4 paquets npm, 186 dépendances ; un cadre par dossier ; `node:…` omis |
| Documentation HTML | `tools/build-docs.mjs` | pages **virtuelles** (Markdown produit en mémoire, aucun fichier écrit dans `docs/`) : groupe de menu « Diagrammes générés » (M2, composants, un domaine par exemple versionné : `domains/*.xrm.json`, `docs/guide/exemples/**/*.xrm.json`, 12 au lot diagrammes ; le lot Z4 y ajoute `docs/auteur/exemples/**/*.xrm.json`, soit 13), dans la suite précédent / suivant et la recherche ; pied de page « généré depuis … » ; un domaine d’exemple invalide donne un avertissement |
| Sécurité | `mmText`, `mdText` | tout texte du modèle est borné (80 à 240 caractères) ; les caractères de syntaxe Mermaid, HTML et Markdown sont remplacés par des équivalents typographiques inertes (`"` → ”, `(` → （, `:` → ∶, `<` → ＜, `<=` → ≤…), tout caractère hors liste par « ? » ; sauts de ligne supprimés ; les identifiants Mermaid ne viennent jamais du modèle (`C0`, `S0`, `E0`… dans l’ordre) ; les annotations sont des mots fixes de l’outil ; chaque diagramme sous 45 000 caractères et 400 liens (limites de Mermaid : 50 000 et 500), tronqué proprement et signalé au-delà |
| Tests | `test/diagrams.test.mjs` (**75**), `test/docs-html.test.mjs` (21, était 17) | `npm test` passe à 50 suites ; `npm run test:diagrams` ; voir 30.3 |

### 30.2 Décisions et écarts

- **Mermaid plutôt que PlantUML ou un format UML** : la documentation HTML embarque déjà `mermaid` (hors ligne) et le rendu se fait sans outil externe. Ce ne sont **pas** des diagrammes UML échangeables : un modeleur UML les ignore (voir l’XMI, chapitre 08, et la suite possible au TODO).
- **Deux contraintes de Mermaid découvertes à la vérification dans le navigateur** (le premier jet échouait sur 12 diagrammes de classes) : une annotation `<<…>>` n’accepte qu’**un mot ASCII** (« abstraite », « appareil », « agent », « generateur », « M1 », « M0 » ; les stéréotypes du modèle deviennent une ligne « «stéréotypes» … ») et un membre de classe ne peut contenir **aucun deux-points** (`+nom type` et non `+nom : type` ; « : » du modèle → « ∶ », partout, par uniformité).
- **Résumés, pas des copies** : textes raccourcis, au plus trois arguments par action, six éléments par liste (« … +n ») ; la précondition affichée est le `preText` quand il existe. La référence reste le `.xrm.json`.
- **Couloirs** : un sous-graphe par rôle des étapes (Mermaid n’a pas de vrais couloirs) ; la première boîte résume la procédure ; entrée = `entry`, sinon les étapes sans prédécesseur.
- **Attente d’un test existant modifiée** : `test/docs-html.test.mjs` vérifiait « une page HTML par document Markdown » et « autant de diagrammes dans le HTML que dans les Markdown » ; les deux comptent désormais à part les pages générées (justification : ces pages n’ont pas de source dans `docs/`), et quatre vérifications s’ajoutent (pages présentes, rien dans `docs/`, menu, bibliothèque jointe). Nombre de suites cité : 49 → 50 (chapitre 8, README, CLAUDE.md).
- **Équivalence** : ni `server/` ni `public/` ne changent ; seuls des outils, des tests et la documentation.

### 30.3 Vérification

- **Validité Mermaid** : `mermaid.parse` ne tourne pas en Node (il exige un DOM : `DOMPurify.addHook is not a function`). Vérifiée **dans le navigateur intégré** sur la documentation générée, servie localement : les **34 diagrammes** des 14 pages passent `mermaid.parse` et `mermaid.render` (Mermaid 12.4.1, `securityLevel: 'strict'`) ; deux pages regardées à l’œil (domaine `labo-procedure`, M2). Les diagrammes du domaine **piégé** et du **grand domaine tronqué** du test (5 de plus) passent aussi `parse` et `render`, et leurs SVG ne contiennent ni `<script>`, ni gestionnaire `on…=`, ni lien `javascript:`, ni `<img>`. Le test fait un **contrôle structurel** : chaque ligne produite doit être d’une des seules formes que l’outil sait écrire, sans guillemet, chevron ni deux-points parasite, `subgraph` / `end` équilibrés, tout identifiant lié déclaré.
- **Le test** : échappement (chaînes hostiles : directive `%%{init}%%`, `click`, `<script>`, lien `javascript:`, guillemets, triple accent grave) ; un domaine **piégé mais valide** (nom de classe, libellé, unité, défaut, descriptions, `preText`, expressions, étape nommée `end`) : formes valides, aucune directive ni balise, page Markdown sans HTML actif après `marked` ; refus d’un domaine invalide (fonction et ligne de commande, JSON cassé, fichier trop gros) ; déterminisme ; couverture de **chaque concept et chaque clé** de `M2_KEYS` (en attribut OU en association), table sans concept ni clé inexistants, concept ajouté visible, concept retiré détecté ; les 12 domaines d’exemple (12 diagrammes de classes, 8 machines, 12 procédures) ; un domaine aux limites (200 classes × 40 propriétés, 120 transitions) tronqué sous les limites ; composants (dépendances connues, seuls des paquets de `package.json`).
- **Échoue sans le code** : sans `tools/diagrams.mjs`, la suite s’arrête à l’import (code 1) ; avec un `mmText` qui n’échappe plus rien, 25 échecs sur 74. Le contrôle des paquets a trouvé un défaut de l’outil pendant le lot (un `import('…')` cité dans un texte lu comme un paquet « … ») : corrigé (filtre sur la forme d’un nom de paquet npm).

### 30.4 Non vérifié

Aucun diagramme n’a été ouvert dans un **vrai modeleur UML** (ce sont des diagrammes Mermaid, sans lien avec l’export XMI), ni dans un autre afficheur Mermaid (GitHub, éditeur de texte) ; la lisibilité d’un grand domaine (au-delà des exemples) n’a été jugée par personne ; un diagramme tronqué n’a été regardé que par le test. Les diagrammes ne sont pas affichés dans l’administration (suite possible, TODO § 4).
