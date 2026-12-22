# 5 — Environnements (domaines)

[← Guide](../00-guide-utilisateur.md) · précédent : [4 — Administrer la scène](04-administrer-la-scene.md) · suivant : [6 — Rôles, droits et appareils](06-roles-droits-appareils.md)

**Public** : l’expérimentateur (choisir et charger un environnement) et le développeur (en écrire un).

Un **domaine** décrit un environnement complet : **quelles sortes d’objets existent** (les classes et leurs réglages), **où ils sont au départ**, **qui a le droit de quoi** (les rôles), et éventuellement **quelle tâche mesurer** (procédures), quels **agents** font entrer, quels **générateurs** produisent des objets. Un domaine, ce sont **deux fichiers texte JSON** qui portent le même nom de base :

- `nom.xrm.json` : le **modèle** (M1) : classes, propriétés, rôles, procédures… ;
- `nom.xrs.json` : la **scène** (M0) : les instances d’objets de départ, les agents, la graine.

**Sans domaine**, l’application fonctionne comme à l’origine : 24 objets d’un monde fixe, sans classes. Un domaine est une **option**.

## 1. Les trois exemples livrés

Ils sont dans le dossier `domains/` :

| Domaine | Contenu (d’après la bibliothèque) | Pour quoi faire |
|---|---|---|
| `domains/monde-initial` | 9 classes · 24 objets · 1 procédure · 1 agent · 1 générateur | le monde d’origine décrit par un modèle, avec la tâche `TrouverLesCibles` ; **base de l’expérience du [chapitre 7a](07a-experience-recherche-de-cibles.md)** |
| `domains/monde-agents` | 9 classes · 24 objets · 1 procédure · **3 agents** · 1 générateur | comparer humains et agents ([chapitre 7b](07b-humains-et-agents.md)) |
| `domains/anneaux-genere` | 5 classes · 24 objets · 1 procédure · 1 générateur | environnement **généré** à partir d’une graine ([chapitre 7c](07c-environnement-reproductible.md)) |

Et, pour ce guide, dans `docs/guide/exemples/` : `labo` (domaine minimal écrit à la main, section 4), `labo-appareils`, `labo-interaction` et `labo-casque` (l’appareil de l’utilisateur : [chapitre 6](06-roles-droits-appareils.md)), `serre-complete` (écrit par un assistant puis complété : [7f](07f-de-la-description-a-l-analyse.md)), `labo-visite` (le même, avec des droits trop restreints : [chapitre 7d](07d-tester-un-domaine.md)), `labo-contraintes` (le même, avec une contrainte **imposée** : section 4, « Imposer une contrainte »), `labo-procedure` (le même, avec une procédure **imposée** : section 4, « Imposer une procédure »), `labo-actions3d` (un tiroir qui glisse, un distributeur, des échantillons jetables : section 4, « Faire bouger la scène »).

## 2. Démarrer sur un domaine

Avec la variable d’environnement `DOMAIN` (chemin du fichier modèle, relatif à votre dossier courant puis à la racine du projet) :

```powershell
$env:DOMAIN = "domains/monde-initial.xrm.json"; npm start
```

La scène est le fichier `.xrs.json` du **même nom de base** (ou `DOMAIN_SCENE` pour un autre fichier). Le serveur le dit au démarrage :

```text
[info] [server] Démarré — HTTPS :8443, HTTP :8080, 24 objets
[info] [server] Domaine « monde-initial » chargé (7 classes instanciables) : …\domains\monde-initial.xrm.json
[info] [server] Droits (allowedActions) : Participant limité à 8 action(s), Editeur limité à 2 action(s), Admin limité à 13 action(s), Moniteur limité à 2 action(s) ; …
[info] [server] Comportements : machine(s) active(s) SelectionMachine — la sélection est exécutée par le modèle
[info] [server] Procédures : TrouverLesCibles (individual)
```

Avec un domaine, chaque objet a une **classe**, ses propriétés sont **validées** (type, intervalle, valeurs permises : une valeur hors limites est refusée), et l’**info-bulle**, le **pupitre 3D** et l’**inspecteur** d’administration sont **générés** à partir de la classe.

> **Monde déjà sauvegardé.** Si `data/world.json` existe, il est **relu** (la scène éditée survit au redémarrage). Pour repartir de l’état initial du domaine : `$env:DOMAIN_RESET = "1"` avant `npm start` (l’ancien monde est sauvegardé d’abord dans `data/backups/`), ou supprimez `world.json` (sans le garder).

