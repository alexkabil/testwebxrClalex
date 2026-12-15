# 09 — Comportements (machines à états) et contraintes (expressions)

> **Statut : phase 2, réalisée.** Ce document décrit ce que le code fait *aujourd'hui* ; la conception d'ensemble est dans [06](06-metamodele-mascaret.md) (§ 3.2, § 3.4, § 5 et § 13 pour les
> écarts), la façon d'écrire un domaine dans [07](07-guide-modelisation-de-domaine.md). Fichiers : `public/js/expr.js` (langage d'expressions), `server/behavior.js` (BehaviorEngine),
> `server/actions.js` (actions opaques), `public/js/metamodel.js` (validation), `server/index.js` (traduction vers le protocole).

Deux idées, qui se tiennent :

1. **Un petit langage d'expressions, sûr par construction**, pour les gardes, contraintes, conditions et arguments d'actions : analysé en arbre, évalué à budget borné, sans `eval`.
2. **Un moteur qui exécute les machines à états du modèle** : la prise de contrôle des objets (sélection) n'est plus une règle codée dans `World` mais une machine du domaine,
   que l'on peut lire, vérifier et modifier **sans écrire de JavaScript**.

---

## 1. Le langage d'expressions (`public/js/expr.js`)

### 1.1 Ce que ça ressemble

```text
self.level >= 0 and self.level <= 5                      # contrainte de classe
world.selectionMode = 'takeover'                         # garde de transition
self.holder != event.user                                # « ce n'est pas moi qui le tiens »
role(actor, 'Participant') and distance(self, actor) < 3 # fonctions de la liste blanche
self.p->size() = 3                                       # écriture OCL : size(self.p)
self.found implies self.level > 0                        # invariant
```

### 1.2 Grammaire

Du plus lâche au plus serré :

| Niveau | Opérateurs | Remarque |
|---|---|---|
| 1 | `implies` | associatif à droite |
| 2 | `or` | |
| 3 | `xor` | |
| 4 | `and` | court-circuit (`false and (1 / 0 = 1)` vaut `false`) |
| 5 | `not` | **plus lâche que la comparaison** : `not a = b` signifie `not (a = b)` |
| 6 | `=` `!=` `<>` `<` `<=` `>` `>=` | **une seule** comparaison : `a >= 0 >= 1` est refusé (écrivez `a >= 0 and …`). `<>` est `!=` |
| 7 | `+` `-` | `+` concatène deux textes |
| 8 | `*` `/` `%` | |
| 9 | `-` (unaire) | |
| 10 | `.nom`, `[indice]`, `->fonction(…)` | `a->f(x)` est `f(a, x)` |

Littéraux : nombres (`3`, `0.5`, `1e3`), textes entre `'…'` ou `"…"` (échappements `\\`, `\'`, `\"` seulement), `true`, `false`, `null`. Les mots `and or xor not implies true false null` sont réservés.
Les opérateurs des autres langages sont refusés **avec un conseil** : `==` → « utilisez `=` », `&&` → « utilisez `and` », `!` → « utilisez `not` ».

### 1.3 Variables (racines) et fonctions : deux listes blanches

