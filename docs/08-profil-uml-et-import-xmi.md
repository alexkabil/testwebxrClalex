# 08 — Profil UML XR-VEM et import XMI (phase 1b)

Ce document spécifie le **profil UML** qui permet d'écrire un modèle de domaine (M1) dans un modeleur UML (Papyrus, Modelio…) et décrit l'outil qui le convertit en
`.xrm.json` : `tools/xmi-to-xrm.mjs`. Il met en œuvre la décision n° 1 du [document 06](06-metamodele-mascaret.md) (« JSON + import XMI ») et la table d'équivalence du § 3.3.

> **Limite principale, à lire d'abord.** Le format *exact* d'un export XMI dépend du modeleur et de sa version, et **le modeleur n'est pas encore choisi**. Le convertisseur lit un
> sous-ensemble courant d'UML 2.x / XMI 2.x ; il a été testé sur deux fichiers **écrits à la main** « dans le style » de Papyrus et de Modelio
> (`test/fixtures/xmi/papyrus-bureau.uml`, `modelio-labo.xmi`) et sur ses propres exports. **Il n'a jamais lu un vrai export de Papyrus ni de Modelio.** Les détails
> qui varient (nom de l'espace de noms des stéréotypes, façon de poser une valeur étiquetée, références `href`) sont traités de façon tolérante, mais chaque modeleur réel
> demandera probablement des ajustements. Le profil lui-même (§ 2) est à fixer dans l'outil retenu : c'est un travail de modélisation dans cet outil, pas du code.

## 1. Vue d'ensemble

```mermaid
flowchart LR
  UML["Modeleur UML<br/>(Papyrus, Modelio…)<br/>profil XR-VEM appliqué"] -->|export XMI 2.x| X["modele.xmi"]
  X -->|"npm run xmi"| C["xmi-to-xrm.mjs<br/>analyseur XML borné + conversion"]
  C --> M1["id.xrm.json (M1)"]
  C --> M0["id.xrs.json (M0, vide ou démo)"]
  C --> R["id.conversion.json / .txt<br/>(rapport)"]
  M1 --> V["npm run derive -- --verify"]
  M1 --> S["DOMAIN=… npm start"]
  M1 -->|"npm run xmi -- --export"| X2["id.xmi (exporteur minimal)"]
```

```powershell
npm run xmi -- modele.xmi --out dossier --name mon-domaine           # import
npm run derive -- --verify dossier/mon-domaine.xrm.json dossier/mon-domaine.xrs.json
$env:DOMAIN = "dossier/mon-domaine.xrm.json"; npm start
npm run xmi -- --export domains/monde-initial.xrm.json --out dossier   # export : dossier/monde-initial.xmi
```

| Option | Effet |
|---|---|
| `--out <dossier>` | dossier de sortie (défaut `data/derived/`) ; créé si besoin |
| `--name <id>` | identifiant du domaine (défaut : étiquette `domainId`, sinon nom du modèle UML) ; assaini (lettres, chiffres, `_`, `-`, 40 caractères) car il sert de nom de fichier |
| `--demo-scene` | la scène contient une instance par classe concrète (en rangées) : pratique pour **voir** le domaine ; sans l'option, la scène est vide |
| `--writable-by R1,R2` | droits des propriétés sans étiquette `writableBy` (défaut `Participant,Admin`) |
| `--no-standard-roles` | n'ajoute pas les rôles `Participant`, `Editeur`, `Admin`, `Moniteur` qui manquent |
| `--max-size <Mo>` | taille maximale du fichier (défaut 8, maximum 64) ; contrôlée **avant** la lecture |
| `--dry` / `--json` | n'écrit rien / rapport JSON sur la sortie standard |
| `--export <fichier.xrm.json>` | export inverse (§ 6) |

Sorties : `<id>.xrm.json`, `<id>.xrs.json`, `<id>.conversion.json` (rapport), `<id>.conversion.txt`. Codes de sortie : `0` conversion faite (avertissements possibles),
`1` XMI refusé ou conversion impossible (rien n'est écrit), `2` argument ou fichier invalide.

## 2. Le profil UML XR-VEM

Espace de noms du profil : `http://xr-multi.local/profile/xr-vem/1.0` (un identifiant, jamais dereférencé). Les noms de stéréotypes sont comparés **sans tenir compte de la casse,
des espaces ni des `_`** (`entityClass`, `EntityClass` et `entity_class` sont le même stéréotype) ; l'espace de noms n'est pas exigé (un autre est signalé dans le rapport).

### 2.1 Table d'équivalence (reprise de la § 3.3 du document 06)

| Stéréotype | Métaclasse UML | XR-VEM | Notes |
|---|---|---|---|
| `«entityClass»` | `Class` | `EntityClass` (`classes[]`) | une classe **sans** ce stéréotype est convertie quand même (signalé « stéréotype manquant ») |
| *(aucun : UML natif)* | `Property` typée | `Property` | type primitif, énumération |
| `«xrProperty»` | `Property` | précisions d'une propriété | `label`, `unit`, `min`/`max`, `writableBy`… (§ 2.3) |
| `«topologicalProperty»` | `Property` | `Property.topological` | `axis` = `VerticalUp`, `FrontAxis`… |
| `«composition»` | `Association` ou `Property` | `Relation.kind = composition` | équivaut à `aggregation="composite"` sur l'extrémité |
| `«physicallyLinked»` | `Association` ou `Property` | `Relation.kind = physicallyLinked` | |
| *(association simple)* | `Association` | `Relation.kind = relatedTo` | |
| *(machine à états UML)* | `StateMachine` | `StateMachine` (`machines[]`) | rattachée à la classe (§ 3.3) |
| `«xrMachine»` | `StateMachine` | `status`, `description` de la machine | |
| *(OpaqueBehavior)* | `OpaqueBehavior` | `Action` | « comportement opaque » : action `opaque` si le corps n'est pas reconnu |
| `«roleClass»` | `Class` **ou** `Interface` | `Role` (`organisation.roles[]`) | opérations → `allowedActions` (vocabulaire fermé, [16](16-droits-par-role.md) ; un nom inconnu est signalé par un avertissement ; liste vide = rôle sans restriction) |
| `«agentClass»` | `Class` | `AgentClass` (`agents[]`) | n'est **pas** en plus une classe d'entité ; étiquettes dont (lot D) `simulates` : la classe d'appareil que l'agent simule (inconnue : avertissement, ignorée ; aller-retour identique). Les **exigences d'appareil des procédures** (`deviceKinds`, `requiresCaps`) n'ont pas de profil : les procédures ne passent pas par l'XMI |
| `«systemUser»` (lot B) | `Class` **ou** `Actor` | `DeviceClass` (`devices[]`) | un appareil de l'utilisateur-système : `deviceKind` + `capabilities` ; `generalization` vers un autre `«systemUser»` = `extends` ; n'est **pas** une classe d'entité (§ 2.2) |
| `«xrDomain»` | `Model` | `id`, `name`, `description` du domaine | facultatif |
| *(contraintes OCL / VRX-OCL)* | `Constraint` (`ownedRule`) | `constraints[]` d'une classe, `goals[]` d'un agent | **texte** ; analysé par `validateDomain` depuis la phase 2 (erreur de syntaxe = domaine refusé) ; imposé par le serveur si la classe porte l’étiquette `enforceConstraints` (lot M1) |
| *(diagramme d'activité à couloirs)* | `Activity` | `Procedure` | **non converti** (phase 3), signalé |

### 2.2 Valeurs étiquetées par stéréotype

Elles s'écrivent comme les attributs de l'application du stéréotype (`<xrvem:entityClass base_Class="…" shape="box"/>`) ; un sous-élément à texte simple est accepté aussi.
Booléens : `true/false`, `1/0`, `yes/no`, `oui/non`. Une étiquette inconnue est signalée (« étiquette inconnue ») et ignorée.

**`«entityClass»`** (sur `Class`)

| Étiquette | Effet |
|---|---|
| `displayName` | `name` (affichage). Sans elle, le nom UML d'origine (avec ses accents) devient le nom d'affichage, et l'identifiant en est une version assainie |
| `description` | `description` (200 caractères au plus). Sans elle : premier commentaire UML (`ownedComment`) |
| `machine` | nom d'une machine à états (sinon voir § 3.3) |
| `selectable`, `blocksRay`, `hoverable`, `morph` | `interaction` (partielle : seules les clés écrites) |
| `shape`, `scale`, `category`, `color`, `model` | `representation` simple (forme parmi celles de `shared.js`, échelle, `static`/`animated`, couleur du matériau, identifiant de modèle `m-xxxxxxxx`) |
| `representation` | `representation` complète, en **JSON** (matériau, animations…) : `{"shape":"box","s":0.4,"material":{"color":"#c8a070"}}` ; les étiquettes simples ci-dessus la complètent |
| `stereotypes` | liste exacte de `stereotypes[]` (sinon `["entityClass"]`) |
| `enforceConstraints` | **lot M1** : `true` → `enforceConstraints: true` (les contraintes `ownedRule` de la classe sont **imposées** par le serveur, [09](09-comportements-et-contraintes.md) § 9) ; absente ou `false` : observées ; autre valeur : avertissement `enforce-constraints`. L’export l’écrit (aller-retour testé) |

**`«xrProperty»`** (sur `Property`) : `label` (40), `unit` (16), `type` (force `bool`/`int`/`float`/`string`/`enum`/`color`/`ref` ; `ref` donne une référence d'entité), `min` et `max`
(ensemble : `range`, pour `int` et `float`), `writableBy` (rôles séparés par des virgules ; **absente** = droits par défaut, **vide** = lecture seule), `observable`, `display` (`stars`),
`legacyPath` (`exp.found`, `exp.level`, `exp.tag`), `valueLabels` (JSON `{"valeur":"Libellé"}` pour une énumération).

**`«topologicalProperty»`** : `axis`. **`«roleClass»`** : `actorKind` (`human`, `agent`, `any`), `description`, et, depuis le lot B, `deviceKinds` (classes d'appareil séparées par des virgules, parmi `computer`, `smartphone`, `tablet`, `xr-headset`, `other` : le rôle n'est tenu que depuis elles, voir [15](15-appareil-utilisateur-systeme.md) § 9 ; une classe inconnue est signalée et retirée ; absente = aucune restriction).

**Lot C** : `«xrProperty»` gagne l'étiquette `editableOn` (capacités exigées pour modifier la propriété, séparées par des virgules ; capacité inconnue : avertissement et retrait) ; `«xrDomain»` gagne `interactionByDevice` (un JSON `{ classe d'appareil ou identifiant de devices[] : { réglage: valeur } }`, 8000 caractères au plus, validé comme le M1 : clés et valeurs invalides retirées par la réparation). Aller-retour identique ([15 § 10.5](15-appareil-utilisateur-systeme.md)). **Lot E** : `«xrDomain»` gagne de même `representationByDevice` (qualité du rendu par classe d'appareil, `representation.byDevice` ; JSON borné à 8 000 caractères, validé et réparé de la même façon ; [15](15-appareil-utilisateur-systeme.md) § 12).

**`«systemUser»`** (lot B, sur `Class` **ou** `Actor`) : `deviceKind` (une des cinq classes ; **facultatif** quand l'appareil en étend un autre par `generalization`, il en hérite ; sans classe ni parent : `other` et un avertissement), `capabilities` (liste blanche de [15](15-appareil-utilisateur-systeme.md) § 1, séparée par des virgules ou des espaces ; une capacité inconnue est signalée et retirée), `tags` (identifiants), `description`. Un `uml:Actor` **sans** ce stéréotype reste ignoré (liste `ignored`). Un appareil ne devient jamais une classe d'entité, même s'il porte aussi `«entityClass»` (avertissement `systemuser-and-other`). `capabilities` ne donne aucun droit : voir [15](15-appareil-utilisateur-systeme.md) § 9.4. **`«agentClass»`** : `perceptionRadius` (0,1 à 300), `perceptionFov` (1 à 360), `behavior` (machine),
`languages` (`fipa-acl`), et, depuis la phase 4 ([11](11-agents.md)), `mode` (`procedure`, `goal`, `wander`, `idle`), `locomotion` (`walk`, `teleport`), `speed` (0,2 à 6 m/s) et `description` — une valeur invalide est signalée dans le rapport et ignorée. **`«xrMachine»`** : `status` (`declared`/`active`), `description`. **`«xrDomain»`** : `domainId`, `displayName`, `description` (et `interactionByDevice`, `representationByDevice` : lots C et E, ci-dessus).

### 2.3 Types, énumérations, multiplicités

| UML | XR-VEM |
|---|---|
| `Boolean`, `bool` | `bool` |
| `Integer`, `int`, `long`, `short`, `byte`, `Natural`, `UnlimitedNatural` | `int` |
| `Real`, `double`, `float`, `number`, `decimal` | `float` |
| `String`, `text`, `char` | `string` |
| `Color`, `Colour` | `color` (`#rrggbb`) |
| `Enumeration` (2 valeurs au moins, 20 au plus) | `enum` ; littéraux assainis en identifiants, nom d'origine gardé comme libellé |
| attribut typé par une **classe** d'entité (ou extrémité d'association) | **relation** (`composition` si `aggregation="composite"` ou `«composition»`, `physicallyLinked` si `«physicallyLinked»`, sinon `relatedTo`) ; `role` = nom de l'attribut |
| type inconnu ou absent | `string`, avec avertissement |

Le type est trouvé par `type="idref"`, par un sous-élément `<type href="…#Boolean"/>` (**seul le fragment après `#` est lu comme un nom : l'URL n'est jamais suivie**) ou
par `<type xmi:idref="…"/>`. Valeurs par défaut : `defaultValue` (`LiteralBoolean`/`Integer`/`Real`/`String`, `InstanceValue` d'un littéral d'énumération) ou attribut `default`.
Multiplicité d'une relation : `lowerValue`/`upperValue` → `1`, `0..1`, `1..*`, `3..4`… (absentes : `1`, comme en UML ; le défaut `0..*` de XR-VEM n'est pas appliqué à l'import).

## 3. Ce qui est converti

### 3.1 Éléments lus

`uml:Model`, `uml:Package` (imbriqués), `uml:Class`, `uml:Interface` (si `«roleClass»` / `«entityClass»`), `uml:Enumeration`, `uml:PrimitiveType`, `uml:DataType`, `uml:Association`,
`uml:StateMachine`, `uml:SignalEvent` / `CallEvent` / `ChangeEvent` / `TimeEvent`, `uml:Signal` ; dans une classe : `ownedAttribute`, `generalization`, `ownedRule`, `ownedBehavior`,
`ownedComment`, `ownedOperation` (rôles seulement) ; dans une machine : `region` (la première), `subvertex` (`State`, `FinalState`, `Pseudostate initial`), `transition`, `trigger`, `guard`, `effect`, `entry`, `exit`.
Les stéréotypes sont les éléments d'application (`<xrvem:entityClass base_Class="…"/>`) de la forme qu'écrivent EMF / Papyrus.

### 3.2 Identifiants

Un nom UML libre devient un identifiant XR-VEM (`/^[A-Za-z][A-Za-z0-9_-]{0,39}$/`) : accents retirés, caractères spéciaux remplacés par `_`, début non alphabétique retiré
(`__proto__` → `proto`), 40 caractères au plus ; une collision reçoit un suffixe (`-2`, `-3`…), signalée. Le nom d'origine reste visible comme nom d'affichage.

### 3.3 Machines à états

Rattachement d'une machine à une classe (premier qui s'applique) : étiquette `machine` de la classe → `ownedBehavior` de la classe (`classifierBehavior` d'abord) → machine du modèle dont `context` est la classe.

| UML | XR-VEM |
|---|---|
| pseudo-état `initial` + sa transition sortante | `initial` (sinon le premier état, avec avertissement) |
| `State`, `FinalState` | `states[]` (état final : un état comme un autre) |
| `entry` / `exit` | `onEnter` / `onExit` |
| trigger nommé comme un événement du protocole (`user.select`, `user.leave`…) | `on` = ce nom |
| `ChangeEvent` / `TimeEvent` | `property.changed` / `time` |
| `SignalEvent`, `CallEvent` (ou trigger nommé autrement) | `on: "signal"` **+ garde** `event.name = 'NomDuSignal'` (combinée avec la garde UML : `(event.name = '…') and (…)`) |
| `guard` (`OpaqueExpression`, `LiteralString`) | `guard` (texte) |
| `effect`, `entry`, `exit` : `OpaqueBehavior` | `effect[]` / `onEnter[]` / `onExit[]` |

**Convention des actions** (une par ligne du corps de l'`OpaqueBehavior`) : `genre clé=valeur clé=valeur…` où `genre` est une action de XR-VEM (`setProperty`, `notify`, `setPresentation`…),
les textes sont entre guillemets JSON (`text="bonjour \"monde\""`), les nombres, `true`, `false` et `null` sans guillemets. Les actions 3D du lot M3 suivent la même convention (`move z=0.4 relative=true`, `spawn class="Echantillon" y=0.4`, `despawn`, `playClip clip="Ouvrir" once=true`) : aller-retour identique, testé ([09 § 10](09-comportements-et-contraintes.md)). Exemple :

```text
setProperty target="self.etat" value="EnSortie"
notify to="event.user" text="Tiroir ouvert"
```

Un comportement **nommé** dont le corps n'est pas reconnu devient l'action `{ "kind": "opaque", "name": "<nom>" }` (avertissement : le script du même nom devra être enregistré côté serveur dans `server/actions.js` ; une machine `active` qui nomme une action non enregistrée arrête le chargement).
La clé `kind` ne peut pas être répétée dans les arguments. Une ligne illisible est ignorée avec avertissement.

La convention `event.name = '…'` pour les signaux est une **décision de la phase 1b** (le métamodèle n'a pas de champ « nom de signal » dans une transition) ; **confirmée en phase 2** : `event.name` est un champ de l'événement `signal` que l'évaluateur connaît. Dans `setProperty target=… value=…`, un `value` texte ordinaire (`EnSortie`) est un **littéral** ; une expression s'écrit `{{…}}` ou commence par une racine suivie de `.` (voir [09](09-comportements-et-contraintes.md) § 1.7). La nouvelle action `refuse reason=… owner=…` s'écrit de la même façon.

## 4. Ce qui n'est pas converti (et comment c'est signalé)

| Élément UML | Raison | Dans le rapport |
|---|---|---|
| `Activity` (procédures, couloirs) | phase 3 | `ignored` : Activity |
| `Collaboration`, organisation | seuls les `«roleClass»` sont lus | `ignored` |
| `InstanceSpecification` (M0) | la scène est vide ou de démonstration | `ignored` |
| `UseCase`, `Component`, `Dependency`, `Realization`… ; un `Actor` **sans** `«systemUser»` | hors métamodèle | `ignored` (type, nombre, exemples avec ligne) |
| opérations d'une classe d'entité | les comportements sont des machines | `ignored` : Operation |
| régions multiples, états composites, pseudo-états autres que `initial`, `doActivity` | non supportés | avertissement ou `ignored` |
| héritage multiple | un seul parent dans XR-VEM | avertissement (premier parent gardé) |
| propriétés d'un agent | le schéma des agents n'en a pas (phase 4) | `ignored` |
| association sans extrémité navigable | rien à rattacher | `ignored` |
| générateurs (`generators[]`), `imports` | n'existent pas en UML | non produits |
| garde ou contrainte de plus de 300 caractères | une expression **tronquée serait fausse** | transition / contrainte ignorée, avertissement |

Les gardes, contraintes, buts et conditions sont des **textes** ; depuis la phase 2 ils sont **analysés** par `validateDomain` (le langage est celui de [09](09-comportements-et-contraintes.md), qui accepte `->` et `<>` d'OCL) : un XMI dont une garde est invalide donne un domaine refusé, avec le chemin et la position. Les gardes des machines `active` sont évaluées par le serveur ; les contraintes le sont quand la classe porte `enforceConstraints` (lot M1) ; les buts, par le moteur d’agents.

## 5. Le rapport de conversion

`<id>.conversion.json` (et sa version texte `.conversion.txt`, affichée à l'écran) :

| Champ | Contenu |
|---|---|
| `ok`, `source` | succès ; fichier, taille, nombre d'éléments XML |
| `profile` | `applied`, nombre d'applications par stéréotype, espaces de noms étrangers, stéréotypes d'**autres** profils vus (comptés, non interprétés) |
| `summary` | classes, propriétés, relations, contraintes, énumérations, machines, états, transitions, rôles, agents, instances |
| `converted[]` | chaque élément converti (genre, identifiant, nom d'origine si différent) |
| `ignored[]` | éléments ignorés, regroupés par type : raison, nombre, jusqu'à 5 exemples (nom, ligne) |
| `missingStereotypes[]` | classes sans `«entityClass»` (élément, nom, stéréotype attendu, ligne) |
| `warnings[]` | `code`, message, élément concerné, ligne |
| `repairs[]` | valeurs **retirées** pour que le domaine soit valide (chemin JSON, cause) : le filet de sécurité ci-dessous |
| `errors[]` | cause du refus (`dtd`, `depth`, `size`, `encoding`, `syntax`, `limit`, `entity`, `chars`, `unsupported`, `no-model`) avec ligne et colonne |
| `notes[]` | informations (rôles standard ajoutés, absence de profil…) |

**Le domaine produit est toujours valide.** La plupart des problèmes sont traités à la conversion (type inconnu → texte, intervalle inversé → ignoré, rôle inconnu → retiré…).
En dernier recours, tant que `validateDomain` signale une erreur, la valeur fautive est retirée (puis, si l'erreur persiste, l'élément de liste qui la contient) et la réparation est
écrite dans `repairs`. Si même cela échoue, rien n'est produit (`ok: false`).

## 6. Exporteur minimal (`--export`) et round-trip

`domainToXmi` écrit un XMI 2.5 (`xmi:XMI` / `uml:Model` d'EMF UML2 5.0) portant le profil : classes, propriétés (et leurs étiquettes), relations (association avec une extrémité navigable et une
extrémité portée par l'association), énumérations, contraintes, machines à états (pseudo-état initial, triggers nommés par leur événement), rôles (avec `deviceKinds`), classes d'appareil `«systemUser»` (lot B : classe, capacités, tags, description, héritage), agents. C'est un exporteur **minimal** : il sert
au test d'aller-retour et d'exemple d'écriture, pas à remplacer un modeleur. Il ne produit ni diagramme, ni mise en page.

Round-trip : `domaine → XMI → domaine` redonne le domaine d'origine, comparé champ à champ après normalisation, sur `domains/monde-initial.xrm.json` et sur un domaine de test qui exerce
tous les concepts du profil (`test/xmi.test.mjs`, section 11). Exceptions documentées : les **procédures** (`organisation.procedures`) et les **générateurs** ne sont ni exportés ni importés
(phases 3 et 5) ; une relation de cardinalité `*` seule revient en `0..*` ; avec les rôles standard ajoutés par défaut, utiliser `--no-standard-roles` pour un aller-retour exact.

## 7. Sécurité : l'XMI est la seule porte d'entrée de fichiers XML

Le fichier est **non fiable**. L'analyseur (`tools/xml-safe.mjs`, ~300 lignes, sans dépendance) est écrit pour cet usage plutôt que paramétré à partir d'une bibliothèque générique.

| Menace | Réponse |
|---|---|
| **XXE** (entité externe `<!ENTITY x SYSTEM "file:///…">`), DTD externe | tout `<!DOCTYPE`, `<!ENTITY`, `<!ELEMENT`… est **refusé** (erreur `dtd`, ligne et colonne) ; le module n'importe même pas `node:fs`, il ne peut lire aucun fichier |
| **« Billion laughs »**, entités paramètres, entités récursives | pas de DTD, donc aucune entité définie par le document ; seules les 5 entités prédéfinies et les références numériques existent, et chacune produit **un** caractère |
| Références `href` / `xmi:href` / `pathmap://…` / URL | jamais suivies : seul le nom après `#` est lu comme texte |
| Imbrication profonde (100 000 niveaux) | analyse **itérative** (pile explicite, pas de récursion) et profondeur limitée à 100 : erreur `depth`, pas de dépassement de pile |
| Fichier ou document énorme | taille contrôlée **avant lecture** (`stat`) : 8 Mo par défaut (`--max-size`, 64 au plus) ; plus 200 000 éléments, 100 attributs par élément, 1 000 déclarations de préfixes |
| Noms et valeurs interminables | nom ≤ 200 caractères, valeur d'attribut ≤ 20 000, texte d'un élément ≤ 200 000 |
| Coût quadratique, ReDoS | balayage par index (aucune expression régulière à retour arrière sur le document) : coût linéaire, mesuré dans les tests |
| Encodages inattendus | UTF-8 (BOM accepté), UTF-16 avec BOM, ISO-8859-1 **déclaré** ; UTF-8 invalide, UTF-32, encodage inconnu : refusés (jamais de remplacement silencieux) ; NUL et caractères interdits en XML 1.0 refusés |
| XML mal formé | `XmlError` avec **ligne et colonne** (balise non fermée, attribut en double, `<` dans une valeur, deux racines…) |
| Noms piégés (`__proto__`, `constructor`, `toString`) | éléments et attributs rangés dans des `Map` ; identifiants rebâtis par `sanitizeId` (jamais de `_` en tête) ; aucun objet reçu n'est recopié ; le domaine produit est reconstruit par `validateDomain`. Testé : `Object.prototype` intact |
| Texte injecté dans les noms et descriptions | `<`, `>` et caractères de contrôle retirés des textes affichables ; seules les expressions (gardes, contraintes) gardent `<` et `>` |
| Plantage d'un outil sur un document inattendu | `convertXmi` ne lève jamais d'exception (filet global) ; la ligne de commande répond par un code de sortie et un message, sans trace d'exécution |
| Écriture hors du dossier de sortie | les noms de fichiers sont l'identifiant assaini du domaine (`../../x` devient `x`) |

Vérifié par `test/xmi.test.mjs` : XXE (y compris avec un fichier-appât dont le contenu ne doit apparaître nulle part), billion laughs (fixture et généré), imbrication de 100 000 niveaux,
document de 100 000 éléments (analysé en moins de 3 s), 500 mutations aléatoires des fixtures (aucune exception, tous les domaines produits valides). **Non couvert** : un vrai fichier d'un
modeleur, une attaque par temps d'analyse sur des machines très lentes (le coût est linéaire mais non plafonné en secondes), et la lecture d'un fichier en cours de modification pendant l'import.

## 8. Écrire le profil dans un modeleur (à faire quand le modeleur sera choisi)

1. Créer un profil `XR-VEM` avec les stéréotypes du § 2.1 (métaclasses : `Class`, `Interface` pour `roleClass`, `Property`, `Association`, `StateMachine`, `Model`) et leurs étiquettes du § 2.2.
2. Fixer l'**espace de noms** exporté (ici `http://xr-multi.local/profile/xr-vem/1.0`, mais n'importe quel autre est accepté et signalé).
3. Exporter un petit modèle en XMI 2.x et lancer `npm run xmi -- … --dry` : le rapport dit ce qui n'a pas été reconnu (stéréotypes manquants, étiquettes inconnues, éléments ignorés).
   C'est la **vraie** validation du convertisseur : les écarts éventuels se corrigent dans `tools/xmi-lib.mjs` (une table de noms, quelques lectures d'attributs).
4. Garder ce petit modèle et son export dans `test/fixtures/xmi/` : ce seront les premières fixtures **réelles**.

## 9. Exemple d'XMI (extrait de `test/fixtures/xmi/papyrus-bureau.uml`)

```xml
<xmi:XMI xmi:version="20131001" xmlns:xmi="http://www.omg.org/spec/XMI/20131001"
         xmlns:uml="http://www.eclipse.org/uml2/5.0.0/UML" xmlns:xrvem="http://xr-multi.local/profile/xr-vem/1.0">
  <uml:Model xmi:id="_model" name="Bureau">
    <packagedElement xmi:type="uml:Class" xmi:id="_Tiroir" name="Tiroir">
      <generalization xmi:type="uml:Generalization" xmi:id="_g5" general="_Meuble"/>
      <ownedRule xmi:type="uml:Constraint" xmi:id="_r1" name="bornes">
        <specification xmi:type="uml:OpaqueExpression" xmi:id="_r1s"><body>self.ouverture &gt;= 0 and self.ouverture &lt;= 1</body></specification>
      </ownedRule>
      <ownedAttribute xmi:type="uml:Property" xmi:id="_Tiroir_ouverture" name="ouverture">
        <type xmi:type="uml:PrimitiveType" href="pathmap://UML_LIBRARIES/UMLPrimitiveTypes.library.uml#Real"/>
        <defaultValue xmi:type="uml:LiteralReal" xmi:id="_dv" value="0"/>
      </ownedAttribute>
      <ownedBehavior xmi:type="uml:StateMachine" xmi:id="_smTiroir" name="DrawerMachine">
        <region xmi:type="uml:Region" xmi:id="_r">
          <subvertex xmi:type="uml:Pseudostate" xmi:id="_ps0" kind="initial"/>
          <subvertex xmi:type="uml:State" xmi:id="_stFerme" name="Closed"/>
          <subvertex xmi:type="uml:State" xmi:id="_stSortie" name="SlidingOut"/>
          <transition xmi:type="uml:Transition" xmi:id="_t0" source="_ps0" target="_stFerme"/>
          <transition xmi:type="uml:Transition" xmi:id="_t1" source="_stFerme" target="_stSortie">
            <trigger xmi:type="uml:Trigger" xmi:id="_t1tr" name="PullEvent" event="_evPull"/>
            <effect xmi:type="uml:OpaqueBehavior" xmi:id="_t1ef"><body>setProperty target="self.etat" value="EnSortie"</body></effect>
          </transition>
        </region>
      </ownedBehavior>
    </packagedElement>
  </uml:Model>
  <!-- applications du profil : un élément par application, base_<métaclasse> = xmi:id de l'élément UML -->
  <xrvem:entityClass xmi:id="_s9" base_Class="_Tiroir" machine="DrawerMachine"/>
  <xrvem:xrProperty xmi:id="_s13" base_Property="_Tiroir_ouverture" label="Ouverture" unit="m" min="0" max="1" writableBy="Participant,Admin"/>
</xmi:XMI>
```

Résultat (extrait de `bureau.xrm.json`) : la classe `Tiroir` (héritage `Meuble`, propriété `ouverture` flottante bornée `[0, 1]`, contrainte texte, `machine: "DrawerMachine"`) et la machine
`DrawerMachine` dont la transition `Closed → SlidingOut` a `on: "signal"`, `guard: "event.name = 'PullEvent'"` et l'effet `setProperty`.

## 10. Fichiers

| Fichier | Rôle |
|---|---|
| `tools/xml-safe.mjs` | analyseur XML borné (`parseXml`, `decodeXmlBytes`, `XmlError`, `LIMITS`) |
| `tools/xmi-lib.mjs` | `convertXmi`, `domainToXmi`, `formatReport`, `sanitizeId`, profil (`STEREOTYPES`, `TAGS`) |
| `tools/xmi-to-xrm.mjs` | ligne de commande (`npm run xmi`) |
| `test/xmi.test.mjs` | 245 vérifications (analyseur, hostiles, conversion des deux fixtures, cas limites, mutations, ligne de commande, round-trip, serveur éphémère) |
| `test/fixtures/xmi/` | `papyrus-bureau.uml`, `modelio-labo.xmi` (**écrits à la main, pas des exports réels**), `hostile-xxe.xmi`, `hostile-billion-laughs.xmi` |