## 3. Changer de domaine à chaud

Pas besoin de redémarrer ni de déconnecter les joueurs. Dans l’administration, bouton **Domaines…** du panneau **Domaine** :

![Bibliothèque de domaines : « Au changement », Recharger, Sans domaine, liste des domaines valides avec leur contenu, et la ligne du dernier changement avec la sauvegarde du monde](../img/03-domaines-bibliotheque.png)

*Figure — La bibliothèque après le passage de `monde-initial` à `monde-agents`. Le message vert dit : « Domaine « monde-agents » en service : 24 objets ; 0 procédure(s) terminée(s), 0 agent(s) retiré(s), 0 sélection(s) libérée(s). Sauvegarde : 20261211-002500-874. » ; en bas, la liste des sauvegardes du monde.*

1. La bibliothèque liste les domaines des dossiers configurés : `domains/` par défaut, plus `data/derived/` (là où écrivent `npm run derive` et `npm run xmi`). Pour en ajouter : `$env:DOMAINS_DIR = "domains;D:\mes-domaines"` avant `npm start` (dossiers séparés par `;` sous Windows). Chaque domaine est **validé sans être chargé** (✓ / ✗, avec le chemin JSON et la cause de l’erreur).
2. **Valider** revérifie les fichiers sans rien changer. **Charger** met le domaine en service. **Recharger** relit le domaine en service après une modification à la main. **Sans domaine** revient au monde d’origine.
3. Réglez **Au changement** : *repartir de l’état initial du domaine* (par défaut) ou *garder les objets actuels* (ramenés dans les classes du nouveau domaine).
4. Une **confirmation** précise la conséquence, par exemple : « Le monde actuel (24 objets) sera REMPLACÉ par l’état initial du domaine : une sauvegarde est faite avant ; procédures terminées, agents retirés, sélections libérées ; les joueurs restent connectés. »

Garanties constatées :

- **Tout ou rien.** Un domaine invalide ne change rien et renvoie l’erreur précise ; un identifiant piégé (`..`, chemin absolu) est refusé.
- **Sauvegarde du monde avant chaque changement** : `data/backups/<horodatage>/` contient `world.json` (le monde tel qu’il était) et `meta.json` (l’opération, le domaine de départ et d’arrivée). Les 10 dernières sont gardées (`DOMAIN_BACKUPS`). Pour **revenir en arrière**, ouvrez **Domaines…** : la liste des sauvegardes est sous les domaines, avec le bouton **Restaurer une sauvegarde…** (fenêtre de confirmation ; le monde actuel est d’abord sauvegardé, la restauration se défait donc en restaurant cette nouvelle sauvegarde ; le domaine de la sauvegarde doit encore être dans la bibliothèque, sinon c’est refusé sans rien modifier). L’ancienne procédure manuelle (copier `backups/<id>/world.json` sur `data/world.json`, serveur arrêté) reste possible.
- **Les joueurs restent connectés** : ils reçoivent le nouveau domaine, leur info-bulle est reconstruite ; les procédures en cours sont terminées, les agents du domaine précédent retirés.
- **Pendant un enregistrement**, le changement est **refusé** sauf si l’on coche « même pendant un enregistrement ».

Détails et protocole : [docs/14](../14-rechargement-et-bibliotheque-de-domaines.md).

## 4. Écrire un domaine à la main

Exemple minimal et **fonctionnel** (rejoué : validé par l’outil, passé au banc d’essai, chargé par le serveur et joué). Il décrit un laboratoire : une classe mère `Entite` (deux propriétés), deux classes concrètes `Lentille` et `Miroir`, les quatre rôles standard, et une procédure de deux étapes. Fichier `docs/guide/exemples/labo.xrm.json` :

