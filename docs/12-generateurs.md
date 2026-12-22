# 12 — Générateurs d'environnement (phase 5)

> Un **générateur** produit des objets (des *instances* d'une classe du modèle) à partir de paramètres : anneaux, grille, semis aléatoire sous contraintes.
> Il est **déterministe** : même modèle + même graine + mêmes paramètres ⇒ **exactement** le même environnement, sur toute machine. C'est ce qui rend un essai
> reproductible (voir [06](06-metamodele-mascaret.md) § 9.1). Code : `server/generators.js` (logique pure, partagée avec les outils), `public/js/prng.js` (graine).

## 1. En bref

```powershell
npm run generate -- domains/anneaux-genere.xrm.json domains/anneaux-genere.xrs.json --seed 42 --dry   # résumé + empreinte, rien n'est écrit
$env:DOMAIN = "domains/anneaux-genere.xrm.json"; npm start                                              # le serveur génère les 24 objets au chargement
```

- Le **modèle** (M1, `generators[]`) *déclare* des générateurs : `id`, `kind` (`ring`, `grid`, `scatter`), `produces` (classe), `seed?`, `params`.
- La **scène** (M0, `generate[]`) en *lance* : `{ "generator": "anneaux", "seed": 42 }`. Les objets générés viennent **avant** les `instances` explicites.
- L'**administration** (panneau « Générateurs ») prévisualise sur le plan, puis applique (ajouter ou remplacer), annulable.
- Sans `DOMAIN`, ou sans `generate[]` : **rien ne change**.

## 2. Déterminisme

| Élément | Règle |
|---|---|
| Graine | entrée de scène (`generate[i].seed`) > générateur (`seed`) > `hash("<scene.seed ou 0>:<id du générateur>")`. Entier de 0 à 2³¹−1. L'outil et l'administration peuvent la remplacer. |
| Aléa | `mulberry32` (`public/js/prng.js`), jamais `Math.random`. Mêmes opérations sur entiers 32 bits partout : suite identique au bit près. |
| Ordre des tirages | **fixe** : position (décalage / point), classe (si `random`), taille, valeurs (clés triées), représentation (clés triées). Il fait partie du contrat. |
| Positions | arrondies au centimètre (comme les 24 objets d'origine) : absorbe aussi les différences d'arrondi de `sin` / `cos` entre moteurs. |
| Ordre des clés JSON | sans effet (les paramètres sont lus dans un ordre fixe). |
| Preuve | `test/generators.test.mjs` fixe l'**empreinte SHA-256** du monde d'`anneaux-genere` (graine 42) : toute dérive entre machines ou versions la casse. |

Les ids générés commencent à `obj-0` et **sautent** les ids déjà pris (instances explicites) ; à l'exécution (administration) ils commencent à `world.nextObj` : un id n'est jamais réutilisé, le compteur ne redescend pas.

## 3. Paramètres

### 3.1 Communs aux trois types

| Clé | Sens |
|---|---|
| `classes` | liste (≤ 20) de classes **concrètes** produites ; défaut : `[produces]`. |
| `classMode` | `cycle` (défaut : à tour de rôle) ou `random` (tirée). |
| `size` | taille `s` : nombre ou *spec* (§ 3.2). |
| `label` | préfixe des étiquettes (défaut `Objet` → « Objet *n+1* », *n* = numéro de l'id, comme `World.addObject`). |
| `values` | `{ propriété: nombre/texte/booléen ou spec }` : valeurs des propriétés de la classe (doit exister dans **chaque** classe produite ; validée par type et intervalle). |
| `representation` | surcharges de représentation de l'instance (`shape`, `category`, `material`, `anim`…) ; les feuilles peuvent être des specs. Profondeur ≤ 4. |
| `interaction` | `selectable`, `blocksRay`, `hoverable`, `morph` (booléens). |
| `constraints` | ≤ 8 expressions de `expr.js` (§ 4). |
| `minDistance` | distance 3D minimale (m) avec tout autre objet, 0 à 1000. |
| `maxAttempts` | essais par objet (1 à 200, défaut 30). |
| `onReject` | `error` (défaut) ou `skip` : que faire d'un emplacement impossible (§ 5). |

### 3.2 Specs : une valeur qui varie d'un objet à l'autre

| Forme | Valeur |
|---|---|
| `5` | littéral |
| `{ "min": 0.2, "max": 0.6, "round": 2 }` | tirage uniforme (arrondi à `round` décimales) |
| `{ "base": 9, "step": 5, "mod": 15 }` | suite : `base + ((n × step) mod mod)`, *n* = rang de l'objet (0, 1, 2…) ; `mod` peut valoir `"2pi"` ; `round` possible |
| `{ "oneOf": [..], "mode": "cycle"\|"random" }` | une valeur de la liste (≤ 20), à tour de rôle ou tirée |

### 3.3 `ring` (anneaux)

`rings` : liste (≤ 20) de `{ count, radius, y, yStep, yCycle, size, phase, center, jitter }` — `count` 1–200, `radius` 0,1–300 m, `y` hauteur de base (défaut 1,2), la hauteur de l'objet *i* est `y + (i mod yCycle) × yStep`,
`phase` (rad), `center` `[x, z]`, `jitter` (m, décalage aléatoire de ± ; sinon le `jitter` global). Au total ≤ 200 objets.

### 3.4 `grid` (grille)

`cols`, `rows`, `layers` (défaut 1), `spacing` (nombre ou `[x, z]`, 0,05–100 m), `spacingY`, `y`, `center`, `jitter`. Centrée sur `center` ; ordre étage → ligne → colonne. ≤ 200 objets.

### 3.5 `scatter` (semis)

`count`, `area` : `{ "shape": "disc", "center": [x, z], "radius": r, "innerRadius": r0 }` (couronne si `innerRadius`), ou `{ "shape": "rect", "min": [x, z], "max": [x, z] }` ; défaut : le disque de la zone navigable.
`y` : nombre ou spec. Points tirés **uniformément sur la surface**.

## 4. Contraintes de placement

Une contrainte est une expression de [`expr.js`](09-comportements-et-contraintes.md) (analysée, jamais `eval`), évaluée avec un **budget** (50 000 évaluations par exécution, 300 nœuds chacune). Elle doit rendre un booléen.

| Racine | Contenu |
|---|---|
| `self` | l'objet candidat : `id`, `label`, `classId`, `p` (`[x, y, z]`), `x`, `y`, `z`, `s`, `selectable`, `blocksRay`, `morph`, `index`, et chaque **propriété de sa classe** (`self.level`) |
| `other` | **nouveau** : un autre objet déjà placé (ceux de la scène, les générés avant, les objets du monde en mode « ajouter »). Une contrainte qui nomme `other` est **vraie si elle l'est pour tous** |
| `world` | `floorRadius`, `count` (déjà placés par ce générateur), `objects` (total), `zone` (`{ center, radius }` : `inside(self, world.zone)`) |
| `event` | `kind: "generate"`, `name` (générateur), `index`, `attempt`, `seed` |

Exemples : `distance(self, other) > 0.5` · `self.p[1] >= 0.2` · `self.x > 0 and self.z > 0` · `self.level >= 3` · `other.id = 'obj-0' implies distance(self, other) > 6`.
La racine `other` est ajoutée au langage par cette phase (ailleurs elle vaut `null`). **Écart** : `self.p.y` n'existe pas (pas d'accès par nom sur une liste) : écrire `self.p[1]` ou `self.y`.

## 5. Quand c'est impossible

Jamais de boucle infinie, jamais de résultat silencieusement tronqué :

- **limites** : au plus 200 objets au total (générés + déjà présents) ; positions dans `LIMITS` (±300 m, hauteur −5 à 100 m) **et** dans la zone navigable (rayon de la scène) ;
- **paramètres** : lus champ par champ ; toute clé inconnue, tout nombre négatif / `NaN` / infini / hors bornes, toute liste trop longue, texte trop long, profondeur excessive (> 7 niveaux), clé piégée (`__proto__`, `constructor`) est une **erreur avec son chemin JSON** (`generators[0].params.rings[1].radius`) ;
- **placement** : après `maxAttempts` essais, erreur : « impossible de placer l'objet n°7, anneau n°2 après 30 essai(s) — hors de la zone navigable. Raisons : … ». `onReject: "skip"` abandonne l'emplacement mais le **rapport** compte les emplacements abandonnés (`skipped`) ;
- **expression** : une erreur d'évaluation (type, division par zéro…) ou un résultat non booléen est une erreur de **paramètre** (elle nomme la contrainte), pas un rejet ;
- **budget** de contraintes dépassé : erreur claire.

Au chargement d'un domaine, **tout** générateur déclaré est validé (même jamais lancé) et les entrées `generate[]` sont exécutées : une erreur arrête le serveur avant d'écouter (`DomainError`, fichier + chemin).

## 6. Exemples versionnés

- `domains/anneaux-genere.xrm.json` / `.xrs.json` : trois anneaux (8, 10, 6) de *Balise*, *Relais*, *Borne* à tour de rôle, décalage aléatoire de 0,12 m, étiquette tirée, contraintes `distance(self, other) > 0.4` et `self.p[1] >= 0.5`, graine 42. La scène **génère** les 24 objets (aucune instance listée).
- `domains/monde-initial.*` : le générateur « anneaux » y reproduit **exactement** les 24 objets d'origine (`World.buildObjects()`) : classes de forme à tour de rôle, hauteurs par paliers (`yStep` 0,25, `yCycle` 3), vitesse de rotation `{ base: 9, step: 5, mod: 15 }`, phase `{ step: 2.399963, mod: "2pi", round: 3 }`. La scène garde les 24 instances **listées** (aller-retour exact de `npm run derive`) ; `tools/derive-lib.mjs` ne déclare ce générateur que s'il l'a **exécuté et comparé** aux 24 objets (un monde modifié n'en reçoit pas). Test : le monde généré est identique, champ à champ, à celui du serveur d'origine.

## 7. Outil : `npm run generate`

```
node tools/generate.mjs domaine.xrm.json [scene.xrs.json] [--seed N] [--generator id] [--dry] [--out monde.json] [--scene-out scene.xrs.json] [--floor-radius R] [--json]
```

Valide modèle, scène et générateurs ; exécute `generate[]` ; affiche, par générateur, la graine, le nombre d'objets, les classes, la **plage des positions**, les rejets, puis une **empreinte SHA-256** du monde (deux exécutions identiques → même empreinte).
`--out` écrit le monde au format `world.json` ; `--scene-out` écrit la scène **figée** (objets générés listés, `generate` vide : un essai à archiver). Codes : 0 · 1 modèle / scène / génération invalides · 2 argument invalide.

## 8. Administration : panneau « Générateurs »

Visible si le domaine déclare des générateurs. Choisir le générateur, la **graine** (par défaut celle de la scène), le **mode** (*Ajouter aux objets* / *Remplacer tout*), éventuellement éditer les **paramètres (JSON)** ; **Prévisualiser** dessine les objets en pointillés sur le plan sans rien changer (nombre, classes, essais, rejets) ; **Appliquer** les crée (confirmation en mode remplacer). Toute modification des réglages invalide l'aperçu.
Chaque application est **annulable / rétablissable** (↶ ↷, Ctrl+Z / Ctrl+Y) : l'historique garde une entrée « génération », le serveur retire / remet les objets **avec leurs ids**. Il garde les 8 dernières générations.

Messages (`a:generate`, réponse `admin:generate`) : `{ op: 'preview' | 'apply', generator, seed?, mode?: 'merge' | 'replace', params? }` → `{ op: 'preview', items[{id,class,p,s}], report, existing, total }` / `{ op: 'applied', n, count, removed, report }` ; `{ op: 'undo' | 'redo', n }` → `undone` / `redone` ; refus : `{ op: 'error', errors[{path,msg}] }` (+ `admin:error`). `params`, s'il est donné, **remplace** ceux du modèle (il doit donc être complet).
Une graine invalide est ignorée (graine par défaut), un mode inconnu vaut `merge`. Seul un administrateur peut envoyer ces messages.

## 9. Limites (voir aussi [06](06-metamodele-mascaret.md) § 16)

- Pas de `fromTemplate`, pas d'éditeur graphique de générateur ; les contraintes **de classe** (`constraints` du M1) ne guident **pas** le placement (seules celles du générateur le font) ; mais si la classe les **impose** (`enforceConstraints`, lot M1), l'aperçu et l'application d'une génération dont l'état final en violerait une sont **refusés en entier** (`admin:generate` `op: "error"`, [09](09-comportements-et-contraintes.md) § 9) ; annuler / rétablir une génération n'est pas recontrôlé.
- Les paramètres déclarés dans un M1 sont limités à ≈ 5 niveaux d'imbrication (borne générale des JSON du M1) : une spec `oneOf` ne peut pas être profondément enfouie dans `representation` (celle d'une requête d'administration peut aller à 7).
- Le « semis » est un tirage avec rejet, pas un échantillonnage de Poisson : une `minDistance` proche de la densité maximale échoue plutôt que de converger.
- Un objet généré en mode « ajouter » est vérifié contre les objets **présents au moment de l'exécution** ; deux aperçus successifs d'un monde qui change entre-temps peuvent différer.
- La prévisualisation ne montre pas la hauteur (plan de dessus) ni la représentation 3D.
