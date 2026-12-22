# 6 — Rôles, droits et appareils

[← Guide](../00-guide-utilisateur.md) · précédent : [5 — Environnements (domaines)](05-environnements-domaines.md) · suivant : [7a — Recherche de cibles](07a-experience-recherche-de-cibles.md)

**Public** : le développeur d’un domaine et l’expérimentateur qui veut limiter ce que les participants peuvent faire.

## 1. Les rôles

Un **rôle** dit ce qu’un acteur *est* dans le domaine ; il porte une liste d’**actions permises** (`allowedActions`). Les sessions du serveur tiennent des rôles standard :

| Rôle | Tenu par | Actions du domaine d’exemple |
|---|---|---|
| `Participant` | tout joueur (humain **ou agent**) | `select`, `deselect`, `hover`, `point`, `setParam`, `setColor`, `rename`, `agent` |
| `Editeur` | un humain à qui l’administrateur a donné le droit | `addObject`, `removeObject` (pupitre 3D) |
| `Admin` | l’interface d’administration | les 13 actions d’administration (`a:add`, `a:set`, …, `a:domain`) |
| `Moniteur` | l’interface de monitoring | `observe`, `record` |
| `MetaAdmin` | l’administration ouverte avec `?level=meta` | `a:bench`, `a:testsession` ([7d](07d-tester-un-domaine.md)) |

Les **actions** forment un **vocabulaire fermé** : celles des messages des joueurs et des agents, celles de l’administration (préfixe `a:`) et celles du monitoring. La liste complète est donnée au [chapitre 8](08-reference-rapide.md).

## 2. La matrice des droits : `npm run roles`

L’outil affiche **qui peut quoi** pour un domaine (rôle × action) :

```powershell
npm run roles -- domains/monde-initial.xrm.json
```

```text
Domaine « monde-initial » — 4 rôle(s)

action         Participant  Editeur      Admin        Moniteur   
               8 act.       2 act.       13 act.      2 act.     
── joueurs et agents ──────────────────────────────────────────────
select         ✓            ·            ·            ·          
deselect       ✓            ·            ·            ·          
hover          ✓            ·            ·            ·          
setParam       ✓            ·            ·            ·          
addObject      ·            ✓            ·            ·          
…
── administration ─────────────────────────────────────────────────
a:add          ·            ·            ✓            ·          
…
── monitoring ─────────────────────────────────────────────────────
observe        ·            ·            ·            ✓          
record         ·            ·            ·            ✓          
── niveau modèle (MetaAdmin) ──────────────────────────────────────
a:bench        ·            ·            ·            ·          
a:testsession  ·            ·            ·            ·          

Lecture : « tout » = rôle sans restriction (liste vide) ; « ✓ » = permis ; « · » = refusé. Un acteur cumule les droits de tous ses rôles (union).
Jamais refusé : a:domain (rôle Admin). Jamais contrôlés : hello, pose, log, ping, stats, mode.
```

(Sortie abrégée ; l’outil donne aussi `--json` pour une machine.) Code de sortie 0 (domaine valide), 1 (invalide), 2 (usage).

## 3. La règle

| Liste `allowedActions` du rôle | Effet |
|---|---|
| **absente** ou **vide** | le rôle est **sans restriction** : tout est permis |
| **non vide** | **seules** ces actions sont permises |

Et :

- un acteur qui tient **plusieurs rôles** (ceux de sa session et ceux que la scène lui affecte par `assignments`) peut faire tout ce que **l’un** d’eux permet (union) ;
- **sans domaine, tout est permis**, comme avant ;
- un nom hors vocabulaire dans la liste est un **avertissement**, pas une erreur ; il est **ignoré** — attention : une liste non vide sans aucune action connue interdit **tout** à ce rôle ;
- l’action **`a:domain` n’est jamais refusée à l’administrateur** : une erreur de modèle ne peut pas l’enfermer dehors (il peut toujours charger un domaine corrigé ou « sans domaine »).

> **Migration.** Un domaine **dérivé avant le lot 2** porte une ancienne liste courte pour `Participant` (`select`, `deselect`, `setParam`) qui retirerait `hover`, `point`, `setColor`, `rename` et `agent` aux joueurs. Le banc d’essai le signale (« domaine dérivé avant le lot 2 ? régénérez-le »). Remède : relancer `npm run derive` ou `npm run xmi`, ou compléter la liste.

## 4. Un exemple concret : des visiteurs qui ne touchent à rien

Le domaine `docs/guide/exemples/labo-visite` est le laboratoire du [chapitre 5](05-environnements-domaines.md) où `Participant` n’a que quatre actions :

