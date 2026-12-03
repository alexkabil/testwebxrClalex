# Exercice 4 — Un pupitre 3D pour ajouter et retirer des objets

**Énoncé** : voir [`docs/02-exercices.md`](../../docs/02-exercices.md#exercice-4--menu-3d-dans-la-scène--ajouter--retirer-des-objets-).
**Nature** : le monde n'est plus figé. Les objets naissent et disparaissent pendant la partie : tout ce qui supposait « 24 objets
connus d'avance » doit être repensé, et le serveur devient responsable d'une **limite** et d'un **débit**.

## Ce que fait la solution

- Un **pupitre 3D** (un fût et une tablette) au centre de la scène. La tablette **se tourne vers vous** (chaque client tourne sa propre
  copie : rien à synchroniser).
- 7 boutons en volume — *Cube, Sphère, Icosaèdre, Cylindre, Tore, Cône, Octaèdre* — qui créent l'objet **1,4 m devant vous**.
  Un bouton **Supprimer ma sélection** retire tous les objets que vous tenez. Un compteur affiche `n / 60`.
- Les boutons s'utilisent **exactement comme des objets** : même rayon, même gâchette, même clic souris ; surbrillance dans votre couleur,
  petit enfoncement à l'appui, vibration.
- Un objet créé apparaît chez **tous** les joueurs, y compris ceux qui arrivent après.
- Garde-fous côté serveur : formes autorisées, position dans la zone, **60 objets maximum**, **débit limité**, pas de suppression
  de l'objet d'un autre joueur.

Fichiers ([`solution.patch`](solution.patch), [`fichiers/`](fichiers)) : `public/js/panel3d.js` (**nouveau**), `public/js/scene.js`,
`public/js/controls.js`, `public/js/main.js`, `server/world.js`, `server/index.js`.

## Le protocole

| Sens | Message | Contenu |
|---|---|---|
| client → serveur | `addObject` | `shape`, `p` (`[x,y,z]`), `s` optionnel |
| client → serveur | `removeObject` | `id` |
| serveur → tous | `objAdd` | l'objet complet `{id, label, shape, p, s, sel}` |
| serveur → tous | `objRemove` | `id` |
| serveur → demandeur | `deny` | `reason` : `rate-limit`, `invalid`, `out-of-bounds`, `too-many`, `unknown-object`, `busy` |
| serveur → nouvel arrivant | `welcome` | + `maxObjects` ; `objects` reflète déjà les ajouts/retraits |

```mermaid
sequenceDiagram
  actor A as Alice
  participant CA as Client d'Alice
  participant S as Serveur
  participant CB as Client de Bob
  A->>CA: clic / gâchette sur « Sphère »
  CA->>CA: spawnPointInFront() : 1,4 m devant la tête
  CA->>S: addObject {shape:"sphere", p:[x,y,z]}
  S->>S: débit ? forme connue ? nombres valides ? dans la zone ? sous la limite ?
  S->>S: world.addObject() : id = obj-<compteur>, sel = null
  S-->>CA: objAdd {obj}
  S-->>CB: objAdd {obj}
  S-->>CA: event « Alice ajoute Objet 63 (sphere) — 25/60 »
  S-->>CB: event (idem)
  CA->>CA: objects.add(obj), compteur du pupitre
  CB->>CB: objects.add(obj), compteur du pupitre
```
**Un seul chemin pour créer l'objet** : même l'émetteur reçoit `objAdd` et ne crée rien localement avant. Ainsi le client n'a jamais
un objet que le serveur ignore (ou a refusé).

## Côté serveur

### `world.js`
```js
export const SHAPES = ['box', 'sphere', 'icosa', 'cylinder', 'torus', 'cone', 'octa'];
export const MAX_OBJECTS = 60;

this.nextObj = this.objects.size;          // compteur d'ids : il ne fait que MONTER

addObject({ shape, p, s = 0.3 }) {
  if (this.objects.size >= MAX_OBJECTS) return { ok: false, reason: 'too-many' };
  const n = this.nextObj++;
  const o = { id: `obj-${n}`, label: `Objet ${n + 1}`, shape, p, s, sel: null };
  this.objects.set(o.id, o);
  ...
}
removeObject(userId, objId) {
  const o = this.objects.get(objId);
  if (!o) return { ok: false, reason: 'unknown-object' };
  if (o.sel && o.sel !== userId) return { ok: false, reason: 'busy', owner: o.sel };   // pas l'objet d'un autre
  this.objects.delete(objId);
  return { ok: true, label: o.label };
}
```
**Pourquoi un compteur qui ne redescend jamais ?** Si Alice supprime `obj-24` puis qu'on réutilise l'id `obj-24` pour un nouvel objet,
un client lent ou un message en vol peut croire que `obj-24` désigne encore l'ancien objet (« Bob sélectionne obj-24 » : lequel ?).
Les ids ne sont donc **jamais réutilisés** (le test le vérifie : l'objet créé après suppression de `obj-24` s'appelle `obj-25`).

### `index.js` — débit, validation, règle, diffusion (dans cet ordre)
```js
case 'addObject': {
  if (!takeToken(user, 'objBucket', 8, 2)) return deny('rate-limit');            // 1) débit
  if (!SHAPES.includes(msg.shape) || !finiteArr(p, 3, 100)) return deny('invalid');       // 2) validation
  if (Math.hypot(p[0], p[2]) > 17 || p[1] < 0.3 || p[1] > 2.5) return deny('out-of-bounds');
  const r = world.addObject({ ... });                                            // 3) règle du monde
  if (!r.ok) return deny(r.reason);
  broadcast({ t: 'objAdd', obj: r.obj });                                        // 4) diffusion
}
```
- **`takeToken` (seau à jetons)** : 8 actions d'un coup, puis 2 par seconde. Sans cela, un client buggé (boucle infinie) ou malveillant
  créerait des milliers d'objets par seconde ; la limite de 60 le bloquerait, mais pas avant d'avoir saturé le réseau de `objAdd` et de refus.
  C'est le même principe que celui des `log` (déjà dans le projet), généralisé en une fonction.
- **Chaque champ est validé indépendamment** : forme (liste blanche), `p` (3 nombres finis ≤ 100 — sinon `invalid`), zone de 17 m et
  hauteur 0,3–2,5 m (sinon `out-of-bounds`), taille de l'objet bornée à 0,15–0,6. Un `NaN` ou une chaîne ne doit jamais atteindre les
  autres clients (leur `Mesh` recevrait une position invalide).
- `removeObject` utilise le **même seau** : retirer 100 objets en rafale est tout aussi abusif qu'en ajouter.
- Les refus sont envoyés au seul demandeur (`deny`) avec un message de journal ciblé (`to: user`) ; les succès sont diffusés à tous (`pub: true`).

## Côté client

### `scene.js` — `load` éclaté en `add` / `remove`
`load(defs)` devient « supprimer tout, puis `add` chacun ». Deux nouvelles méthodes :
```js
add(def)      // idempotent : un id déjà connu est ignoré
remove(id) {
  this.group.remove(it.mesh);
  it.mesh.geometry.dispose(); it.mesh.material.dispose(); it.halo.material.dispose();   // libère la mémoire GPU
  this.meshes.splice(this.meshes.indexOf(it.mesh), 1);                                  // et sort du lancer de rayon
  this.items.delete(id);
}
```
Retirer le mesh de **`this.meshes`** est essentiel : c'est la liste donnée au `Raycaster`. L'oublier laisserait un **fantôme** : un objet
invisible mais encore cliquable, qui ferait planter `toggleObject` ou envoyer un `select` pour un id inexistant. La validation a vérifié que
`meshes.length` retombe à 24 après suppression.

### `panel3d.js` — des boutons qui sont des objets
```js
mesh.userData.ui = onPress;      // <- « je suis un bouton » + l'action à lancer
board.add(mesh); meshes.push(mesh);
```
- Chaque bouton est un `Mesh` (boîte) dont la texture est une étiquette dessinée dans un canvas — même technique que les noms des avatars.
- **Tablette orientée vers l'observateur** : `board.rotation.set(-0.3, Math.atan2(dx, dz), 0, 'YXZ')` : lacet d'abord (face à vous), puis
  inclinaison vers l'arrière pour une prise confortable. Chaque client fait tourner **sa** copie.
- `setHover(set, color)` : surbrillance dans **votre** couleur (le même principe que le survol des objets) ; `pressed(mesh)` enfonce le
  bouton de 2 cm pendant 120 ms ; `setCount(n, max)` redessine la plaque du compteur (rouge à 60/60).

### `controls.js` — un seul lancer de rayon pour tout
```js
pickables() { return this.ui ? [...this.objects.meshes, ...this.ui.meshes] : this.objects.meshes; }
...
const hit = this.raycaster.intersectObjects(this.pickables(), false)[0];
const ui = hit?.object.userData.ui ? hit.object : null;                  // bouton ?
const id = hit && !ui ? hit.object.userData.id : null;                   // sinon objet
```
- Le **plus proche** l'emporte : un objet placé devant le pupitre masque ses boutons (vérifié).
- `onTrigger` (XR) et `desktopClick` (souris) appellent `pressUi(mesh)` : `mesh.userData.ui()` (l'action), l'animation d'enfoncement, la vibration.
- La visée souris (`pickDesktop`) distingue de la même façon bouton / objet / sol, et le curseur devient une main (`pointer`) sur un bouton.

### `main.js` — le câblage
```js
const panel = createPanel3D(scene, {
  onAdd: (shape) => net.send({ t: 'addObject', shape, p: spawnPointInFront() }),   // une DEMANDE
  onRemoveMine: () => { /* pour chaque objet dont sel === me.id : removeObject */ },
});
net.on('objAdd',    (m) => { objects.add(m.obj);      updateCount(); })
   .on('objRemove', (m) => { objects.remove(m.id);    updateCount(); });
```
- `spawnPointInFront()` : 1,4 m devant la tête (direction du regard aplatie), un peu plus bas que les yeux, avec un léger décalage latéral
  aléatoire pour ne pas empiler les objets ; borné à 16,5 m du centre pour rester valide côté serveur.
- Dans `welcome`, `maxObjects` règle le compteur : la limite appartient au serveur.
- Si vous supprimez sans rien tenir : message d'aide dans le journal (« sélectionnez d'abord un objet »), pas d'erreur.

## Les cas limites, traités

| Cas | Comportement |
|---|---|
| Un joueur arrive après des ajouts | le `welcome` contient `publicObjects()` : il voit tout |
| Retirer un objet qu'un autre joueur tient | `deny busy` (+ nom du propriétaire dans le journal) |
| Retirer deux fois / un id inexistant | `deny unknown-object`, aucune erreur JS |
| Alice **sélectionne** pendant que Bob **retire** | le serveur traite dans l'ordre d'arrivée : soit Bob est refusé (`busy`), soit Alice reçoit `unknown-object`. L'état reste cohérent. Le client protège aussi `toggleObject` (`if (!it) return`). |
| 61e objet | `deny too-many`, le compteur affiche 60 / 60 en rouge |
| Rafale de 12 ajouts | 8 acceptés puis `rate-limit` |
| Message forgé (forme inconnue, `NaN`, hors zone, trop haut, sous le sol) | refusé, **rien n'est diffusé** |

## Tester

**Monde neuf obligatoire** (le test compte les objets) : redémarrez le serveur, puis
```powershell
node corrections/exercice-4/test-protocole.mjs
```
27 vérifications, `Tout est OK` : ajout et diffusion, arrivée tardive, **8 types de messages invalides**, retrait, retrait double, **ids jamais
réutilisés**, objet tenu (`busy`) / retiré par son propriétaire, **course sélection/retrait** (état final cohérent, vérifié sur `/api/state`),
rafale limitée par `rate-limit`, **limite exacte de 60**, retour à 24 objets.

Dans le navigateur (vérifié pendant la validation) : clic **réel** sur « Sphère » → sphère créée devant moi, compteur 25/60, journal
« Joueur 5 ajoute Objet 63 (sphere) — 25/60 » ; sélection puis clic sur « Supprimer ma sélection » → retour à 24 objets, `meshes.length = 24`
(pas de fantôme) ; **6 ajouts + 6 retraits** : `renderer.info.memory` identique avant/après (**39 géométries, 11 textures**, pas de fuite).
Avec un faux contrôleur XR : le rayon sur le bouton « Sphère » le met en surbrillance (couleur du joueur), la gâchette envoie `addObject`
avec la forme `sphere`, sortir du rayon retire la surbrillance, et un objet placé devant le bouton prend la priorité.

> **Non vérifié sur casque** : la hauteur et la distance du pupitre, la taille des boutons pour un rayon de manette (boutons de 34 × 10 cm,
> à ajuster dans `panel3d.js` si vous visez mal), et le confort de lecture des étiquettes.

## Réponses aux questions de conception
- *Qui a le droit d'ajouter / supprimer ?* Ici : tout le monde, avec limite et débit. Pour un « maître de jeu », ajoutez un champ
  `role` aux joueurs dans `World` et testez-le dans les `case` correspondants (le serveur décide).
- *Supprimer un objet tenu par un autre ?* Refusé (`busy`). L'inverse (le supprimer quand même, en prévenant son propriétaire) est un choix
  de gameplay : il suffirait de retirer le test dans `removeObject`.
- *Alice supprime pendant que Bob sélectionne ?* Voir le tableau ci-dessus.
- *Conserver les objets au redémarrage ?* Pas ici : voir l'idée « Persistance » du fichier d'exercices (écrire `world.objects` dans un
  fichier JSON avec un *debounce* d'une seconde, le relire au démarrage, et décider quoi faire des `sel`).

## Pour aller plus loin
- Choisir la **taille** et la **position** de l'objet avec un second geste (placer au rayon plutôt que devant soi).
- Bouton **Annuler** : mémoriser les derniers ids créés par le joueur.
- Pupitre **déplaçable** ou qui **suit** le joueur (`group.position.lerp(...)` devant lui).
- Un objet **par joueur** maximum (compteur par utilisateur côté serveur) pour répartir la limite.
