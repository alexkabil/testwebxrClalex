# Guide d'architecture — pour comprendre l'application de A à Z

Ce document explique **comment fonctionne l'application XR Multi**, sans supposer que vous connaissez le web,
Node.js ou JavaScript. Il se lit dans l'ordre : les notions de base, la vue d'ensemble, les choix de
développement, les chronologies (lancement du serveur, arrivée d'un utilisateur, clic sur un objet),
puis une référence détaillée de chaque fonction.

> Les diagrammes sont écrits en *Mermaid* : ils s'affichent directement sur GitHub et dans VS Code
> (extension « Markdown Preview Mermaid Support »). Les valeurs chiffrées citées (15 Hz, 30°, 2,4 m/s…)
> sont celles du code actuel.

> **Portée (relu au lot Z4)** : ce guide décrit le **cœur** de l’application tel qu’il a été écrit d’abord (serveur, monde, sélection, poses, journal, monitoring) ; ce cœur est toujours celui du code. Tout ce qui s’y est ajouté depuis — administration et persistance ([04](04-administration.md)), enregistrement ([05](05-enregistrement-et-analyse.md)), métamodèle et domaines ([06](06-metamodele-mascaret.md), [07](07-guide-modelisation-de-domaine.md) à [12](12-generateurs.md)), rechargement ([14](14-rechargement-et-bibliotheque-de-domaines.md)), appareil ([15](15-appareil-utilisateur-systeme.md)), droits ([16](16-droits-par-role.md)), banc d’essai ([17](17-banc-d-essai-metaadmin.md)) — est décrit dans ces documents. La liste complète des modules et de leurs dépendances est **générée** depuis le code : page « Composants (modules) » du groupe « Diagrammes générés » de la documentation HTML (`npm run docs`).

Sommaire
1. [Les notions de base](#1-les-notions-de-base)
2. [Vue d'ensemble](#2-vue-densemble)
3. [Carte des fichiers](#3-carte-des-fichiers)
4. [Les choix de développement](#4-les-choix-de-développement)
5. [Chronologie 1 : lancement du serveur](#5-chronologie-1--lancement-du-serveur)
6. [Chronologie 2 : un utilisateur ouvre la page](#6-chronologie-2--un-utilisateur-ouvre-la-page)
7. [Chronologie 3 : en continu, chaque image](#7-chronologie-3--en-continu-chaque-image)
8. [Chronologie 4 : l'utilisateur clique sur un objet](#8-chronologie-4--lutilisateur-clique-sur-un-objet)
9. [Le protocole de messages](#9-le-protocole-de-messages)
10. [Référence des fonctions](#10-référence-des-fonctions)
11. [Comprendre les journaux et déboguer](#11-comprendre-les-journaux-et-déboguer)
12. [Limites connues](#12-limites-connues)

---

## 1. Les notions de base

### 1.1 Un site web, c'est deux ordinateurs qui se parlent
- Le **serveur** est un programme qui tourne sur un ordinateur (ici votre PC). Il attend qu'on lui demande
  des choses et répond.
- Le **client** est le navigateur (Chrome sur PC, le navigateur du Meta Quest ou du Pico). Il demande une
  page, l'affiche et exécute le code JavaScript qu'elle contient.
- Ici, tout le monde est sur le **même réseau wifi** : les casques contactent l'adresse IP du PC,
  par exemple `https://192.168.1.189:8443`. Le chiffre après les deux-points est le **port** : un « numéro de
  guichet » sur le PC (8443 pour HTTPS, 8080 pour HTTP).

### 1.2 Node.js et JavaScript
- **JavaScript** (JS) est le langage des navigateurs. **Node.js** permet d'exécuter du JavaScript *en dehors* d'un
  navigateur, par exemple pour écrire un serveur. Le même langage sert donc des deux côtés :
  `server/` tourne dans Node, `public/` tourne dans le navigateur.
- **npm** est le gestionnaire de paquets de Node : `npm install` lit `package.json` (la liste des
  dépendances : `three`, `ws`, `selfsigned`) et les télécharge dans le dossier `node_modules/`.
  `npm start` exécute la commande déclarée dans `package.json` : `node server/index.js`.
- **Module (`import` / `export`)** : un fichier JS peut exposer des fonctions (`export`) que d'autres fichiers
  utilisent (`import`). Cela évite un énorme fichier unique. `"type": "module"` dans `package.json` active
  cette syntaxe côté Node ; dans le navigateur, `<script type="module">` fait la même chose.

### 1.3 Petit lexique JavaScript utile pour lire le code
| Syntaxe | Signification |
|---|---|
| `const x = 3` / `let y = 3` | variable qu'on ne réassigne pas / qu'on peut réassigner |
| `(a, b) => a + b` | fonction « flèche » (une fonction courte, sans nom) |
| `` `Bonjour ${nom}` `` | texte avec une valeur insérée |
| `{ a: 1, b: 2 }` | **objet** : un ensemble de paires nom → valeur |
| `[1, 2, 3]` | **tableau** (liste ordonnée) |
| `new Map()` / `new Set()` | dictionnaire clé → valeur / ensemble sans doublons |
| `class Truc { … }` | modèle pour fabriquer des objets avec leurs fonctions (`méthodes`) |
| `a?.b` | « lis `b` seulement si `a` existe » (évite une erreur) |
| `a ?? b` | « `a`, sauf s'il est vide : alors `b` » |
| `async` / `await` | attendre un résultat qui arrive plus tard (réseau, fichier) sans bloquer |
| **Promesse (Promise)** | « un résultat qui arrivera plus tard ». Si elle échoue sans qu'on s'en occupe : « promesse rejetée » |
| **Événement** | « quand X arrive, appelle cette fonction » (`addEventListener('click', …)`, `ws.on('message', …)`) |
| **Callback** | une fonction qu'on donne à quelqu'un d'autre pour qu'il l'appelle plus tard |

### 1.4 HTTP, HTTPS, WebSocket, JSON
- **HTTP** : le navigateur demande un fichier (`GET /index.html`), le serveur le renvoie, fin de la
  conversation. Parfait pour charger la page, inadapté pour du temps réel.
- **HTTPS** : HTTP chiffré, avec un **certificat**. Les navigateurs de casque **exigent** HTTPS pour activer la
  réalité virtuelle (« contexte sécurisé »). Notre certificat est *auto-signé* (fabriqué par nous, pas par
  une autorité reconnue), d'où l'avertissement à accepter une fois.
- **WebSocket** : après un premier échange HTTP, la connexion reste **ouverte** et chacun peut envoyer des
  messages à tout moment, dans les deux sens. C'est ce qui permet de voir les autres bouger en direct.
- **JSON** : un format texte pour échanger des données, par exemple
  `{"t":"select","id":"obj-3"}`. Chaque message de l'application est un petit JSON avec un champ `t`
  (le *type* du message).

### 1.5 three.js, WebXR, OpenXR
- **three.js** est une bibliothèque qui dessine de la 3D dans le navigateur (via WebGL, la carte graphique).
  On construit une **scène** (un arbre d'objets : lumières, formes…) et une **caméra**, puis on demande de
  « rendre » l'image.
- **Boucle d'animation** : le rendu est refait ~60 à 90 fois par seconde. À chaque image, notre fonction
  de boucle (`renderer.setAnimationLoop` dans `main.js`) met tout à jour puis redessine.
- **WebXR** est l'API du navigateur pour la réalité virtuelle/augmentée : elle fournit la position de la
  tête et des manettes, et affiche l'image dans le casque. **OpenXR** est le standard bas niveau entre
  une application et le casque ; le navigateur du Quest/Pico utilise OpenXR *sous le capot*. Notre code ne
  parle donc qu'à WebXR.
- **Le « rig »** (chariot) : la caméra XR est pilotée par le casque, on ne peut pas la déplacer directement.
  On la place donc dans un groupe (`rig`) ; **déplacer le rig déplace le joueur**.

---

## 2. Vue d'ensemble

```mermaid
flowchart LR
  subgraph PC["PC serveur (Node.js)"]
    S["server/index.js<br/>HTTP/HTTPS + WebSocket"]
    W["server/world.js<br/>objets, joueurs, couleurs, sélection"]
    S --- W
  end
  subgraph Q1["Casque / navigateur 1"]
    C1["public/js/main.js<br/>three.js + WebXR"]
  end
  subgraph Q2["Casque / navigateur 2"]
    C2["public/js/main.js"]
  end
  M["Navigateur du PC<br/>/monitor"]
  C1 <-->|"WebSocket (JSON)"| S
  C2 <-->|"WebSocket (JSON)"| S
  M <-->|"WebSocket (role=monitor)"| S
```

Principe central : **le serveur est la source de vérité** pour ce qui doit être cohérent entre tous
(qui a sélectionné quoi, quelle couleur pour qui). Les clients lui *demandent* d'agir (« je veux sélectionner
l'objet 3 »), et le serveur *décide* puis informe tout le monde. Seule la position du corps est
« croyez-moi sur parole » : chaque client dit où il est, le serveur relaie.

---

## 3. Carte des fichiers

```
xr-multi/
├─ package.json            dépendances et commande « npm start »
├─ server/                 ── tourne dans Node.js
│  ├─ index.js             point d'entrée : serveur web, WebSocket, journal, monitoring
│  ├─ world.js             « le monde » : objets, joueurs, palette de couleurs, règles de sélection
│  └─ cert.js              fabrique le certificat HTTPS auto-signé
├─ certs/                  (généré, non versionné) clé et certificat
└─ public/                 ── envoyé au navigateur
   ├─ index.html           la page du joueur (écran d'accueil, boutons, styles)
   ├─ monitor.html         la page de monitoring
   └─ js/
      ├─ main.js           chef d'orchestre : crée tout, branche les messages, boucle de rendu
      ├─ net.js            connexion WebSocket (reconnexion, mesure de latence)
      ├─ scene.js          décor et objets 3D (halo, survol)
      ├─ avatars.js        les autres joueurs (tête, mains, rayon, nom)
      ├─ controls.js       déplacements et interactions (manettes, clavier, souris)
      ├─ hud.js            panneau de journal dans le casque + bandeau d'erreur
      ├─ logger.js         journal local + capture des erreurs
      └─ monitor.js        logique de la page de monitoring
```

Cette carte est celle du cœur. S’y sont ajoutés depuis, entre autres : `server/` `store.js` (persistance), `admin.js`, `recorder.js` / `analysis.js`, `domain.js` / `domainhost.js` / `domainlib.js`, `behavior.js`, `constraints.js`, `activity.js`, `agents.js`, `generators.js`, `actions.js`, `domaincheck*.js` / `bench.js` / `testsession.js` ; `public/` `admin.html` et, dans `js/`, `admin.js`, `metamodel.js`, `expr.js`, `system.js`, `tooltip.js`, `panel3d.js`, `help.js`, `menu.js`, `audio.js`, `fade.js`, `materials.js`, `animation.js`… ; et le dossier `tools/`. Carte à jour : page générée « Composants (modules) » (voir l’encadré en tête).

Le dossier `node_modules/three` est lui aussi servi au navigateur (URL `/vendor/three/…`), ce qui permet
de fonctionner **sans Internet** sur le réseau local.

---

## 4. Les choix de développement

| Choix | Pourquoi | Compromis |
|---|---|---|
| **Node.js + bibliothèque `ws`**, sans framework web (pas d'Express) | Très peu de dépendances, tout le code serveur se lit en un après-midi. Le besoin (servir des fichiers + WebSocket) est simple. | On réécrit à la main le service de fichiers statiques (`requestHandler`). |
| **HTTPS avec certificat auto-signé** (`cert.js`) | WebXR n'est autorisé que dans un « contexte sécurisé ». `localhost` l'est, une adresse IP en HTTP non. | Avertissement du navigateur à accepter une fois par casque. Le certificat contient les IP locales (SAN) et est régénéré si elles changent. |
| **Port HTTP 8080 en plus** | Simplifie le test sur le PC (`localhost` est sécurisé) et redirige les casques vers HTTPS s'ils tapent l'URL HTTP. | Deux serveurs à démarrer (ils partagent le même code). |
| **`three` servi depuis `node_modules`, `importmap`, pas de bundler** | Fonctionne hors ligne, aucune étape de compilation, le code lu est le code exécuté. | Moins optimisé qu'un build minifié ; plus de requêtes HTTP au chargement (sans importance en LAN). |
| **WebSocket + JSON** | Simple à déboguer (on lit les messages à l'œil), outillage partout. | Plus volumineux qu'un format binaire ; TCP peut retarder un message si un précédent est perdu (suffisant en wifi local pour une poignée de joueurs). |
| **Serveur autoritaire pour la sélection** | Évite les conflits : si deux joueurs cliquent « en même temps », le serveur les départage dans l'ordre d'arrivée. | Un aller-retour réseau (quelques ms) avant que le halo n'apparaisse ; on a choisi de ne pas anticiper côté client pour ne jamais afficher un état faux. |
| **Poses envoyées à 15 Hz, interpolées à l'affichage** | 15 messages/s/joueur suffisent ; l'interpolation (`lerp`/`slerp` dans `avatars.js`) lisse le mouvement à 72–90 Hz. Le serveur ne renvoie que les poses qui ont changé. | Léger retard visuel (~70–100 ms) sur les autres joueurs. |
| **Positions en repère monde** | Chacun voit les autres exactement où ils sont, quelle que soit sa propre téléportation/rotation (qui ne déplace que *son* rig). | — |
| **Objets neutres (gris), couleur = joueur** | La couleur ne doit signifier qu'une chose : « qui interagit ». | — |
| **Couleur liée à un `token` stocké dans le navigateur** | Un joueur qui se reconnecte (wifi coupé, rechargement) retrouve sa couleur si elle est libre. | Ce n'est pas de l'authentification : le token est devinable par celui qui le connaît. |
| **Journal : client → serveur, limitation de débit** (30 en rafale, +10/s) | Une erreur JS répétée en boucle ne doit pas saturer le serveur. Côté client, les messages identiques consécutifs sont regroupés (« ×12 »). | Des logs peuvent être ignorés (compteur « Logs ignorés » dans le monitoring). |
| **Monitoring limité à la machine serveur** (`isLoopback`) | Il n'y a pas d'authentification : sans cette règle, n'importe qui sur le wifi verrait l'état. | `ALLOW_REMOTE_MONITOR=1` pour l'ouvrir volontairement. |
| **Vérification des messages entrants** (`clean`, `finiteArr`, taille max 64 Ko) | Ne jamais faire confiance au réseau : un nombre `NaN` dans une pose, ou un nom de 10 Mo, ne doit pas casser les autres clients. | — |
| **Panneau de journal en `canvas` collé sur la manette** | En réalité virtuelle, le HTML de la page n'est pas visible. On dessine donc le texte dans une image 2D (`canvas`) utilisée comme texture d'un rectangle 3D. | Texte non sélectionnable, redessiné au plus 5 fois par seconde. |

---

## 5. Chronologie 1 : lancement du serveur

Commande : `npm start` → Node exécute `server/index.js` **de haut en bas**, une seule fois.

```mermaid
sequenceDiagram
  autonumber
  participant U as Vous (terminal)
  participant N as Node.js
  participant I as server/index.js
  participant WD as server/world.js
  participant CE as server/cert.js
  participant FS as Disque (certs/)

  U->>N: npm start (= node server/index.js)
  N->>I: charge le fichier, importe http, https, fs, ws, cert.js, world.js
  I->>I: lit les réglages (ports 8443/8080, POSE_HZ=15, ALLOW_REMOTE_MONITOR)
  I->>WD: new World()
  WD->>WD: buildObjects() : 3 anneaux = 8 + 10 + 6 = 24 objets
  I->>I: crée le journal (logs[]), les compteurs (stats), la liste des moniteurs
  I->>I: définit les fonctions (slog, send, broadcast, handleClientMessage...)
  I->>I: crée httpServer (HTTP 8080) et wss (WebSocketServer sans serveur propre)
  I->>I: démarre 4 minuteries (setInterval)
  Note over I: 66 ms : diffusion des poses / 1 s : compteurs msg/s<br/>500 ms : état envoyé aux moniteurs / 15 s : ping anti-connexion-morte
  I->>CE: lanAddresses() : liste les IPv4 de la machine (wifi, Tailscale...)
  I->>CE: await ensureCert(certs/, ips)
  CE->>FS: lit meta.json : mêmes IP et pas bientôt expiré ?
  alt certificat valide
    FS-->>CE: key.pem + cert.pem
  else absent, IP changées ou expire dans moins de 7 jours
    CE->>CE: selfsigned.generate() avec localhost, nom de machine, 127.0.0.1 et les IP en SAN
    CE->>FS: écrit key.pem, cert.pem, meta.json
  end
  CE-->>I: { key, cert, reused }
  I->>I: https.createServer({key, cert}, requestHandler)
  I->>I: branche l'événement « upgrade » (passage HTTP vers WebSocket) sur les 2 serveurs
  I->>N: httpServer.listen(8080) et httpsServer.listen(8443)
  I->>U: affiche les URLs (https://IP:8443) et le lien du monitoring
  I->>I: slog("info","server","Démarré...") : 1re entrée du journal
  I->>I: enregistre les gestionnaires Ctrl+C et d'erreurs fatales
  Note over N: Node reste vivant : il attend des requêtes
```

À retenir :
- Le serveur **ne fait rien tant que personne ne se connecte**, hormis ses 4 minuteries.
- Le « monde » (les 24 objets) vit **en mémoire** pendant la session ; depuis l'interface d'administration, il est aussi **sauvegardé** dans `data/world.json` (`server/store.js`) et relu au démarrage ([04](04-administration.md)). Sans ce fichier, le serveur repart des 24 objets d'origine.
- `await ensureCert(...)` au niveau supérieur du fichier est autorisé dans un module ES : le démarrage
  attend que le certificat soit prêt avant d'écouter.

---

## 6. Chronologie 2 : un utilisateur ouvre la page

Cas typique : un joueur tape `https://192.168.1.189:8443` dans le navigateur du casque.

```mermaid
sequenceDiagram
  autonumber
  participant B as Navigateur
  participant H as Serveur HTTPS (requestHandler)
  participant M as main.js (client)
  participant NT as net.js
  participant S as Serveur WebSocket (onUpgrade, handleClientMessage)
  participant WD as World

  B->>H: GET / (après acceptation du certificat)
  H-->>B: index.html (écran d'accueil, importmap, styles)
  B->>H: GET /js/main.js puis ses imports (logger, net, scene, avatars, controls, hud)
  B->>H: GET /vendor/three/build/three.module.js (depuis node_modules)
  Note over B,H: Le serveur sert chaque fichier (serveFile) avec le bon type MIME
  B->>M: exécute main.js
  M->>M: installErrorHooks() : capture erreurs JS et console.error/warn
  M->>M: crée renderer, scene, camera, rig, décor, objets, avatars, Controls, XRHud
  M->>M: lit token et pseudo dans localStorage (crée le token au 1er passage)
  M->>NT: net.connect({token, name, device, ua})
  NT->>S: ouverture WebSocket wss://IP:8443/ws
  S->>S: onUpgrade : chemin /ws ? role=monitor ? (si oui : seulement depuis localhost)
  S->>S: handleUpgrade : crée l'objet « conn » (ws, ip, compteurs)
  S-->>NT: connexion ouverte
  NT->>S: hello {token, name, device, ua}
  S->>WD: world.addUser(...) : id u1, u2... et allocColor(token)
  WD-->>S: utilisateur avec sa couleur (libre, ou celle du token si disponible)
  S-->>NT: welcome {id, color, name, users[autres], objects[24 avec sel], poseHz}
  S-->>autres clients: join {user}
  S->>S: slog info net "X connecté" (journal serveur + moniteurs + événement aux clients)
  NT->>M: handler « welcome »
  M->>M: controls.setIdentity(id, color) : teinte rayons, anneaux, arc
  M->>M: users.add(chaque autre joueur), objects.load(24 objets)
  M->>M: controls.spawn(n) : place le joueur sur un cercle de 11 m, face au centre
  M->>M: affiche pastille de couleur et pseudo
  par en parallèle
    M->>M: probeXR() : navigator.xr.isSessionSupported(vr / ar) → active les boutons
  and boucle de rendu
    M->>M: setAnimationLoop(...) démarre : voir chronologie 3
  and mesure de latence
    NT->>S: ping {ts} toutes les 2 s
    S-->>NT: pong {ts}
    NT->>S: stats {rtt, fps}
  end
  Note over B: L'utilisateur clique « Entrer en VR »
  B->>M: startXR('vr') → navigator.xr.requestSession('immersive-vr')
  M->>M: renderer.xr.setSession(session) → événement « sessionstart »
  M->>S: mode {mode:"vr"}
  S-->>tous: user {user} (le monde sait que ce joueur est en VR)
  M->>M: les manettes déclenchent « connected » : Controls les équipe (rayon, corps), HUD sur la main gauche
```

À retenir :
- Le **`welcome`** est la photo complète du monde à l'instant de l'arrivée : après lui, le client n'a plus
  qu'à écouter les changements (`join`, `leave`, `sel`, `poses`…). C'est ce qui permet de **rejoindre en
  cours de partie**.
- Si la connexion saute, `net.js` retente avec un délai croissant (0,5 s, 1 s, 2 s… plafonné à 5 s) et le cycle
  `hello → welcome` recommence : le client **reconstruit tout** à partir du nouveau `welcome`.
- La page est utilisable **avant** d'entrer en VR (mode écran) : le mode XR est simplement un « changement de mode d'affichage ».

---

## 7. Chronologie 3 : en continu, chaque image

Deux flux tournent en permanence pendant qu'un joueur est connecté.

```mermaid
sequenceDiagram
  autonumber
  participant L as Boucle de rendu (main.js)
  participant CT as Controls
  participant NT as net.js
  participant S as Serveur
  participant O as Autres clients

  loop à chaque image (60-90 fois par seconde)
    L->>CT: controls.update(dt) : sticks, téléportation, visée, survol
    L->>L: objects.update(t) : rotation douce, halo qui pulse
    L->>L: users.tick(dt) : interpolation des avatars distants
    opt au moins 66 ms depuis la dernière pose
      L->>CT: getHands() : position, orientation et longueur du rayon de chaque main
      L->>NT: pose {h:[tête x7], c:[[main x8], ...]} (arrondi 3 décimales)
      NT->>S: pose (renvoyée au moins 1 fois par s même immobile)
    end
    L->>L: hud.update(), renderer.render(scene, camera)
  end

  loop toutes les 66 ms côté serveur
    S->>S: collecte les joueurs dont la pose a changé (poseDirty)
    S->>O: poses {u:{id: pose, ...}} (chacun reçoit toutes les poses sauf la sienne)
  end
  O->>O: users.poses(map) puis users.tick() : lerp/slerp vers la dernière pose reçue
```

Pourquoi la boucle d'envoi du serveur est **séparée** de la réception : si 10 joueurs envoient 15 poses/s,
le serveur reçoit 150 messages/s mais n'en renvoie que 15 par joueur (en groupant les autres dans un seul
message `poses`).

---

## 8. Chronologie 4 : l'utilisateur clique sur un objet

### 8.1 Cas nominal : l'objet est libre

```mermaid
sequenceDiagram
  autonumber
  actor A as Alice (casque ou souris)
  participant CA as Client d'Alice (controls.js, main.js)
  participant S as Serveur (index.js)
  participant WD as World
  participant CB as Client de Bob
  participant MON as Monitoring

  A->>CA: gâchette (événement « selectstart ») ou clic souris (pointerup)
  Note over CA: XR : onTrigger(st) utilise st.hover calculé à la dernière image<br/>Souris : pickDesktop() relance une visée exacte au moment du clic
  CA->>CA: toggleObject(id) : l'objet est-il déjà à moi ?
  CA->>S: select {id: "obj-3"}  (1 message)
  S->>WD: world.select(userId, "obj-3")
  WD-->>S: { ok: true } (l'objet est marqué sel = Alice)
  S-->>CA: sel {id, by: "u1"}
  S-->>CB: sel {id, by: "u1"}
  Note over S: broadcast à TOUS les joueurs, y compris Alice
  S->>S: slog("info","interaction","Alice sélectionne Objet 4", pub)
  S-->>MON: log {e}  (immédiat)
  S-->>CA: event {e}
  S-->>CB: event {e}
  CA->>CA: objects.setSelected(id, "u1") → refresh() : halo + teinte dans la couleur d'Alice
  CB->>CB: objects.setSelected(id, "u1") → même rendu, MÊME couleur (celle d'Alice)
  CA->>CA: log() dans le panneau + controls.confirmed() : petite vibration
  CB->>CB: log() dans le panneau : « Alice sélectionne Objet 4 »
  S-->>MON: state (au prochain cycle de 500 ms) : l'objet est rattaché à Alice
```

Décompte des messages pour N joueurs connectés (+ moniteurs) :
**1** message client → serveur ; **N** messages `sel` + **N** messages `event` serveur → clients ;
1 message `log` par moniteur, puis l'état complet à la demi-seconde suivante.

### 8.2 Désélection

Même chemin avec `deselect` (au lieu de `select`) : `toggleObject` envoie `deselect` si l'objet est déjà
à moi, sinon `select`. Le serveur répond `sel {id, by: null}` à tous.

### 8.3 Conflit : Bob clique sur un objet déjà pris par Alice

```mermaid
sequenceDiagram
  autonumber
  actor B as Bob
  participant CB as Client de Bob
  participant S as Serveur
  participant WD as World
  participant CA as Client d'Alice
  participant MON as Monitoring

  B->>CB: gâchette sur l'objet 3 (déjà à Alice)
  Note over CB: le client ne bloque pas : il laisse le serveur trancher
  CB->>S: select {id: "obj-3"}
  S->>WD: world.select("u2", "obj-3")
  WD-->>S: { ok: false, reason: "busy", owner: "u1" }
  S-->>CB: deny {id, reason: "busy", owner: "u1"}
  S->>S: slog("warn","interaction","Sélection de Objet 4 refusée (busy : Alice)", to: Bob)
  S-->>MON: log {e}
  S-->>CB: event {e}   (uniquement Bob, pas Alice)
  CB->>CB: controls.denied() : vibration forte (120 ms) + bandeau devant les yeux
  Note over CA: Alice ne reçoit rien : son état n'a pas changé
```

### 8.4 Cas particuliers
- **Deux clics quasi simultanés** (Alice et Bob, même objet, même milliseconde) : Node traite les messages un par un, dans l'ordre d'arrivée sur le serveur. En mode « propriétaire unique » le premier gagne et le second reçoit `deny/busy` ; dans le mode par défaut (*prise de contrôle*) le dernier arrivé prend l'objet et le serveur diffuse `sel {by, prev}` pour prévenir l'ancien propriétaire. Aucun verrou n'est nécessaire car JavaScript côté serveur est mono-thread.
- **Alice se déconnecte avec des objets sélectionnés** : `handleClose` appelle `world.removeUser` qui les libère, puis diffuse un `sel {by:null}` par objet et un `leave`.
- **Désélection d'un objet d'autrui** : refusée (`not-owner`).

---

## 9. Le protocole de messages

Tout est du JSON avec un champ `t` (type).

> **Depuis l'ajout de l'interface d'administration**, le `welcome` contient les objets complets (forme, matériau, animation…), `serverTime` et `epoch` ; le `pong` contient `st` ; et de nouveaux messages diffusent les modifications de la scène : `objAdd`, `objUpdate`, `objRemove`, `objectsReset`. Voir [`04-administration.md`](04-administration.md) §7.

### Client → serveur
| `t` | Contenu | Effet |
|---|---|---|
| `hello` | `token, name, device, ua` | Inscription. Doit être le premier message. |
| `pose` | `h` (tête : x,y,z + quaternion x,y,z,w), `c` (0 à 2 mains : x,y,z,qx,qy,qz,qw + longueur du rayon) | Mémorisée, relayée aux autres. Ignorée si non numérique. |
| `select` / `deselect` | `id` | Demande de (dé)sélection, tranchée par le serveur. |
| `log` | `level, cat, msg, data` | Entrée de journal (erreurs, téléportations…). Débit limité. |
| `mode` | `desktop` \| `vr` \| `ar` | Annonce le mode d'affichage. |
| `rename` | `name` | Change le pseudo. |
| `ping` | `ts` | Mesure de latence. |
| `stats` | `rtt, fps` | Remonte la latence et les FPS mesurés. |

### Serveur → client
| `t` | Contenu | Destinataires |
|---|---|---|
| `welcome` | `id, color, name, users[], objects[], poseHz` | Le nouvel arrivant |
| `join` / `leave` / `user` | un joueur / un id / un joueur mis à jour | Tous (sauf l'intéressé pour `join`) |
| `poses` | `u: { idJoueur: pose }` | Chacun reçoit les poses des autres |
| `sel` | `id, by` (id du joueur ou `null`) | Tous |
| `deny` | `id, reason, owner` | Le demandeur seul |
| `event` | une entrée de journal | Tous (`pub`) ou le demandeur seul (`to`) |
| `pong` | `ts` | Le demandeur |

### Serveur → moniteur (`/ws?role=monitor`)
`logs` (historique à la connexion), `log` (chaque nouvelle entrée), `state` (instantané toutes les 500 ms :
joueurs, objets, compteurs).

---

## 10. Référence des fonctions

Convention : **« Quand ? »** = ce qui déclenche la fonction ; **« Fait quoi ? »** = son rôle ; **« Détail »** = ce qu'il faut savoir pour la modifier.

### 10.1 `server/cert.js`

**`lanAddresses()`** — Quand ? au démarrage. Fait quoi ? parcourt les cartes réseau (`os.networkInterfaces()`)
et renvoie les adresses IPv4 non locales (`{name, address}`). Détail : une machine avec Tailscale/VPN en
affiche plusieurs ; elles vont toutes dans le certificat.

**`ensureCert(dir, ips)`** — Quand ? au démarrage (avec `await`). Fait quoi ? renvoie `{key, cert, reused}`.
Réutilise `certs/key.pem` si `meta.json` indique la même liste d'IP et plus de 7 jours de validité ; sinon génère
un certificat RSA 2048 bits valable 365 jours via `selfsigned`. Détail : les *SAN* (Subject Alternative Names)
sont indispensables, les navigateurs modernes ignorent le « nom commun » du certificat.

### 10.2 `server/world.js`

**`PALETTE`, `colorFor(index)`, `hslToHex(h,s,l)`** — 12 couleurs choisies pour être le plus distinctes dans
l'ordre (rouge, cyan, jaune, violet…). Au-delà, `colorFor` utilise l'**angle d'or** (137,508°) sur la roue des teintes :
des teintes toujours bien écartées, même pour un nombre quelconque de joueurs.

**`buildObjects()`** — Quand ? création du monde. Fait quoi ? fabrique 24 définitions d'objets
(`{id, label, shape, p:[x,y,z], s:taille}`) en trois anneaux (8 à 3,2 m, 10 à 6 m, 6 à 9 m), formes en
rotation parmi `box, sphere, icosa, cylinder, torus, cone, octa`, hauteurs variées (1,0 à 1,8 m) pour être
atteignables à la manette.

**`class World`**
- `constructor()` : `objects` (Map id → objet avec `sel`), `users` (Map id → joueur), `nextId`, `tokenColor` (Map token → couleur).
- `allocColor(token)` : rend la couleur déjà associée au token **si elle est libre**, sinon la première couleur
  de la palette non utilisée, et mémorise l'association.
- `addUser(user)` : lui donne l'id `u<n>`, sa couleur, l'enregistre.
- `removeUser(id)` : libère ses objets (renvoie la liste des ids libérés) et le retire.
- `publicUser(u)` / `publicObjects()` : « vues » à envoyer au réseau, sans champs internes (la `conn` WebSocket, par exemple, ne doit jamais être sérialisée).
- `select(userId, objId)` / `deselect(userId, objId)` : **les règles du jeu**. Renvoient `{ok:true}` ou
  `{ok:false, reason, owner?}` avec `reason` ∈ `unknown-object`, `already-selected`, `busy`, `not-owner`, `not-selected`.
  Détail : c'est LE endroit où modifier les règles (voir les exercices).

### 10.3 `server/index.js`

**`slog(level, cat, msg, user, opts)`** — Journal serveur. Crée l'entrée `{seq, ts, level, cat, msg, uid, name, color}`,
la garde (1500 max), l'affiche dans la console, l'envoie à **tous les moniteurs**, et selon `opts` : `pub:true`
= à tous les joueurs ; `to:user` = à ce joueur seul ; rien = moniteurs seulement.

**`send(conn, obj)`** — Envoie un objet (ou un texte déjà sérialisé) sur une connexion si elle est ouverte ;
compte les messages sortants.

**`broadcast(obj, exceptId)`** — Envoie à tous les joueurs, sauf éventuellement un. Sérialise **une seule fois**.

**`isLoopback(addr)`** — vrai pour `127.0.0.1`, `::1`, `::ffff:127.0.0.1` : le client est sur la machine serveur.

**`clean(v, max)`** — nettoie un texte reçu (supprime caractères de contrôle et `<>`, coupe à `max`).
**`finiteArr(a, n, lim)`** — vérifie un tableau de `n` nombres finis et bornés.

**`snapshot()`** — construit l'état complet pour les moniteurs (joueurs avec latence, FPS, pose, objets sélectionnés ; compteurs).

**`handleClientMessage(conn, msg)`** — Cœur du serveur : un `switch` sur `msg.t` (voir §9).
- `hello` : crée le joueur, envoie `welcome`, diffuse `join`.
- `pose` : valide puis met `user.pose` et `poseDirty = true` (la diffusion se fait par minuterie, pas ici).
- `select` / `deselect` : appelle `World`, diffuse `sel` ou renvoie `deny`, journalise.
- `log` : seau à jetons (30 max, +10/s) puis `slog` ; compte les erreurs par joueur.
- `ping`, `stats`, `mode`, `rename`.
Avant `hello`, tout autre message est ignoré (`if (!user) return`).

**`handleClose(conn)`** — Quand ? fermeture de socket. Libère les objets, diffuse `sel` pour chacun et `leave`, journalise.

**`serveFile(res, file)` / `requestHandler(req, res)`** — Serveur de fichiers : décode l'URL, bloque les chemins
sortant du dossier (`..`), refuse le monitoring hors machine locale, répond à `/api/state`, mappe `/vendor/three/*`
vers `node_modules/three/*`, sert le fichier avec son type MIME (`cache-control: no-cache` pour voir vos modifications immédiatement).

**`httpServer`** — Depuis `localhost` : sert directement ; depuis le réseau : redirection 302 vers HTTPS.

**`onUpgrade(req, socket, head)`** — Appelée quand un client demande de passer de HTTP à WebSocket.
Vérifie le chemin `/ws`, le rôle (`monitor` réservé au local), puis crée la connexion et installe les
gestionnaires `message`, `close`, `error`, `pong`. Pour un moniteur : envoie l'historique et l'état tout de suite.

**Minuteries** — `setInterval` : diffusion des poses (1000/15 ms), compteurs msg/s (1 s), état moniteurs (500 ms),
`ws.ping()` toutes les 15 s avec `terminate()` des connexions qui n'ont pas répondu (casque éteint sans fermer proprement).

### 10.4 `public/js/logger.js`

**`log(level, cat, msg, opts)`** — Ajoute une entrée au tableau local `entries` (120 max), **regroupe** les doublons
rapprochés (compteur `×n`), prévient les abonnés, et — sauf `send:false` — l'envoie au serveur via le « sink » branché par `net.js`.
`send:false` sert aux entrées qui viennent du serveur (pour ne pas les renvoyer en boucle).
**`onLog(fn)`** abonne une fonction ; **`getVersion()`** donne un compteur qui change à chaque modification
(le HUD sait ainsi quand redessiner) ; **`setSink(fn)`** branche l'envoi.
**`installErrorHooks()`** — capte `window.onerror`, `unhandledrejection` et enveloppe `console.error` / `console.warn`
(avec un garde-fou anti-récursion). Une promesse rejetée **sans motif** est signalée en avertissement et ignorée.

### 10.5 `public/js/net.js` — classe `Net`

- `connect(hello)` : ouvre le WebSocket (`wss://` si la page est en HTTPS), envoie `hello` à l'ouverture, vide la file de logs en attente, démarre le ping.
- `on(type, fn)` : déclare « quand un message de type X arrive, appelle fn » (chaînable : `net.on(...).on(...)`).
- `send(obj)` : sérialise en JSON si la connexion est ouverte.
- `scheduleRetry()` : reconnexion avec attente croissante, plafonnée à 5 s.
- `startPing()` / `stopPing()` : un `ping` toutes les 2 s ; à la réponse, calcule le RTT (aller-retour) et le renvoie dans `stats`.
- File de logs hors-ligne : jusqu'à 40 messages gardés pendant une coupure, envoyés à la reconnexion.

### 10.6 `public/js/scene.js`

**`FLOOR_HALF`** (18 m) — rayon de la zone navigable. **`geometryFor(shape, s)`** — fabrique la forme 3D demandée.
**`buildEnvironment(scene)`** — lumières, sol, grille, anneau de limite ; renvoie le groupe (masqué en réalité augmentée).

**`class SceneObjects`**
- `load(defs)` : (re)crée les maillages. Chaque objet = un `Mesh` + un **halo** (copie légèrement agrandie, rendue à l'envers, `visible=false`).
- `setSelected(id, userId)` : mémorise le propriétaire et appelle `refresh`.
- `setHover(ids, color)` : teinte légère des objets visés par *moi*.
- `refresh(id)` : applique l'apparence : sélectionné → halo + émission dans la couleur du **propriétaire** (`colorOf`) ; survol → teinte faible ; sinon neutre.
- `refreshAll()` : après un changement d'identité.
- `update(t)` : rotation lente, léger flottement, pulsation du halo.
- `colorOf(userId)` : fonction injectée par `Controls.setIdentity` (« quelle couleur pour ce joueur ? »).

### 10.7 `public/js/avatars.js`

**`labelSprite(name, color)`** — dessine le nom sur un `canvas` 2D et l'utilise comme texture d'un sprite (toujours face à la caméra).
**`class Avatar`** : `ensureHand(i)` (crée à la demande corps + rayon + point d'impact), `setPose(pose)` (enregistre la **cible**),
`update(k)` (rapproche progressivement de la cible : `lerp` pour la position, `slerp` pour l'orientation), `dispose(scene)` (libère la mémoire GPU).
**`class RemoteUsers`** : `add`, `update` (reconstruit l'étiquette si le nom change), `remove`, `clear`, `poses(map)`
(distribue aux avatars), `tick(dt)` (facteur `k = 1 - exp(-16·dt)`, lissage indépendant du nombre d'images/s), `count`.

### 10.8 `public/js/controls.js` — classe `Controls`

Constantes : `EYE` 1,6 m ; `SNAP` 30° ; `MOVE_SPEED` 2,4 m/s ; `DEADZONE` 0,16 ; arc : 32 points, vitesse initiale 8 m/s, portée max 16 m.

**Construction / identité**
- `constructor` : matériaux partagés (tous teintés par `setIdentity`), éléments de téléportation, 2 contrôleurs, écouteurs clavier/souris.
- `setIdentity(id, color)` : applique la couleur du joueur à tous les matériaux et branche `objects.colorOf`.
- `spawn(seed)` : place le joueur sur un cercle de 11 m (angle = `seed × 2,4 rad`), regard vers le centre.
- `buildTeleportVisuals()` : la ligne de l'arc (32 segments) et l'anneau de destination.
- `buildController(i)` : obtient `renderer.xr.getController(i)`, y ajoute corps + rayon + pointe, branche les événements `connected` (mémorise la main gauche/droite, installe le HUD), `disconnected`, `selectstart` (gâchette), `squeezestart/end` (grip).
- `buildDesktop()` : clavier (`keydown/keyup`, touche `L`), souris/tactile (`pointerdown/move/up` : un déplacement de plus de 6 px = « regarder », sinon « clic »).

**Actions**
- `toggleObject(id)` : envoie `deselect` si l'objet est à moi, sinon `select`.
- `teleportTo(x, z, via)` : déplace le rig pour que la **tête** arrive en (x,z) ; borne à la zone ; journalise.
- `clampToFloor()` : ramène la tête dans le cercle de 18 m.
- `snapTurn(angle)` : tourne le rig **autour de la tête** (et non autour du rig, sinon le joueur serait déplacé latéralement).
- `pulse(st, force, ms)` : vibration de la manette ; l'éventuelle promesse rejetée (Pico) est ignorée.
- `denied()` / `confirmed()` : vibrations de refus / de confirmation.
- `onTrigger(st)` : gâchette → sélectionne l'objet survolé (`st.hover`) si on n'est pas en train de viser une téléportation.
- `desktopClick()` : clic → objet visé, sinon téléportation au sol.

**Chaque image**
- `update(dt)` : choisit `updateXR` ou `updateDesktop`, puis applique le survol.
- `updateXR(dt)` : lit les joysticks (axes 2 et 3), gère rotation par crans (armement/désarmement pour éviter la répétition), visée de téléportation avec hystérésis, boutons X/Y, déplacement fluide relatif au regard, puis pour chaque manette : arc ou rayon + survol.
- `computeArc(st)` : trajectoire parabolique (gravité 9,8) depuis la manette ; résout `y(t)=0` pour trouver le point d'atterrissage ; valide s'il est dans la zone et à moins de 16 m.
- `updateDesktop(dt)` : clavier, caméra (lacet sur le rig, tangage sur la caméra), puis `pickDesktop`.
- `pickDesktop(ndc)` : lancer de rayon depuis le curseur ; un objet plus proche que le sol l'emporte ; calcule aussi le point visé pour le rayon montré aux autres.
- `getHands()` : mains/rayons à envoyer au serveur (XR : poses des manettes ; écran : une « main » fictive sous la caméra visant le point pointé).
- `resetDesktopCamera()` : remet la caméra d'écran propre après une session XR.

### 10.9 `public/js/hud.js` — classe `XRHud`
`draw()` dessine panneau (en-tête de la couleur du joueur, statut en ligne/hors ligne, latence, FPS, derniers messages avec retours à la ligne et couleur selon niveau/catégorie) ;
`update(now)` ne redessine que si le journal ou le statut a changé et au plus toutes les 200 ms ;
`toggle()` affiche/masque ; `toast(level, text)` affiche un bandeau 4,5 s devant la tête ; `setStatus(s)` met à jour le statut.

### 10.10 `public/js/main.js`
Crée et relie tout. Parties notables : **`renderDomLog`** (journal HTML pour le mode écran), **`net.on(...)`** (un gestionnaire par type de message, voir §9),
**`probeXR`** (la VR/AR est-elle disponible ?), **`startXR(kind)`** (demande la session), les écouteurs `sessionstart`/`sessionend` (fond transparent en AR,
décor masqué, annonce du mode au serveur), et la **boucle** (calcul des FPS, `controls.update`, envoi de pose à 15 Hz, statut HUD, rendu).
`window.__xr` expose les objets principaux pour déboguer depuis la console du navigateur.

### 10.11 `public/js/monitor.js`
`connect()` (WebSocket `role=monitor`, reconnexion), `addLog(e)` (alimente le tableau et les filtres), `renderState()` (en-tête, clients, objets),
`drawMap()` (plan de dessus en canvas 2D : objets, anneaux de sélection, flèches de direction, rayons), `fwd(q)` (direction horizontale
déduite d'un quaternion), `renderLogs()` (filtrage et affichage, défilement automatique sauf si l'utilisateur a remonté), export JSON.

---

## 11. Comprendre les journaux et déboguer

| Où | Comment |
|---|---|
| Console du serveur | Chaque `slog` s'affiche : `heure [niveau] [catégorie] <joueur> message`. |
| Monitoring | `http://localhost:8080/monitor` : filtrez par niveau (`error`) ou joueur. |
| Dans le casque | Touche X/Y (manette gauche). Les erreurs apparaissent aussi en bandeau rouge. |
| Console du navigateur (PC) | F12. Tapez `__xr.me`, `__xr.objects.items`, `__xr.users.count`… pour inspecter l'état. |

Niveaux : `debug` (gris), `info` (bleu), `warn` (jaune), `error` (rouge). Catégories : `net`, `interaction`, `locomotion`, `xr`, `js`, `console`, `server`.

Pistes classiques : pas de bouton VR → vérifier `https://` ; « Connexion perdue » → pare-feu/wifi ; rien ne change après modification du code → rechargez la page
(le serveur ne met pas en cache) ; modification de `server/` → **redémarrez** le serveur (ou lancez `npm run dev` qui le relance automatiquement).

## 12. Limites connues
- Stockage : le monde est sauvegardé dans `data/world.json` (ajout de l'administration) ; les sélections, elles, ne survivent pas à un redémarrage.
- Pas d'authentification des joueurs ni du monitoring distant ; l'administration distante exige un jeton (`ALLOW_REMOTE_ADMIN` + `ADMIN_TOKEN`).
- JSON/TCP : adapté à quelques joueurs sur wifi local ; pas de compensation de latence.
- Un seul processus serveur, une seule « salle ».
- Pas de voix ; un joueur ne déplace pas un objet à la main (l'administration et, depuis le lot M3, les machines d'un domaine le peuvent ; voir aussi `docs/02-exercices.md`).