```json
{ "id": "Participant", "actorKind": "any", "allowedActions": [ "hover", "point", "setColor", "rename" ] }
```

```powershell
npm run roles -- docs/guide/exemples/labo-visite.xrm.json
```

```text
action         Participant  Editeur      Admin        Moniteur   
               4 act.       tout         tout         tout       
select         ·            tout         tout         tout       
deselect       ·            tout         tout         tout       
hover          ✓            tout         tout         tout       
point          ✓            tout         tout         tout       
setParam       ·            tout         tout         tout       
setColor       ✓            tout         tout         tout       
rename         ✓            tout         tout         tout       
```

Les trois autres rôles n’ont pas de liste : ils sont « tout » (ce que l’on voit, c’est la règle « liste absente = tout permis »).

**Ce que voit un joueur** (rejoué sur un serveur qui charge ce domaine) :

- le message de bienvenue du serveur lui apprend ses droits : `roles = ["Participant"]`, `actions = ["hover", "point", "rename", "setColor"]` ;
- **dans le navigateur** : il peut viser une lentille, l’info-bulle affiche seulement son **nom** (« Lentille B »), mais un **clic ne la sélectionne pas** : pas de halo, pas de « tenu par vous », pas de panneau de réglage, aucune ligne au journal (le client ne propose pas ce que le serveur refuserait) ;
- **si un client modifié envoyait quand même `select`**, le serveur répond `{"t":"deny","id":"obj-0","reason":"forbidden","action":"select"}` et écrit au journal : `Action « select » refusée (forbidden) : les rôles Participant ne la permettent pas`. **Le serveur reste l’autorité** : l’interface n’est qu’un confort.

Le **banc d’essai** voit le problème avant même le premier joueur : la procédure `Regler` demande `select`, que le rôle n’a pas ; le rapport dit « l’étape est infaisable : ajoutez « select » à allowedActions du rôle » ([chapitre 7d](07d-tester-un-domaine.md)).

Les droits **s’ajoutent** aux autres règles : `writableBy` (qui peut modifier **une propriété**), la règle du propriétaire (on ne règle que l’objet **qu’on tient**, sinon `not-owner`) et le droit d’éditeur. Il faut **tous** les satisfaire. Détails : [docs/16](../16-droits-par-role.md).

## 5. L’appareil de l’utilisateur

Le client **déclare** de quel système il se sert, estimé d’après le navigateur (agent utilisateur, écran tactile, WebXR) :

| Classe d’appareil | Exemple |
|---|---|
| `computer` | ordinateur de bureau ou portable |
| `smartphone` | téléphone |
| `tablet` | tablette |
| `xr-headset` | casque Quest, Pico (**les casques ne sont pas distingués entre eux** ; aucun modèle n’est gardé) |
| `other` | tout le reste, ou une valeur inconnue |

et un **mode** : `desktop` (page 2D), `vr`, `ar`. Un casque qui ouvre la page en 2D est donc `xr-headset` en mode `desktop`, puis `xr-headset` en mode `vr` après « Entrer en VR ».

**Ce que le serveur en fait.**

- il **normalise** (vocabulaire fermé, valeur inconnue → `other`, capacités filtrées sur une liste blanche) ;
- il **enregistre** la classe et le mode (`join`, `mode`) — **jamais l’agent utilisateur complet** ;
- il **analyse** : temps passé par mode, et la section « Par appareil et par mode » (distance, téléportations, immobilité, sélections, réglages, réussite et durée des procédures) ; colonnes `device_kind`, `mode_desktop_s`, `mode_vr_s`, `mode_ar_s` en fin de `joueurs.csv` ([chapitre 7a](07a-experience-recherche-de-cibles.md)) ;
- **depuis le lot B**, un domaine peut **limiter un rôle à certains appareils** et lire l’appareil dans ses règles (§ 6 ci-dessous) ;
- **il ne donne jamais un droit de plus à cause de l’appareil** : un appareil est *déclaré*, donc jamais cru pour *accorder*. Il peut seulement **retirer** un rôle, ou **adapter** une règle du modèle.

Vérifié ici : un navigateur de bureau en **émulation mobile** (agent « Android 14, Pixel 8 ») est reconnu `smartphone`, avec les capacités `pointer:touch` et `locomotion:touch-joystick` ; les participants simulés du chapitre 7a ont déclaré `computer`, `smartphone` et `xr-headset`. **Non vérifié** : un vrai casque, un iPhone, un iPad, une tablette Android réels.