<!-- verifie: domaine -->
```json
{
  "format": "xr-vem-domain", "version": 1, "id": "labo", "name": "Laboratoire",
  "description": "Domaine minimal écrit à la main pour le guide : une lentille, un miroir, une procédure de deux étapes.",
  "organisation": {
    "roles": [
      { "id": "Participant", "actorKind": "any" },
      { "id": "Editeur", "actorKind": "human" },
      { "id": "Admin", "actorKind": "human" },
      { "id": "Moniteur", "actorKind": "human" }
    ],
    "procedures": [
      { "id": "Regler", "description": "Prendre la lentille puis la déclarer réglée.", "mode": "individual",
        "steps": [
          { "id": "Prendre", "role": "Participant", "action": "user.select", "on": "Lentille",
            "description": "Visez la lentille et sélectionnez-la.", "next": ["Declarer"] },
          { "id": "Declarer", "role": "Participant", "action": "setProperty:regle", "on": "Lentille",
            "description": "Réglez « Réglée » sur la lentille que vous tenez.", "pre": ["self.holder = actor"], "next": [] }
        ] }
    ]
  },
  "classes": [
    { "id": "Entite", "abstract": true, "properties": [
        { "name": "regle", "type": "bool", "label": "Réglée", "default": false, "writableBy": ["Participant", "Admin"] },
        { "name": "temperature", "type": "float", "label": "Température", "unit": "°C", "range": [-10, 40], "default": 20, "writableBy": ["Participant", "Admin"] } ] },
    { "id": "Lentille", "extends": "Entite",
      "representation": { "shape": "sphere", "s": 0.3, "material": { "color": "#9fd8ff", "opacity": 0.6 } } },
    { "id": "Miroir", "extends": "Entite",
      "representation": { "shape": "box", "s": 0.4, "material": { "color": "#cfd8dc" } } }
  ]
}
```

Lecture :

- **`classes`** : `Entite` est **abstraite** (on n’en crée pas d’objet) et porte deux **propriétés** que toutes les classes filles héritent : `regle` (booléen) et `temperature` (décimal borné de −10 à 40, en °C). `writableBy` dit **quels rôles** ont le droit de les modifier. `representation` dit à quoi l’objet ressemble (forme, taille en mètres, matière).
- **`organisation.roles`** : les quatre rôles que tiennent les sessions du serveur. Sans `allowedActions`, un rôle est **sans restriction** (voir le [chapitre 6](06-roles-droits-appareils.md), qui montre aussi comment **limiter un rôle à un appareil** : `deviceKinds`, `devices`).
- **`procedures`** : `Regler`, en deux étapes ; `pre` est une **condition** écrite dans le petit langage d’expressions du projet (ici : « l’objet est tenu par l’acteur »). Une erreur de syntaxe dans une expression est une erreur du modèle, avec sa position.

Fichier `docs/guide/exemples/labo.xrs.json` : la **scène**, avec trois objets et l’attribution des rôles aux sessions (`any-player` = tout joueur) :

<!-- verifie: scene -->
```json
{
  "format": "xr-vem-scene", "version": 1, "domain": "labo", "name": "Paillasse",
  "instances": [
    { "id": "obj-0", "class": "Lentille", "label": "Lentille A", "p": [-1, 1.2, -2], "values": { "regle": false, "temperature": 21 } },
    { "id": "obj-1", "class": "Lentille", "label": "Lentille B", "p": [0, 1.2, -2], "values": { "temperature": 24.5 } },
    { "id": "obj-2", "class": "Miroir", "label": "Miroir", "p": [1, 1.2, -2] }
  ],
  "assignments": [
    { "role": "Participant", "who": "any-player" },
    { "role": "Admin", "who": "admin" },
    { "role": "Moniteur", "who": "monitor" }
  ]
}
```

### Vérifier, puis charger

1. **Valider** (erreurs précises : chemin JSON + cause) :

   ```powershell
   npm run derive -- --verify docs/guide/exemples/labo.xrm.json docs/guide/exemples/labo.xrs.json
   ```

   ```text
   ✓ domaine « labo » (3 classes) et scène (3 instances) valides → monde de 3 objets
   ```

   Une faute est signalée avec son emplacement. Exemple réel, en inversant l’intervalle de `temperature` (`[40, -10]`) :

   ```text
   ✗ domaine invalide :
      • classes[0].properties[1].range : min supérieur à max
   ```

2. **Passer le banc d’essai** (voir le [chapitre 7d](07d-tester-un-domaine.md)) : `npm run bench -- docs/guide/exemples/labo.xrm.json` (résultat : « ✔ OK », 12,1 s).
3. **Démarrer le serveur dessus** :

   ```powershell
   $env:DATA_DIR = "$env:TEMP\xr-guide-5"; $env:DOMAIN = "docs/guide/exemples/labo.xrm.json"; npm start
   ```

   ```text
   [info] [server] Démarré — HTTPS :8443, HTTP :8080, 3 objets
   [info] [server] Domaine « labo » chargé (2 classes instanciables) : …\docs\guide\exemples\labo.xrm.json
   [info] [server] Droits : aucun rôle restreint (allowedActions vides : tout est permis)
   [info] [server] Comportements : aucune machine active — règles de sélection intégrées
   [info] [server] Procédures : Regler (individual)
   ```

   Dans le jeu, la lentille tenue affiche *Réglée* et *Température* : l’info-bulle est **générée** (figure du [chapitre 7d](07d-tester-un-domaine.md)).

