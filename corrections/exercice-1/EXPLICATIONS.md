# Exercice 1 — Changer la forme d'un objet sélectionné

**Énoncé** : voir [`docs/02-exercices.md`](../../docs/02-exercices.md#exercice-1--changer-la-forme-quand-un-objet-est-sélectionné-). 
**Nature** : 100 % client. Le serveur n'est pas modifié : il continue de dire « l'objet 3 est à Alice » ; *comment* on dessine cela est
une affaire de rendu, propre à chaque client.

## Ce que fait la solution

Quand un objet est sélectionné :

1. il **grossit en douceur** (×1,25) puis redevient normal à la désélection (étape A) ;
2. il **change de forme** (étape B) ;
3. la forme est **celle du joueur** qui le tient : un joueur = une forme, la même chez tous les clients (étape C). On reconnaît
   donc « qui » même sans distinguer les couleurs (daltonisme, éclairage, objet lointain).

| Rang du joueur (n° de son id modulo 7) | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|---|
| Forme prise par ses objets | octaèdre | icosaèdre | tore | cône | cylindre | sphère | cube |

Les fichiers modifiés (voir [`solution.patch`](solution.patch) ou [`fichiers/`](fichiers)) : `public/js/scene.js` (l'essentiel) et
une ligne de `public/js/main.js` (on passe `dt` à `objects.update`).

## La démarche, pas à pas

### Étape A — l'échelle animée, indépendante du nombre d'images par seconde

Version naïve de l'énoncé :
```js
it.k += (target - it.k) * 0.15;
```
Elle se rapproche de 15 % de la cible **à chaque image** : à 90 images/s (Quest) l'animation est donc plus rapide qu'à 60 images/s
(PC), et elle saccade si le framerate chute. La correction utilise un **lissage exponentiel** qui dépend du temps écoulé `dt` :
```js
const a = 1 - Math.exp(-SCALE_RATE * dt);          // SCALE_RATE = 10 /s
it.k += ((it.sel ? SELECTED_SCALE : 1) - it.k) * a;
it.mesh.scale.setScalar(it.k);                     // le halo, enfant du mesh, suit automatiquement
```
*Pourquoi ça marche* : une image à 1/30 s applique `a = 1 − e^(−10/30)` ; deux images à 1/60 s appliquent deux fois `1 − e^(−10/60)`.
Les deux donnent exactement le même résultat (c'est la propriété de l'exponentielle : `e^(−x)·e^(−y) = e^(−(x+y))`). C'est la même
formule que celle d'`avatars.js` pour lisser les mouvements des autres joueurs.

`update(t, dt = 1/60)` reçoit `dt` depuis la boucle de `main.js` (la seule ligne modifiée dans ce fichier).

### Étape B — changer de géométrie, sans fuite mémoire

Trois pièges, tous traités :

1. **Le halo doit changer en même temps que l'objet.** Le halo est un second `Mesh` (enfant du premier) qui *partage* la géométrie.
   Si on ne change que `mesh.geometry`, le halo garde l'ancienne forme et l'objet semble entouré d'une coque d'un autre objet :
   ```js
   it.mesh.geometry = g;
   it.halo.geometry = g;
   ```
2. **Ne pas recréer une géométrie à chaque sélection.** Chaque objet garde un **cache** `it.geos` (Map forme → géométrie) rempli
   à la demande. Après 100 sélections/désélections, `renderer.info.memory.geometries` n'a pas bougé (+2 : les formes de sélection,
   créées une seule fois).
3. **Libérer TOUTES les géométries.** `load()` appelait `it.mesh.geometry.dispose()`, mais la géométrie « courante » n'est plus la seule.
   La nouvelle méthode `disposeItem(it)` boucle sur le cache :
   ```js
   for (const g of it.geos.values()) g.dispose();
   ```
   (`dispose()` libère la mémoire **GPU** ; le ramasse-miettes de JavaScript ne s'en occupe pas.)

Le lancer de rayon (survol, clic) utilise la géométrie courante : l'objet est cliquable *avec sa nouvelle forme*.

### Étape C — une forme par joueur

```js
export const SHAPE_BY_RANK = ['octa', 'icosa', 'torus', 'cone', 'cylinder', 'sphere', 'box'];
export function shapeForUser(userId) {          // "u7" -> 7 -> SHAPE_BY_RANK[7 % 7]
  const n = parseInt(String(userId).slice(1), 10) || 0;
  return SHAPE_BY_RANK[n % SHAPE_BY_RANK.length];
}
```
- **Déterministe** : la forme se déduit de l'identifiant que tout le monde connaît déjà. Aucun message réseau supplémentaire, et tous
  les clients dessinent la même chose.
- **`shapeOf` est une propriété remplaçable** (`this.shapeOf = shapeForUser`), exactement comme `colorOf` : `scene.js` ne sait pas
  *comment* on choisit la forme, il demande.
- Si la forme du joueur est identique à la forme d'origine de l'objet (un cube sélectionné par un joueur « cube »), on prend la
  suivante de la liste, sinon rien ne changerait visuellement.

### Où est appelé quoi ?
```
message "sel" ──▶ objects.setSelected(id, userId) ──▶ refresh(id)
                                                        ├─ applyShape(it, selectedShape(...) ou forme d'origine)
                                                        └─ halo + teinte dans la couleur du propriétaire
chaque image  ──▶ objects.update(t, dt)  ──▶ échelle animée vers 1,25 (sélectionné) ou 1
```
`refresh` est appelé à chaque changement (sélection, survol, changement d'identité) : `applyShape` est donc écrit pour être
**idempotent** (`if (it.shape === shape) return;`).

## Tester

Pas de test réseau : le serveur n'a pas changé. Avec le serveur lancé, ouvrez la page, puis dans la console du navigateur (F12) :

```js
const X = window.__xr, O = X.objects;
const it = O.items.get('obj-0');
console.log(it.mesh.geometry.type);                 // BoxGeometry
X.net.send({ t: 'select', id: 'obj-0' });           // puis attendez une demi-seconde
console.log(it.mesh.geometry.type, it.shape, it.halo.geometry === it.mesh.geometry);   // une autre forme, true
for (let i = 0; i < 60; i++) O.update(i / 60, 1 / 60);   // 1 s simulée
console.log(it.k);                                  // 1.25
```
Résultat obtenu lors de la validation : `BoxGeometry` → `IcosahedronGeometry`, halo identique à la géométrie, échelle 1,25,
retour à `BoxGeometry` et échelle 1 après désélection, **+2 géométries seulement** après 100 cycles de sélection.

Pour un test visuel à plusieurs, ouvrez deux fenêtres : chaque joueur voit les objets de l'autre dans **la forme de l'autre**.

## Réponses aux questions de l'énoncé

- *Pourquoi `0.15` rend l'animation dépendante du framerate ?* Parce que le pas est appliqué par image, pas par seconde. Voir l'étape A.
- *Un objet reste difforme après la déconnexion de son propriétaire ?* Non : le serveur envoie `sel { by: null }` pour chaque objet
  libéré (`handleClose`), et `refresh` ramène alors la forme d'origine.

## Pour aller plus loin
- Animer la **transition** de forme (fondu ou « pop » : réduire à 0,8 puis regrossir) au lieu d'un changement sec.
- Remplacer le tableau `SHAPE_BY_RANK` par un choix du joueur (c'est un préambule à l'exercice 3 : un champ « forme » dans le menu).
- Ajouter une forme « fil de fer » : `material.wireframe = true` pour les objets des *autres* joueurs.
