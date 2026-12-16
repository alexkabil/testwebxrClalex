# 9 — Dépannage

[← Guide](../00-guide-utilisateur.md) · précédent : [8 — Référence rapide](08-reference-rapide.md) · suivant : [10 — Limites connues et suite](10-limites-et-suite.md)

Chaque entrée dit son **statut** : **reproduit** (le problème a été provoqué pour écrire ce guide, avec la sortie réelle), **rencontré** (vu pendant le développement du projet, documenté dans le dépôt, pas rejoué ici) ou **documenté** (décrit par le code ou la documentation, non rejoué).

## Connexion et certificat

### Pas de bouton « Entrer en VR », ou « contexte non sécurisé »
**Statut : rencontré.** **Cause** : WebXR est refusé sur une page non sécurisée. **Remède** : ouvrez l’adresse en **`https://`** (port 8443), pas `http://` (port 8080) ; depuis une autre machine, `http://<adresse>:8080` redirige tout seul vers HTTPS (**reproduit**, `302` ; voir le [chapitre 2](02-demarrer.md)).

### Le navigateur affiche « connexion non privée » / certificat non fiable
**Statut : reproduit** (`curl` sans `-k` échoue). **Cause** : le certificat est **auto-signé**. **Remède** : acceptez l’avertissement (« Avancé » → « Continuer »), une fois par appareil et par adresse. Le certificat est régénéré si les adresses IP de la machine changent : l’avertissement revient alors.

### Le client se reconnecte en boucle
**Statut : rencontré** (README du projet). **Cause** : le certificat n’a pas été accepté pour **ce port** (la page sur 8443 et la WebSocket sont acceptées séparément selon le navigateur). **Remède** : rechargez la page et acceptez le certificat.

### Le casque (ou le téléphone) n’atteint pas le serveur
**Statut : rencontré** (non reproduit ici : aucun casque). **Causes possibles et remèdes** : (1) pas le **même réseau Wi-Fi** (un réseau « invités » isole les appareils) ; (2) **pare-feu Windows** : ouvrez les ports 8443 et 8080 sur les réseaux privés ([chapitre 2](02-demarrer.md)) ; (3) **mauvaise adresse IP** : une machine a souvent plusieurs interfaces (Wi-Fi, VPN comme Tailscale, commutateur Hyper-V) et le serveur les liste toutes ; prenez celle du réseau commun ; (4) sur Quest, l’alternative `adb reverse tcp:8080 tcp:8080` puis `http://localhost:8080` évite l’avertissement (non essayée).

## Démarrage du serveur

### Port occupé : « Impossible de démarrer : le port … est déjà utilisé »
**Statut : corrigé** (lot « correctifs » ; avant, le second serveur écrivait `uncaughtException … EADDRINUSE` puis restait vivant sans écouter). Un second `npm start` sur des ports pris **s’arrête tout de suite avec le code 1** et dit quel port est occupé et quoi faire :

```text
Impossible de démarrer : le port HTTP 8080 est déjà utilisé (adresse 0.0.0.0).
  Un autre serveur XR multi est probablement déjà lancé : fermez-le, ou choisissez d’autres ports (variable HTTP_PORT, par exemple HTTP_PORT=8081).
```

(Rejoué sur deux serveurs : code de sortie 1 dans les deux cas. HTTP et HTTPS ont chacun leur message — si seul 8443 est pris, le message nomme `HTTPS 8443` et `HTTPS_PORT` ; un port interdit — `EACCES` — a le sien.) **Cause** : un autre serveur (souvent le même programme lancé deux fois) occupe déjà 8080 ou 8443. **Remède** : trouvez le processus qui écoute et arrêtez-le, ou changez les ports (`HTTP_PORT`, `HTTPS_PORT`).

```powershell
Get-NetTCPConnection -LocalPort 8080,8443 -State Listen | Select-Object LocalPort, OwningProcess
```

```powershell
Stop-Process -Id 12345
```

(remplacez `12345` par le `OwningProcess` affiché) ou `$env:HTTP_PORT = "8081"; $env:HTTPS_PORT = "8444"; npm start`. Pensez aussi à fermer (`Ctrl+C`) le second serveur resté ouvert. Ce comportement (le processus reste vivant) est noté dans [`todo/TODO.md`](../../todo/TODO.md).

### « Erreur de modèle » : le serveur ne démarre pas (`DomainError`)
**Statut : reproduit.** Un domaine invalide, ou introuvable, empêche le démarrage **avant d’écouter**, avec le chemin JSON et la cause (code de sortie 1) :