### Si le modèle est invalide au démarrage

Le serveur **ne démarre pas** et dit où (code de sortie 1). Exemple réel (le même défaut, au démarrage) :

```text
Erreur de modèle :
  …\casse.xrm.json — classes[0].properties[1].range : min supérieur à max

Serveur non démarré : corrigez le modèle (option DOMAIN=…\casse.xrm.json).
```

Un fichier introuvable donne « modèle (M1) introuvable ». Toutes les erreurs sont listées, pas seulement la première ; les clés inconnues ne sont que des avertissements. Voir aussi le [dépannage](09-depannage.md).

### Imposer une contrainte (le serveur refuse ce qui la violerait)

Les `constraints` d’une classe sont des expressions vraies pour chaque instance (« une lentille réglée ne dépasse pas 25 °C »). Par défaut elles sont seulement **observées** : le banc d’essai les vérifie sur la scène, mais un joueur peut régler une valeur qui les rend fausses. Avec `enforceConstraints: true`, la classe demande au serveur de les **imposer** : tout changement qui en rendrait une fausse est **refusé**, rien n’est appliqué (détail : [docs/09](../09-comportements-et-contraintes.md) § 9). Exemple livré `docs/guide/exemples/labo-contraintes.xrm.json` (le laboratoire ci-dessus ; la lentille a en plus une machine « Chauffe » : la main qui la prend la réchauffe de 3 °C) :

```json
{ "id": "Lentille", "extends": "Entite", "machine": "Chauffe",
  "constraints": ["self.regle implies self.temperature <= 25"], "enforceConstraints": true }
```

Exemple rejoué (serveur démarré sur ce domaine, données temporaires ; un joueur simulé « Alice » ; la scène `docs/guide/exemples/labo-contraintes.xrs.json` a une *Lentille B* réglée à 23 °C) :

1. Alice vise *Lentille B* et la sélectionne : la prendre la porterait à 26 °C → **refusé**, la lentille reste libre et à 23 °C.
2. Elle prend *Lentille A* (21 → 24 °C), coche *Réglée* : accepté. Elle règle *Température* à 30 : **refusé**, la valeur reste 24.

```text
[warn] [constraint] dispatch user.select : action-failed : contrainte imposée Lentille.constraints[0] « self.regle implies self.temperature <= 25 » vaudrait false pour Lentille B (obj-1)
[warn] [interaction] <Alice> Sélection de Lentille B refusée (action-failed — contrainte imposée Lentille.constraints[0] « self.regle implies self.temperature <= 25 » vaudrait false pour Lentille B (obj-1))
[info] [interaction] <Alice> Alice sélectionne Lentille A
[info] [interaction] <Alice> Alice règle Lentille A : regle = true
[warn] [interaction] <Alice> Réglage d'objet refusé (invalid — contrainte imposée Lentille.constraints[0] « self.regle implies self.temperature <= 25 » vaudrait false pour Lentille A (obj-0))
```

Le joueur voit le même message dans son journal (et en bulle dans le casque) ; le refus est **enregistré** (`deny` avec `cause: "constraint"` et l’identifiant de la contrainte). L’administration (`a:set`), un agent, l’ajout d’un objet et la génération sont refusés de la même façon. Le *Miroir* garde une contrainte **observée** (`self.temperature <= 30`, sans `enforceConstraints`) : 35 °C y est accepté.

Une **scène** qui viole déjà une contrainte imposée n’est **pas chargée** (même exemple, *Lentille B* mise à 27 °C dans la scène) :

```text
Erreur de modèle :
  …\labo-contraintes.xrs.json — instances[1] : contrainte imposée Lentille.constraints[0] « self.regle implies self.temperature <= 25 » vaudrait false pour Lentille B (obj-1)
Serveur non démarré : l’état initial viole une contrainte imposée (enforceConstraints) : corrigez la scène ou la contrainte (option DOMAIN=…\labo-contraintes.xrm.json).
```

