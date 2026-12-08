# XR Multi — espace WebXR partagé (Quest 3, Pico 4 Ultra, PC)

Serveur local + client web : plusieurs utilisateurs se connectent par le navigateur (casque ou écran),
voient les autres en temps réel, sélectionnent / désélectionnent des objets et se déplacent
(téléportation, joysticks, clavier). Chaque utilisateur a une **couleur unique** qui colore son rayon,
son avatar, son survol et le halo des objets qu'il sélectionne.

## Démarrage

```powershell
npm install
npm start
```

Le serveur affiche les URLs à ouvrir, par exemple :

```
Casques / clients (même wifi) :   https://192.168.1.189:8443
Monitoring (machine serveur)  :   http://localhost:8080/monitor
```

1. **Pare-feu Windows** (une fois, PowerShell *administrateur*) :
   ```powershell
   New-NetFirewallRule -DisplayName "XR Multi" -Direction Inbound -Protocol TCP -LocalPort 8443,8080 -Action Allow -Profile Private
   ```
2. **Dans le casque** : ouvrez le navigateur (Meta Browser / Pico Browser) sur `https://<IP du PC>:8443`.
   Le certificat est auto-signé : acceptez l'avertissement (« Avancé » → « Continuer »). HTTPS est
   obligatoire, WebXR est refusé sur une page non sécurisée. Taper `http://<IP>:8080` redirige vers HTTPS.
3. Saisissez un pseudo, puis **Entrer en VR** (ou **Entrer en AR** sur Quest 3 pour le passthrough).
   Sans casque : **Continuer sur écran**.

> Le certificat est régénéré automatiquement si l'IP du PC change (`certs/`).
> Alternative sans avertissement sur Quest : `adb reverse tcp:8080 tcp:8080` puis `http://localhost:8080`
> (localhost est un contexte sécurisé).

## Commandes

| | VR (contrôleurs) | PC |
|---|---|---|
| Sélectionner / désélectionner | **Gâchette** sur l'objet visé | **Clic** sur l'objet |
| Marcher | **Stick gauche** (relatif au regard) | **ZQSD / WASD / flèches** (Maj = vite) |
| Tourner | **Stick droit ←/→** (crans de 30°) | **Glisser** (souris/tactile) ou **E / R** |
| Téléportation | **Stick droit vers l'avant** ou **grip**, puis relâcher | **Clic au sol** (anneau de visée) |
| Journal | **X / Y** (panneau sur le contrôleur gauche) | **L** |

Un objet n'est sélectionnable que par une personne à la fois ; une tentative sur un objet déjà pris
est refusée (vibration + message dans le journal). Les sélections d'un joueur sont libérées à sa déconnexion.

## Monitoring

- **Serveur** : `http://localhost:8080/monitor` — clients (mode VR/AR/bureau, IP, RTT, FPS, messages,
  erreurs, objets sélectionnés), plan de dessus avec positions/rayons colorés, objets, et journal en
  direct filtrable (niveau, catégorie, utilisateur, texte), pause et export JSON.
  Réservé à la machine serveur par défaut ; `ALLOW_REMOTE_MONITOR=1 npm start` l'ouvre au réseau (sans authentification).
- **Dans le casque / sur le client** : panneau de journal (interactions des autres joueurs, connexion,
  téléportations, état XR, erreurs). Les erreurs et avertissements apparaissent aussi en bandeau devant
  les yeux. Les erreurs JS (`error`, promesses rejetées, `console.error/warn`) sont **remontées au serveur**.

## Administration de la scène

`http://localhost:8080/admin` (sur la machine serveur) : interface 2D pour **ajouter, importer, déplacer et supprimer des objets**,
changer leurs **matériaux et shaders**, et leur donner des **animations**. Tout est appliqué en direct chez les joueurs.

