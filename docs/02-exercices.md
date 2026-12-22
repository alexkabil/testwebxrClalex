# Exercices de programmation — faire évoluer l'application

Ces exercices partent du code existant et se font du plus simple au plus ambitieux. Chacun indique :
l'**objectif**, les **fichiers à toucher**, un **plan pas à pas**, des **extraits de code** (des squelettes à
adapter, pas des solutions toutes cuites) et des **critères de réussite** pour vérifier votre travail.

Lisez d'abord [`01-guide-architecture.md`](01-guide-architecture.md) : les noms de fonctions et de messages
y sont décrits.

> **Point de départ (relu au lot Z4)** : ces exercices ont été écrits pour la **première version** de l'application (commit `1e2cea3`), à laquelle leurs explications et leurs extraits se rapportent (« aujourd'hui, un objet n'appartient qu'à un joueur »…). L'application actuelle contient depuis **ses propres versions** de plusieurs d'entre eux : mélange des couleurs avec plusieurs modes et prise de contrôle par défaut (`public/js/colormix.js`, exercice 2), menu de réglages sur la manette (`menu.js`, exercice 3), pupitre 3D réservé aux éditeurs (`panel3d.js`, exercice 4), persistance (`server/store.js`, bonus 5.2), fondu à la téléportation (`fade.js`, 5.3), retours sonores (`audio.js`, 5.4), joueurs virtuels (`server/agents.js`, 5.9). Pour faire un exercice tel qu'il est écrit, partez de cette première version : `git switch -c exercice-1 1e2cea3`. Les corrections, écrites elles aussi à partir de `1e2cea3`, sont dans [`corrections/`](../corrections/README.md).

| # | Exercice | Difficulté | Touche… |
|---|---|---|---|
| 1 | Changer la forme / l'échelle d'un objet sélectionné | ★☆☆ | client |
| 2 | Couleurs qui s'additionnent quand plusieurs joueurs sélectionnent le même objet | ★★☆ | serveur + client + monitoring |
| 3 | Menu sur une manette : couleur, nom, vitesse | ★★★ | client + serveur (protocole) |
| 4 | Menu 3D dans la scène : ajouter / retirer des objets | ★★★ | client + serveur (protocole) |
| 5+ | Idées bonus | variable | — |

## Méthode de travail (valable pour tous)

1. **Une branche par exercice** : `git switch -c exercice-1`. Vous pourrez toujours revenir à la version qui marche (`git switch main`).
2. **Deux clients en même temps** : ouvrez deux fenêtres du navigateur sur `http://localhost:8080`. Elles partagent le même
   `localStorage` donc le même *token*, mais le serveur donne une couleur différente à la seconde (la première est déjà prise).
3. **Après un changement dans `server/`, redémarrez le serveur** (ou lancez `npm run dev` qui le relance seul). Après un
   changement dans `public/`, rechargez simplement la page.
4. **Le monitoring et la console** sont vos amis : `http://localhost:8080/monitor`, et dans la console du navigateur (F12)
   `__xr.objects.items`, `__xr.me`, `__xr.net.send({t:'select', id:'obj-0'})`.
5. **Journalisez** : `log('info', 'exo', 'ma valeur', …)` côté client, `slog('info', 'exo', …)` côté serveur.
6. Pour tester sans casque, les fonctions de `Controls` (`onTrigger`, `updateXR`…) peuvent être appelées depuis la console avec de faux contrôleurs.

---

## Exercice 1 — Changer la forme quand un objet est sélectionné ★☆☆