Le banc d’essai ([chapitre 7d](07d-tester-un-domaine.md)) le dit avant : `npm run bench -- docs/guide/exemples/labo-contraintes.xrm.json` donne « ✔ OK » et, dans *Instanciation*, « 6 réglages joué(s) sur 1 objet : 4 refusé(s) pour contrainte imposée, exactement ceux que le modèle prévoit » ; une scène fautive y est une erreur « contrainte IMPOSÉE … le serveur refusera de charger cette scène ».

### Imposer une procédure (le serveur refuse ce qu’aucune étape n’attend)

Une procédure (« prendre une lentille, la déclarer réglée, la poser ») est par défaut seulement **observée** : un participant peut faire autre chose, c’est compté comme un détour. Avec `enforceSteps: true`, la procédure demande au serveur de l’**imposer** : pendant une exécution, une sélection, une désélection ou un réglage qu’aucune étape active n’attend est **refusé**, rien n’est appliqué (détail : [docs/10](../10-activites-et-procedures.md) § 11). Exemple livré `docs/guide/exemples/labo-procedure.xrm.json` (le laboratoire, avec un rôle `Operateur` qui prend, règle et pose) :

```json
{ "id": "Calibrer", "mode": "individual", "enforceSteps": true, "timeLimitSec": 300, "steps": [
  { "id": "Prendre", "role": "Operateur", "action": "user.select", "on": "Lentille", "post": ["self.holder = actor"], "next": ["Regler"] },
  { "id": "Regler", "role": "Operateur", "action": "setProperty:regle", "on": "Lentille", "pre": ["self.holder = actor"], "preText": ["tenir la lentille"], "post": ["self.regle"], "next": ["Poser"] },
  { "id": "Poser", "role": "Operateur", "action": "user.deselect", "on": "Lentille", "pre": ["self.holder = actor"], "next": [] } ] }
```

Exemple rejoué (serveur démarré sur ce domaine, données temporaires ; l’administration démarre `Calibrer` ; un joueur simulé « Alice ») :

1. Alice vise le *Miroir* et le sélectionne : l’étape attendue est « Prendre » une *lentille* → **refusé**, le miroir reste libre.
2. Elle prend *Lentille A* : accepté. Elle règle *Température* à 22 : **refusé** (« Regler » attend *Réglée*) ; elle repose la lentille : **refusé** aussi.
3. Elle coche *Réglée*, puis repose la lentille : accepté ; l’exécution se termine en succès, et plus rien n’est refusé ensuite.

```text
[info] [server] Procédures : Calibrer (individual, imposée), InspectionVR (individual, imposée)
[info] [activity] Procédure « Calibrer » démarrée (run-1) : Alice
[warn] [procedure] <Alice> Action « select » refusée — procédure imposée « Calibrer » : sélectionner Miroir n’est pas permis maintenant ; étape attendue : « Prendre » (user.select sur Lentille, rôle Operateur)
[info] [interaction] <Alice> Alice sélectionne Lentille A
[warn] [procedure] <Alice> Action « setParam » refusée — procédure imposée « Calibrer » : régler « temperature » de Lentille A n’est pas permis maintenant ; étape attendue : « Regler » (setProperty:regle sur Lentille, rôle Operateur)
[warn] [procedure] <Alice> Action « deselect » refusée — procédure imposée « Calibrer » : désélectionner Lentille A n’est pas permis maintenant ; étape attendue : « Regler » (setProperty:regle sur Lentille, rôle Operateur)
[info] [interaction] <Alice> Alice règle Lentille A : regle = true
[info] [interaction] <Alice> Alice désélectionne Lentille A
[info] [activity] Procédure « Calibrer » (run-1) terminée : success, 3 étape(s), 1.9 s, 0 détour(s), 3 action(s) refusée(s) (procédure imposée)
```

Alice voit le même message dans son journal (et en bulle dans le casque) ; chaque refus est **enregistré** (`deny` avec `cause: "procedure"`, la procédure et les étapes attendues) et l’analyse les compte par procédure, par étape, par appareil (colonne `refusals` de `procedures.csv` et `steps.csv`). Ne sont **pas** concernés : un joueur arrivé après le démarrage (il n’a pas d’exécution), l’administration (`a:set` passe toujours), le MetaAdmin. Un agent suit la même règle qu’un joueur ; celui de l’exemple (`OperateurPoste`, qui suit la procédure) termine `Calibrer` sans aucun refus (empreinte `91789452`, 4 actions : `node docs/guide/exemples/empreinte-agents.mjs docs/guide/exemples/labo-procedure Calibrer poste1 60`). La procédure `InspectionVR` est imposée **et** exige un casque XR : depuis un ordinateur, la prise de la lentille est refusée (« appareil requis : casque XR »), alors qu’une procédure seulement observée l’aurait acceptée et marquée.

