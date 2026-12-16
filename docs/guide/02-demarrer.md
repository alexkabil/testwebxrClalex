# 2 — Démarrer

[← Guide](../00-guide-utilisateur.md) · précédent : [1 — Vue d’ensemble](01-vue-d-ensemble.md) · suivant : [3 — Jouer](03-jouer.md)

**Public** : tout le monde. Ce chapitre installe l’application, lance le serveur et connecte un ordinateur, un smartphone et un casque.

> **Ce qui est vérifié dans ce chapitre.** L’installation, le lancement, les adresses, l’accès depuis l’adresse réseau de la machine (redirection vers HTTPS, avertissement de certificat, administration refusée) et la détection d’un smartphone **émulé** par le navigateur de bureau. Ce qui concerne un **vrai casque**, un **vrai téléphone**, une **autre machine du réseau** et le **pare-feu Windows** n’a **pas** pu être essayé : c’est signalé « non vérifié » là où il apparaît.

## 1. Installer

Il faut **Node.js 18 ou plus** (le projet a été développé et testé avec Node 26 sous Windows 10). Dans un terminal PowerShell, dans le dossier du projet :

```powershell
npm install
```

```text
up to date, audited 26 packages in 596ms

found 0 vulnerabilities
```

Trois dépendances seulement : `three` (rendu 3D), `ws` (WebSocket), `selfsigned` (certificat). Rien d’autre n’est téléchargé au démarrage.

## 2. Lancer le serveur

```powershell
npm start
```

Le serveur affiche les adresses à ouvrir (ici avec des adresses d’exemple ; les vôtres sont celles de votre machine) :

```text
Serveur XR multi-utilisateurs  (certificat réutilisé)

  Casques / clients (même wifi) :
    https://192.168.1.50:8443   (Wi-Fi)

  Monitoring (machine serveur) : http://localhost:8080/monitor
  Administration de la scène   : http://localhost:8080/admin   (données : D:\…\xr-multi\data)
  Client local de test         : http://localhost:8080/

[info] [server] Démarré — HTTPS :8443, HTTP :8080, 24 objets
```

Sur une machine qui a plusieurs interfaces réseau (Wi-Fi, VPN comme Tailscale, commutateur virtuel Hyper-V), **plusieurs adresses** sont listées avec le nom de l’interface : prenez celle du **réseau que partagent vos appareils** (le Wi-Fi, en général). Pour arrêter le serveur : `Ctrl+C` dans le terminal.

Les adresses utiles :

| Adresse | Pour qui | Quand |
|---|---|---|
| `http://localhost:8080/` | joueur | sur la machine du serveur (test rapide, sans certificat) |
| `https://<adresse du PC>:8443` | joueurs | depuis un autre appareil du réseau local |
| `http://localhost:8080/admin` | administrateur | machine du serveur uniquement |
| `http://localhost:8080/monitor` | moniteur | machine du serveur uniquement |
| `http://localhost:8080/admin?level=meta` | MetaAdmin | machine du serveur uniquement |

**Données jetables pour essayer.** Pour ne pas toucher à votre monde habituel, lancez le serveur sur un dossier de données temporaire (les variables d’environnement se règlent avec `$env:NOM = "valeur"` avant `npm start`) :

```powershell
$env:DATA_DIR = "$env:TEMP\xr-essai"; npm start
```

> En PowerShell une variable posée reste en place **jusqu’à la fermeture du terminal** : `Remove-Item Env:DATA_DIR` la retire. Toutes les commandes du guide sont écrites pour PowerShell.

## 3. Se connecter depuis un ordinateur

1. Sur la machine du serveur : ouvrez `http://localhost:8080/`. Depuis un autre ordinateur du réseau : `https://192.168.1.50:8443` (votre adresse).
2. Saisissez un **pseudo** (facultatif, il est modifiable ensuite), choisissez une **couleur** si vous voulez, puis cliquez sur **Continuer sur écran (clavier / souris)**.
3. Vous êtes dans le monde. Commandes : section 7 ci-dessous.

## 4. Se connecter depuis un smartphone

1. Le téléphone doit être sur **le même réseau Wi-Fi** que le serveur (pas un réseau « invités » qui isole les appareils).
2. Ouvrez `https://<adresse du PC>:8443` dans le navigateur du téléphone, acceptez l’avertissement de certificat (section 5), puis **Continuer sur écran**.
3. Le client détecte un smartphone d’après le navigateur : **vérifié en émulation mobile** du navigateur de bureau (le serveur a enregistré `{"kind":"smartphone","mode":"desktop","caps":["pointer:touch","locomotion:touch-joystick",…],"declared":true}`) :

   À l’écran (émulation mobile 375 × 812) : le monde 3D, la pastille du joueur, le bouton Menu et le journal, comme sur ordinateur ; aucun panneau de tâche, car aucune procédure n’est démarrée pour ce joueur.

> **Non vérifié** sur un vrai téléphone : tactile réel (glisser pour regarder, toucher pour sélectionner), performances, comportement du navigateur d’un téléphone réel. Le texte d’aide en bas de l’écran s’adapte à l’appareil déclaré (« Toucher : sélectionner / se téléporter · glisser le doigt : regarder » sur smartphone et tablette ; vu en émulation mobile, après correction) ; le tableau « Commandes » de l’écran d’accueil masque alors les lignes clavier et affiche la ligne tactile. Ce n’est qu’un texte : aucun droit ni comportement ne change.