Racines : **`self`** (l'entité de la machine), **`actor`** (qui a provoqué l'événement), **`event`**, **`world`**, **`holder`** (qui tient `self`) et, depuis la phase 5, **`other`** (l'autre objet d'une contrainte de placement d'un générateur : [12](12-generateurs.md) § 4 ; elle vaut `null` partout ailleurs). Toute autre racine est une erreur de syntaxe.

| Racine | Champs |
|---|---|
| `self` | `id`, `label`, `classId`, `selectable`, `blocksRay`, `morph`, `p` (`[x, y, z]`), `s` (échelle), `shape`, `category`, `state`, `states`, `machine`, `holder`, **et toutes les propriétés de la classe** (`found`, `level`, `tag`…) |
| `actor`, `holder`, `event.user`, `event.actor`, `event.sender` | `kind` (`human` \| `agent`), `id`, `name`, `color`, `roles`, `device` (**lot B** : l'appareil DÉCLARÉ, un objet `{ kind, mode, caps }`, ou `null` sans déclaration et pour un agent ; avant le lot B c'était la chaîne `desktop` / `xr`, qui n'est plus lisible) |
| `event` | `kind`, `user`, `actor`, `entity`, `name` (signal), `sender`, `key`, `value`, `old`, `property`, `payload`, `elapsed` (secondes dans l'état, événement `time`), `state`, `from`, `machine`, `device` (**lot B** : l'appareil de l'acteur de l'événement, rempli **par le serveur**, jamais par la charge utile ; `null` sans acteur humain déclaré) |
| `world` | `selectionMode`, `floorRadius`, `colorMix`, `time` (secondes depuis le démarrage), `objects` (liste d'entités), `users` (liste d'acteurs) |

Fonctions (13, **pures** : elles ne lisent que leurs arguments) :

| Fonction | Sens |
|---|---|
| `size(x)` | longueur d'une liste ou d'un texte, nombre de champs d'un objet ; `0` pour `null` |
| `exists(x)` | `x` est défini (≠ `null`). Sert à tester une propriété optionnelle : `exists(self.holder)` |
| `count(liste)`, `count(liste, v)` | éléments non `null` ; éléments égaux à `v` |
| `isState(entité, 'État')` | l'entité est dans cet état (d'une de ses machines) |
| `role(acteur, 'Rôle')`, `role(acteur)` | l'acteur tient ce rôle ; son premier rôle ou `null` |
| `hasCap(acteur, 'capacité')` | **lot B** : l'appareil DÉCLARÉ de l'acteur (ou `hasCap(event.device, …)`) a cette capacité (`pointer:mouse`, `text-input`…) ; **faux** sans appareil déclaré. Une capacité écrite en toutes lettres hors de la liste blanche est une **erreur d'analyse** (position + liste) |
| `distance(a, b)` | distance en mètres entre deux positions (entité, `[x, y, z]`, `{x, y, z}`) |
| `near(a, b, r)` | `distance(a, b) <= r` |
| `above(a, b[, marge])` | `a` est au-dessus de `b` (Y plus grand, de plus que la marge) |
| `inside(a, zone)` | `a` est dans la zone : `{ min, max }` (boîte), `{ center, radius }` (sphère) ou une entité (**boîte de côté `s` centrée sur `p`**, sans tenir compte de la rotation) |
| `abs(x)`, `min(a, b…)`, `max(a, b…)` | arithmétique |

Il n'y a **pas** de `forAll`, de lambda ni de boucle : le langage ne peut pas boucler, donc ne peut pas ne pas terminer.

### 1.4 Valeurs, égalité, null

- **Aucune conversion** : `1 = '1'` est faux, `1 + true` est une erreur de type, `and` / `or` / `not` exigent des booléens.
- **`null` se propage** : `self.holder.name` vaut `null` quand rien n'est tenu (pas d'erreur). Une propriété absente vaut `null`. `null` compte pour *faux* dans `and`, `or`, `not`.
- **Égalité** : deux objets portant un `id` sont égaux s'ils ont le même `id` **et** le même `kind` (donc `self.holder = event.user` compare des acteurs ; un agent n'est pas l'humain de même identifiant). Deux listes ne sont jamais égales.
- Les nombres non finis sont des erreurs : `1e308 * 10`, `0 / 0`, une position `NaN` dans le contexte.

### 1.5 Sûr par construction

| Menace | Parade |
|---|---|
| exécuter du texte reçu | **aucun** `eval`, `Function`, `import()` ni `require` dans le module (un test lit le code source) ; le module n'importe rien |
| atteindre le prototype (`__proto__`, `constructor`, `prototype`, `toString`…) | ces noms et tout nom commençant par `__` sont **refusés à l'analyse** (`self.__proto__`) **et à l'évaluation** (`self['__proto__']`) ; seules les propriétés **propres** sont lues |
| expression énorme | longueur ≤ **300** (la limite du métamodèle), imbrication ≤ 32, profondeur de l'arbre ≤ 64 |
| expression qui coûte cher | **budget** : 2000 nœuds évalués par défaut ; `size` / `count` d'une grosse liste coûtent proportionnellement |
| effet de bord | l'évaluation est **pure** : le contexte n'est jamais modifié (testé) |
| exception | `evalExpr` retourne `{ ok:false, error:{ code, msg, pos } }` ; même un accesseur qui lève devient une erreur `internal` |
| texte énorme produit | concaténation bornée à 2000 caractères |