Depuis le **lot C**, un domaine peut aussi **adapter l’interface** selon l’appareil (taille de l’info-bulle et du pupitre, retour de survol, pointage, vitesses, aide) et exiger une **capacité** pour modifier une propriété : § 7 ci-dessous. L’**aide** du bas de l’écran suit toujours la classe d’appareil et le mode (clavier / souris, toucher, manettes en VR, AR), même sans domaine.

## 6. Limiter un rôle à un appareil (exemple rejouable)

Le domaine `docs/guide/exemples/labo-appareils` est le laboratoire de visite du § 4 auquel on ajoute :

- des **classes d’appareil** (`devices`) : `poste` (ordinateur), `casque`, `casque-mains` (qui **étend** `casque` et ajoute `hands:tracking`), `telephone` ;
- un rôle **`Operateur`** (`select`, `deselect`, `setParam`) **tenu seulement depuis un ordinateur ou un casque XR** : `"deviceKinds": ["computer", "xr-headset"]` ;
- une étape de procédure dont la précondition lit l’appareil : `actor.kind = 'agent' or hasCap(actor, 'pointer:mouse') or hasCap(actor, 'pointer:ray6dof')` (un agent n’a pas d’appareil : sans ce `or`, il ne pourrait jamais faire l’étape).

La scène affecte `Operateur` à **tout joueur** (`any-player`). L’appareil décide donc seulement **qui le tient vraiment** :

```powershell
npm run roles -- docs/guide/exemples/labo-appareils.xrm.json
```

```text
action         Participant  Operateur    Editeur      Admin        Moniteur   
               4 act.       3 act.       tout         tout         tout       
select         ·            ✓            tout         tout         tout       
setParam       ·            ✓            tout         tout         tout       
hover          ✓            ·            tout         tout         tout       
…
  Operateur : tenu seulement depuis : computer, xr-headset (appareil DÉCLARÉ par le client : il retire un rôle assigné, il n’en donne jamais ; un appareil non déclaré ne le tient pas)
```

Pour **l’essayer** (domaine chargé au démarrage ; la scène est le fichier `.xrs.json` du même nom) :

```powershell
$env:DOMAIN = "docs/guide/exemples/labo-appareils.xrm.json"; npm start
```

**Ce que voit chaque joueur** (rejoué sur un serveur qui charge ce domaine, avec des clients simulés qui déclarent un ordinateur, un casque et un smartphone, et un client qui ne déclare rien ; la tablette et « autre » suivent la même règle, vérifiée sur la fonction de droits seulement) :

| Appareil déclaré | `actions` dans le message de bienvenue | Un `select` |
|---|---|---|
| ordinateur ou casque XR | `deselect`, `hover`, `point`, `rename`, `select`, `setColor`, `setParam` | permis |
| smartphone, tablette, autre, **ou rien** (client ancien) | `hover`, `point`, `rename`, `setColor` seulement | refusé : `{"t":"deny","reason":"forbidden","action":"select","cause":"device","roles":[{"role":"Operateur","deviceKinds":["computer","xr-headset"]}]}` |

Le journal du serveur le dit : `Action « select » refusée (forbidden) : les rôles Participant ne la permettent pas ; rôle Operateur non tenu depuis cet appareil (smartphone ; réservé à : ordinateur, casque XR)`. Le message de bienvenue d’un smartphone porte aussi `inactiveRoles: [{ role: "Operateur", deviceKinds: [...] }]`, et un ordinateur qui **entre en VR** (il déclare alors `xr-headset`) reçoit un message `perm` quand ses rôles changent.

À retenir :

- **Un rôle non tenu ne devient jamais « tout ».** Un rôle à liste d’actions **vide** (donc « tout ») réservé aux ordinateurs ne donne **rien** depuis un téléphone ; un joueur qui n’a plus **aucun** rôle n’a **aucun** droit.
- **Ce n’est pas un verrou.** L’appareil est déclaré par le client : un client qui ment peut se déclarer casque et tenir `Operateur` — mais seulement parce que **vous l’avez assigné à tous**. Il ne gagne ni droit d’éditeur, ni droit d’administration, ni aucun rôle que la scène ne lui donne pas. **Pour interdire quelque chose à quelqu’un, ne le lui assignez pas.**
- **Agents et interfaces** (administration, monitoring) n’ont pas d’appareil : leurs rôles sont tenus comme avant.
- Le **banc d’essai** ([chapitre 7d](07d-tester-un-domaine.md)) décrit ces rôles, **avertit** d’un rôle que plus aucun appareil déclaré ne peut tenir, et vérifie qu’aucun appareil n’a **plus** de droits qu’un acteur sans filtre d’appareil.

Le fichier `docs/guide/exemples/labo-appareils.xrm.json` en entier (il est **identique** à ce qui est montré ici, un test le vérifie) :