## 5. Pourquoi HTTPS, et l’avertissement de certificat

**WebXR (la réalité virtuelle dans le navigateur) est refusé sur une page non sécurisée.** Pour un autre appareil que la machine du serveur, la page doit donc être servie en **HTTPS**. Le serveur fabrique un **certificat auto-signé** (pas émis par une autorité reconnue) qui contient les adresses IP de la machine. Conséquence : le navigateur affiche un **avertissement** à la première visite (« connexion non privée », « certificat non fiable »). Il faut l’accepter : « Avancé » puis « Continuer vers … ».

Ce que l’on a vérifié, depuis l’adresse réseau de la machine (qui n’est pas la boucle locale, donc traitée comme un client distant) :

| Requête | Résultat |
|---|---|
| `http://<adresse>:8080/` | redirigé (`302`) vers `https://<adresse>:8443/` |
| `https://<adresse>:8443/` | `200` (la page du jeu) |
| `https://<adresse>:8443/monitor`, `/admin` | `403` : réservés à la machine serveur |
| `curl` sans `-k` sur `https://<adresse>:8443/` | échec : certificat non fiable (attendu) |

Le certificat est **régénéré automatiquement** quand la liste des adresses IP de la machine change (par exemple en changeant de réseau) : le navigateur redemandera de l’accepter. Les fichiers sont dans `certs/` (ignoré par git).

## 6. Se connecter avec un casque (Quest, Pico)

> **Non vérifié.** Aucun casque n’a été utilisé pour écrire ce guide. Les étapes ci-dessous viennent de la documentation du projet et des conventions de ces navigateurs.

1. **Trouver l’adresse du PC** : celle que le serveur affiche sous « Casques / clients », ou, dans un terminal PowerShell : `ipconfig` (cherchez « Adresse IPv4 » de votre carte Wi-Fi).
2. **Pare-feu Windows** : autorisez les ports du serveur sur les réseaux privés, **une fois**, dans un PowerShell lancé **en administrateur** (cette commande n’a pas pu être exécutée pour écrire le guide : elle demande les droits administrateur) :

   ```powershell
   New-NetFirewallRule -DisplayName "XR Multi" -Direction Inbound -Protocol TCP -LocalPort 8443,8080 -Action Allow -Profile Private
   ```

3. Dans le casque, ouvrez le navigateur (Meta Browser sur Quest, Pico Browser sur Pico) à l’adresse `https://<adresse du PC>:8443`. Acceptez l’avertissement de certificat.
4. Saisissez un pseudo, puis **Entrer en VR** (ou **Entrer en AR** sur Quest 3 pour le passthrough). Sans casque, la page propose **Continuer sur écran**. Dans la page d’accueil, la ligne « WebXR : VR oui / non, AR oui / non » dit ce que le navigateur sait faire.
5. **Alternative sans avertissement sur Quest** (documentée, non essayée) : brancher le casque en USB au PC et lancer `adb reverse tcp:8080 tcp:8080`, puis ouvrir `http://localhost:8080` dans le casque (`localhost` est un contexte sécurisé).

Si le casque n’atteint pas le serveur, voir le [chapitre 9](09-depannage.md).

## 7. Commandes

| | Casque (manettes) | Ordinateur |
|---|---|---|
| Sélectionner / désélectionner | **gâchette** sur l’objet visé | **clic** sur l’objet |
| Marcher | **stick gauche** (relatif au regard) | **Z Q S D** / **W A S D** / flèches (Maj = vite) |
| Tourner | **stick droit** ←/→ (crans de 30°) | **glisser** (souris ou tactile) ou **E** / **R** |
| Se téléporter | **stick droit vers l’avant** ou **grip**, puis relâcher | **clic au sol** (un anneau de visée apparaît) |
| Journal | **X** / **Y** (panneau sur la manette gauche) | **L** |
| Menu de réglages | **B** (manette droite ; s’affiche sur la gauche) | bouton **Menu** |
| Retour au point de départ | bouton « Départ » du menu | touche **H** |

| | Smartphone (écran tactile) |
|---|---|
| Regarder | **glisser** |
| Sélectionner / se téléporter | **toucher** l’objet ou le sol |

Les tableaux sont ceux de la documentation du projet ; seule la ligne « clic », « glisser » et « Menu » a été vue à l’écran (ordinateur et émulation mobile). Les commandes de manettes sont **non vérifiées** ici.

## Vérifier que tout fonctionne

- Le serveur affiche « Démarré — HTTPS :8443, HTTP :8080, 24 objets ».
- `http://localhost:8080/` affiche l’écran d’accueil « XR Multi » avec « connecté » en vert.
- `http://localhost:8080/monitor` montre « Clients 1 » dès qu’une page de jeu est ouverte.
- Avec un domaine (`$env:DOMAIN = "…"`, [chapitre 5](05-environnements-domaines.md)), le serveur ajoute des lignes « Domaine « … » chargé », « Droits », « Comportements », « Procédures » (le mot **imposée** y signale une procédure que le serveur fait respecter), « Agents » ; un domaine invalide l’empêche de démarrer, avec la cause ([dépannage](09-depannage.md)).
- Une documentation lisible dans le navigateur : `npm run docs`, puis ouvrir `docs-html/index.html`.

Ensuite : [3 — Jouer](03-jouer.md).