```text
Erreur de modèle :
  …\casse.xrm.json — classes[0].properties[1].range : min supérieur à max

Serveur non démarré : corrigez le modèle (option DOMAIN=…\casse.xrm.json).
```

```text
Erreur de modèle :
  D:\…\xr-multi\domains\nexiste-pas.xrm.json — modèle (M1) introuvable
```

**Remède** : corrigez le fichier à l’endroit indiqué (`npm run derive -- --verify <modèle> <scène>` donne la même liste d’erreurs, sans démarrer le serveur), ou démarrez sans `DOMAIN`. Le chemin de `DOMAIN` est relatif à votre **dossier courant**, puis à la racine du projet.

### Le monde de départ n’est pas celui du domaine
**Statut : reproduit** (`DOMAIN_RESET=1` rejoué, ligne « le monde repart de l’état initial du domaine ; l’ancien world.json est sauvegardé dans backups/… »). **Cause** : un `data/world.json` existe et est relu. **Remède** : `$env:DOMAIN_RESET = "1"` au démarrage (l’ancien est sauvegardé dans `data/backups/`), ou changez de domaine depuis l’administration.

## Administration et domaines

### Les boutons « Domaines… » et « Banc d’essai… » sont grisés
**Statut : corrigé** (lot « correctifs » ; avant, ces fenêtres s’ouvraient trop tôt et affichaient « (bibliothèque vide) » et « l’administration est ouverte au niveau Admin »). **Cause** : la page n’est pas encore (ou plus) connectée au serveur (badge « déconnecté — nouvelle tentative… »). Les deux boutons ne s’activent qu’une fois la connexion établie **et** le niveau d’accès reçu (« MetaAdmin » avec `?level=meta`) ; après une coupure du serveur, ils se grisent puis se réactivent tout seuls, et une fenêtre restée ouverte redemande ses données. **Remède** : attendre le badge vert « connecté ».

### « Charger pour de bon » et « Jouer en tant que » sont grisés
**Statut : reproduit.** **Cause** : le rapport est en échec, ou le domaine du rapport n’est pas le domaine en service. **Remède** : corrigez et relancez le banc ; chargez le domaine avant de jouer « en tant que » ([chapitre 7d](07d-tester-un-domaine.md)).

### Le changement de domaine est refusé
**Statut : documenté** ([docs/14](../14-rechargement-et-bibliotheque-de-domaines.md)). **Cause** : un enregistrement est en cours, ou le domaine est invalide. **Remède** : arrêtez l’enregistrement, ou cochez « même pendant un enregistrement » ; sinon lisez l’erreur affichée (chemin JSON et cause).

### Un domaine importé d’un XMI donne un monde vide
**Statut : reproduit.** L’import XMI ne convertit pas les instances : la scène a 0 objet ; le banc signale « le monde construit ne contient aucun objet ». **Remède** : ajoutez des instances (`instances[]`) ou un générateur (`generate[]`) à la scène, ou l’option `--demo-scene` de `npm run xmi`.

### Une valeur de propriété est refusée (`invalid`, `forbidden`)
**Statut : documenté.** `invalid` : la valeur sort du type, de l’intervalle ou de l’énuméré de la classe ; `forbidden` : le rôle n’a pas le droit (`writableBy`, ou `allowedActions`) ; `not-owner` : on ne règle que l’objet qu’on **tient**. Les causes sont au journal du serveur (monitoring). Quand le refus porte une **`cause`** (appareil, capacité, contrainte, procédure), voir la section suivante.

## Refus : lire la `cause`

Un refus du serveur (`deny`) dit **pourquoi** par le champ `cause` ; le journal du joueur, celui du monitoring et l’enregistrement portent le même texte ([chapitre 3](03-jouer.md), [chapitre 8](08-reference-rapide.md) § 5). Les quatre causes liées au domaine :

### « Rôle … non tenu depuis cet appareil » (`cause: "device"`)
**Statut : reproduit** ([chapitre 6](06-roles-droits-appareils.md) § 6). **Cause** : le rôle qui permet l’action est réservé à d’autres appareils (`Role.deviceKinds`) ; l’appareil **déclaré** est un smartphone, une tablette, « autre », ou **non déclaré** (client ancien). **Remède** : jouer depuis un appareil prévu, ou, côté auteur, ajouter la classe d’appareil à `deviceKinds`. Un appareil **forcé** par une session de test se juge de la même façon.