Codes d'erreur : `empty`, `too-long`, `control-char`, `unexpected-char`, `unterminated-string`, `bad-escape`, `bad-number`, `bad-operator`, `expected`, `trailing`, `unexpected-keyword`,
`unknown-root`, `unknown-function`, `arity`, `method-call`, `forbidden-name`, `unknown-capability` (lot B : capacité de `hasCap` hors liste blanche), `chained-comparison`, `too-deep` (analyse) ; `type`, `division-by-zero`, `non-finite`, `budget`, `internal` (évaluation).
Une erreur d'analyse porte sa **position** (0 = premier caractère ; `formatError` l'affiche à partir de 1).

### 1.6 API

```js
import { parseExpr, evalExpr, formatError } from './expr.js';
const p = parseExpr("self.level >= 0 and self.level <= 5");     // { ok:true, ast, refs } | { ok:false, error:{ code, msg, pos } }
const r = evalExpr(p.ast, { self, actor, event, world, holder }, { maxSteps: 2000 });   // { ok:true, value, steps } | { ok:false, error, steps }
```

`refs` liste les références (racine + chemin : `self.level`) — c'est ce que la validation sémantique contrôle.

### 1.7 Modèles de texte et arguments d'actions

Un texte peut contenir des `{{expressions}}` : `"{{event.user.name}} vous a pris {{self.label}}"` (acteur → son `name`, entité → son `label`, `null` → vide).
Dans une action, chaque argument a un **rôle** (`ARG_MODES`) :

| Rôle | Règle | Arguments |
|---|---|---|
| `ref` | toujours une **expression** | `setProperty.target`, `notify.to`, `sendSignal.to`, `startMachine.target`, `refuse.owner` |
| `text` | un **modèle de texte** | `notify.text` |
| `literal` | tel quel | `notify.level`, `sendSignal.name`, `startMachine.machine`, `refuse.reason`, `opaque.name` |
| `value` | voir ci-dessous | `setProperty.value`, `setPresentation.*`, `sendSignal.payload`, les autres arguments de `opaque` |

Règle du rôle `value` (c'est elle qui lève l'ambiguïté « `EnSortie` est-il un énuméré ou une variable ? ») :

1. un nombre, un booléen ou `null` est un **littéral** ;
2. un texte `"{{ expr }}"` seul est la **valeur de l'expression** (typée : nombre, acteur…) ;
3. un texte contenant des `{{…}}` est **interpolé** ;
4. un texte qui **commence par une racine suivie de `.` ou `[`** (`event.user`, `holder.color`, `self.level`) est une **expression** (écriture courte, celle de [06](06-metamodele-mascaret.md) § 3.5) ;
5. **tout autre texte est un littéral** : `EnSortie`, `#ff0000`, `world`, `1 + 1`. C'est ce que produit l'import XMI (`setProperty target="self.etat" value="EnSortie"`).

---

## 2. Validation (`validateDomain`)

Les expressions sont **analysées dès la validation** : un domaine dont une expression est mal écrite **n'est pas chargé**, avec le chemin JSON et la position.

```text
machines[0].transitions[2].guard : expression invalide : expression incomplète (une valeur est attendue à la fin) (position 15)
```

(L'objet d'erreur porte aussi `pos`, 0-based.) Sont analysées : `guard` des transitions, `constraints` des classes, `preconditions` / `postconditions` des procédures, `pre` / `post` des étapes, `goals` des agents,
et les arguments d'actions selon leur rôle (§ 1.7).

**Avertissements** (le domaine reste valide, la coquille est probable) — une référence vers :
- une propriété inconnue : `self.lvl` quand la classe a `level`. Le contrôle porte sur les classes concernées (celles qui portent la machine ; la classe de la contrainte ; la classe `on` d'une étape ; la classe parente d'un agent) ;
  il n'a pas lieu quand ces classes sont inconnues ;
- un champ inconnu d'un acteur (`actor.nom`), d'un événement (`event.bidule`) ou du monde (`world.mode`) ;
- une propriété de classe qui porte le nom d'un champ prédéfini (`state`, `id`, `holder`…) : elle serait masquée dans les expressions.

**Machines actives** (`status: "active"`) : seules les **actions exécutables** sont admises — `setProperty`, `notify`, `setPresentation`, `sendSignal`, `startMachine`, `opaque`, `refuse`. Les autres
(`playClip`, `spawn`, `despawn`, `move`, `grant`, `revoke`, `startStep`, `completeStep`) restent décrites par le M2 mais sont **refusées avec leur chemin** :
`machines[0].transitions[2].effect[0].kind : action « playClip » pas encore exécutable : la machine « Drawer » est active (status: "active") ; actions exécutables : …`. Mettre `status: "declared"` la décrit sans l'exécuter.
`startMachine` doit viser une machine **active** ; `refuse` n'est admis que comme **seule** action d'une transition qui reste dans son état (`from = to`).
Le moteur refait ces contrôles au chargement (`compileMachines`) : il ne se fie pas à la validation, et refuse une action opaque dont le nom n'est pas enregistré.

