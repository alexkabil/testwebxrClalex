# Corrections des exercices

Ce dossier contient une **correction complète et testée** de chacun des quatre exercices de
[`docs/02-exercices.md`](../docs/02-exercices.md) : le code, les explications, un patch git et un test automatisé.

> Essayez d'abord les exercices vous-même ! Chaque `EXPLICATIONS.md` contient la solution complète : mieux vaut les lire
> *après* avoir cherché, ou en les comparant avec votre propre version.

| Exercice | Dossier | Fichiers touchés | Test |
|---|---|---|---|
| 1. Forme / échelle à la sélection | [`exercice-1`](exercice-1/EXPLICATIONS.md) | `scene.js`, `main.js` (client seulement) | console du navigateur |
| 2. Couleurs qui s'additionnent | [`exercice-2`](exercice-2/EXPLICATIONS.md) | `world.js`, `index.js`, `scene.js`, `controls.js`, `monitor.js` | `test-protocole.mjs` |
| 3. Menu de manette (couleur, nom, vitesse) | [`exercice-3`](exercice-3/EXPLICATIONS.md) | `menu.js` (nouveau), `controls.js`, `main.js`, `avatars.js`, `index.html`, `world.js`, `index.js` | `test-protocole.mjs` + navigateur |
| 4. Menu 3D : ajouter / retirer des objets | [`exercice-4`](exercice-4/EXPLICATIONS.md) | `panel3d.js` (nouveau), `scene.js`, `controls.js`, `main.js`, `world.js`, `index.js` | `test-protocole.mjs` + navigateur |

Contenu de chaque dossier :

```
exercice-N/
├─ EXPLICATIONS.md       démarche, code commenté, pièges rencontrés, tests, réponses aux questions de conception
├─ solution.patch        les modifications, au format git (par rapport à la branche main)
├─ fichiers/             les fichiers modifiés EN ENTIER, avec l'arborescence du projet (à recopier tels quels)
└─ test-protocole.mjs    (exercices 2, 3, 4) test automatisé du protocole réseau
```

## Utiliser une correction

Chaque correction est **indépendante** : elle part du projet tel qu'il est sur `main` (commit `1e2cea3`).

**Option A — appliquer le patch sur une branche (recommandé)**

```powershell
git switch -c correction-exercice-2
```

```powershell
git apply corrections/exercice-2/solution.patch
```

Pour revenir à l'état d'origine : `git restore .` puis, pour les fichiers nouveaux (`menu.js`, `panel3d.js`), `git clean -f public`.

**Option B — recopier les fichiers**

```powershell
Copy-Item -Recurse -Force corrections/exercice-2/fichiers/* .
```

Puis **redémarrez le serveur** s'il tournait (les exercices 2, 3 et 4 modifient `server/`), et rechargez la page.

## Lancer les tests

Les tests de protocole simulent plusieurs joueurs avec de simples WebSockets (aucun navigateur, aucun casque) :

```powershell
npm start
```

Dans un second terminal :

```powershell
node corrections/exercice-2/test-protocole.mjs
```

Par défaut le test vise `ws://localhost:8080/ws` ; un autre serveur se vise avec `node test-protocole.mjs ws://localhost:8102/ws`.
Le test de l'exercice 4 exige un **monde neuf** (il compte les objets) : redémarrez le serveur avant de le lancer.
Chaque test affiche `ok` / `FAIL` pour chaque vérification et se termine par `Tout est OK`.

> Ces tests contrôlent le **protocole** (ce que le serveur accepte, refuse et diffuse). Le rendu 3D et les interactions
> à la manette ont été vérifiés dans le navigateur (clics réels, faux contrôleurs XR pour la visée, la gâchette, les joysticks) ;
> **pas** sur un vrai casque : les sensations (vibrations, confort, lisibilité du menu à bout de bras) restent à valider chez vous.

## Combiner plusieurs corrections

Les patchs 2, 3 et 4 modifient les mêmes zones de `controls.js`, `main.js`, `world.js` et `index.js` : on ne peut pas les appliquer
tous trois à la suite sans résoudre des conflits. C'est un excellent **exercice de fusion** :

1. partez de la correction 3, puis ajoutez la 4 avec `git apply --3way corrections/exercice-4/solution.patch` ;
2. résolvez les conflits (la plupart sont des ajouts côte à côte) ;
3. relancez les deux tests de protocole *et* parcourez l'application.

La correction 1 est petite mais modifie `scene.js` comme les corrections 2 et 4 : là aussi, fusion manuelle. Attention enfin
à la correction 2, qui change le **format** de `sel` (un tableau au lieu d'un identifiant) : tout ce qui lit la sélection
(`scene.js`, `controls.js`, `monitor.js`, et les idées des autres exercices) doit être relu après fusion.