**Attention aux blocages.** L’imposition ne fait que **retirer** des possibilités : la contrainte imposée de la lentille (≤ 25 °C une fois réglée, section précédente) s’applique en plus. Si Alice tient une lentille à 27 °C pendant « Regler », cocher *Réglée* est refusé par la contrainte, et la poser par la procédure : seuls le délai (`timeLimitSec`), l’arrêt de la procédure ou l’administration (qui ramène la température) la débloquent. Donnez toujours un délai à une procédure imposée.

Le banc d’essai ([chapitre 7d](07d-tester-un-domaine.md)) : `npm run bench -- docs/guide/exemples/labo-procedure.xrm.json` donne, dans *Procédures*, « 2 procédures imposées jouée(s) : 2/2 action(s) hors étape refusée(s), 2/2 action(s) attendue(s) acceptée(s), appareil inadapté refusé : 1/1 » ; une étape imposée que personne ne peut faire (rôle jamais affecté, droit manquant…) y est une **erreur** (« enforced-dead-end »).

### Faire bouger la scène (actions 3D des machines)

Une machine active peut **déplacer** un objet (`move`), en **faire apparaître** un (`spawn`), en **faire disparaître** un (`despawn`) et **jouer un clip** d’un modèle animé (`playClip`) — lot M3, détail : [docs/09](../09-comportements-et-contraintes.md) § 10. Exemple livré `docs/guide/exemples/labo-actions3d.xrm.json` : tenir la poignée du *Tiroir* le fait glisser de 40 cm, la lâcher le referme ; chaque pression sur le *Distributeur* fait apparaître un *Échantillon* 40 cm au-dessus ; un échantillon lâché est jeté.

```json
{ "kind": "move", "z": 0.4, "relative": true }
{ "kind": "spawn", "class": "Echantillon", "y": 0.4, "label": "Échantillon de {{event.user.name}}" }
{ "kind": "despawn" }
{ "kind": "playClip", "clip": "Ouvrir", "once": true }
```

Exemple rejoué (serveur démarré sur ce domaine, données temporaires ; un joueur simulé « Alice » prend et lâche le tiroir, puis le distributeur, puis l’échantillon apparu) :

```text
[info] [server] Comportements : machine(s) active(s) Glisse, Distribue, Jetable — la sélection est exécutée par le modèle
[info] [interaction] <Alice> Alice sélectionne Tiroir
[info] [interaction] <Alice> Alice désélectionne Tiroir
[info] [behavior] La machine fait apparaître Échantillon de Alice (Echantillon)
[info] [interaction] <Alice> Alice sélectionne Distributeur
[info] [interaction] <Alice> Alice désélectionne Distributeur
[info] [interaction] <Alice> Alice sélectionne Échantillon de Alice
[info] [behavior] La machine retire Échantillon de Alice
[info] [interaction] <Alice> Alice désélectionne Échantillon de Alice
```

Les joueurs reçoivent, dans l’ordre : le tiroir en `[-1, 0.8, -1.6]` puis de nouveau en `[-1, 0.8, -2]` (ils le voient glisser, comme un objet déplacé par l’administration), l’échantillon `obj-2` en `[1, 1.4, -2]`, puis son retrait. Tout est **enregistré** (`scene`, `cause: "model"`) et l’analyse les compte (`modelActions` : apparitions par classe, durée de vie des objets jetés). Le monde sauvegardé garde ce que les machines ont fait.

À savoir :

- Une action 3D qui **échoue** (position hors du monde, cible qui n’est pas un objet, clip demandé à une simple forme, monde plein à 200 objets) annule **tout** l’événement, comme les autres actions ; au plus 8 apparitions et 8 retraits par événement.
- `playClip` ne vaut que pour un objet **modèle animé** (`representation.kind: "model"`, `category: "animated"`, modèle importé avec ses clips) ; `once: true` le joue une fois chez tous les joueurs au même instant. L’exemple n’en contient pas (il faudrait un modèle importé) : voir la machine de docs/09 § 10.1.
- Les objets apparus ont **leur machine** dès leur apparition. Une machine qui fait apparaître des objets sans que rien ne les retire les accumule : le banc d’essai le signale (« spawn-never-removed »).
- Le banc d’essai : `npm run bench -- docs/guide/exemples/labo-actions3d.xrm.json` donne dans *Comportements* « actions 3D vues par un joueur : 2 apparitions (spawn), 1 disparition (despawn), 1 objet déplacé(s) (move), 0 clip changé(s) (playClip) ».