---

## 3. Les machines à états (`server/behavior.js`)

### 3.1 Modèle d'exécution

Une classe désigne une machine (`class.machine`, héritée). Chaque **entité** de la classe en a sa propre instance : état courant + présentation.
Le moteur reçoit des **événements** (`dispatch`) et, pour chaque machine de l'entité visée :

1. prend dans l'état courant les transitions dont `on` est l'événement, **dans l'ordre de déclaration** ;
2. évalue leur **garde** (absente = vraie) ; **la première vraie** s'exécute ; une garde en **erreur** est fausse (diagnostic : chemin, cause, texte de la garde) ;
3. exécute : `onExit` de l'état quitté → `effect` de la transition → `onEnter` du nouvel état (**une transition vers le même état sort et rentre**, comme une transition externe d'UML) ;
4. met en file les événements que cela provoque (`property.changed` pour chaque écriture, `state.entered` à chaque entrée, `signal` pour `sendSignal`) et les traite ensuite, **FIFO**.

L'état initial est posé **sans exécuter son `onEnter`** (pas de tempête d'actions au démarrage).

| Événement | Origine | Livré à |
|---|---|---|
| `user.select`, `user.deselect` | messages `select` / `deselect` | l'entité visée (**requêtes** : sans transition applicable, la réponse est un refus `not-allowed`) |
| `user.leave` | départ d'un joueur | **toutes** les entités à machine |
| `user.param` | après un `setParam` accepté | l'entité visée |
| `property.changed` | écriture d'une propriété (par le modèle, par un `setParam`, par l'administrateur pour `selectable`) | l'entité |
| `state.entered` | entrée dans un état | l'entité |
| `signal` | `sendSignal` | l'entité visée (`event.name`, `event.payload`, `event.sender`) |
| `time` | minuterie du serveur (250 ms, **seulement si une machine active a une transition `on: "time"`**) | toutes les entités à machine (`event.elapsed`) |
| `user.hover`, `user.point`, `user.enter` | reconnus par le métamodèle ; le serveur n'en émet pas encore | — |

### 3.2 Les actions exécutables