### Objectif
Quand un objet est sélectionné (par n'importe qui), il change d'aspect : grossit, change de géométrie, passe en fil de fer…
C'est un exercice **100 % client** : le serveur n'a rien à savoir.

### Où ça se passe
`public/js/scene.js`, classe `SceneObjects` : `load()` (création), `refresh(id)` (apparence selon l'état), `update(t)` (animation).

### Étape A — Grossir en douceur (le plus simple)
Ajoutez un facteur d'échelle animé à chaque objet.

```js
// dans load(), à la création de l'entrée this.items.set(...) ajouter :  k: 1
// dans update(t), pour chaque it :
const target = it.sel ? 1.3 : 1;
it.k += (target - it.k) * 0.15;      // se rapproche de la cible un peu à chaque image
it.mesh.scale.setScalar(it.k);       // le halo, enfant du mesh, suit automatiquement
```
Question : pourquoi `0.15` produit-il une animation dépendante du nombre d'images par seconde ? Comment la rendre indépendante
(indice : `avatars.js` utilise `1 - Math.exp(-dt * 16)`) ? Il faudra passer `dt` à `update`.

### Étape B — Changer de géométrie
```js
// dans load(), après "const geo = geometryFor(def.shape, def.s);"
const geoAlt = new THREE.OctahedronGeometry(def.s * 1.3);
// stocker geoBase: geo, geoAlt dans l'entrée
// dans refresh(id) :
const g = it.sel ? it.geoAlt : it.geoBase;
if (it.mesh.geometry !== g) { it.mesh.geometry = g; it.halo.geometry = g; }
```
Pièges :
- le **halo** utilise la même géométrie : il faut la changer aussi ;
- `load()` libère la mémoire avec `it.mesh.geometry.dispose()` : pensez à libérer **les deux** géométries ;
- le lancer de rayon (survol/clic) utilise la géométrie courante : l'objet devient cliquable *avec sa nouvelle forme*.

### Étape C — La forme dépend du joueur
Associez chaque joueur à une forme (par exemple selon son rang dans `users`) pour que l'on reconnaisse *qui* a sélectionné même sans voir la couleur
(utile pour les personnes daltoniennes). `colorOf` est un modèle : ajoutez `shapeOf(userId)` branché depuis `main.js`.

### Critères de réussite
- [ ] Sélectionner un objet change sa forme chez **tous** les clients, désélectionner la rétablit.
- [ ] Aucun objet « fantôme » ne reste difforme après la déconnexion de celui qui l'avait pris.
- [ ] Pas de fuite mémoire : après 100 sélections/désélections, la mémoire GPU n'augmente pas (`__xr.renderer.info.memory`).

---

## Exercice 2 — Couleurs qui s'additionnent ★★☆

### Objectif
Aujourd'hui, un objet n'appartient qu'à **un** joueur : le second reçoit un refus (`deny / busy`). Nouvelle règle :
**plusieurs joueurs peuvent sélectionner le même objet ; sa couleur est le mélange des couleurs des sélectionneurs.**

Ce changement traverse toute l'application, c'est le but : on voit à quel point une règle de jeu se propage.

### Ce qui change : la donnée `sel`
`sel` passe de « un identifiant ou `null` » à « **un tableau d'identifiants** » (`[]` = libre).

```mermaid
flowchart LR
  A["Avant : sel = 'u1' ou null"] --> B["Après : sel = ['u1','u2'] ou []"]
```

### Plan pas à pas

**1. `server/world.js`**
```js
// constructeur : this.objects = new Map(buildObjects().map(o => [o.id, { ...o, sel: [] }]));

select(userId, objId) {
  const o = this.objects.get(objId);
  if (!o) return { ok: false, reason: 'unknown-object' };
  if (o.sel.includes(userId)) return { ok: false, reason: 'already-selected' };
  o.sel.push(userId);                       // plus de refus « busy »
  return { ok: true };
}
deselect(userId, objId) {
  const o = this.objects.get(objId);
  if (!o) return { ok: false, reason: 'unknown-object' };
  const i = o.sel.indexOf(userId);
  if (i < 0) return { ok: false, reason: 'not-selected' };
  o.sel.splice(i, 1);
  return { ok: true };
}
// removeUser(id) : pour chaque objet, retirer id de o.sel ; si on l'a retiré, ajouter o.id à "released"
// publicObjects() : renvoyer une COPIE : sel: [...sel] (sinon le tableau interne est partagé)
```

**2. `server/index.js`**
- `case 'select'` / `'deselect'` : diffuser `{ t:'sel', id, by: [...o.sel] }` (le tableau complet, pas seulement l'auteur).
  Le client n'a ainsi jamais besoin de « deviner » : il reçoit toujours l'état final de l'objet.
- `handleClose` : pour chaque id libéré, diffuser `by: world.objects.get(id).sel` (il peut rester d'autres joueurs !).
- `snapshot()` : `sel: [...].filter(o => o.sel.includes(u.id))`.

**3. `public/js/scene.js`**
```js
// load() : sel: def.sel ?? []
refresh(id) {
  const it = this.items.get(id);
  if (it.sel.length) {
    const c = mixColors(it.sel.map((uid) => this.colorOf(uid)));
    it.halo.visible = true;
    it.halo.material.color.copy(c);
    it.mesh.material.emissive.copy(c).multiplyScalar(0.35);
  } else { /* inchangé */ }
}
```
Écrivez `mixColors(listeDeCouleursHex)` : le cœur de l'exercice. Deux stratégies à comparer :
```js
// (a) ADDITIVE, comme des lumières : rouge + vert = jaune
const c = new THREE.Color(0, 0, 0);
for (const hex of list) c.add(new THREE.Color(hex));
c.r = Math.min(c.r, 1); c.g = Math.min(c.g, 1); c.b = Math.min(c.b, 1);

// (b) MOYENNE : rouge + vert = brun/olive, ne « sature » jamais
const c = new THREE.Color(0, 0, 0);
for (const hex of list) c.add(new THREE.Color(hex));
c.multiplyScalar(1 / list.length);
```

**4. `public/js/controls.js`** — `toggleObject` : `it.sel === this.me.id` devient `it.sel.includes(this.me.id)`.

**5. `public/js/main.js`** — le gestionnaire `sel` ne change pas (`objects.setSelected(m.id, m.by)`), mais `setSelected` doit maintenant
accepter un tableau (renommez le paramètre `userIds`).

**6. `public/js/monitor.js`** — `o.sel ? … : …` est désormais toujours vrai (un tableau vide est « truthy » en JavaScript !).
Corrigez `renderState` (puces d'objets : liste des noms) et `drawMap` (un anneau par propriétaire, ou un anneau en dégradé).

### Questions de conception à discuter
1. **Additive** : rouge + cyan = blanc ; jaune + bleu = blanc ; trois joueurs ≈ blanc. L'information « qui » se perd vite.
   **Moyenne** : fidèle à la teinte mais ternit. Que choisir ? Avez-vous une meilleure idée : **plusieurs halos concentriques**
   (un par joueur, à des échelles 1,10 / 1,16 / 1,22), ou **un anneau fractionné** ?
2. Un mélange peut **ressembler à la couleur d'un autre joueur** (rouge + jaune ≈ orange, couleur de la palette). Est-ce un problème ?
3. Quelle est la limite raisonnable du nombre de joueurs sur un même objet ? Faut-il la faire respecter côté serveur ?
4. Ajouter `THREE.AdditiveBlending` sur le matériau du halo : est-ce la même chose qu'additionner les couleurs en code ?

### Critères de réussite
- [ ] Alice puis Bob sélectionnent le même objet : les deux voient la couleur mélangée, et le journal indique les deux sélections.
- [ ] Alice se déconnecte : l'objet reprend **exactement** la couleur de Bob.
- [ ] Bob désélectionne : l'objet reste à Alice, pas libre.
- [ ] Le monitoring affiche les deux propriétaires.
- [ ] Un client qui arrive **après** voit directement la bonne couleur (le `welcome` contient les tableaux).

---

## Exercice 3 — Menu sur une manette : couleur, nom, vitesse ★★★

### Objectif
Un panneau accroché à une manette (ouvert/fermé avec un bouton) permet de changer **sa couleur**, **son nom** et **sa vitesse de déplacement**.

### Pourquoi c'est plus difficile qu'il n'y paraît
En réalité virtuelle, **le HTML de la page n'est pas visible** : un `<input>` ou un `<button>` n'existe pas dans le casque.
Il faut dessiner l'interface soi-même (comme `hud.js` le fait pour le journal) **et** gérer les clics soi-même (lancer de rayon sur le panneau).

### Architecture proposée
```mermaid
flowchart TD
  B["Bouton B (manette droite)"] -->|bascule| M["XRMenu : panneau canvas sur la manette gauche"]
  R["Rayon de la manette droite"] -->|intersectObject panneau| U["hit.uv → pixel (x, y)"]
  U --> K{"bouton sous le curseur ?"}
  K -->|oui + gâchette| A["action()"]
  A -->|vitesse| L["controls.speed (local, localStorage)"]
  A -->|nom| N["net.send rename"]
  A -->|couleur| C["net.send setColor"]
```

### Plan pas à pas

**1. Un panneau interactif (`public/js/menu.js`, nouveau fichier)**
Inspirez-vous de `XRHud` : un `canvas` 2D → `CanvasTexture` → `Mesh` plan. En plus, gardez la **liste des boutons avec leur rectangle** :
```js
this.buttons = [];  // { x, y, w, h, label, action }
// à chaque dessin : g.fillRect(b.x, b.y, b.w, b.h); g.fillText(b.label, ...)
```

**2. Détecter le bouton visé** (dans `Controls.updateXR`, avant le lancer de rayon sur les objets)
```js
const hit = this.raycaster.intersectObject(this.menu.mesh, false)[0];
if (this.menu.mesh.visible && hit) {
  const x = hit.uv.x * this.menu.W, y = (1 - hit.uv.y) * this.menu.H;   // uv : 0..1, origine en bas à gauche
  st.menuBtn = this.menu.buttons.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) ?? null;
  st.hover = null; st.rayLen = hit.distance;                           // on ne vise plus les objets derrière
} else st.menuBtn = null;
```
`onTrigger(st)` : `if (st.menuBtn) { st.menuBtn.action(); return; }` avant la logique de sélection d'objet.
Attention : le rayon est celui de la manette **droite** ; le panneau est accroché à la **gauche**.

**3. La vitesse (local, la plus simple — commencez par là)**
`controls.js` utilise la constante `MOVE_SPEED`. Remplacez-la par `this.speed` (initialisée à 2,4), exposez deux boutons « − » / « + »
qui font `this.speed = clamp(this.speed ± 0.4, 0.8, 6)`, et sauvegardez dans `localStorage`. Aucun message réseau : les autres n'ont pas besoin de le savoir.
Pensez à la version bureau (`MOVE_SPEED * 1.4`).

**4. Le nom (le serveur sait déjà faire)**
Le message `rename` existe. Problèmes à résoudre :
- **Saisie** : pas de clavier en VR. Options : liste de pseudos prédéfinis cycliques ; clavier virtuel dessiné dans le canvas (gros travail, excellent bonus) ; ou renvoyer vers l'écran d'accueil.
- **Retour d'information** : le serveur diffuse déjà `user` à tous, **y compris l'émetteur**. Dans `main.js`, le gestionnaire `.on('user', …)` appelle `users.update(m.user)` ; ajoutez : si `m.user.id === me.id` alors `me.name = …` et mettez à jour la pastille/HUD.

**5. La couleur (le plus riche)**
- Nouveau message `setColor { color }`. Côté serveur, **validez** : `/^#[0-9a-f]{6}$/i`, ou mieux : une couleur **de la palette**, **non utilisée par un autre joueur**.
  Si elle est valide : `user.color = …`, mettez à jour `world.tokenColor`, diffusez `{t:'user', user}`, journalisez en `pub`.
  Sinon : répondez `{t:'deny', …}` ou un nouveau `colorRejected`.
- Côté client à la réception de `user` :
  1. `users.users.set(...)` (déjà fait par `users.update`) ;
  2. `Avatar.setColor(hex)` à écrire dans `avatars.js` : mettre à jour `handMat`, `rayMat`, le matériau du point d'impact (à conserver dans une variable lors de `ensureHand`) et la tête, puis reconstruire l'étiquette ;
  3. `objects.refreshAll()` : les halos utilisent `colorOf(userId)` et doivent être repeints ;
  4. si c'est moi : `controls.setIdentity(me.id, color)` + la variable CSS `--me`.
- **Condition de course** : Alice et Bob demandent la même couleur libre « en même temps ». Qui gagne ? (Réponse : le premier message arrivé ; le second est refusé : c'est pour cela que la validation est côté serveur.)

**6. Ouvrir/fermer** : dans `updateXR`, comme pour X/Y à gauche, détectez le front montant du bouton `B` (index 5) de la main droite et basculez `menu.mesh.visible`.

### Critères de réussite
- [ ] Changer de vitesse se ressent immédiatement et est mémorisé au rechargement.
- [ ] Changer de couleur : rayon, avatar (vu par les autres), halos des objets déjà sélectionnés et pastille changent **partout**, sans recharger.
- [ ] Deux joueurs ne peuvent jamais avoir la même couleur, même en cas de demande simultanée.
- [ ] Les clics sur le menu ne sélectionnent pas les objets situés derrière.
- [ ] Un client qui arrive plus tard voit les bonnes couleurs et noms (`welcome` à jour).

---

## Exercice 4 — Menu 3D dans la scène : ajouter / retirer des objets ★★★

### Objectif
Un « pupitre » 3D dans le monde, avec des boutons en volume : *Ajouter une sphère*, *Ajouter un cube*… et *Supprimer ma sélection*. Les objets créés
apparaissent chez tous les joueurs, y compris ceux qui arrivent plus tard.

### Différence avec l'exercice 3
Ici les boutons sont de **vrais objets 3D** (des `Mesh`) : pas de conversion UV → pixel. On peut les traiter **exactement comme les objets
sélectionnables** (même lancer de rayon). L'enjeu devient surtout le **protocole** : le monde n'est plus figé, il évolue.

### Nouveaux messages
| Sens | Message | Contenu |
|---|---|---|
| client → serveur | `addObject` | `shape`, `p` (position) |
| client → serveur | `removeObject` | `id` |
| serveur → tous | `objAdd` | l'objet complet (`id, label, shape, p, s, sel`) |
| serveur → tous | `objRemove` | `id` |

```mermaid
sequenceDiagram
  actor A as Alice
  participant CA as Client d'Alice
  participant S as Serveur
  participant CB as Client de Bob
  A->>CA: gâchette sur le bouton "Ajouter une sphère"
  CA->>CA: calcule une position 1,5 m devant sa tête
  CA->>S: addObject {shape:"sphere", p:[x,y,z]}
  S->>S: valide (forme connue ? dans la zone ? limite d'objets ? débit ?)
  S->>S: world.addObject() : nouvel id (compteur), sel = null
  S-->>CA: objAdd {obj}
  S-->>CB: objAdd {obj}
  S->>S: slog "Alice ajoute Objet 25" (pub)
  CA->>CA: objects.add(obj)
  CB->>CB: objects.add(obj)
```

### Plan pas à pas

**1. Serveur — `world.js`**
```js
// constructeur : this.nextObj = this.objects.size;
addObject({ shape, p, s = 0.3 }) {
  const id = `obj-${this.nextObj++}`;     // NE PAS réutiliser un id supprimé : un client lent pourrait confondre
  const o = { id, label: `Objet ${this.nextObj}`, shape, p, s, sel: null };
  this.objects.set(id, o);
  return o;
}
removeObject(userId, id) {
  const o = this.objects.get(id);
  if (!o) return { ok: false, reason: 'unknown-object' };
  if (o.sel && o.sel !== userId) return { ok: false, reason: 'busy', owner: o.sel };   // pas celui d'un autre
  this.objects.delete(id);
  return { ok: true };
}
```
Exportez la liste `SHAPES` pour valider.

**2. Serveur — `index.js`** : deux `case` dans `handleClientMessage`. **Validez tout** : forme dans `SHAPES`, `finiteArr(p, 3)`, position dans le cercle de 18 m,
hauteur entre 0 et 3 m, **nombre total ≤ 60** (sinon `deny`). Pensez à limiter le débit (comme pour `log`) : un client malveillant ou bogué pourrait
sinon créer 10 000 objets par seconde.

**3. Client — `scene.js`** : extrayez de `load()` le corps de la boucle dans `add(def)` ; `load(defs)` devient « vider puis `add` pour chacun ». Écrivez `remove(id)` :
```js
remove(id) {
  const it = this.items.get(id); if (!it) return;
  this.group.remove(it.mesh);
  it.mesh.geometry.dispose(); it.mesh.material.dispose(); it.halo.material.dispose();
  this.meshes.splice(this.meshes.indexOf(it.mesh), 1);   // sinon le lancer de rayon verrait un fantôme
  this.items.delete(id);
}
```
`main.js` : `.on('objAdd', m => objects.add(m.obj))` et `.on('objRemove', m => objects.remove(m.id))`.

**4. Client — le pupitre** (`public/js/panel3d.js`)
```js
function makeButton(label, onPress) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.03), new THREE.MeshStandardMaterial({ map: labelTexture(label) }));
  mesh.userData.ui = onPress;          // <- marqueur : « je suis un bouton »
  return mesh;
}
```
`labelTexture` ressemble à `labelSprite` d'`avatars.js`. Rangez les boutons dans un `THREE.Group` posé près du point d'apparition (ou qui suit le joueur : `group.position.lerp(...)` devant lui).

**5. Client — cliquer un bouton** (`controls.js`) : dans le lancer de rayon, passez `[...objects.meshes, ...this.uiMeshes]`. Si `hit.object.userData.ui` existe, mémorisez-le (`st.hoverUi`) au lieu de `st.hover`.
`onTrigger` et `desktopClick` : `if (st.hoverUi) return st.hoverUi();`. Pour *Supprimer ma sélection* :
```js
for (const it of this.objects.items.values()) if (it.sel === this.me.id) this.net.send({ t: 'removeObject', id: it.def.id });
```

**6. Monitoring** : rien à faire pour la liste (elle utilise `state.objects`), vérifiez que le plan (`drawMap`) et le compteur « n/24 sélectionnés » ne supposent plus 24 objets.

### Questions de conception
- Qui a le droit d'ajouter/supprimer ? (tout le monde / un « maître de jeu » désigné par le serveur ?)
- Faut-il **supprimer** un objet sélectionné par un autre ? (Ici : refusé.)
- Si Alice supprime un objet pendant que Bob le **sélectionne**, que se passe-t-il ? (Le serveur traite les messages dans l'ordre : l'un des deux échouera ; le client de Bob doit gérer `unknown-object` proprement : journal ou bandeau, pas d'erreur JS.)
- Doit-on conserver les objets ajoutés quand le serveur redémarre ? (Voir exercice 5.2.)

### Critères de réussite
- [ ] Un objet ajouté apparaît chez tous les joueurs, sélectionnable immédiatement.
- [ ] Un joueur qui se connecte **après** voit les objets ajoutés (le `welcome` utilise `publicObjects()`).
- [ ] Supprimer libère la mémoire (`__xr.renderer.info.memory.geometries` ne grandit pas indéfiniment).
- [ ] Impossible de dépasser la limite d'objets, même en envoyant des messages à la main via la console.
- [ ] Aucune erreur JS quand Alice et Bob agissent sur le même objet « en même temps ».

---

## Exercices bonus

| Idée | Difficulté | Pistes |
|---|---|---|
| **5.1 Saisir et déplacer un objet** : maintenir la gâchette sur un objet à soi et le déplacer | ★★★ | Nouveau message `move {id, p}` limité à ~15 Hz, accepté seulement du propriétaire ; interpolation chez les autres ; attention à la rotation de la manette |
| **5.2 Persistance** : sauvegarder le monde dans un fichier JSON | ★★☆ | `fs.writeFileSync` après chaque changement (avec un *debounce* de 1 s), relecture dans `World` au démarrage ; que faire des `sel` au redémarrage ? |
| **5.3 Fondu à la téléportation** (« blink ») pour limiter la cinétose | ★★☆ | Sphère noire autour de la caméra dont l'opacité monte puis redescend en ~150 ms autour de `teleportTo` ; ajouter une vignette pendant la marche fluide |
| **5.4 Retour sonore** (clic, refus) | ★★☆ | API Web Audio (`AudioContext`, `OscillatorNode`) ; l'audio ne démarre qu'après un geste utilisateur |
| **5.5 Authentifier le monitoring distant** | ★★☆ | Mot de passe via variable d'environnement, vérifié dans `requestHandler` et `onUpgrade` ; le mot de passe ne doit jamais apparaître dans l'URL ni les journaux |
| **5.6 Salles séparées** | ★★★ | `World` devient un objet par salle ; `hello` précise la salle ; les `broadcast` ne concernent que la salle |
| **5.7 Protocole binaire pour les poses** | ★★★ | `Float32Array` sur `ArrayBuffer` au lieu de JSON ; mesurer le gain avec `stats.outPerSec` et la taille des messages |
| **5.8 Suivi des mains** (sans manette) | ★★★ | `optionalFeatures: ['hand-tracking']`, `XRHand`, geste de pincement = gâchette |
| **5.9 Écrire un joueur automatique (bot)** | ★★☆ | Script Node avec `ws` : se connecte, envoie des poses en cercle et clique des objets — très utile pour tester sans casque |

### Liste de vérification avant de fusionner un exercice
- [ ] Les journaux (serveur et client) disent clairement ce qui s'est passé.
- [ ] Aucun message du client n'est cru sans validation côté serveur.
- [ ] Les cas d'arrivée tardive et de déconnexion ont été testés.
- [ ] Rien d'inutile n'est envoyé 15 fois par seconde.
- [ ] La documentation (`01-guide-architecture.md`, tableau du protocole) est à jour.
