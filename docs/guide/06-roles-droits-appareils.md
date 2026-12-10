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

**Ce que le serveur en fait aujourd’hui : l’enregistrer, rien d’autre.**

- il **normalise** (vocabulaire fermé, valeur inconnue → `other`, capacités filtrées sur une liste blanche) ;
- il **enregistre** la classe et le mode (`join`, `mode`) — **jamais l’agent utilisateur complet** ;
- il **analyse** : temps passé par mode, et la section « Par appareil et par mode » (distance, téléportations, immobilité, sélections, réglages, réussite et durée des procédures) ; colonnes `device_kind`, `mode_desktop_s`, `mode_vr_s`, `mode_ar_s` en fin de `joueurs.csv` ([chapitre 7a](07a-experience-recherche-de-cibles.md)) ;
- il **n’en tire aucun droit ni aucun comportement** : un appareil est *déclaré*, donc jamais cru pour un droit. Le banc d’essai le vérifie : « mêmes droits, mêmes résultats » pour les six combinaisons appareil / mode.

Vérifié ici : un navigateur de bureau en **émulation mobile** (agent « Android 14, Pixel 8 ») est reconnu `smartphone`, avec les capacités `pointer:touch` et `locomotion:touch-joystick` ; les participants simulés du chapitre 7a ont déclaré `computer`, `smartphone` et `xr-headset`. **Non vérifié** : un vrai casque, un iPhone, un iPad, une tablette Android réels.

Les adaptations de l’interface ou des droits selon l’appareil **n’existent pas encore** : elles sont « à décider » dans [`todo/stereotype-utilisateur-systeme.md`](../../todo/stereotype-utilisateur-systeme.md) (voir le [chapitre 10](10-limites-et-suite.md)). Détails techniques : [docs/15](../15-appareil-utilisateur-systeme.md).

Ensuite : les scénarios de bout en bout, en commençant par [7a — Recherche de cibles](07a-experience-recherche-de-cibles.md).