| Action | Arguments | Effet |
|---|---|---|
| `setProperty` | `target` (`objet.propriété`), `value` | écrit une propriété de la classe (validée : type, intervalle, énuméré), **`holder`** (le propriétaire : un acteur ou `null`) ou `selectable` / `blocksRay` / `morph`. Le **modèle fait autorité** : `writableBy` s'applique aux joueurs, pas aux machines |
| `notify` | `text`, `to` (défaut : l'acteur), `level` (`debug`, `info`, `warn`) | message vers les acteurs désignés (liste vide : journal seulement) |
| `setPresentation` | clés libres (`halo`, `emphasis`…), valeurs simples | présentation de l'entité ; `null` retire la clé. Diffusée dans `estate` |
| `sendSignal` | `name`, `to` (défaut : soi-même), `payload` | événement `signal` mis en file |
| `startMachine` | `machine`, `target` (défaut : soi-même) | démarre (ou redémarre) une machine **active** sur une entité : une entité peut en avoir plusieurs |
| `opaque` | `name` + arguments | appelle l'action NOMMÉE de `server/actions.js` (§ 3.4) |
| `refuse` | `reason`, `owner` | **rejette** l'événement : `dispatch` répond `{ ok:false, reason, owner }` et **tout est annulé** |

`refuse` est **un ajout de la phase 2 au M2** (§ 13 de [06](06-metamodele-mascaret.md)) : il fallait un moyen déclaratif d'exprimer `busy`, `not-owner`… que le protocole historique renvoie.

### 3.3 `dispatch` : résultat, bornes, tout ou rien

```js
const r = engine.dispatch({ kind: 'user.select', entity: 'obj-3', actor: { kind: 'human', id: 'u1', roles: ['Participant'] } });
// { ok: true, changes: [...], events: 3, steps: 4 }
// { ok: false, reason: 'busy', owner: 'u2' }                    (même forme que World.select aujourd'hui)
```

`changes` : `{ type:'property', entity, property, from, to }` (le propriétaire est la propriété `holder`), `{ type:'state', entity, machine, from, to, by? }`,
`{ type:'presentation', entity, presentation }`, `{ type:'notify', to:[ids], level, text, entity }`, `{ type:'signal', from, to, name }`.

Raisons de refus : celles des machines (`already-selected`, `busy`, `not-owner`, `not-selected`…), `unknown-object`, `not-selectable` (le **profil d'interaction** de l'entité précède les machines),
`not-allowed`, et les erreurs du moteur : `invalid-event`, `invalid-actor`, `reentrant`, `cascade-limit`, `event-limit`, `budget`, `action-limit`, `action-failed`, `internal-error`.

**Bornes** (`BEHAVIOR_LIMITS`, réglables par `limits` dans le constructeur) : cascade de **8** niveaux, **64** événements, **20 000** nœuds d'expression (2 000 par expression), **400** actions, 12 demandes par action opaque,
charge d'événement de 2 000 caractères. **Tout ou rien** : tout changement est journalisé ; un refus (`refuse`), une action en échec (valeur hors intervalle, propriété inconnue, action opaque qui lève) ou une borne
dépassée **annule le dispatch entier** — le monde revient à l'état d'avant, personne n'est prévenu, la cause est dans le résultat et dans `engine.diagnostics` (50 derniers).

### 3.4 Actions opaques (`server/actions.js`)

Un **comportement opaque** de MASCARET est ici une fonction **enregistrée à l'avance** (`registerAction('nom', fn)`) que la machine appelle par son nom. **Jamais de code reçu** : ni du réseau,
ni d'un fichier de modèle, ni d'un XMI (qui ne peut que *nommer* une action existante). Une action opaque ne touche pas au monde : elle lit un contexte (`self`, `actor`, `event`, `world`, `args`)
et **retourne des demandes** (`setProperty`, `notify`, `sendSignal`) que le moteur exécute avec les mêmes règles et le même journal d'annulation. Fournies : `noop`, `increment` (`property`, `by`), `toggle` (`property`).
Une action opaque est du code du développeur : le moteur ne peut pas interrompre une boucle infinie qu'elle contiendrait (il protège contre les boucles *de machines*, pas contre un `while(true)` écrit à la main).

### 3.5 Acteurs

Un acteur est un **`ActorRef { kind: 'human' | 'agent', id }`** partout : événements, `event.user`, `holder`, notifications. Le moteur n'a jamais de chemin spécial pour les humains : un agent sélectionne, prend un objet à un humain
(et reçoit la notification), est libéré par `user.leave`. Un agent ne peut pas usurper l'identifiant d'un joueur connecté (`invalid-actor`). Le propriétaire d'un objet est stocké comme un **identifiant** (`o.sel`) : les
identifiants d'acteurs doivent donc être **uniques tous genres confondus** (les agents de la phase 4 recevront un préfixe). Le moteur d'agents lui-même reste la phase 4.

---

## 4. La sélection, devenue un modèle

`domains/monde-initial.xrm.json` porte la machine **`SelectionMachine`** (`status: "active"`) ; elle remplace `World.select` / `deselect` / `removeUser` pour les objets de classe `Interactable` et ses filles.

```mermaid
stateDiagram-v2
  [*] --> Libre
  Libre --> Tenu: user.select / holder = event.user
  Tenu --> Tenu: user.select [self.holder = event.user] / refuse already-selected
  Tenu --> Tenu: user.select [mode = takeover] / notify (ancien), holder = event.user
  Tenu --> Tenu: user.select [mode = exclusive] / refuse busy (owner = holder)
  Tenu --> Libre: user.deselect [self.holder = event.user]
  Tenu --> Tenu: user.deselect [self.holder != event.user] / refuse not-owner
  Libre --> Libre: user.deselect / refuse not-selected
  Tenu --> Libre: user.leave [self.holder = event.user]
  Tenu --> Libre: property.changed [self.selectable = false]
```

| Avant (`world.js`) | Maintenant |
|---|---|
| `o.selectable === false` → `not-selectable` | profil d'interaction de l'entité (avant les machines) |
| `o.sel === userId` → `already-selected` | transition `Tenu → Tenu [self.holder = event.user] / refuse already-selected` |
| mode `exclusive`, objet pris → `busy` + `owner` | transition `[world.selectionMode = 'exclusive'] / refuse busy`, `owner: self.holder` |
| mode `takeover` → `prev` = ancien propriétaire | transition `[… 'takeover']` : `notify` à l'ancien + `setProperty self.holder = event.user` ; le serveur lit `prev` dans le changement `holder` |
| `deselect` : `not-owner` / `not-selected` | deux transitions `refuse` |
| `removeUser` libère ce que le joueur tient | événement `user.leave` diffusé ; garde `self.holder = event.user` |
| `updateObject` : un objet devenu non sélectionnable est libéré | hook `World.hooks.objectChanged` → événement `property.changed` ; garde `self.selectable = false` |

`Libre.onEnter` remet `holder` à `null` et efface la présentation ; `Tenu.onEnter` pose `halo: {{holder.color}}` et `emphasis: 'held'`.
Le **propriétaire est `o.sel`** : `holder` n'est qu'un autre nom, si bien que le client, `setParam`, le monitoring et l'enregistrement lisent la même donnée qu'avant.

### Ce qui reste hors du modèle (et pourquoi)

- Un objet dont la classe n'a **pas** de machine active traitant l'événement (`engine.handles(id, kind)`) garde la règle d'avant : `World.select` / `deselect`. C'est ce qui rend le comportement identique pour les objets *Legacy*.
- La règle du **propriétaire pour `setParam`** reste dans `World.setParam` (elle lit `o.sel`, donc cohérente) ; elle n'a pas été migrée en phase 3 (la phase 3 observe, elle ne refuse rien : voir [10](10-activites-et-procedures.md)).
- Les événements **`user.hover` / `user.point`** ne passent pas par le moteur.

---

## 5. Intégration au serveur et protocole

`server/index.js` crée le BehaviorEngine **seulement** si le domaine est chargé **et** a au moins une machine active (sinon rien ne change : mêmes fonctions, mêmes messages, **sans `DOMAIN` strictement identique**).
Une machine invalide arrête le serveur **avant** d'écouter (`Serveur non démarré : corrigez les machines à états du modèle`).

| Requête du client | Chemin avec une machine active |
|---|---|
| `select` / `deselect` | `dispatch(user.select / user.deselect)` ; le résultat est **traduit** vers les messages **existants** : `sel { id, by, prev }`, `deny { id, reason, owner }`, enregistrements `select` / `deselect` / `deny`, lignes du journal — **les mêmes qu'avant** |
| départ d'un joueur | `dispatch(user.leave)` puis `World.removeUser` (objets sans machine) ; `sel { by: null }` dans l'ordre des objets, enregistrement `leave { released }` |
| `a:set { selectable: false }` | `World.updateObject` → hook → `property.changed` ; l'objet est libéré **avant** la construction de l'`objUpdate` (qui porte donc `sel: null`, comme avant) |
| `setParam` accepté | règle d'avant, puis `user.param` et `property.changed` pour que les machines puissent réagir |

**Messages ajoutés** (informatifs : le client fonctionne sans, il ne les utilise que pour le journal) :

| Sens | Message | Contenu |
|---|---|---|
| serveur → tous | `estate` | `{ id, machine, state, presentation? }` — quand l'état ou la présentation d'une entité change |
| serveur → un acteur | `notify` | `{ level, text, entity }` — par exemple l'ancien propriétaire d'un objet pris (niveau `debug` : le client le sait déjà par `sel.prev`) |
| serveur → tous | `objUpdate` | quand une machine modifie une propriété de classe |
| `welcome` | `states` | `{ id: { machine, state, presentation? } }` — état initial des machines |
| serveur → tous | `sel` | seulement pour un changement de propriétaire **hors requête** (minuterie, signal) : un client ne reste jamais désynchronisé |

**Enregistrement** : événements `state { obj, machine, from, to, by? }` (changement d'état) et `prop { obj, key, value }` (propriété modifiée par le modèle). `analysis.js` ignore les événements qu'il ne connaît pas.
**Diagnostics** (garde en erreur, borne dépassée…) : journal serveur, niveau `warn`, catégorie `behavior`.
**L'état des machines n'est pas persisté** (décision n° 5 de [06](06-metamodele-mascaret.md) § 9) : au redémarrage, toute machine repart de son état initial (les objets ne sont plus tenus : `world.json` ne contient pas `sel`).

---

## 6. Écrire une machine : le tiroir de l'article MASCARET

```json
{
  "id": "Tiroir", "initial": "Ferme", "status": "active",
  "states": [
    { "name": "Ferme", "onEnter": [{ "kind": "setPresentation", "emphasis": null }] },
    { "name": "Sortie", "onEnter": [{ "kind": "setPresentation", "emphasis": "moving" }] },
    { "name": "Ouvert", "onEnter": [{ "kind": "setProperty", "target": "self.ouvert", "value": true }] },
    { "name": "Rentre" }
  ],
  "transitions": [
    { "from": "Ferme", "to": "Sortie", "on": "signal", "guard": "event.name = 'PullEvent'" },
    { "from": "Sortie", "to": "Ouvert", "on": "time", "guard": "event.elapsed >= 2" },
    { "from": "Ouvert", "to": "Rentre", "on": "signal", "guard": "event.name = 'PushEvent'", "effect": [{ "kind": "setProperty", "target": "self.ouvert", "value": false }] },
    { "from": "Rentre", "to": "Ferme", "on": "time", "guard": "event.elapsed >= 2" },
    { "from": "Ferme", "to": "Ferme", "on": "user.select", "guard": "role(actor, 'Participant')", "effect": [{ "kind": "sendSignal", "name": "PullEvent" }] }
  ]
}
```

La classe porte `"machine": "Tiroir"` et une propriété `ouvert` (`bool`). Pour l'essayer : `DOMAIN=` sur ce domaine, ou lire `test/behavior.test.mjs` (même machine, avec horloge simulée).
La phase 3 (faite) ajoute aux machines les **procédures** (étapes, rôles, pré / postconditions) et leur journal d'analyse : [10 — activités et procédures](10-activites-et-procedures.md). Ces expressions y sont évaluées par le même `expr.js`.

---

## 7. Limites connues

- **Aucune action 3D déclarative** (`playClip`, `spawn`, `despawn`, `move`) : refusées dans une machine active. Un comportement qui en a besoin passe par une action opaque (qui peut `setProperty`, `notify`, `sendSignal`).
- **Pas de régions parallèles, d'états composites, d'historique** ; plusieurs machines sur une entité sont indépendantes. `doActivity` n'existe pas.
- **Le moteur ne gère pas le survol ni le pointage** (la logique d'avant reste dans `World`).
- Si la **classe d'un objet tenu** change (`a:set { classId }`), l'instance est recréée à l'état initial : le propriétaire (`o.sel`) est conservé mais l'état de la machine peut ne plus le refléter.
- Si un dispatch **échoue** (borne dépassée, action en échec), le monde garde l'état d'avant. Pour `user.leave`, le serveur libère malgré tout ce que le joueur tenait (`World.removeUser`) : l'état de la machine peut alors rester « Tenu » sans propriétaire jusqu'au prochain événement sur l'objet (sans effet sur le protocole). Cela ne peut arriver qu'avec un modèle qui dépasse ses propres bornes.
- Un `time` sans garde se déclenche à chaque tick (250 ms) : à l'auteur du modèle de le garder (la borne de cascade protège contre les boucles, pas contre une machine bavarde).
- Les expressions sont évaluées sur des **vues** reconstruites à chaque évaluation (accesseurs sur l'objet vivant) : mesuré à ~0,01 ms par `select` / `deselect` sur 200 objets, sans enjeu à cette échelle ; non mesuré avec des centaines de machines temporelles.
- Non vérifié : un casque (VR) ; le client n'utilise pas `estate` pour afficher quoi que ce soit.

## 8. Tests

`npm test` (10 suites) ; pour la phase 2 :

| Suite | Contenu |
|---|---|
| `test/expr.test.mjs` | analyseur, évaluateur, erreurs avec position, fonctions, budget, **expressions hostiles** (imbrication, longueur, accès au prototype, accesseurs piégés, NaN / Infinity, 9 000 entrées aléatoires), modèles de texte, arguments d'actions, validation des expressions dans `validateDomain` |
| `test/behavior.test.mjs` | moteur sur un `World` réel : chargement (actions refusées), sélection, tiroir, gardes, cascades bornées, annulation, actions opaques, agents, crochets du monde |
| `test/equivalence.test.mjs` | **le critère décisif** : un scénario de 36 actions rejoué contre trois serveurs (sans `DOMAIN`, avec la machine active, avec la machine `declared`) ; messages de chaque joueur, de l'administrateur et enregistrement **identiques** |