<!-- verifie: domaine -->
```json
{
  "format": "xr-vem-domain",
  "version": 1,
  "id": "labo-appareils",
  "name": "Laboratoire (appareils)",
  "description": "Variante de « labo-visite » : les visiteurs regardent et pointent depuis n’importe quel appareil ; le rôle Operateur (select, setParam) n’est tenu que depuis un ordinateur ou un casque XR. L’appareil est DÉCLARÉ par le client : il retire un rôle assigné, il n’en donne jamais.",
  "organisation": {
    "roles": [
      {
        "id": "Participant",
        "actorKind": "any",
        "allowedActions": [
          "hover",
          "point",
          "setColor",
          "rename"
        ]
      },
      {
        "id": "Operateur",
        "actorKind": "any",
        "deviceKinds": [
          "computer",
          "xr-headset"
        ],
        "allowedActions": [
          "select",
          "deselect",
          "setParam"
        ],
        "description": "Prend et règle les objets ; tenu seulement depuis un ordinateur ou un casque XR (un écran tactile est trop imprécis pour la tâche)."
      },
      {
        "id": "Editeur",
        "actorKind": "human"
      },
      {
        "id": "Admin",
        "actorKind": "human"
      },
      {
        "id": "Moniteur",
        "actorKind": "human"
      }
    ],
    "procedures": [
      {
        "id": "Regler",
        "description": "Prendre la lentille puis la déclarer réglée (rôle Operateur).",
        "mode": "individual",
        "steps": [
          {
            "id": "Prendre",
            "role": "Operateur",
            "action": "user.select",
            "on": "Lentille",
            "description": "Visez la lentille et sélectionnez-la.",
            "next": [
              "Declarer"
            ]
          },
          {
            "id": "Declarer",
            "role": "Operateur",
            "action": "setProperty:regle",
            "on": "Lentille",
            "description": "Réglez « Réglée » sur la lentille que vous tenez.",
            "pre": [
              "self.holder = actor",
              "actor.kind = 'agent' or hasCap(actor, 'pointer:mouse') or hasCap(actor, 'pointer:ray6dof')"
            ],
            "next": []
          }
        ]
      }
    ]
  },
  "classes": [
    {
      "id": "Entite",
      "abstract": true,
      "properties": [
        {
          "name": "regle",
          "type": "bool",
          "label": "Réglée",
          "default": false,
          "writableBy": [
            "Operateur",
            "Admin"
          ]
        },
        {
          "name": "temperature",
          "type": "float",
          "label": "Température",
          "unit": "°C",
          "range": [
            -10,
            40
          ],
          "default": 20,
          "writableBy": [
            "Operateur",
            "Admin"
          ]
        }
      ]
    },
    {
      "id": "Lentille",
      "extends": "Entite",
      "representation": {
        "shape": "sphere",
        "s": 0.3,
        "material": {
          "color": "#9fd8ff",
          "opacity": 0.6
        }
      }
    },
    {
      "id": "Miroir",
      "extends": "Entite",
      "representation": {
        "shape": "box",
        "s": 0.4,
        "material": {
          "color": "#cfd8dc"
        }
      }
    }
  ],
  "devices": [
    {
      "id": "poste",
      "kind": "computer",
      "capabilities": [
        "pointer:mouse",
        "locomotion:keyboard",
        "text-input",
        "display:2d"
      ],
      "tags": [
        "bureau"
      ]
    },
    {
      "id": "casque",
      "kind": "xr-headset",
      "capabilities": [
        "pointer:ray6dof",
        "locomotion:teleport",
        "hands:controllers",
        "display:stereo",
        "haptics"
      ]
    },
    {
      "id": "casque-mains",
      "extends": "casque",
      "capabilities": [
        "hands:tracking"
      ],
      "description": "Casque à suivi des mains : mêmes capacités que « casque », plus hands:tracking."
    },
    {
      "id": "telephone",
      "kind": "smartphone",
      "capabilities": [
        "pointer:touch",
        "locomotion:touch-joystick",
        "display:2d"
      ]
    }
  ]
}
```

Et sa scène, `docs/guide/exemples/labo-appareils.xrs.json` :

