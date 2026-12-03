# Exercice 2 — Plusieurs joueurs sur le même objet : les couleurs s'additionnent

**Énoncé** : voir [`docs/02-exercices.md`](../../docs/02-exercices.md#exercice-2--couleurs-qui-sadditionnent-). 
**Nature** : changement de **règle du jeu**, donc de **format de donnée** (`sel` : un identifiant → un tableau). C'est ce qui le rend
instructif : une décision de gameplay traverse le serveur, le protocole, le rendu et le monitoring.

## Ce que fait la solution

- Plusieurs joueurs peuvent sélectionner **le même objet** ; plus de refus `busy`.
- La couleur affichée est un **mélange** des couleurs de tous les sélectionneurs. Trois modes sont fournis (constante `MIX_MODE`
  dans `scene.js`, modifiable à chaud : `__xr.objects.mixMode = 'rings'; __xr.objects.refreshAll()`) :
  - `'additive'` (défaut) : addition de lumières, plafonnée à 1 ;
  - `'average'` : moyenne des couleurs ;
  - `'rings'` : **un halo par joueur**, de plus en plus grands (aucun mélange : on lit chaque couleur).
- Départ d'un joueur : l'objet **garde** les autres sélectionneurs (il n'est libre que s'il n'en reste aucun).
- Le monitoring affiche tous les propriétaires (puces colorées) et un anneau par propriétaire sur le plan.

Fichiers : `server/world.js`, `server/index.js`, `public/js/scene.js`, `public/js/controls.js`, `public/js/monitor.js`
([`solution.patch`](solution.patch), [`fichiers/`](fichiers)).

## Le changement de protocole

| Message | Avant | Après |
|---|---|---|
| `welcome.objects[].sel` | `"u1"` ou `null` | `["u1","u2"]` ou `[]` |
| `sel` | `{id, by: "u1"}` ou `{id, by: null}` | `{id, by: ["u1","u2"]}` — `[]` = libre |
| `deny.reason` | `busy`, `already-selected`, `not-owner`, `not-selected`, … | `busy` et `not-owner` **n'existent plus** ; restent `already-selected`, `not-selected`, `unknown-object` |

**Principe retenu : `by` contient l'état FINAL de l'objet**, jamais un « delta » (« Bob s'ajoute »). Le client n'a donc rien à
déduire : il *remplace* son état par celui que le serveur annonce. Un message perdu ou reçu dans le désordre ne laisse pas
d'état faux. (C'est aussi ce qui permet de réutiliser tel quel le `welcome` pour l'arrivée tardive.)

## Côté serveur

### `world.js` — les règles
```js
this.objects = new Map(buildObjects().map((o) => [o.id, { ...o, sel: [] }]));

select(userId, objId) {
  const o = this.objects.get(objId);
  if (!o) return { ok: false, reason: 'unknown-object' };
  if (o.sel.includes(userId)) return { ok: false, reason: 'already-selected' };
  o.sel.push(userId);
  return { ok: true, sel: [...o.sel] };           // état final (copie)
}
deselect(userId, objId) {
  ...
  const i = o.sel.indexOf(userId);
  if (i < 0) return { ok: false, reason: 'not-selected' };    // on ne retire que SA sélection
  o.sel.splice(i, 1);
  return { ok: true, sel: [...o.sel] };
}
removeUser(id) {                                   // départ d'un joueur
  for (const o of this.objects.values()) {
    const i = o.sel.indexOf(id);
    if (i >= 0) { o.sel.splice(i, 1); released.push(o.id); }
  }
  ...
}
publicObjects() { ... sel: [...sel] }              // COPIE
```
Pourquoi des **copies** (`[...o.sel]`) : on ne doit jamais renvoyer l'état interne. Sinon, un appelant qui garde la référence verrait
le tableau changer sous ses pieds (ici, l'objet JSON est sérialisé immédiatement, mais le jour où ce n'est plus le cas, le bug serait
très difficile à repérer).

### `index.js` — la diffusion
```js
broadcast({ t: 'sel', id: msg.id, by: r.sel });     // à la sélection ET à la désélection
// handleClose (départ d'un joueur) : l'objet n'est pas forcément libre !
for (const id of released) broadcast({ t: 'sel', id, by: [...world.objects.get(id).sel] });
// snapshot() pour le monitoring :
sel: [...].filter((o) => o.sel.includes(u.id))
```
Les journaux précisent les cas partagés : `Bob sélectionne Objet 4 (avec Alice)`, `Alice désélectionne Objet 4 (reste : Bob)`.

## Côté client

### `scene.js` — le mélange
```js
export function mixColors(hexes, mode = 'additive') {
  const c = new THREE.Color(0, 0, 0);
  for (const hex of hexes) c.add(new THREE.Color(hex));
  if (mode === 'average') c.multiplyScalar(1 / hexes.length);
  else { c.r = Math.min(c.r, 1); c.g = Math.min(c.g, 1); c.b = Math.min(c.b, 1); }
  return c;
}
```
- Fonction **pure** (pas d'effet de bord) : on peut la tester seule, et la remplacer facilement.
- `THREE.Color('#ff3b30')` convertit la couleur CSS (sRGB) vers l'espace de calcul **linéaire** de three.js. Additionner dans cet espace,
  c'est additionner de la *lumière* (physiquement correct) ; additionner les valeurs `#rrggbb` brutes donnerait des résultats trop sombres.
- Le plafond à 1 est nécessaire : un canal ne peut pas dépasser « 100 % ».

`refresh(id)` applique l'état. En mode `rings`, il crée à la demande autant de halos que de sélectionneurs (`ensureHalos`) :
```js
colors.forEach((c, i) => {
  const h = it.halos[i];
  h.visible = true; h.material.color.set(c);
  h.userData.base = 1.10 + 0.07 * i;     // le premier sélectionneur est le plus proche de l'objet
});
```
`it.halo` (un halo) est devenu `it.halos` (un tableau) ; `update()` fait pulser chaque halo visible autour de sa propre échelle de base.

### `controls.js` — une seule ligne
```js
this.net.send({ t: it.sel.includes(this.me.id) ? 'deselect' : 'select', id });
```
(`it.sel === this.me.id` serait devenu **toujours faux** : un tableau n'est jamais égal à une chaîne. Ce genre de bug est silencieux :
aucune erreur, simplement « la désélection ne marche plus ».)

### `monitor.js` — le piège du tableau vide
```js
const taken = s.objects.filter((o) => o.sel.length);     // et non : o.sel
```
En JavaScript **un tableau vide est « truthy »** : `if ([])` est vrai. L'ancien test `o.sel ? … : …` aurait affiché *tous* les objets
comme sélectionnés. Le plan dessine maintenant un **anneau par propriétaire** (concentriques) et la liste affiche une puce de couleur
par joueur.

## Ce que montre le rendu

Avec un joueur rouge (`#ff3b30`) et un joueur cyan (`#19d3da`) sur le même cube (captures faites pendant la validation pour les
modes `additive` et `rings` ; `average` n'a pas été capturé) :

| Mode | Résultat |
|---|---|
| `additive` | contour **blanc rosé** (`#ffd9de`) : rouge + cyan ≈ blanc. On ne reconnaît plus personne. |
| `average` | un gris neutre plus sombre (la moyenne de deux couleurs complémentaires tire vers le gris) |
| `rings` | un liseré **rouge** à l'intérieur, un liseré **cyan** à l'extérieur : on lit les deux joueurs d'un coup d'œil |

C'est précisément la limite annoncée dans l'énoncé : plus il y a de joueurs, plus l'addition tend vers le blanc, et le mélange peut
ressembler à la couleur d'**un autre** joueur (rouge + jaune ≈ orange, qui est dans la palette). Le mode `rings` est le plus lisible ;
`additive` reste le plus fidèle à la consigne « les couleurs s'additionnent ».

## Tester

Avec le serveur lancé (`npm start`) :
```powershell
node corrections/exercice-2/test-protocole.mjs
```
Le test simule Alice, Bob et Carol (trois WebSockets) et vérifie, entre autres : `by=[Alice]` puis `by=[Alice,Bob]` chez tout le monde,
**aucun `deny`** pour le second sélectionneur, `already-selected` en cas de doublon, `not-selected` pour une désélection illégale,
`by=[Bob]` quand Alice désélectionne, **l'état dans le `welcome`** d'un arrivant tardif, `by=[Alice]` (et non `[]`) quand Bob se
déconnecte, puis `by=[]` quand Alice part. Résultat : 15 vérifications, `Tout est OK`.

Côté rendu, avec deux fenêtres : sélectionnez le même objet dans les deux ; testez les trois modes depuis la console
(`__xr.objects.mixMode = 'rings'; __xr.objects.refreshAll()`).

## Réponses aux questions de conception de l'énoncé

1. **Additif ou moyenne ?** Les deux sont implémentés ; aucun n'est parfait. Le mode `rings` évite le problème en ne mélangeant rien
   (au prix de halos plus épais à partir de 3 ou 4 joueurs).
2. **Un mélange qui ressemble à la couleur d'un autre joueur ?** Oui, ça arrive (rouge + jaune ≈ orange). C'est un défaut du
   mélange ; `rings` ou les formes par joueur (exercice 1) le contournent.
3. **Limiter le nombre de sélectionneurs ?** Non implémenté : le nombre de joueurs connectés est déjà la limite naturelle. Si on le voulait,
   la place serait `World.select` (renvoyer `{ ok:false, reason:'full' }`) : c'est le serveur qui doit faire respecter une règle.
4. **`THREE.AdditiveBlending` fait-il la même chose ?** Non. Le *blending* additif additionne la couleur du halo aux pixels **déjà
   présents derrière lui** (le décor, l'objet) : le résultat dépend de ce qu'il y a derrière. `mixColors` additionne **les couleurs des
   joueurs entre elles**, indépendamment du fond.

## Pour aller plus loin
- `NetworkList` (Unity) / tableau partagé : voir [`docs/03-parallele-unity.md`](../../docs/03-parallele-unity.md#14-les-exercices-du-fichier-02-version-unity).
- Afficher dans le journal XR **qui** tient chaque objet visé (survol → « Objet 4 : Alice + Bob »).
- Rendre le mode de mélange **réglable par le joueur** (menu de l'exercice 3).
