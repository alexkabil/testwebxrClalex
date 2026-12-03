# Exercice 3 — Un menu sur la manette : couleur, pseudo, vitesse

**Énoncé** : voir [`docs/02-exercices.md`](../../docs/02-exercices.md#exercice-3--menu-sur-une-manette--couleur-nom-vitesse-).
**Nature** : une interface en VR *sans HTML* + un nouveau message serveur validé. C'est l'exercice où l'on comprend pourquoi
« le serveur décide, les clients demandent ».

## Ce que fait la solution

- **Bouton B** (manette droite) : ouvre / ferme un panneau **Réglages** accroché à la manette gauche. On le vise avec la manette
  droite, la gâchette valide.
- **Vitesse** (− / +) : réglage **local**, de 0,8 à 6 m/s, mémorisé dans le navigateur (`localStorage`). Aucun message réseau.
- **Pseudo** (‹ / ›) : fait défiler le pseudo saisi sur l'écran d'accueil puis une liste de pseudos prédéfinis, et envoie `rename`.
- **Couleur** : 12 pastilles (la palette du serveur). Une pastille **déjà prise** par un autre joueur est **barrée et inactive**.
  Le clic envoie `setColor` ; la couleur ne change qu'à la **confirmation du serveur**.
- **Mode écran** : les mêmes réglages dans l'écran d'accueil / le bouton « Menu » (curseur de vitesse + pastilles), car le HTML est
  pratique au bureau et permet de tester sans casque.
- Un changement de couleur recolore **partout et en direct** : rayon, anneaux, avatar vu par les autres (tête, mains, rayon, point
  d'impact, pastille du nom), halos des objets sélectionnés, monitoring.

Fichiers (voir [`solution.patch`](solution.patch), [`fichiers/`](fichiers)) :

| Fichier | Rôle |
|---|---|
| `public/js/menu.js` (**nouveau**) | le panneau : dessin dans un canvas, boutons, détection du bouton visé |
| `public/js/controls.js` | vitesse réglable, bouton B, visée du menu, gâchette sur un bouton |
| `public/js/main.js` | câblage : pseudo, couleur, identité confirmée, version HTML |
| `public/js/avatars.js` | recoloration d'un avatar à chaud |
| `public/index.html` | curseur de vitesse + pastilles dans l'écran d'accueil |
| `server/world.js`, `server/index.js` | `setColor`, palette envoyée dans le `welcome` |

## Le changement de protocole

| Sens | Message | Contenu | Remarque |
|---|---|---|---|
| client → serveur | `setColor` | `color` (ex. `"#2f80ff"`) | **nouveau** |
| serveur → tous | `user` | le joueur (nom, couleur…) | **existait** (pour `rename`/`mode`) : sert aussi de confirmation de couleur, **émetteur compris** |
| serveur → demandeur | `colorRejected` | `color`, `reason` (`taken`, `invalid`, `same`) | **nouveau** |
| serveur → nouvel arrivant | `welcome` | + `palette` (12 couleurs) | champ ajouté |

```mermaid
sequenceDiagram
  actor A as Alice
  participant CA as Client d'Alice
  participant S as Serveur
  participant CB as Client de Bob
  A->>CA: gâchette sur la pastille bleue du menu
  CA->>S: setColor {color:"#2f80ff"}
  S->>S: world.setColor : dans la palette ? libre ? différente de la sienne ?
  alt acceptée
    S-->>CA: user {id:Alice, color:"#2f80ff", ...}
    S-->>CB: user {id:Alice, color:"#2f80ff", ...}
    CA->>CA: applyIdentity : rayons, halos, pastille, menu
    CB->>CB: avatar d'Alice recoloré + objets d'Alice repeints
  else refusée (déjà prise, invalide)
    S-->>CA: colorRejected {color, reason}
    CA->>CA: vibration + bandeau « couleur déjà prise »
  end
```

## Côté serveur

### `world.js`
```js
setColor(userId, color) {
  const u = this.users.get(userId);
  if (!u) return { ok: false, reason: 'unknown-user' };
  if (!PALETTE.includes(color)) return { ok: false, reason: 'invalid' };   // jamais de couleur arbitraire venue du réseau
  if (color === u.color) return { ok: false, reason: 'same' };
  for (const other of this.users.values())
    if (other.id !== userId && other.color === color) return { ok: false, reason: 'taken' };
  u.color = color;
  if (u.token) this.tokenColor.set(u.token, color);   // la reconnexion retrouvera CE choix
  return { ok: true, color };
}
```
- **Liste blanche** (`PALETTE.includes`) plutôt que validation de format : on n'accepte que les couleurs que le serveur propose. Un client
  ne peut pas imposer `#000000` (invisible sur le fond) ni `javascript:…`.
- **L'unicité est vérifiée côté serveur**, pas dans le menu. Le menu grise les pastilles prises, mais ce n'est qu'un confort :
  deux joueurs peuvent cliquer sur la même pastille libre dans la même milliseconde.

> **La condition de course** : Alice et Bob demandent `#2f80ff` « en même temps ». Le serveur Node traite les messages **un par un**
> (un seul fil d'exécution) : le premier arrivé obtient la couleur, le second reçoit `colorRejected: taken`. Il n'y a aucun
> verrou à écrire. (Quel message arrive d'abord dépend du réseau, pas de l'ordre d'envoi : le test ne vérifie donc que « exactement un
> gagnant et un perdant ».)

### `index.js`
```js
case 'setColor': {
  const color = clean(msg.color, 7).toLowerCase();          // normalise (« #FF3B30 » → « #ff3b30 »)
  const r = world.setColor(user.id, color);
  if (r.ok) {
    broadcast({ t: 'user', user: world.publicUser(user) });  // à TOUS, émetteur compris : c'est sa confirmation
    slog('info', 'interaction', `${user.name} change de couleur (${color})`, user, { pub: true });
  } else {
    send(conn, { t: 'colorRejected', color, reason: r.reason });
    slog('warn', 'net', `Couleur ${color} refusée (${r.reason})`, user, { to: user });
  }
  break;
}
```
**Pas d'optimisme côté client** : le menu ne change pas la couleur localement avant la réponse. Ainsi on n'affiche jamais une couleur
que le serveur a refusée, et il n'y a pas de « retour en arrière » à gérer.

## Côté client

### `menu.js` — une interface dessinée, un clic calculé

1. Un **canvas 2D** (512×640) est dessiné avec l'API habituelle (`fillRect`, `fillText`…), puis utilisé comme **texture** d'un
   `PlaneGeometry` (même rapport largeur/hauteur que le canvas, sinon l'image serait déformée).
2. À chaque dessin, la liste `this.buttons` est **reconstruite** : `{x, y, w, h, label, action, enabled}` (coordonnées en pixels du canvas).
3. **Quel bouton le rayon vise-t-il ?** Le lancer de rayon sur le plan renvoie un point d'impact avec des coordonnées de texture
   `uv` entre 0 et 1. Attention : **l'origine des `uv` est en bas à gauche** (convention OpenGL) alors que celle du canvas est en
   haut à gauche :
   ```js
   buttonAt(uv) {
     const x = uv.x * W, y = (1 - uv.y) * H;           // ← le « 1 - » inverse l'axe vertical
     return this.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) ?? null;
   }
   ```
4. **Piège** : comme les boutons sont recréés à chaque dessin, on ne peut pas mémoriser le « bouton survolé » par référence
   (`===` serait faux dès le dessin suivant). On le repère par sa **position** : `hoverKey = "x,y"`.
5. Le menu ne connaît ni le réseau ni `three.js` au-delà de l'affichage : il reçoit un objet `api` (`color()`, `speed()`,
   `changeSpeed(d)`, `cycleName(dir)`, `pickColor(hex)`, `isTaken(hex)`…) fourni par `main.js`. Il se redessine quand quelque chose
   change **ou toutes les 300 ms** (une couleur peut devenir prise sans événement local : un autre joueur vient de la choisir).

### `controls.js` — viser, appuyer, régler
- **Vitesse** : `MOVE_SPEED` (constante) devient `this.speed`, avec `setSpeed(v)` : bornée (0,8–6), arrondie au dixième,
  mémorisée, puis `onSpeedChange` met à jour le menu XR *et* le curseur HTML. La version bureau (`× 1,4`) suit le même réglage.
- **Bouton B** : détection du **front montant** (`pressed && !prev`) : sans cela, maintenir le bouton ouvrirait/fermerait le menu
  à chaque image.
- **Visée** : pour chaque manette qui ne téléporte pas, le rayon est d'abord lancé sur le **menu**, avant les objets (il est devant).
  Un bouton visé met `st.menuBtn`, force `st.hover = null` et raccourcit le rayon : **on ne sélectionne jamais un objet derrière le menu**.
  La manette qui *porte* le menu ne le vise pas elle-même (`menu.mesh.parent !== st.c`).
- **Gâchette** (`onTrigger`) : si `st.menuBtn` existe, on exécute son action (si `enabled`), on vibre, et on **s'arrête là**.

### `main.js` — l'identité confirmée
```js
.on('user', (m) => {
  const u = m.user, prev = users.users.get(u.id);
  if (u.id === me.id) { applyIdentity(u); buildSwatches(); return; }   // MES réglages, confirmés par le serveur
  users.update(u);                                                      // un autre : avatar (nom, couleur)
  if (prev && prev.color !== u.color) { objects.refreshAll(); buildSwatches(); }
})
```
- **Le joueur local n'est jamais ajouté à `users.users`** (il n'a pas d'avatar chez lui) : on traite son cas à part. Sinon ses
  propres couleurs apparaîtraient dans « couleurs prises par les autres ».
- `applyIdentity` : `controls.setIdentity(me.id, couleur)` repeint les rayons, l'anneau de téléportation et — grâce à
  `objects.refreshAll()` appelé dedans — **les halos de mes objets**.
- `colorRejected` : journal, bandeau en XR, vibration, et on reconstruit les pastilles (la liste des couleurs libres était peut-être périmée).
- **Menu et journal XR occupent le même emplacement** sur la manette gauche : en ouvrir un cache l'autre, et fermer le menu
  rétablit le journal tel qu'il était.

### `avatars.js` — recolorer sans reconstruire
`Avatar.setColor(hex)` met à jour **les matériaux existants** (tête et mains partagent un matériau ; rayon ; un matériau de point d'impact
par main — d'où le tableau `tipMats`, que l'ancien code ne conservait pas) plutôt que de recréer l'avatar. `RemoteUsers.update` reconstruit
aussi l'étiquette du nom, car la pastille de couleur y est dessinée.

### La saisie du pseudo en VR
Il n'y a **pas de clavier** dans le casque. La solution retenue est volontairement simple : `‹` / `›` font défiler le pseudo d'accueil
puis `['Pilote','Astro','Rôdeur','Lynx','Orion','Nova','Zeta','Kilo']`. Un vrai clavier virtuel (une grille de touches dessinée comme
les pastilles de couleur) serait un bon prolongement, voir « Pour aller plus loin ».

## Pièges rencontrés pendant la validation
1. **Tester un contrôleur XR sans casque** : three.js met `matrixAutoUpdate = false` sur les contrôleurs XR (leur matrice vient de la
   pose du casque). Poser `c.position` n'a donc *aucun effet* ; il faut écrire `c.matrix` directement (`compose(...)` ou `lookAt(...)`).
   Les faux contrôleurs des tests le font.
2. **Le serveur doit toujours trancher** : un premier test supposait « le premier message envoyé gagne la course ». Faux : deux
   sockets n'ont pas d'ordre garanti. Le test vérifie l'invariant (un seul gagnant), pas l'ordre.
3. **La reconnexion** : sans `tokenColor.set(token, couleur)` dans `setColor`, un joueur qui change de couleur puis recharge la page
   retrouverait son ancienne couleur. Le test « reconnexion avec le même token » le vérifie.

## Tester

Serveur lancé (`npm start`) :
```powershell
node corrections/exercice-3/test-protocole.mjs
```
18 vérifications : palette dans le `welcome` ; couleur libre diffusée à tous y compris l'émetteur ; `taken` ; refus de `#123456`, `red`,
`<script>`, chaîne vide, valeur tronquée ; `same` ; majuscules normalisées ; **course** à deux joueurs sur la même couleur ; **unicité
globale** vérifiée sur l'état du serveur (`/api/state`) ; `rename` diffusé et assaini (≤ 20 caractères, sans `<>`) ; **reconnexion avec le même token**.

Côté navigateur (vérifié pendant la validation) : clic sur une pastille → couleur confirmée par le serveur et appliquée au rayon, à la
variable CSS `--me` et à la pastille ; curseur de vitesse → `localStorage` (et **conservé après rechargement**, tout comme le pseudo) ;
un second joueur change de couleur → son avatar (tête, rayon, point d'impact) est recoloré ; ses pastilles passent en « prise » chez moi ;
les halos de mes objets suivent mon changement de couleur ; `cycleName` met à jour le pseudo partout.

Côté menu XR, avec de faux contrôleurs : B ouvre (et masque le journal) / ferme (et le rend) ; maintenir B ne rebascule pas ; viser `+`
fait survoler le bon bouton, **sans survoler d'objet derrière** ; la gâchette ajoute 0,4 m/s ; `−` retire ; une pastille libre envoie
`setColor` ; une pastille **prise** n'envoie rien ; `›` change le pseudo ; sortir du rayon efface le survol.

> **Non vérifié sur casque** : la position du panneau (0,17 m au-dessus de la manette, incliné de −0,85 rad, comme le journal), la
> lisibilité à bout de bras et le confort de viser avec l'autre main. Ajustez `mesh.position` / `mesh.rotation.x` dans `menu.js` selon
> votre ressenti.

## Réponses aux questions de l'énoncé
- *Pourquoi dessiner l'interface soi-même ?* Parce que le DOM n'est pas rendu dans une session immersive. (Les « DOM layers » de WebXR
  existent sur certains navigateurs mais ne sont pas disponibles partout.)
- *Qui gagne si deux joueurs demandent la même couleur ?* Le premier message **arrivé** au serveur ; le second reçoit `taken`.
- *La vitesse doit-elle être envoyée au serveur ?* Non : personne d'autre n'a besoin de la connaître (elle ne change pas ce que les
  autres voient, seulement la vitesse à laquelle *vous* faites bouger votre propre position, que vous envoyez déjà via les poses).

## Pour aller plus loin
- Clavier virtuel dans le menu pour taper son pseudo.
- Pastille « forme » (exercice 1) ou « mode de mélange » (exercice 2) dans le menu.
- Réglage de la **rotation** (crans de 15° / 30° / 45° / fluide) et du confort (vignette) pour limiter la cinétose.
- Sauvegarder aussi la couleur préférée (`localStorage`) et la redemander à la connexion (`hello`).
