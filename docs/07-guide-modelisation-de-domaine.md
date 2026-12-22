# 07 — Guide : décrire un domaine avec XR-VEM (phases 0 et 1)

Ce guide accompagne [06 — métamodèle d'environnement virtuel](06-metamodele-mascaret.md). **Phase 0** : le monde actuel est **décrit** par un
modèle de domaine (M1) et une scène (M0), et un outil prouve que ces deux fichiers **reconstruisent exactement le monde d'origine**.
**Phase 1** : le serveur **charge** ce modèle (`DOMAIN=…`) ; les propriétés des classes sont validées, leurs droits d'écriture appliqués, et l'info-bulle, le pupitre 3D
et l'inspecteur d'administration sont **générés** depuis les classes (§ 7 à 10). Sans `DOMAIN`, aucun comportement n'a changé.

## 1. Ce qui existe

| Fichier | Rôle |
|---|---|
| `public/js/metamodel.js` | **M2** : concepts, validation à erreurs précises, héritage (`resolveClass`), instanciation (`instantiate`, `buildWorld`), acteurs et rôles (`actorRef`, `rolesForSession`, `effectiveRoles`, `canWriteProp`), valeurs (`checkValue`, `coerceValue`, `getPropValue`), classe implicite `legacyClass()`. Pur : utilisable serveur, navigateur et outils |
| `server/domain.js` | **chargement** (phase 1) : `loadDomainFiles`, `Domain` (classes résolues, `pickClass`, `mayWrite`, `describe`), `DomainError` |
| `tools/derive-lib.mjs` | rétro-modélisation (`deriveFromWorld`) et **boucle de vérification** (`verifyRoundTrip`) |
| `tools/derive-domain.mjs` | l'outil en ligne de commande |
| `domains/monde-initial.xrm.json`, `domains/monde-initial.xrs.json` | exemple versionné : le monde d'origine (24 objets) décrit par M1 + M0 |
| `test/metamodel.test.mjs` | 141 vérifications : validation, héritage, round-trip, documents hostiles, outil, chargement, monde piloté par le modèle, acteurs, import lié aux classes |
| `test/domain.test.mjs` | 56 vérifications de bout en bout (serveurs éphémères avec et sans `DOMAIN`) |
| `tools/xmi-to-xrm.mjs`, `tools/xmi-lib.mjs`, `tools/xml-safe.mjs` | **import XMI** (phase 1b) : un modèle UML devient un domaine — voir [08 — profil UML et import XMI](08-profil-uml-et-import-xmi.md) |
| `test/xmi.test.mjs` | 245 vérifications : analyseur XML borné, XMI hostiles, conversion, round-trip |

## 2. Utiliser l'outil

```powershell
npm run derive                       # dérive data/world.json (lecture seule) → data/derived/monde-derive.xrm.json + .xrs.json
npm run derive -- --dry              # analyse et vérifie, n'écrit rien
npm run derive -- --default          # le monde d'origine du serveur (24 objets)
npm run derive -- mon-monde.json --name mon-domaine --out dossier
npm run derive:example               # régénère domains/monde-initial.* (à faire si le monde d'origine du serveur change)
```

Pour vérifier un couple M1 / M0 écrit ou modifié à la main :

```powershell
npm run derive -- --verify domaine.xrm.json scene.xrs.json            # validation seule (erreurs précises)
npm run derive -- --verify domaine.xrm.json scene.xrs.json monde.json # + reconstruction et comparaison au monde
```

Codes de sortie : `0` succès, `1` modèle invalide ou monde reconstruit différent, `2` fichier ou argument invalide.

### Ce que l'outil affiche (monde d'origine)

```
Monde analysé : 24 objets
Modèle dérivé : 7 classes concrètes + 2 classes mères, 17 instance(s) avec surcharges, 1 générateur(s)
   Cube      ← Interactable   4 instance(s), 3 avec surcharges
   …
✓ vérification : M1 + M0 reconstruisent exactement le monde d'origine (objets, paramètres, réglages)
```

## 3. Lire un domaine (M1) et une scène (M0)

```text
Entite            (abstraite)  found / level / tag            ← les paramètres d'expérimentation de chaque objet
 ├─ Interactable  (abstraite)  selectable, blocksRay, morph   ← machine « SelectionMachine » (déclarée)
 │    ├─ Cube, Sphere, Icosaedre, Cylindre, Tore, Cone, Octaedre
 └─ Decor         (abstraite)  non sélectionnable             ← présente seulement s'il y a des décors
      └─ Decor-VirtualCity, Decor-Fox…
```

- **`classes[]`** : une classe = un type d'objet. `extends` hérite ; `representation` et `interaction` sont **partielles** (seul ce qui est déclaré
  change) ; `properties[]` sont typées (`bool`, `int` + `range`, `float`, `string`, `enum` + `values`, `color`, `ref`).