### Aller plus loin dans l’écriture

- Types de propriété (`bool`, `int`, `float`, `string`, `enum`, `color`, `ref`), intervalles, `valueLabels`, ce que génère l’interface pour chacun : [docs/07](../07-guide-modelisation-de-domaine.md) § 9.
- Gardes, contraintes et machines à états : [docs/09](../09-comportements-et-contraintes.md) ; procédures : [docs/10](../10-activites-et-procedures.md) ; agents : [docs/11](../11-agents.md) ; générateurs : [docs/12](../12-generateurs.md).
- Attacher un modèle 3D à une classe (`class=` dans le nom du nœud) : [7e](07e-importer-une-scene-fbx.md).
- **Voir un domaine en image** (classes, machines à états, procédures en couloirs par rôle) : `npm run diagrams -- docs/guide/exemples/labo.xrm.json --out labo-diagrammes.md` ; chaque domaine livré a déjà sa page dans la documentation HTML (`npm run docs`, groupe « Diagrammes générés »). Les diagrammes sont **générés** depuis le domaine validé : ils ne peuvent pas diverger du fichier.

## 5. Décrire un monde existant : `npm run derive`

Pour obtenir un domaine **à partir d’un monde déjà construit** (par exemple celui que vous avez édité dans l’administration), l’outil `derive` lit un `world.json` et écrit un modèle et une scène, puis **vérifie** qu’ils reconstruisent **exactement** le monde. Sur le monde d’origine (sans rien écrire) :

```powershell
npm run derive -- --default --dry
```

```text
Monde analysé : 24 objets
Modèle dérivé : 7 classes concrètes + 2 classes mères, 17 instance(s) avec surcharges, 1 générateur(s)
   Cube                     ← Interactable   4 instance(s), 3 avec surcharges
   Sphere                   ← Interactable   4 instance(s), 3 avec surcharges
   …
✓ vérification : M1 + M0 reconstruisent exactement le monde d'origine (objets, paramètres, réglages)
```

Sans `--dry`, `npm run derive` lit `data/world.json` (en **lecture seule**) et écrit `data/derived/monde-derive.xrm.json` et `.xrs.json` : ce dossier fait partie de la bibliothèque, le domaine apparaît donc tout de suite dans **Domaines…**. Options : `npm run derive -- mon-monde.json --name mon-domaine --out dossier`. Essayé sur une copie d’un monde de 27 objets (modèles importés compris) : « 10 classes concrètes + 3 classes mères » et la vérification est réussie. Code de sortie 0 (réussi), 1 (modèle invalide ou monde différent), 2 (fichier ou argument invalide).

> Un monde aux matériaux variés donne **beaucoup de classes** (une par signature de matériau et d’animation) : exact mais bavard. Un domaine dérivé sert de point de départ qu’on simplifie à la main.

## 6. Importer un modèle UML (XMI)

Un domaine peut aussi s’écrire dans un **modeleur UML** (Papyrus, Modelio…) avec un petit **profil UML** (stéréotypes `«entityClass»`, `«composition»`, `«roleClass»`…), puis s’importer. Essayé sur la fixture `test/fixtures/xmi/modelio-labo.xmi` :

```powershell
npm run xmi -- test/fixtures/xmi/modelio-labo.xmi --out "$env:TEMP\xmi" --name labo-modelio
```

```text
Conversion XMI → domaine XR-VEM (modelio-labo.xmi)
  6 classe(s) dont 1 abstraite(s), 12 propriété(s), 2 relation(s), 0 contrainte(s), 2 énumération(s)
  1 machine(s) à états (4 états, 4 transitions), 6 rôle(s), 1 agent(s), 0 instance(s) dans la scène
  Profil XR-VEM : appliqué («entityClass» × 5, «agentClass» × 1, «roleClass» × 2, «topologicalProperty» × 1, «xrProperty» × 3, «composition» × 1)
Stéréotypes manquants (1) :
   • Class « Microscope » : «entityClass» absent (ligne 61) — convertie quand même
Éléments ignorés (6) :   …
Avertissements (9) :     …
✓ domaine valide (validateDomain)
Écrit : …\labo-modelio.xrm.json, .xrs.json, .conversion.json, .conversion.txt
```

