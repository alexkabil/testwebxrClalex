# Administration de la scène

Ce document décrit l'**interface d'administration 2D** (`/admin`) : comment s'en servir, comment elle est construite, quel protocole elle utilise et
quelles protections elle apporte. Il complète le [guide d'architecture](01-guide-architecture.md).

Sommaire
1. [Utilisation](#1-utilisation)
2. [Le modèle de données d'un objet](#2-le-modèle-de-données-dun-objet)
3. [Matériaux et shaders](#3-matériaux-et-shaders)
4. [Animations et catégories](#4-animations-et-catégories)
5. [Importer des modèles 3D](#5-importer-des-modèles-3d)
6. [Architecture et flux d'une modification](#6-architecture-et-flux-dune-modification)
7. [Protocole](#7-protocole)
8. [Sécurité](#8-sécurité)
9. [Persistance et formats de fichiers](#9-persistance-et-formats-de-fichiers)
10. [Tests](#10-tests) · [Limites et pistes](#11-limites-et-pistes)

---

## 1. Utilisation

Ouvrez **`http://localhost:8080/admin`** sur la machine qui exécute le serveur (la page est refusée depuis le réseau, voir §8).

```
┌ Objets ─────────┬──────────── Plan de dessus ───────────┬─ Aperçu 3D ──────┐
│ recherche       │   zone navigable (cercle de 18 m)     │  (tourne à la    │
│ filtres         │   ● objets  ▲ joueurs                 │   souris)        │
│ + Ajouter       │   glisser = déplacer                  ├─ Objet│Matériau│Anim ┤
│ Importer .glb   │   molette = zoom                      │  champs liés à   │
│ liste           │                                       │  l'objet choisi  │
│ Bibliothèque    │                                       │                  │
└─────────────────┴───────────────────────────────────────┴──────────────────┘
```

| Action | Comment |
|---|---|
| Ajouter une forme | choisir la forme + **« + Ajouter »** (au centre de la vue), ou **double-clic** sur le plan (à cet endroit) |
| Importer un modèle | **« Importer .glb »** ou **glisser-déposer** un `.glb` sur le plan (il apparaît là où vous l'avez déposé) |
| Importer un `.fbx` | même bouton / même glisser-déposer : le FBX est converti en `.glb` dans votre navigateur avant l'envoi |
| Importer une **scène** | **« Scène 3D… »** : un objet XR par objet du fichier (.fbx ou .glb), à sa place, avec ses paramètres (voir le README, « Importer des fichiers 3D ») |
| Déplacer | glisser sur le plan (aimantation à 0,25 m, désactivable) ; **flèches** (0,25 m, Maj = 1 m) ; champs *Position* de l'onglet Objet |
| Dupliquer / supprimer | boutons de l'onglet Objet, **Ctrl+D** / **Suppr** |
| Matériau | onglet **Matériau** : préréglages rapides (Plastique, Métal, Or, Verre, Néon, Cartoon, Fil de fer), type, couleurs, curseurs ; ou **Shader** |
| Animation | onglet **Animation** : catégorie *Statique / Animé*, préréglages, rotation / flottement / orbite / battement, clip du modèle |
| Sauvegarder | **automatique** (pastille « ✓ Sauvegardé hh:mm:ss » en haut) |
| Exporter / importer une scène | boutons en haut : un fichier JSON contenant les objets **et** les modèles embarqués |
| Revenir au départ | **Réinitialiser** (24 objets d'origine, ou, avec un domaine chargé, l'état initial de sa scène ; la bibliothèque de modèles est conservée) |
| Annuler / rétablir | **Ctrl+Z** / **Ctrl+Y** : historique de cette page d'administration (200 actions ; une suppression annulée recrée l'objet sous un nouvel identifiant) |

Chaque modification est envoyée au serveur, **validée et corrigée par lui**, puis diffusée à tous les joueurs connectés : un casque voit l'objet bouger,
changer de matière ou démarrer son animation en direct. Un joueur qui arrive plus tard reçoit la scène telle qu'elle est.

---

## 2. Le modèle de données d'un objet

Défini dans [`public/js/shared.js`](../public/js/shared.js) (`defaultObject()`), partagé par le serveur, les joueurs et l'administration.

```jsonc
{
  "id": "obj-12",              // attribué par le serveur, jamais réutilisé
  "label": "Mon tore",          // 40 caractères max, sans < >
  "kind": "primitive",          // "primitive" (forme) ou "model" (fichier .glb)
  "shape": "torus",             // box sphere icosa cylinder torus cone octa
  "model": null,                // "m-1a2b3c4d" pour un modèle importé
  "p": [1.5, 1.2, -2],          // position (m) : x et z bornés à ±300, y entre -5 et 100
  "r": [0, 45, 0],              // rotation (degrés)
  "s": 0.4,                     // échelle : 0,02 à 200 (plus grande dimension = 2·s mètres : jusqu'à 400 m)
  "category": "animated",       // "static" ou "animated"
  "selectable": true,           // false : les joueurs ne peuvent ni le survoler ni le sélectionner (décor)
  "blocksRay": true,            // le rayon de pointage s'arrête dessus (décocher pour un sol géant, un décor creux…)
  "morph": true,                // sélectionné, l'objet prend la forme de son propriétaire et grossit
  "exp": { "found": false, "level": 0, "tag": "none" },   // paramètres d'expérimentation (fictifs), réglés par le joueur qui tient l'objet
  "material": { … },            // voir §3
  "anim": { … },                // voir §4
  "sel": null                   // id du joueur qui tient l'objet (état de session, jamais sauvegardé)
}
```

**Aucun champ n'est cru tel quel** : `sanitizeObject()` borne les nombres, filtre les listes de valeurs (formes, types de matériaux…), valide les couleurs
(`#rrggbb`), assainit les textes, et remplace toute valeur invalide par la valeur actuelle. Elle est appelée **par le serveur** pour tout ce qui vient du réseau ou d'un fichier importé.

---

## 3. Matériaux et shaders

### 3.1 Types

| Type | Matériau three.js | Champs utiles |
|---|---|---|
| `standard` | `MeshStandardMaterial` (PBR) | couleur, émission, métallique, rugosité, opacité, fil de fer, facettes, faces |
| `physical` | `MeshPhysicalMaterial` | + vernis (*clearcoat*) |
| `phong` | `MeshPhongMaterial` | couleur, émission, brillance |
| `toon` | `MeshToonMaterial` | couleur, émission (rendu « cartoon ») |
| `basic` | `MeshBasicMaterial` | couleur seule, **sans éclairage** |
| `normal` | `MeshNormalMaterial` | affiche les normales (débogage) |
| `shader` | `ShaderMaterial` | preset ou GLSL personnalisé (§3.2) |
| `original` | — | **modèles .glb seulement** : conserve les matériaux du fichier |

Les matériaux métalliques et vernis ont besoin d'un **environnement à refléter** : le client et l'aperçu génèrent au démarrage une petite carte d'environnement
(`applyEnvironmentMap`, intensité 0,3). Sans elle, un métal paraîtrait noir.

Pour un **modèle**, choisir un type autre que `original` remplace les matériaux de **tous** ses maillages par celui-ci ; revenir à `original` restaure les matériaux du fichier.

### 3.2 Shaders

Un shader = un **programme GPU** (GLSL) qui calcule la couleur de chaque pixel. Les presets partagent la même fonction et les mêmes paramètres :

```glsl
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time)
```

| Paramètre | Rôle |
|---|---|
| `pos` | position locale du point (la géométrie fait ≈ ±1) |
| `normal`, `viewDir` | normale et direction vers l'œil, en espace vue |
| `uv` | coordonnées de texture |
| `time` | secondes, **horloge du serveur** (animation identique chez tous les joueurs) |
| `uColorA`, `uColorB` | deux couleurs choisies dans l'interface |
| `uScale`, `uSpeed`, `uIntensity` | trois curseurs |

Presets fournis (`public/js/materials.js`) : **Dégradé vertical**, **Contour lumineux** (fresnel), **Rayures animées**, **Plasma**, **Hologramme** (transparent, additif).

**GLSL personnalisé** : choisissez le preset « GLSL personnalisé » ; seul le corps de `shade()` est à écrire :

```glsl
vec4 shade(vec3 pos, vec3 normal, vec3 viewDir, vec2 uv, float time) {
  float rim  = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.0);
  float wave = 0.5 + 0.5 * sin(pos.y * uScale * 4.0 + time * uSpeed * 2.0);
  return vec4(mix(uColorA, uColorB, wave) + rim * uIntensity, 1.0);
}
```

Le code passe **trois contrôles** avant d'atteindre un seul casque :

1. **Validation statique** (`validateGlsl`, dans l'interface *et* sur le serveur) : ASCII uniquement, 4 000 caractères max, pas de `#`, `while`, `do`, `gl_…`,
   pas de déclaration `uniform` / `varying`…, boucles **uniquement** de la forme `for (int i = 0; i < N; i++)` avec N ≤ 32 (3 boucles au plus), et une fonction `shade` de la bonne signature.
   *Pourquoi* : un shader qui ne termine jamais **gèle le GPU** (écran noir, voire plantage du casque). Interdire les boucles non bornées l'évite.
2. **Compilation d'essai** dans l'aperçu de l'administrateur : le compilateur GLSL du navigateur renvoie ses messages d'erreur (ligne, identifiant inconnu…), affichés sous l'éditeur.
   Un shader qui ne compile pas **n'est jamais envoyé** ; l'aperçu retrouve le dernier état valide.
3. **Re-validation côté serveur** : un client modifié pourrait sauter les étapes 1 et 2. Si le code est refusé, l'objet garde son dernier code valide et l'administrateur est averti.

> Les garde-fous empêchent les blocages *infinis*, pas les shaders **lents** (un calcul très coûteux sur chaque pixel). Testez un shader personnalisé dans un casque avant une démonstration.

---

## 4. Animations et catégories

La **catégorie** d'un objet est *Statique* ou *Animé*. Seuls les objets animés jouent leur animation (les réglages d'un objet statique sont conservés, simplement ignorés).
Les 24 objets d'origine sont *Animés* (rotation lente + flottement), comme avant l'ajout de l'administration.

| Animation | Paramètres | Effet |
|---|---|---|
| **Rotation** | axe X/Y/Z, vitesse (°/s, −720 à 720) | tourne sur lui-même |
| **Flottement** | amplitude (m), fréquence (Hz) | monte et descend |
| **Orbite** | rayon (m), vitesse (°/s) | tourne autour de sa position (le cercle est tracé sur le plan) |
| **Battement** | amplitude, fréquence (Hz) | grossit et rétrécit |
| **Clip du modèle** | nom d'un clip du `.glb` | joue l'animation intégrée au fichier |
| **Décalage** (`phase`) | 0 à 2π | évite que tous les objets bougent en phase |

Les animations se combinent. Cinq **préréglages** sont proposés (Rotation douce, Flottement, Orbite, Battement, Vitrine).

### Synchronisation : tout le monde voit la même chose

Les animations sont des **fonctions du temps** (`computeAnim(anim, t)`, [`animation.js`](../public/js/animation.js)) : mêmes entrées → mêmes sorties.
Il suffit donc que tous les clients aient la **même horloge** :

- le serveur envoie son heure et son heure de démarrage (`serverTime`, `epoch`) dans le `welcome` ;
- chaque `pong` contient l'heure du serveur ; le client en déduit l'écart d'horloge (**méthode de Cristian** : le serveur a lu l'heure à mi-chemin de l'aller-retour,
  on garde les échantillons au plus court aller-retour) ;
- le temps d'animation = *(heure du serveur − démarrage du serveur)* en secondes. On compte depuis le démarrage pour garder des **nombres petits** : les shaders calculent en
  `float` 32 bits, qui perdrait toute précision avec une heure Unix (≈ 1,7·10⁹ s).

Aucun message réseau n'est envoyé pendant qu'un objet bouge : une animation ne coûte rien en bande passante. Le clip d'un modèle est lui aussi **déduit de l'horloge** (`mixer.setTime(t)`).

---

## 5. Importer des modèles 3D

**Format** : **`.glb`** (glTF 2.0 binaire, un seul fichier autonome). Depuis Blender : *Fichier → Exporter → glTF 2.0 → Format : glTF binaire (.glb)*.

**Limites et contrôles** (`server/store.js`, `validateGlb`) :
- 25 Mo maximum ; signature `glTF`, version 2, longueur cohérente, bloc JSON valide ;
- **aucune ressource externe** : un fichier dont les tampons ou images ont une `uri` autre que `data:` est refusé (sinon chaque casque irait chercher une URL choisie par l'auteur du fichier) ;
- compressions **non supportées** (Draco, Meshopt, KTX/Basis) : refusées avec un message explicite — exportez sans compression.

**Stockage** : le fichier est enregistré sous `data/models/m-xxxxxxxx.glb` (identifiant aléatoire : le nom de fichier d'origine n'est jamais utilisé comme chemin) et servi
à tous les clients sur `/models/m-xxxxxxxx.glb`. Les navigateurs le chargent avec `GLTFLoader` et le **mettent en cache**.

**Mise à l'échelle** : à l'arrivée, le client **centre** le modèle et le ramène à **2 unités dans sa plus grande dimension** ; l'échelle de l'objet (`s`) donne ensuite sa taille réelle : **2·s mètres** (de 4 cm à 400 m).
Un modèle exporté en millimètres ou en kilomètres arrive donc toujours à une taille raisonnable.

**Sélection** : un modèle est cliquable grâce à une **boîte invisible** épousant ses dimensions (un maillage complexe serait coûteux à tester à chaque image) ; son halo de sélection est une boîte colorée.

**Bibliothèque** : un modèle peut avoir plusieurs instances. Il ne peut être supprimé que s'il n'est plus utilisé.

---

### Se tenir DANS un grand modèle (une ville, un bâtiment)

1. Importez le modèle et ajoutez-en une instance.
2. Onglet **Objet** : réglez **Taille (m)** (ou l'échelle, curseur logarithmique) jusqu'à ce que les rues aient une échelle humaine. Un modèle de ville de 80 m, par exemple, se règle avec *Taille = 80*.
3. **Poser au sol** place la base du modèle à y = 0 (la hauteur est mesurée sur le modèle chargé) ; ajustez ensuite *Position* (x, z) pour choisir où se trouve le centre.
4. Au-dessus du plan, agrandissez la **Zone navigable** (rayon en mètres, jusqu'à 300) : c'est le disque où les joueurs peuvent marcher et se téléporter. Le sol, la grille, la brume et la distance de vue s'adaptent.
5. Décochez **« peuvent le sélectionner »** : le modèle devient du décor. Il n'est plus survolé ni sélectionné, et il ne peut plus être visé, mais il **arrête toujours le rayon de sélection** (on ne vise pas à travers un mur : les objets situés derrière sont masqués comme dans la réalité). Si le modèle gêne (sol géant, décor creux), décochez aussi **« Rayon »** : le rayon le traverse alors. Si un joueur le tenait, il est libéré. Le serveur refuse aussi le message `select` d'un client modifié (`not-selectable`).

> La téléportation vise le **sol plat** (y = 0) : elle ne « grimpe » pas sur les toits ni sur les étages d'un modèle. Le sol d'un modèle n'a pas de collisions : un joueur traverse les murs.

## 6. Architecture et flux d'une modification

```
public/js/shared.js      schéma, valeurs par défaut, sanitizeObject, validateGlsl   (serveur + navigateurs)
public/js/animation.js   computeAnim(anim, t)                                        (serveur de tests + navigateurs)
public/js/materials.js   createMaterial(def), shaders GLSL                           (joueurs + aperçu admin)
public/js/scene.js       SceneObjects : objets 3D, modèles .glb, halos, animation    (joueurs + aperçu admin)
public/js/admin.js       interface 2D                                                (admin)
server/world.js          objets, utilisateurs, règles
server/admin.js          messages d'administration, import, export/import de scène
server/store.js          sauvegarde atomique, bibliothèque de modèles, validation .glb
server/index.js          routes, WebSocket (rôles player / monitor / admin), accès
```

```mermaid
sequenceDiagram
  autonumber
  actor Adm as Administrateur
  participant UI as admin.js (navigateur)
  participant S as Serveur (admin.js + world.js)
  participant FS as data/world.json
  participant J as Casques / joueurs

  Adm->>UI: glisse un objet / règle un curseur
  UI->>UI: mise à jour LOCALE immédiate (interface fluide)
  UI->>S: a:set {id, patch}   (regroupé : ≈ 15 messages/s au plus)
  S->>S: sanitizeObject(patch, objet actuel) : borne, filtre, assainit
  S-->>J: objUpdate {obj}   (objet COMPLET, assaini)
  S-->>UI: objUpdate {obj}  (écho : l'interface adopte la version du serveur)
  J->>J: SceneObjects.apply(obj) : ne reconstruit que ce qui a changé
  S->>FS: sauvegarde différée (0,8 s après la dernière modification, écriture atomique)
  S-->>UI: admin:saved {at}
```

Choix de conception :
- **Le serveur renvoie toujours l'objet complet**, jamais une différence : le client remplace son état, sans rien déduire ; un message perdu ne laisse pas d'état faux.
- **Mise à jour à chaud** (`SceneObjects.apply`) : la géométrie n'est reconstruite que si la forme/le modèle change, le matériau que s'il change. Un déplacement ne coûte qu'une position.
- **Déplacement fluide** : la position reçue est une *cible* vers laquelle l'objet glisse (lissage exponentiel indépendant du framerate), pour que le glisser de l'administrateur (15 mises à jour/s) paraisse continu.
- **Échos différés** côté administration : pendant qu'on règle un curseur, l'écho (légèrement en retard) ne doit pas faire « sauter » la valeur ; il est appliqué ≈ 0,3 s après la dernière action.
- **Un module de validation unique** (`shared.js`) : l'interface s'en sert pour les bornes des curseurs, le serveur pour la sécurité : les deux ne peuvent pas diverger.

---

## 6 bis. Domaines (lot 1)

L'encadré **« Domaine »** (à gauche) montre le domaine en service ; **Domaines…** ouvre la bibliothèque : domaines des dossiers configurés (`DOMAINS_DIR`), chacun **✓ valide** ou **✗ invalide** (fichier, chemin JSON, cause), avec *Valider*, *Charger* / *Recharger*, *Recharger le domaine en service*, *Sans domaine*,
l'état du monde au changement (*repartir de l'état initial* ou *garder les objets*), la case *même pendant un enregistrement* et la liste des sauvegardes. Un changement remplace le monde **après une sauvegarde** (`data/backups/`), termine les procédures, retire les agents, libère les sélections ; **les joueurs restent connectés**.
Un domaine invalide ne change rien. Voir [14](14-rechargement-et-bibliotheque-de-domaines.md).

## 7. Protocole

L'administration utilise la WebSocket `/ws?role=admin` (lecture de l'état comme un moniteur, plus la modification) et l'API HTTP `/api/admin/*`.

### Administrateur → serveur (WebSocket)
| Message | Contenu | Effet |
|---|---|---|
| `a:add` | `obj` (partiel) | crée un objet (champs manquants = défauts) |
| `a:set` | `id`, `patch` (partiel, imbriqué) | modifie un objet ; `patch.material.shader.code` est re-validé |
| `a:remove` | `id` | supprime |
| `a:duplicate` | `id` | copie complète, décalée de 0,5 m |
| `a:settings` | `settings: { floorRadius }` | zone navigable (rayon en m, 6 à 300) |
| `a:agent` | `op: add | start | remove | pause | resume`, `class`, `name?`, `seed?`, `role?`, `id` | agents virtuels (phase 4, avec un domaine qui déclare des classes d'agent) : ajoute, démarre un agent déclaré par la scène, retire, met en pause ; réponse `admin:agents` ([11 — agents](11-agents.md) § 10) |
| `a:generate` | `op: preview | apply | undo | redo`, `generator`, `seed?`, `mode?: merge | replace`, `params?`, `n` | générateurs d'environnement (phase 5, avec un domaine qui en déclare) : aperçu sans effet, application (ajouter / remplacer), annuler / rétablir ; réponse `admin:generate` ([12 — générateurs](12-generateurs.md) § 8) |
| `a:domain` | `op: list | validate | load | reload | none | backups`, `id?`, `state?: scene | keep`, `force?` | **domaines** (lot 1) : liste la bibliothèque (validée, sans charger), valide, charge, recharge ou retire le domaine **à chaud** ; réponse `admin:domain` ([14 — rechargement et bibliothèque de domaines](14-rechargement-et-bibliotheque-de-domaines.md)) |
| `a:bench` | `op: run | cancel | status | last`, `id?`, `layers?` | **banc d'essai** (lot 3, niveau MetaAdmin seulement : `/ws?role=admin&level=meta`) : vérifie un domaine de la bibliothèque couche par couche, dans un serveur éphémère isolé ; voir [17](17-banc-d-essai-metaadmin.md) |
| `a:testsession` | `op: create | revoke`, `roles`, `device?`, `ttlSec?` | **billet de session de test** (lot 3, niveau MetaAdmin) : « jouer en tant que » des rôles forcés et un appareil / mode déclarés ; à usage unique, 5 minutes |
| `a:reset` | — | revient aux 24 objets d'origine (avec un domaine : à l'état initial de sa scène) |
| `a:grant` | `uid`, `canEdit` | donne ou retire le droit « éditeur » (pupitre 3D) à un joueur connecté ; réponse `perm` au joueur, avec ses rôles effectifs (lot Z3b) |
| `a:procedure` | `op: start | stop`, `id?` | démarre / arrête les exécutions d'une procédure (phase 3, [10](10-activites-et-procedures.md)) |
| `a:modelDelete` | `id` | supprime un modèle de la bibliothèque (s'il n'est pas utilisé) |

### Serveur → administrateur
`admin:init` (objets complets, limite, dernière sauvegarde, et — avec un domaine — `generators`) · `admin:domain` (lot 1 : bibliothèque, validation, résultat d'un changement) · `admin:generate` · `admin:agents` · `admin:bench` et `admin:testsession` (lot 3) · `admin:level` (niveau d'accès) · `admin:models` (bibliothèque) · `admin:saved` · `admin:error` (`msg`) · plus `state`, `logs`, `log` comme pour le monitoring.

### Serveur → joueurs **et** administrateurs
| Message | Contenu |
|---|---|
| `objAdd` | `obj` complet |
| `objUpdate` | `obj` complet |
| `objRemove` | `id` |
| `objectsReset` | `objects` : remplace toute la scène (réinitialisation, import) |
| `settings` | `settings: { floorRadius }` : zone navigable (aussi dans le `welcome`) |

Le `welcome` contient désormais les objets **complets**, `serverTime` et `epoch` ; le `pong` contient `st` (heure du serveur). Les messages des joueurs (`select`, `deselect`…) sont inchangés ; un joueur qui envoie un message `a:*` est **ignoré**.

### API HTTP (en-tête `X-Requested-With: xr-admin` obligatoire hors lecture)
| Requête | Effet |
|---|---|
| `POST /api/admin/models` (corps binaire, en-tête `X-Filename`) | importe un `.glb` → `{ ok, model }` |
| `DELETE /api/admin/models/m-xxxxxxxx` | supprime un modèle inutilisé |
| `GET /api/admin/domain` / `POST /api/admin/domain` `{ op, id?, state?, force? }` | bibliothèque de domaines et changement à chaud (lot 1) : mêmes opérations que `a:domain`, statut HTTP selon la raison de refus ([14](14-rechargement-et-bibliotheque-de-domaines.md) § 7) |
| `GET /api/admin/scene` | exporte la scène (JSON, modèles en base64) |
| `POST /api/admin/scene?mode=replace\|merge` | importe une scène exportée |
| `GET /models/m-xxxxxxxx.glb` | **public** : les joueurs téléchargent les modèles |

---

## 8. Sécurité

L'administration peut modifier ce que voient tous les joueurs, recevoir des fichiers et injecter du code GPU : elle est protégée en conséquence.

| Menace | Protection |
|---|---|
| Un joueur sur le wifi prend le contrôle de la scène | `/admin`, `/api/admin/*` et la WebSocket `role=admin` sont **réservés à la machine serveur** (adresse locale). Les messages `a:*` envoyés par un *joueur* sont ignorés. |
| Ouverture volontaire au réseau | exige `ALLOW_REMOTE_ADMIN=1` **et** `ADMIN_TOKEN` (comparé en temps constant, par `?token=` ou en-tête) ; sans jeton, l'accès distant reste refusé. Un simple jeton n'offre qu'une protection légère : ne l'utilisez que sur un réseau de confiance, en HTTPS (`https://…:8443`). |
| Site web malveillant visité par l'administrateur (« WebSocket inter-sites ») | le navigateur envoie toujours l'en-tête `Origin` : la WebSocket admin **et** monitor est refusée si `Origin` ≠ ce serveur |
| Requête HTTP forgée depuis un autre site | les requêtes qui modifient exigent l'en-tête personnalisé `X-Requested-With`, ce qui force le navigateur à demander la permission (CORS), jamais accordée |
| Données malformées ou hostiles | `sanitizeObject` (bornes, listes blanches, couleurs, texte) ; taille des messages WebSocket limitée à 64 Ko ; 200 objets au maximum |
| Fichier `.glb` piégé | signature, version, longueur, JSON valide ; **pas de ressource externe** ; compressions refusées ; 25 Mo max ; identifiant aléatoire (aucun chemin construit depuis le nom envoyé) ; `/models/` n'accepte que `m-` + 8 caractères hexadécimaux |
| Traversée de dossier (`../`) | refusée (le chemin résolu doit rester dans `public/`) |
| Shader qui gèle le GPU | validation statique (§3.2), compilation d'essai, re-validation serveur |
| Corps de requête géant | lecture avec limite stricte, connexion coupée au-delà |
| Fichier de sauvegarde corrompu par un arrêt brutal | écriture atomique (fichier temporaire puis renommage) |

---

## 9. Persistance et formats de fichiers

```
data/                      (variable DATA_DIR ; ignoré par git)
├─ world.json              { version, nextObj, objects[] }  — sans les sélections
├─ models.json             [{ id, name, bytes, added, animations[] }]
└─ models/m-xxxxxxxx.glb   les fichiers importés
```
- La scène est rechargée (et **ré-assainie**, un fichier édité à la main ne contourne pas la validation) au démarrage.
- `nextObj` (compteur d'identifiants) ne redescend jamais : un identifiant n'est pas réutilisé pour un autre objet, même après suppression ou réinitialisation.
- **Fichier d'export** : `{ "format": "xr-multi-scene", "version": 1, "objects": [...], "models": [{ "id", "name", "data": "<base64>" }] }`.
  À l'import, les modèles sont **vérifiés un à un** et ré-enregistrés sous de nouveaux identifiants (les objets sont remappés) ; le mode *remplacer* conserve les `id` d'objets valides.

---

## 10. Tests

`npm test` lançait à l'origine trois suites (il en enchaîne aujourd'hui 50 : liste dans `package.json`, [chapitre 8 du guide](guide/08-reference-rapide.md)) ; celles de l'administration sont les trois premières ([analyse](../test/analysis.test.mjs), [administration](../test/admin.test.mjs), [enregistrement](../test/recording.test.mjs) : voir [`05-enregistrement-et-analyse.md`](05-enregistrement-et-analyse.md)). La suite d'administration ([`test/admin.test.mjs`](../test/admin.test.mjs)) lance un serveur éphémère et vérifie, avec des joueurs et administrateurs simulés :
l'état initial et la synchronisation d'horloge ; l'accès (local, **depuis le réseau : refusé, ou accepté avec le bon jeton**, `Origin`, en-tête anti-CSRF) ; l'impossibilité pour un joueur d'administrer ; ajout / modification / déplacement /
duplication / suppression diffusés ; l'assainissement de **toutes** les valeurs ; la validation GLSL ; l'import de `.glb` (accepté, texte refusé, tronqué, ressource externe,
trop gros) ; la sélection d'un modèle ; l'export/import (fusion, remplacement, identifiants conservés) ; la **persistance après redémarrage** ; la réinitialisation ;
et le calcul des animations (déterministe, périodique). Le générateur de fichiers de test ([`test/glb.mjs`](../test/glb.mjs)) fabrique de vrais `.glb`, avec ou sans clip d'animation.

Non couvert par les tests automatiques (vérifié dans le navigateur) : le rendu 3D, l'aperçu, la compilation GLSL réelle et le glisser-déposer. **Non vérifié sur un vrai casque** :
les performances des shaders et des modèles lourds.

---

## 11. Limites et pistes

- **Un seul administrateur à la fois est recommandé** : plusieurs administrateurs fonctionnent (dernier message gagnant), sans verrou ni historique.
- **Annulation locale seulement** : Ctrl+Z / Ctrl+Y défont les actions de **cette** page d'administration (historique dans le navigateur, perdu au rechargement) ; pas d'historique côté serveur, l'export JSON et les sauvegardes de domaine ([14](14-rechargement-et-bibliotheque-de-domaines.md)) restent les filets de sécurité.
- Pas de textures personnalisées (images) ni de modèles compressés (Draco/Meshopt) : à ajouter avec les décodeurs correspondants.
- Les modèles sont rendus tels quels : pas de simplification (LOD) ; un modèle très lourd pèsera sur tous les casques. Prévoyez quelques dizaines de milliers de triangles par objet au plus.
- Le déplacement d'un objet par un administrateur **pendant qu'un joueur le tient** est autorisé (l'administrateur a autorité).
- Idées : groupes d'objets, collisions, sauvegardes multiples nommées, aperçu de la scène entière en 3D dans l'administration. Les **déclencheurs** (un objet sélectionné démarre l'animation d'un autre) s'écrivent désormais dans un domaine, par une machine à états (`startMachine`, `playClip` : [09](09-comportements-et-contraintes.md)).