- **`legacyPath`** (`exp.found`, `exp.level`, `exp.tag`) relie une propriété du modèle au champ correspondant de l'objet actuel. C'est le **pont** de la
  phase 0 : le modèle décrit des propriétés que le monde stocke encore à l'ancienne.
- **`machines[]`**, **`organisation`** (rôles, procédures), **`agents[]`**, **`generators[]`** : décrits et **validés** (références, cycles, bornes) ; ils
  sont **exécutés** depuis les phases suivantes : les **machines `status: "active"`** depuis la phase 2 ([09](09-comportements-et-contraintes.md)), les procédures (observées) depuis la phase 3 ([10](10-activites-et-procedures.md)), les agents depuis la phase 4 ([11](11-agents.md)), les générateurs depuis la phase 5 ([12](12-generateurs.md)). Une machine `status: "declared"` reste une description. Les expressions (`guard`, `constraints`, `pre`, `post`, `goals`, arguments d'actions) sont **analysées à la validation** (une erreur de syntaxe est une erreur du modèle, avec sa position ; une référence inconnue est un avertissement) ; les gardes des machines actives sont évaluées par le moteur de comportements ; les contraintes de classe sont **imposées** quand leur classe déclare `enforceConstraints: true` (lot M1, [09](09-comportements-et-contraintes.md) § 9 : tout changement qui en violerait une est refusé), sinon seulement vérifiées par le banc d’essai ; conditions et buts sont suivis par les moteurs d’activités et d’agents.
- **Scène `.xrs.json`** : `instances[]` (`id`, `class`, `label`, `p`, `r`, `s`, `values`, `overrides`), `settings`, `assignments`, `meta.nextObj`.
  `values` = valeurs des propriétés de la classe ; `overrides` = écarts de représentation / d'interaction par rapport à la classe.

**Priorité à l'instanciation** (du plus faible au plus fort) : défauts du monde actuel (`shared.js`) < classe, héritage compris < `overrides` de l'instance.

## 4. La boucle de vérification

Pour un monde `W`, un domaine `M1` et une scène `M0` :

1. `M1` et `M0` sont **validés** (erreurs : `{ path, msg }`, par exemple `classes[0].properties[1].range : min supérieur à max`) ;
2. le monde est **reconstruit** (`buildWorld`) puis normalisé **exactement comme le serveur** (`World.loadJSON` → `toJSON`) ;
3. il est comparé champ à champ à `W` normalisé de la même façon : ids, **ordre des objets**, positions, matériaux, animations, `exp`, réglages ;
4. le premier écart est localisé : `objects[5].p[0] : 3.14 ≠ 3.64`.

Garanties testées : **round-trip exact** sur le monde d'origine et sur un monde complexe (modèles, décors, animations, shader, ids avec trous, réglages) ;
**idempotence** (dériver le monde reconstruit redonne le même modèle) ; **déterminisme** ; toute altération du modèle ou de la scène est détectée.

> Cette vérification est **plus stricte** que le « rejeu des suites de tests » prévu au § 4 du document 06 : si le monde reconstruit est identique champ à champ, les
> suites passent nécessairement. Les suites existantes sont tout de même exécutées à chaque `npm test` pour s'assurer que rien n'a bougé côté serveur.

## 5. Écrire un domaine à la main

```json
{
  "format": "xr-vem-domain", "version": 1, "id": "labo", "name": "Laboratoire",
  "organisation": { "roles": [{ "id": "Etudiant", "actorKind": "any" }] },
  "classes": [
    { "id": "Entite", "abstract": true, "properties": [
        { "name": "found", "type": "bool", "legacyPath": "exp.found", "writableBy": ["Etudiant"] } ] },
    { "id": "Lentille", "extends": "Entite",
      "representation": { "shape": "sphere", "s": 0.2, "material": { "color": "#9fd8ff", "opacity": 0.4 } },
      "interaction": { "blocksRay": false } }
  ]
}
```

```json
{ "format": "xr-vem-scene", "version": 1, "domain": "labo",
  "instances": [ { "id": "obj-0", "class": "Lentille", "label": "Lentille A", "p": [0, 1.2, -2], "values": { "found": true } } ] }
```

```powershell
npm run derive -- --verify labo.xrm.json labo.xrs.json
```

## 6. Limites connues de la phase 0

- **Beaucoup de classes sur un monde réel** : la signature de regroupement inclut le type de matériau et les animations actives ; un monde aux matériaux variés
  donne plus de classes (19 pour les 35 objets du `data/world.json` du développeur). C'est exact mais bavard ; un regroupement plus fin (par valeur de matériau) viendra avec l'éditeur.
- **Un seul pont d'attributs historiques** : seuls `exp.found / level / tag` ont un champ (`legacyPath`) ; les autres propriétés vivent dans `values` (phase 1). La couleur, l'échelle, etc. restent dans la représentation.
- **Générateur « anneaux »** : décrit (paramètres des 3 anneaux) mais pas exécuté à la phase 0 ; les instances sont listées dans la scène. (Les générateurs sont exécutés depuis la phase 5 : [12](12-generateurs.md).)
- **Imports de domaines** (`imports`) : acceptés syntaxiquement, non résolus (avertissement).
- **Machine, rôles, procédure** : écrits à la main d'après le code (`selectionMachine()`, `organisationTemplate()` dans `tools/derive-lib.mjs`) ; aucun moyen de les déduire automatiquement.

## 7. Charger un domaine (phase 1)

```powershell
$env:DOMAIN = "domains/monde-initial.xrm.json"; npm start
```

- La **scène** est le `.xrs.json` du même nom de base (`monde-initial.xrm.json` → `monde-initial.xrs.json`), ou `DOMAIN_SCENE=<fichier>`. Le chemin se résout depuis le dossier courant, puis depuis la racine du projet.
- **Modèle invalide** : le serveur s'arrête (code 1) **avant d'écouter** et dit où : `m.xrm.json — classes[0].properties[1].range : min supérieur à max`. Toutes les erreurs sont listées (pas seulement la première) ; les clés inconnues ne sont que des avertissements, affichés dans le journal au démarrage.
- **Sans `world.json`** : le monde est celui de la scène M0 (avec `monde-initial` : **identique, champ à champ, au monde d'origine** — vérifié par `test/domain.test.mjs`). **Avec** un `world.json` : il est relu, comme toujours (la scène éditée survit au redémarrage) ; pour repartir de la scène du domaine, supprimez-le. « Réinitialiser » dans l'administration revient à la scène M0.
- Le serveur **n'invente aucune classe** : l'identifiant `Legacy` est réservé à la classe implicite (les objets d'un ancien `world.json`, les objets sans classe).

## 8. Ce que le modèle pilote

| Aspect | Comportement avec un domaine |
|---|---|
| **Valeurs** | `setParam` (joueur) et `a:set` (administrateur) vérifient : la propriété existe dans la classe **de l'objet**, l'acteur a un rôle de `writableBy`, la valeur convient (type, `range`, `values`). Sinon refus : `invalid` (avec la cause), `forbidden`, `unknown-property`. L'intervalle est celui de la classe **la plus proche** (une fille peut le resserrer) |
| **Droits** (`writableBy`) | rôles du modèle : joueur → `Participant` ; joueur ayant le droit du pupitre → `Participant` **et** `Editeur` ; administrateur → `Admin` ; moniteur → `Moniteur` ; depuis le lot E, s'y ajoutent les rôles que la scène affecte (`assignments`), filtrés par l'appareil (`Role.deviceKinds`) : ce sont les **rôles effectifs** ([16](16-droits-par-role.md) § 11). **Liste vide = personne** (propriété en lecture seule, y compris pour l'administrateur : la valeur vient de la scène M0) |
| **Acteurs** | un acteur est `{ kind: 'human' \| 'agent', id }` avec ses rôles. Un rôle `actorKind: 'human'` n'est jamais tenu par un agent : un agent à qui l'on a donné `Editeur` ne peut pas écrire une propriété réservée à `Editeur`. Le moteur d'agents lui-même est la phase 4 |
| **Règle du propriétaire** | inchangée : un joueur ne règle que l'objet **qu'il tient** (`not-owner` sinon). La **sélection** est une machine depuis la phase 2 (`SelectionMachine`) ; la règle du propriétaire de `setParam` reste dans `World.setParam` (la phase 3 observe les procédures sans rien refuser : cette règle n'a pas été migrée ; l'imposition est venue ensuite, en option : contraintes `enforceConstraints` au lot M1, procédures `enforceSteps` au lot M2) |
| **Ajout d'objet** | pupitre : `addObject { classId, p }` ; administration : `a:add { classId, … }`. L'objet part des valeurs de la classe (représentation, interaction, valeurs), complétées par la demande. Classe abstraite, inconnue, ou décor (pupitre) : refus |
| **Changer de classe** | `a:set { classId }` (inspecteur) : les valeurs sont ramenées dans la nouvelle classe (bornées, défauts pour les nouvelles propriétés, retrait des autres) ; la représentation est gardée |
| **Lecture d'un fichier** | une valeur hors intervalle est ramenée dans la classe ; une classe inconnue devient `Legacy` (avertissement). Un `world.json` écrit avec un domaine se relit sans domaine (objets `Legacy`) |

## 9. Écrire une classe pour les interfaces générées

```json
{ "id": "Lentille", "extends": "Mesurable",
  "properties": [
    { "name": "temperature", "type": "float", "label": "Température", "unit": "°C", "range": [-10, 40], "default": 20, "writableBy": ["Participant", "Admin"] },
    { "name": "etat", "type": "enum", "label": "État", "values": ["repos", "actif", "alerte"], "valueLabels": { "repos": "Repos", "actif": "Actif", "alerte": "Alerte" }, "default": "repos", "writableBy": ["Participant", "Admin"] },
    { "name": "valide", "type": "bool", "label": "Validé", "writableBy": ["Editeur", "Admin"] },
    { "name": "serie", "type": "string", "label": "N° de série", "default": "S-000", "writableBy": [] } ] }
```

| Type | Info-bulle (joueur qui tient l'objet) | Inspecteur (administrateur) |
|---|---|---|
| `bool` | bouton ✓ Oui / ✗ Non | case à cocher |
| `int`, `float` | « − valeur + » (pas : 1 pour un entier, ≈ 1/20 de l'intervalle pour un décimal) ; `display: "stars"` : ★★☆☆☆ (entier de 0 à 10 au plus) | champ numérique borné par `range` |
| `enum` | un bouton qui fait défiler les valeurs (libellés : `valueLabels`) | liste |
| `string`, `color`, `ref` | affichés, **non modifiables en VR** (pas de clavier) | champ texte / sélecteur de couleur |

- **Info-bulle** : seules les propriétés que **les rôles du joueur** peuvent écrire y figurent (7 au plus) ; une classe sans propriété modifiable donne l'info-bulle simple (nom, qui le tient).
- **Inspecteur** : toutes les propriétés de la classe ; celles que `Admin` ne peut pas écrire sont en lecture seule (« lecture seule »).
- **Pupitre 3D** : un bouton par classe **concrète et sélectionnable** (pages de 9 au-delà).
- `label` (≤ 40 caractères) n'est pas l'identifiant : sans lui, l'interface affiche `name`. `display`, `label` et `valueLabels` sont facultatifs.

## 10. Rattacher un modèle 3D à une classe (import « Scène 3D… »)

Étape 2 du processus MASCARET : le graphiste lie la géométrie au modèle. Dans le **nom du nœud** :

```text
Chaise__class=Lentille__selectable=0__temperature=31__etat=Alerte
```

- `class=` (ou `classe=`) : la classe (identifiant de classe, casse respectée). Inconnue du domaine : « (sans classe) » dans la fenêtre.
- les clés `selectable`, `rayon`, `forme`, `found`… gardent leur sens ; **toute autre clé** qui porte le nom d'une propriété de la classe en donne la valeur (texte lu selon le type : `oui` / `1` pour un booléen, nombre borné, valeur ou libellé d'un énuméré) ;
- sans `selectable` / `rayon` / `forme` explicites, la **classe** fixe l'interaction (un décor reste non sélectionnable) ;
- la fenêtre montre pour chaque nœud la classe (modifiable) et les « valeurs lues » ; les clés que la classe ne connaît pas sont signalées et ignorées ;
- un fichier `.json` `{ "Chaise": { "class": "Lentille", "temperature": 31 } }` donne les mêmes informations.

## 11. Limites connues de la phase 1

- Pas de rechargement à chaud **à la phase 1** : il fallait redémarrer le serveur après avoir modifié un `.xrm.json` / `.xrs.json`. Depuis le lot 1, un domaine se recharge ou se change sans redémarrer ([14](14-rechargement-et-bibliotheque-de-domaines.md)).
- `constraints` : **observées** (banc d’essai) ou **imposées** par le serveur si la classe déclare `enforceConstraints: true` (lot M1, [09](09-comportements-et-contraintes.md) § 9) ; agents, générateurs : exécutés depuis les phases 4 et 5 ; gardes et machines : exécutées (phase 2) ; procédures, `pre`, `post` : suivies par le moteur d'activités (phase 3, [10](10-activites-et-procedures.md)). `Role.allowedActions` est **appliqué** depuis le lot 2 : liste vide ou absente = tout permis, liste non vide = seulement ces actions ([16](16-droits-par-role.md)).
- `tools/derive-domain.mjs` ne rétro-modélise que les trois propriétés historiques (pas `values`).
- Un domaine à beaucoup de classes (le `world.json` du développeur en donnerait 19) rend le pupitre paginé et la liste de l'en-tête longue.
- Les interfaces générées ont été vérifiées dans un navigateur de bureau (clics souris), pas dans un casque.

## 12. Prochaine étape

Phase 1b (faite) : un domaine peut s'écrire dans un modeleur UML et s'importer (`npm run xmi`, [08](08-profil-uml-et-import-xmi.md)) ; la sortie est vérifiable avec `npm run derive -- --verify` et chargeable par `DOMAIN=`. Phase 2 (faite) : `expr.js` (expressions) et `behavior.js` (machines) — la sélection est la machine `SelectionMachine` de `monde-initial.xrm.json`, exécutée par le serveur ([09](09-comportements-et-contraintes.md)). Phase 3 (faite) : `activity.js` — les procédures sont suivies et mesurées ([10](10-activites-et-procedures.md)). Phases 4 (agents, [11](11-agents.md)) et 5 (générateurs, [12](12-generateurs.md)) faites, puis les lots transverses : voir le [résumé des phases](13-resume-des-phases.md).