Le convertisseur est **tolérant** : ce qu’il ne comprend pas est **ignoré et listé** dans le rapport (éléments ignorés, stéréotypes manquants, avertissements : ici un intervalle inversé, un type inconnu, une action hors vocabulaire…). Il est aussi **sûr** : un fichier XMI est lu par un analyseur XML borné ; essayé sur un fichier piégé (`test/fixtures/xmi/hostile-xxe.xmi`), il refuse (`✗ Conversion impossible : déclaration « <!DOCTYPE » refusée : les DTD et les entités sont interdites`, ligne 3 colonne 1).

Puis on vérifie et on charge comme un autre domaine :

```powershell
npm run derive -- --verify "$env:TEMP\xmi\labo-modelio.xrm.json" "$env:TEMP\xmi\labo-modelio.xrs.json"
```

```text
✓ domaine « labo-modelio » (6 classes) et scène (0 instances) valides → monde de 0 objets
```

Le banc d’essai (`--static`) classe ce domaine en « avertissement » : sa scène est vide (« le monde construit ne contient aucun objet »). C’est le rôle du banc : dire ce qui manque avant le chargement.

L’export inverse écrit un XMI minimal à partir d’un domaine : `npm run xmi -- --export domains/monde-initial.xrm.json --out dossier` (écrit `monde-initial.xmi` ; les procédures et générateurs ne sont pas exportés).

> **Limite importante.** Les deux XMI d’exemple sont **écrits à la main « dans le style »** de Papyrus et de Modelio : **aucun vrai export** de ces logiciels n’a été lu, et le modeleur n’est pas encore choisi. Le premier vrai export demandera sans doute des ajustements du profil. La spécification du profil est dans [docs/08](../08-profil-uml-et-import-xmi.md).

## 7. Faire écrire un domaine par un assistant conversationnel

Vous pouvez aussi **décrire l’environnement en français** et faire écrire le domaine et la scène par l’assistant conversationnel de votre choix. **L’application n’appelle aucun modèle de langage et n’envoie rien** : vous copiez une consigne, vous collez la réponse dans un fichier, et un outil la vérifie.

```powershell
npm run llm-prompt -- --fichier docs/guide/exemples/generation/02-atelier-roles/description.txt --out consigne.txt
```

Collez le contenu de `consigne.txt` dans l’assistant, enregistrez sa réponse telle quelle (texte et blocs de code compris) dans un fichier, puis :

```powershell
npm run llm-check -- docs/guide/exemples/generation/02-atelier-roles/reponse-1.txt --retour retour.txt
```

```text
Résultat : ✗ NON VALIDE — domaine « atelier »
Erreurs (5) :
  ✗ [validateur] domaine › classes[1].properties[0].range : min supérieur à max
  ✗ [validateur] domaine › classes[1].properties[0].writableBy[0] : rôle inconnu : « Technicien »
  …
```

La réponse est relue comme un document hostile (taille, profondeur, `__proto__`, code, actions non enregistrées refusés). Recollez le **retour d’erreurs** (`retour.txt`) dans la conversation ; l’assistant renvoie une réponse corrigée, que vous vérifiez de même. Quand elle est valide, l’outil écrit le domaine et la scène dans un dossier de sortie (par défaut `generation-sortie` du dossier courant, `--out` pour un autre) et affiche les commandes suivantes : banc d’essai complet, puis `DOMAIN=`. **Rien n’est chargé** sans vous.

> **Confidentialité.** Ce que vous collez dans un assistant part chez son éditeur : ne mettez dans la description ni nom de participant, ni enregistrement de session, ni rien de `data/`.

Le jeu d’essai livré (`docs/guide/exemples/generation/`) contient des réponses **écrites à la main** pour exercer l’outil : il ne mesure pas un vrai assistant. Détails, bornes, mesure (`npm run llm-eval`) et schéma JSON du métamodèle (`npm run m2-schema`) : [docs/18](../18-generation-assistee.md). **Aucun vrai modèle de langage n’a été interrogé** pour écrire ce guide. Un exemple complet — générer, tester, charger, jouer en casque XR, imposer la procédure, analyser — est rejoué au [chapitre 7f](07f-de-la-description-a-l-analyse.md).

Ensuite : [6 — Rôles, droits et appareils](06-roles-droits-appareils.md).
