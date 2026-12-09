# 07 — Guide : décrire un domaine avec XR-VEM (phase 0)

Ce guide accompagne [06 — métamodèle d'environnement virtuel](06-metamodele-mascaret.md). La **phase 0** est réalisée : le monde actuel est **décrit** par un
modèle de domaine (M1) et une scène (M0), et un outil prouve que ces deux fichiers **reconstruisent exactement le monde d'origine**.
Le serveur et les clients **ne lisent pas encore** ces fichiers : aucun comportement n'a changé.

## 1. Ce qui existe

| Fichier | Rôle |
|---|---|
| `public/js/metamodel.js` | **M2** : concepts, validation à erreurs précises, héritage (`resolveClass`), instanciation (`instantiate`, `buildWorld`), acteurs (`actorRef`). Pur : utilisable serveur, navigateur et outils |
| `tools/derive-lib.mjs` | rétro-modélisation (`deriveFromWorld`) et **boucle de vérification** (`verifyRoundTrip`) |
| `tools/derive-domain.mjs` | l'outil en ligne de commande |
| `domains/monde-initial.xrm.json`, `domains/monde-initial.xrs.json` | exemple versionné : le monde d'origine (24 objets) décrit par M1 + M0 |
| `test/metamodel.test.mjs` | 78 vérifications : validation, héritage, round-trip, documents hostiles, outil |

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
- **`machines[]`**, **`organisation`** (rôles, procédures), **`agents[]`**, **`generators[]`** : décrits et **validés** (références, cycles, bornes), mais
  **pas exécutés**. Les expressions (`guard`, `constraints`, `pre`, `post`, `goals`) sont des **textes bornés** : leur évaluateur est la phase 2.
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

- **Pas encore chargé par le serveur** : décrire ≠ piloter. La bascule (`DOMAIN=…`) est la phase 1.
- **Beaucoup de classes sur un monde réel** : la signature de regroupement inclut le type de matériau et les animations actives ; un monde aux matériaux variés
  donne plus de classes (19 pour les 35 objets du `data/world.json` du développeur). C'est exact mais bavard ; un regroupement plus fin (par valeur de matériau) viendra avec l'éditeur.
- **Un seul pont d'attributs** : seuls `exp.found / level / tag` sont des propriétés de classe. La couleur, l'échelle, etc. restent dans la représentation.
- **Générateur « anneaux »** : décrit (paramètres des 3 anneaux) mais pas exécuté ; les instances sont listées dans la scène.
- **Imports de domaines** (`imports`) : acceptés syntaxiquement, non résolus (avertissement).
- **Machine, rôles, procédure** : écrits à la main d'après le code (`selectionMachine()`, `organisationTemplate()` dans `tools/derive-lib.mjs`) ; aucun moyen de les déduire automatiquement.

## 7. Prochaine étape (phase 1)

Charger un domaine au démarrage (option `DOMAIN`), ajouter `classId` aux objets, générer l'inspecteur et l'info-bulle depuis les propriétés de la classe, et figer les
interfaces avec `ActorRef` (humain ou agent). Le test de non-régression est déjà en place : le monde reconstruit doit rester identique.