<!-- verifie: scene -->
```json
{
  "format": "xr-vem-scene",
  "version": 1,
  "domain": "labo-appareils",
  "name": "Paillasse (appareils)",
  "instances": [
    {
      "id": "obj-0",
      "class": "Lentille",
      "label": "Lentille A",
      "p": [
        -1,
        1.2,
        -2
      ],
      "values": {
        "regle": false,
        "temperature": 21
      }
    },
    {
      "id": "obj-1",
      "class": "Lentille",
      "label": "Lentille B",
      "p": [
        0,
        1.2,
        -2
      ],
      "values": {
        "temperature": 24.5
      }
    },
    {
      "id": "obj-2",
      "class": "Miroir",
      "label": "Miroir",
      "p": [
        1,
        1.2,
        -2
      ]
    }
  ],
  "assignments": [
    {
      "role": "Participant",
      "who": "any-player"
    },
    {
      "role": "Operateur",
      "who": "any-player"
    },
    {
      "role": "Admin",
      "who": "admin"
    },
    {
      "role": "Moniteur",
      "who": "monitor"
    }
  ]
}
```

## 7. Adapter l’interaction à l’appareil (exemple rejouable)

Le domaine `docs/guide/exemples/labo-interaction` (variante de `labo-appareils`) montre ce que le domaine peut **adapter** selon l’appareil déclaré. Rien de ce qui suit ne donne un droit : ce sont des réglages d’interface, et une restriction d’écriture.

**1. Des réglages par appareil** (`interaction.byDevice`, extrait) :

```json
"interaction": {
  "byDevice": {
    "smartphone":   { "tooltipScale": 1.4, "hoverFeedback": false, "morph": false, "panelScale": 1.4, "lookSpeed": 1.5 },
    "xr-headset":   { "tooltipScale": 1.3, "panelHeight": 1, "speedScale": 0.8 },
    "casque-mains": { "tooltipScale": 1.5 }
  }
}
```

La clé est une des cinq classes d’appareil, ou l’identifiant d’une classe de `devices[]` (ici `casque-mains`, qui **étend** `casque` : un casque qui déclare le suivi des mains reçoit les réglages de `xr-headset`, puis ceux de `casque`, puis ceux de `casque-mains`). Les neuf réglages (tous bornés ; une valeur hors bornes est une erreur précise au chargement, un réglage inconnu un avertissement) :

| Réglage | Effet |
|---|---|
| `tooltipScale` | taille de l’info-bulle (0,5 à 3 ; 1 = comme avant) |
| `hoverFeedback` | `false` : pas de halo de survol, ni d’impulsion de manette, **ni de diffusion du survol** aux autres joueurs (utile au toucher) |
| `morph` | `false` : l’objet tenu ne change ni de forme ni de taille sur cet appareil |
| `pointing` | `cursor` (sous le curseur ou le doigt, comme avant) ou `ray` (au **centre** de l’écran, avec un réticule ; sans effet en VR / AR) |
| `panelScale`, `panelHeight` | taille (0,5 à 2,5) et hauteur en mètres (0,5 à 2) du pupitre 3D des éditeurs |
| `help` | `false` : pas de texte d’aide en bas de l’écran |
| `lookSpeed`, `speedScale` | sensibilité du regard (0,3 à 3) et multiplicateur de la vitesse choisie (0,5 à 2) |

**2. Une propriété qui exige une capacité** (`Property.editableOn`) : dans l’exemple, la **Note** des lentilles :

```json
{ "name": "note", "type": "string", "label": "Note", "default": "", "writableBy": ["Operateur", "Admin"], "editableOn": ["text-input"] }
```

`writableBy` se lit sur les **rôles effectifs** du joueur : ceux de sa session **et ceux que la scène lui affecte** (ici `Operateur`, donné à tous les joueurs), après le filtre d’appareil — la même résolution que `allowedActions`. Un joueur n’a donc pas besoin de `Participant` dans cette liste.

Sans `editableOn`, une chaîne reste **en lecture seule** dans l’info-bulle, comme avant. Avec `["text-input"]`, elle devient modifiable depuis un appareil qui déclare un clavier (ordinateur, smartphone et tablette en page 2D) : un bouton ouvre une petite fenêtre de saisie. Depuis un casque **en VR** (sans `text-input`) elle s’affiche en lecture seule — « NOTE · EXIGE TEXT-INPUT » — **et le serveur refuse aussi l’écriture** si un client la tente : `{"t":"deny","reason":"forbidden","action":"setParam","cause":"capability","property":"note","needs":["text-input"]}`. Journal du serveur : `Réglage d'objet refusé (forbidden — note : exige la capacité text-input, que cet appareil n'a pas ; appareil : casque XR, capacités déclarées : …)`.

**Pour l’essayer** :

```powershell
$env:DOMAIN = "docs/guide/exemples/labo-interaction.xrm.json"; npm start
```