- **Plan de dessus** : glisser un objet pour le déplacer (aimantation 0,25 m), molette = zoom, double-clic = ajouter, flèches = ajuster, Suppr, Ctrl+D.
- **Inspecteur** (aperçu 3D en direct) : *Objet* (nom, forme, position, rotation, échelle, catégorie), *Matériau* (standard, physique, Phong, toon,
  sans éclairage, normales, **shaders** : dégradé, fresnel, rayures, plasma, hologramme, **GLSL personnalisé**), *Animation* (rotation, flottement,
  orbite, battement, clips d'un modèle ; catégorie **Statique / Animé**).
- **Import de modèles** : bouton « Importer .glb » ou glisser-déposer un `.glb` sur le plan ; bibliothèque de modèles ; export / import de scène complète (JSON).
- **Sauvegarde automatique** dans `data/` : la scène (et les modèles) survivent au redémarrage ; « Réinitialiser » revient aux 24 objets d'origine.

Réservée à la machine serveur par défaut. Pour l'ouvrir au réseau (non recommandé) : `ALLOW_REMOTE_ADMIN=1 ADMIN_TOKEN=un-secret-long npm start`,
puis `https://<IP>:8443/admin?token=un-secret-long`. Détails, protocole et sécurité : [`docs/04-administration.md`](docs/04-administration.md).

## Tests

```powershell
npm test
```

Lance un serveur éphémère (ports et dossier de données propres) et vérifie l'administration de bout en bout : protocole, assainissement,
shaders, import de `.glb`, export/import, persistance au redémarrage, accès et sécurité, calcul des animations.

## Architecture

```
server/
  index.js   HTTP (8080, local) + HTTPS (8443) + WebSocket /ws, monitoring, journal serveur
  world.js   objets, utilisateurs, palette de couleurs, règles de sélection (autorité serveur)
  cert.js    certificat auto-signé avec les IP locales en SAN
  admin.js   messages d'administration, import de modèles, export/import de scène
  store.js   persistance (data/world.json) et bibliothèque de modèles (data/models/)
public/
  index.html, js/main.js       rendu three.js, sessions WebXR VR/AR, boucle
  js/controls.js               locomotion + interaction (XR et clavier/souris)
  js/avatars.js, scene.js      avatars distants, décor et objets
  js/hud.js, logger.js, net.js panneau XR, journal/erreurs, WebSocket (reconnexion auto)
  monitor.html, js/monitor.js  interface de monitoring
  admin.html, js/admin.js      interface d'administration 2D (plan, inspecteur, aperçu 3D)
  js/shared.js                 schéma des objets + validation (partagé serveur / navigateur)
  js/materials.js, animation.js matériaux & shaders, calcul des animations
```

Protocole JSON (WebSocket `/ws`) : client → `hello`, `pose` (15 Hz), `select`, `deselect`, `log`, `mode`,
`rename`, `ping`/`stats` ; serveur → `welcome`, `join`, `leave`, `user`, `poses`, `sel`, `deny`, `event`, `pong`.
Un client natif (Unity, Godot, OpenXR C++) peut parler le même protocole.

## À propos d'OpenXR

Le navigateur du Quest / Pico, ou Chrome/Edge avec un casque PC (SteamVR, WMR…), exécute WebXR **par-dessus
OpenXR** : cette application utilise donc OpenXR via le navigateur, sans code natif. Une application
OpenXR native (APK) n'est pas incluse.

## Réglages

`HTTPS_PORT` (8443), `HTTP_PORT` (8080), `ALLOW_REMOTE_MONITOR=1`, `DATA_DIR` (données de la scène, défaut `./data`), `ALLOW_REMOTE_ADMIN=1` + `ADMIN_TOKEN`. Objets et palette : `server/world.js`.

## Dépannage

- **Pas de bouton VR / « contexte non sécurisé »** : utilisez l'URL `https://`.
- **Le casque n'atteint pas le serveur** : même réseau wifi (pas de réseau « invités »), règle de pare-feu, bonne IP
  (plusieurs interfaces peuvent être listées, par ex. Tailscale).
- **Le client se reconnecte en boucle** : certificat non accepté pour ce port, rechargez et acceptez-le.