### « … exige la capacité text-input, que cet appareil n’a pas » (`cause: "capability"`)
**Statut : reproduit** ([chapitre 6](06-roles-droits-appareils.md) § 7). **Cause** : la propriété déclare `editableOn` et l’appareil ne déclare pas la capacité (un casque en VR n’a pas de clavier). **Remède** : un appareil qui la déclare, ou, côté auteur, retirer `editableOn` de la propriété.

### « contrainte imposée … vaudrait false » (`cause: "constraint"`)
**Statut : reproduit** ([chapitre 5](05-environnements-domaines.md), « Imposer une contrainte »). **Cause** : le changement rendrait fausse une contrainte d’une classe qui déclare `enforceConstraints: true` ; **rien** n’est appliqué (sélection, réglage, transition de machine, ajout, génération, administration `a:set`). **Remède** : une autre valeur ou un autre geste ; côté auteur, corriger la contrainte ou la machine.

### « procédure imposée … étape attendue : … » (`cause: "procedure"`)
**Statut : reproduit** ([chapitre 5](05-environnements-domaines.md), « Imposer une procédure », et [7f](07f-de-la-description-a-l-analyse.md)). **Cause** : le participant a une exécution en cours d’une procédure à `enforceSteps: true` et fait une sélection, une désélection ou un réglage qu’aucune étape active n’attend ; ou l’appareil ne convient pas à l’étape. **Remède** : faire l’étape attendue (la carte « Tâche en cours » la montre, le refus la nomme). Si personne ne peut avancer (blocage par conjonction avec une **contrainte imposée**, étape sans titulaire), seuls le **délai** (`timeLimitSec`), l’**arrêt** de la procédure (monitoring, **■ Arrêter**) ou l’administration (qui n’est jamais refusée) débloquent : donnez toujours un délai à une procédure imposée. Un participant arrivé **après** le démarrage n’a pas d’exécution : rien ne lui est refusé.

### Une machine n’a pas déplacé, fait apparaître ou retiré un objet (actions 3D)
**Statut : documenté** ([chapitre 5](05-environnements-domaines.md), « Faire bouger la scène »). **Cause** : une action 3D qui échoue (position hors du monde, cible qui n’est pas un objet, clip demandé à une simple forme, monde plein à 200 objets, plus de 8 apparitions ou retraits dans un événement) annule **tout** l’événement : rien n’a bougé, y compris la sélection qui l’a provoqué. **Remède** : lire le journal du serveur (monitoring), corriger l’argument ou la machine ; le banc d’essai joue ces actions et signale `spawn-never-removed`.

### Le serveur ne démarre pas : « l’état initial viole une contrainte imposée »
**Statut : reproduit** (rejoué sur `labo-contraintes`, scène ou `world.json` à 27 °C). Le serveur s’arrête **avant d’écouter** (code 1), avec le chemin de l’objet et la contrainte :

```text
Erreur de modèle :
  world.json — objects[obj-1] : contrainte imposée Lentille.constraints[0] « self.regle implies self.temperature <= 25 » vaudrait false pour Lentille B (obj-1)

Serveur non démarré : la scène sauvegardée (…\data\world.json) viole une contrainte imposée du domaine : repartez de l’état initial avec DOMAIN_RESET=1 (l’ancien world.json est d’abord sauvegardé dans backups/), ou corrigez la contrainte.
```

**Cause** : la scène du domaine (`instances[n]`, « l’état initial viole… »), un objet généré, ou le `data/world.json` relu viole une contrainte imposée. **Remède** : corrigez la scène ou la contrainte ; pour un `world.json` ancien, relancez avec `$env:DOMAIN_RESET = "1"` (le monde est sauvegardé d’abord : le serveur démarre alors sur l’état initial du domaine, rejoué) ou changez de domaine depuis l’administration.

## Génération assistée

### `npm run llm-check` répond « ✗ NON VALIDE »
**Statut : reproduit** ([chapitre 5](05-environnements-domaines.md) § 7 et [7f](07f-de-la-description-a-l-analyse.md) : trois réponses, deux invalides). **Cause** : la réponse collée a une faute (étape inconnue, rôle réservé aux humains, valeur hors bornes, clé inconnue…) ou n’est pas une réponse de domaine. **Remède** : recollez dans la conversation le **retour d’erreurs** (`--retour retour.txt`, ou l’encadré affiché), puis vérifiez la réponse corrigée ; une réponse **hostile** (prototype, code, action non enregistrée, trop profonde) est refusée sans écrire de fichier. Rien n’est jamais chargé sans vous.