Puis ouvrez la page sur un ordinateur, et sur un smartphone (ou l’émulation mobile du navigateur : l’info-bulle y est 1,4 fois plus grande, l’aide parle de toucher, le tableau « Commandes » n’a plus les lignes de manettes). Le banc d’essai ([chapitre 7d](07d-tester-un-domaine.md)) **avertit** d’un réglage inconnu et d’une propriété qu’aucun appareil déclaré ne peut modifier, et rejoue les refus par capacité.

**3. La qualité du rendu par appareil** (`representation.byDevice`, lot E) : même forme, mêmes clés (une classe du vocabulaire ou l’identifiant d’une classe de `devices[]`), même héritage que `interaction.byDevice`, mais pour ce qui est **dessiné** et non pour ce qu’on peut faire :

```json
"representation": {
  "byDevice": {
    "smartphone": { "maxPixelRatio": 1, "materials": "light", "animations": "reduced" },
    "tablet":     { "maxPixelRatio": 1.5, "materials": "light" },
    "xr-headset": { "xrScale": 0.8 }
  }
}
```

| Réglage | Effet |
|---|---|
| `maxPixelRatio` | **plafond** du rapport de pixels du rendu 2D (0,5 à 2 ; 2 = comme avant). Un smartphone à écran 3× ne dessine plus que 1 pixel par pixel CSS : 4 fois moins de pixels à calculer, image moins nette |
| `xrScale` | résolution du rendu en VR / AR (0,5 à 1,5 ; 1 = comme avant), lue au **lancement** de la séance immersive |
| `materials` | `full` (comme avant) ou `light` : standard et verni deviennent des matériaux sans reflets, un shader personnalisé une couleur unie |
| `animations` | `full` (comme avant), `reduced` (les mouvements calculés — rotation, ballant, orbite, pulsation — continuent, les clips des modèles s’arrêtent) ou `off` (tout est immobile sur cet appareil) |

Ce sont des réglages de **rendu local** : l’état partagé, les droits et l’enregistrement ne changent pas (un smartphone et un ordinateur voient les mêmes objets aux mêmes endroits, dessinés plus ou moins finement). Le journal du navigateur dit ce qui est appliqué (« Qualité du rendu de cet appareil… »). Dans l’exemple, le **Miroir** est métallique et animé, la **Lentille** vernie : ouvrez la page sur un ordinateur puis dans l’émulation mobile pour comparer. Le banc d’essai **avertit** d’un réglage inconnu (il n’y a pas de réglage d’ombres : l’application n’en dessine aucune).

**À retenir** : les réglages ne viennent que du **domaine** (un client qui joint des « réglages » à sa déclaration n’en reçoit aucun) ; ils sont servis **par appareil**, jamais en bloc ; l’aide du bas de l’écran suit **la classe et le mode** (clavier / souris, toucher, manettes en VR, AR) même sans domaine. Ce qui reste à faire : l’essai sur de vrais appareils ([chapitre 10](10-limites-et-suite.md)). Détail de conception : [docs/15 § 10](../15-appareil-utilisateur-systeme.md) (interaction) et [§ 12](../15-appareil-utilisateur-systeme.md) (qualité du rendu).

## 8. Comparer un poste et un casque, avec des participants simulés (lot D)

Le domaine `docs/guide/exemples/labo-casque` (variante de `labo-appareils`) pousse l’appareil jusqu’au bout : une **procédure qui exige un appareil**, des **agents qui simulent un appareil**, et un banc d’essai qui sait **jouer en tant que casque XR**. Tout ce qui suit est rejoué avec des **participants simulés : ce ne sont pas des personnes**, et aucun casque réel n’a été utilisé.

> **La règle ne change pas.** L’appareil est **déclaré** (ou, pour un agent, **simulé** par le modèle) : il retire un rôle, adapte, **marque** — il ne donne **jamais** un droit. Une étape qui « exige » un appareil est **observée**, pas imposée — sauf si la procédure est elle-même **imposée** (`enforceSteps`, lot M2) : l’action est alors refusée depuis un appareil qui ne convient pas ([chapitre 5](05-environnements-domaines.md), « Imposer une procédure »).

**1. Exiger un appareil dans une procédure** (extrait de `labo-casque.xrm.json`) :

```json
{ "id": "InspectionVR", "deviceKinds": ["xr-headset"], "steps": [
  { "id": "Prendre",   "role": "Operateur", "action": "user.select", "on": "Lentille", "requiresCaps": ["pointer:ray6dof"], "next": ["Inspecter"] },
  { "id": "Inspecter", "role": "Operateur", "action": "setProperty:regle", "on": "Lentille", "pre": ["self.holder = actor"], "next": [] } ] }
```

`deviceKinds` (classes du vocabulaire fermé) et `requiresCaps` (capacités) se posent sur la **procédure** (toutes ses étapes) ou sur une **étape** ; les deux s’ajoutent (une étape ne peut pas lever l’exigence de sa procédure). Ce que le moteur fait :

| Situation | Ce qui se passe |
|---|---|
| l’appareil convient | rien de plus |
| l’appareil ne convient pas (un ordinateur sur une étape « casque ») | le joueur lit « *appareil requis : casque XR (appareil de l’acteur : ordinateur / desktop)* » dans sa carte de tâche ; **s’il fait l’action, l’étape est accomplie** et **marquée** (`step.end.device.ok = false`, `offDevice` dans `procedure.end`) |
| appareil non déclaré (client ancien) | « appareil non déclaré » : jamais « convient » |
| **agent** | un agent ne tente que les étapes faisables depuis son appareil : il reste **bloqué**, avec la raison |

**2. Des agents qui simulent un appareil** (`AgentClass.simulates`, l’une des cinq classes) :

```json
{ "id": "OperateurPoste",  "mode": "procedure", "simulates": "computer",   "perception": { "radius": 30, "fov": 360 } },
{ "id": "OperateurCasque", "mode": "procedure", "simulates": "xr-headset", "perception": { "radius": 30, "fov": 360 } }
```

Un agent « casque » **se téléporte** (capacité `locomotion:teleport`), un agent « ordinateur » **marche** ; `actor.device` et `hasCap` lisent l’appareil simulé ; `interaction.byDevice` adapte sa vitesse (`speedScale`), son regard (`lookSpeed`) et le retour de survol (`hoverFeedback`). **Aucun droit en plus** : un rôle limité aux casques n’est tenu que par l’agent qui simule un casque (sans `simulates`, comme avant : pas d’appareil, rôles tenus comme avant).

**3. L’empreinte** — même scène, même graine, même horloge simulée, même suite d’actions. Rejouez (sans serveur) :

```powershell
node docs/guide/exemples/empreinte-agents.mjs domains/monde-agents TrouverLesCibles scene,verif1,veilleur1 90
node docs/guide/exemples/empreinte-agents.mjs docs/guide/exemples/labo-casque Calibrer poste1,casque1 60
```

Sortie rejouée (Windows, Node 26) :

```text
Robbie         simule : (rien)                locomotion : walk     actions : 4
Verif          simule : (rien)                locomotion : walk     actions : 93
Veilleur       simule : (rien)                locomotion : walk     actions : 1
{"hash":"26fcf322","actions":98,"ends":"TrouverLesCibles:success"}

Poste simulé   simule : computer / desktop    locomotion : walk     actions : 3
Casque simulé  simule : xr-headset / vr       locomotion : teleport actions : 3
{"hash":"615ff158","actions":6,"ends":"Calibrer:success,Calibrer:success"}
```

La première empreinte (`26fcf322`, 98 actions) est **celle d’avant le lot D** : un domaine d’agents **sans** `simulates` n’a pas bougé. La seconde (`615ff158`) est celle de l’exemple **avec** `simulates`.

**4. Comparer sur un serveur** — lancez le domaine, puis le script (la procédure `Calibrer` est la même pour les deux appareils) :

```powershell
$env:DOMAIN = "docs/guide/exemples/labo-casque.xrm.json"; npm start
node docs/guide/exemples/comparer-appareils.mjs --serveur http://localhost:8080 --repetitions 3
```

Sortie rejouée (les durées varient d’une exécution à l’autre : l’horloge est réelle) :

```text
« InspectionVR » : Poste VR (simule : computer) est « blocked » (Prendre (blocked)).

Par appareil (participants SIMULÉS, pas des personnes) :
procédure      appareil simulé       exécutions  réussies  durée d’une réussite (s)  hors appareil
Calibrer       computer (simulé)             3         3                       5.1              –
Calibrer       xr-headset (simulé)           3         3                       2.0              –
InspectionVR   computer (simulé)             1         0                         –              –
InspectionVR   xr-headset (simulé)           1         1                       2.0              0
```

Lecture : sur la même tâche, l’agent qui **marche** met environ 5 s, celui qui **se téléporte** 2 s ; l’agent « ordinateur » ne tente pas l’étape « casque » (bloqué, une exécution non réussie) ; l’agent « casque » la réussit, sans étape « hors appareil ». Dans le monitoring, la section **« Procédures par appareil et par mode »** donne le même tableau (réussites, abandons, durée, détours, étapes faites depuis un appareil qui ne convenait pas) ; les agents qui simulent forment des lignes « (simulé) », **jamais mélangées** aux humains. Ces chiffres décrivent des **programmes**, pas des personnes.