### Après `npm run docs`, un lien ou une ancre est signalé cassé
**Statut : documenté** ([docs/README](../README.md)). **Cause** : un titre renommé ou un fichier déplacé. **Remède** : corrigez le lien dans le `.md` (jamais dans `docs-html/`, qui est généré) ; `npm run test:guide` détecte les mêmes erreurs pour le guide.

## Import 3D

### Une scène FBX perd son `selectable=0` quand on choisit une classe
**Statut : reproduit** ([chapitre 7e](07e-importer-une-scene-fbx.md)). **Cause** : choisir une classe dans la liste déroulante de la fenêtre remet *Sélect.*, *Rayon* et *Forme* aux valeurs de la classe. **Remède** : écrivez `class=` **dans le nom du nœud** (`Chaise__class=Siege__selectable=0`) : les paramètres explicites passent alors par-dessus la classe.

### Les modèles apparaissent noirs
**Statut : documenté, non reproduit.** Un matériau métallique privé de lumière d’environnement paraît noir : l’application en applique une (intensité 0,3) ; un matériau « sans éclairage » ou un shader personnalisé mal écrit peut aussi donner du noir ([docs/04](../04-administration.md) § 3). **Remède** : changez le type de matériau dans l’onglet **Matériau** de l’inspecteur.

## Enregistrement et analyse

### L’enregistrement est vide
**Statut : reproduit.** Démarré puis arrêté sans aucun joueur connecté : `events: 0`, `users: 0`, `analysis.json` sans joueur, `joueurs.csv` avec la seule ligne d’en-tête. **Cause** : personne n’était connecté, ou les joueurs sont arrivés après l’arrêt. **Remède** : démarrez l’enregistrement quand les participants sont là (les joueurs **déjà connectés** sont inclus ; ceux qui arrivent ensuite aussi).

### Un participant n’a pas de « Tâche en cours »
**Statut : reproduit** (client arrivé après le clic sur **▶ Démarrer** : aucun panneau). **Cause** : une exécution est créée pour chaque participant **connecté au moment du démarrage**. **Remède** : démarrez la procédure quand tout le monde est là, ou mettez `"autoStart": true` à la procédure du domaine ; la liste `skipped` de la réponse `POST /api/proc/start` indique les participants écartés.

### L’exécution d’un participant finit « abandonnée » alors qu’il a tout fait
**Statut : corrigé** ([7b](07b-humains-et-agents.md) ; lot « correctifs »). Avant, si l’objet pris était déjà « trouvé » (par un agent ou un autre participant), régler « Trouvé = Oui » ne changeait rien et l’étape `Evaluer` n’était jamais accomplie. Maintenant ce réglage identique accomplit l’étape active (marqué `unchanged: true` dans l’enregistrement, sans événement `param`). Si une exécution finit encore « abandonnée », c’est que l’acteur a quitté (ou perdu l’objet : prise de contrôle par un autre joueur) avant la fin : lisez `pending` dans `procedure.end`.

### Accents illisibles (`Ã©`) dans un fichier ou dans PowerShell
**Statut : reproduit.** `Get-Content` lit en codage « ANSI » par défaut et affiche `connectÃ©` pour un fichier UTF-8. **Remède** : `Get-Content fichier -Encoding UTF8`. Les CSV de l’application commencent par un BOM UTF-8 : Excel les ouvre correctement.

### Un joueur reconnecté apparaît deux fois
**Statut : documenté** ([docs/05](../05-enregistrement-et-analyse.md) § 6). Un joueur qui se reconnecte reçoit un nouvel identifiant : l’analyse le compte comme deux joueurs de même pseudo.

## Jeu

### Pas de son
**Statut : documenté, non reproduit.** Les navigateurs n’autorisent l’audio qu’**après un geste de l’utilisateur** : le son est activé au premier clic ou toucher dans la page. Vérifiez aussi la case « Retours sonores » du menu.

### Le décor empêche de viser un objet
**Statut : documenté.** Le rayon de pointage ne traverse rien. Pour un sol ou un décor qui gêne, décochez **Rayon** sur cet objet (inspecteur, onglet Objet).

### L’écran se teinte
**Statut : documenté.** Un joueur vous pointe ; la teinte se désactive dans les réglages (photosensibilité).

Autres limites : [chapitre 10](10-limites-et-suite.md).