**5. Le banc d’essai** (`npm run bench -- docs/guide/exemples/labo-casque.xrm.json --layers procedures,agents,appareils`) en sortie, abrégée :

```text
✔ Procédures — ok : 2 procédures, 4 étapes analysée(s)
    info   [procédure InspectionVR] jouée par des participants simulés qui simulent : casque XR (la procédure exige un appareil ; participants simulés, pas des personnes)
✔ Agents — ok : 2 classes d’agent, 2 agents dans la scène
    info   [agent OperateurCasque (« Banc OperateurCasque », mode procedure)] simule casque XR et se déplace en « teleport » comme le modèle le prévoit (participant simulé, pas une personne)
⚠ Appareils — avertissement : 2 classes d’appareil, 1 rôle par appareil, …, 2 étapes exigeant un appareil, 2 agents simulant un appareil
    avert. [agent OperateurPoste] ne pourra pas faire l’étape « InspectionVR.Prendre » : son appareil simulé (ordinateur) ne convient pas à ce qu’elle exige
    info   [appareils] « jouer en tant que » joué dans le serveur éphémère (rôle Participant) : casque XR/vr forcé, ordinateur/desktop forcé — appareil imposé par un billet, marqué « test » ; droits identiques à ceux du modèle, jamais plus
```

L’avertissement sur l’agent « ordinateur » est **voulu** ici (c’est le point de comparaison). Le banc signale aussi une procédure qu’**aucun appareil déclaré** ne peut accomplir et un agent qui simule un appareil que `devices[]` ne prévoit pas.

**6. Jouer en tant que casque XR** — dans l’administration au niveau **MetaAdmin** (`/admin?level=meta`), bouton **Banc d’essai…**, lancez le banc, puis dans **« Jouer en tant que… »** : cochez un rôle (`Operateur`), choisissez l’appareil **(forcé)** (menu ou raccourci « en tant que casque XR »), un billet à usage unique s’ouvre dans un nouvel onglet. Les boutons restent **grisés** tant qu’aucun rôle n’est coché, et sans le niveau MetaAdmin. La session est marquée **« TEST »** et **« appareil forcé »** (badge « *SESSION DE TEST · rôle : Operateur · appareil FORCÉ : casque XR / vr* », monitoring, enregistrement, analyse) ; l’appareil forcé **ne se redéclare pas** (ni sa classe ni son mode) et **ne donne aucun droit** : forcez un smartphone avec le rôle `Operateur`, il n’a **aucune** action (le rôle n’est pas tenu depuis un smartphone). Pour ne garder que les vrais participants : `…/analysis?excludeTest=1`.

> **Ce qui n’est pas vérifié.** Aucun casque ni téléphone réels : les clients sont des programmes qui déclarent une classe. L’interface d’administration a été regardée à la main (menu, boutons grisés, billet, badge, monitoring), pas par un test automatisé. Le menu d’appareil de « Jouer en tant que… » et le tableau « Procédures par appareil et par mode » sont montrés au [chapitre 7f](07f-de-la-description-a-l-analyse.md) (figures).

## 9. Récapitulatif : ce que le domaine peut faire de l’appareil

L’appareil intervient à **plusieurs endroits**, jamais pour accorder un droit :

| Ce que l’appareil peut… | Comment le domaine le dit | Où |
|---|---|---|
| **retirer** un rôle assigné | `Role.deviceKinds` | § 6 |
| **adapter** l’interface (taille d’info-bulle, pointage, vitesses…) | `interaction.byDevice` | § 7 |
| **exiger une capacité** pour écrire une propriété | `Property.editableOn` (refus `cause: "capability"`) | § 7 |
| **adapter le rendu** (pixels, matériaux, animations) | `representation.byDevice` | § 7 |
| **marquer** une étape de procédure, ou la refuser dans une procédure **imposée** | `deviceKinds`, `requiresCaps` sur la procédure ou l’étape ; `enforceSteps` | § 8, [chapitre 5](05-environnements-domaines.md) |
| être **lu** par une règle | `actor.device`, `hasCap(actor, …)` dans les expressions | § 6 |

Un appareil peut être **déclaré** (par le navigateur), **forcé** (billet de test) ou **simulé** (agent) ; dans les trois cas, **jamais un droit de plus**. Le refus qui en résulte porte une **cause** lisible (`device`, `capability`, `procedure`) : [chapitre 9](09-depannage.md). Un exemple qui traverse tout (casque forcé, procédure imposée, analyse par appareil) : [chapitre 7f](07f-de-la-description-a-l-analyse.md).

Ensuite : les scénarios de bout en bout, en commençant par [7a — Recherche de cibles](07a-experience-recherche-de-cibles.md).
