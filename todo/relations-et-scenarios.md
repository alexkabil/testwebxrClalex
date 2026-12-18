# Relations d'interaction et scénarios parallèles — notes de reprise

**Statut : proposé, non commencé** (fiche rédigée le 2026-12-18, après lecture de Xareus #FIVE / #SEVEN et de l'article PRISME). Rien n'est décidé : voir « Questions à trancher ».

## D'où vient l'idée

`xr-multi` suit MASCARET (Lab-STICC, ENIB) : domaine en classes UML, organisation en rôles, procédures inspirées des diagrammes d'activité. Une autre école rennaise, l'équipe **Hybrid** (IRISA, INSA Rennes, Inria : Arnaldi, Gouranton, Nouviale), propose avec **Xareus** deux modèles qui couvrent justement deux manques de `xr-multi` :

| Modèle | Ce qu'il apporte | Ce qui manque ici |
|---|---|---|
| **#FIVE** (moteur de relations) | un objet porte **plusieurs types** (« Saisisseur », « Saisissable »…) ; une **relation** relie plusieurs objets par leurs types et se déclenche quand une condition est remplie (marteau + clou → « frapper ») ; le moteur **calcule les relations possibles** et peut les surligner | une interaction ne porte que sur **un** objet (sélection, réglage, machine à états) ; les `relations` du M1 sont des associations UML **sans comportement** ; « la clé ouvre la serrure » ou « l'outil agit sur la pièce » ne s'expriment pas |
| **#SEVEN** (moteur de scénarios) | **réseaux de Petri 1-sûrs** : parallélisme, synchronisation, places finales (but) et initiales, sous-scénarios ; **capteurs** (attendre une action ou un état) et **effecteurs** (agir sur le monde) sur les transitions ; **trois niveaux de guidage** : imposer, guider, observer ; rôles en **attributions** qui peuvent **changer pendant le scénario** (prendre un tournevis donne la capacité de visser) ; « continuum d'activité » (une suite d'étapes réservée à l'acteur qui l'a commencée) ; détection des **impasses** | une procédure où plusieurs `next` signifient « **au choix** » ([docs/10 § 2](../docs/10-activites-et-procedures.md)) : ni branches parallèles ni attente de plusieurs branches ; modes observé ou imposé (lot M2), **pas de mode guidé** ; rôles changés seulement par l'administration (`a:grant`, lot Z3b), jamais par la procédure |

L'article de 2015 sur #SEVEN compare son modèle aux diagrammes d'activité UML et à HAVE (MASCARET). Il leur reproche de mal distinguer l'acteur de son rôle et de ne pas permettre de changer les rôles en cours de route. À l'inverse, l'article PRISME (Fazzari, Kubicki, Querrec) juge l'approche par réseaux de Petri trop exigeante pour les ergonomes. **Position proposée pour `xr-multi`** : garder la lisibilité UML (procédures en couloirs par rôle, que le lot diagrammes dessine déjà) et y ajouter seulement ce qui manque des réseaux de Petri.

## Ce qu'on ne fait pas

- **Rien de Xareus n'est réutilisé** : c'est du C# pour Unity, sous licence (gratuit limité, licence complète sur demande), sans format d'échange documenté. On reprend des **concepts**, pas du code ni des fichiers.
- **Aucune détection de collision par image** côté serveur : le serveur ne connaît que les positions des objets et des joueurs (pas les mains). Les déclencheurs restent des **événements** : sélection, réglage, déplacement, proximité vérifiée à ces moments-là.

## Partie A — Relations d'interaction (à la #FIVE) — taille M à L

Nouveau concept M2 optionnel au niveau du domaine, par exemple `interactions[]` :

```json
{ "id": "Visser", "description": "le tournevis tenu visse la vis",
  "participants": [ { "as": "outil", "stereotype": "Tournevis" }, { "as": "cible", "class": "Vis" } ],
  "trigger": "use",          // l'acteur tient « outil » et sélectionne « cible »
  "maxDistance": 0.5,         // optionnel : outil et cible assez proches
  "when": "cible.serree = false",
  "effect": [ { "set": "cible.serree", "value": true } ],
  "roles": ["Monteur"] }
```

- **Types multiples** : les `stereotypes` d'une classe (aujourd'hui descriptifs, 8 au plus) deviennent ce qui désigne un participant, comme les types de #FIVE. Un participant se désigne par classe (héritage compris) ou par stéréotype.
- **Déclencheurs** (liste fermée) : `use` (tenir A, sélectionner B), `select-both` (deux objets sélectionnés par le même acteur), `near` (au moment d'un déplacement, A à moins de `maxDistance` de B). Pas de déclencheur libre.
- **Condition et effets** : le langage d'expressions existant (`expr.js`, jamais `eval`) avec les participants nommés ; des effets limités aux actions déjà bornées des machines (réglage, `move`, `spawn`, `despawn`, `playClip`, événement envoyé à la machine d'un participant). Les contraintes imposées (lot M1) et `writableBy` s'appliquent aux effets, avec la même annulation exacte qu'au lot M3.
- **Droits** : `roles` restreint qui peut déclencher ; `Role.allowedActions` reçoit un nom d'action par relation (par exemple `interact:Visser`). L'appareil ne donne jamais de droit.
- **Interactions possibles** : le serveur calcule, pour l'objet tenu ou visé, les relations déclenchables ; le client les **surligne** (info-bulle, contour). Calcul borné : seulement les objets proches et les relations du domaine (au plus quelques dizaines).
- **Procédures** : une étape peut attendre une relation (`action: "interact:Visser"`), ce qui relie la partie A aux procédures, comme PRISME relie les interacteurs aux actions MASCARET.
- **Journal et analyse** : nouvel événement `interaction` (relation, participants, acteur, résultat), ajouté seulement si le domaine déclare des relations.
- **Agents** : ils pourront déclencher une relation plus tard ; pas dans le premier lot.
- **Diagrammes et XMI** : la relation apparaît dans le diagramme de classes (note ou association stéréotypée `«interaction»`) ; XMI plus tard.

## Partie B — Procédures plus proches des réseaux de Petri (à la #SEVEN)

| Lot | Contenu | Taille |
|---|---|---|
| **B1. Parallèle et synchronisation** | une étape peut ouvrir **toutes** ses suites en même temps (`fork: true`) ; une étape peut **attendre toutes** ses étapes précédentes (`join: "all"`, sinon la première suffit, comme aujourd'hui) ; fin = toutes les branches terminées. Le diagramme de procédure (lot diagrammes) dessine les barres de fourche et de jonction. | S à M |
| **B2. Mode guidé** | `guidance: "hint"` sur une procédure : chaque acteur voit **les étapes qu'il peut faire maintenant** (surlignage de l'objet, texte dans l'aide), sans refus. Le serveur connaît déjà les étapes actives ; c'est surtout de l'affichage. Les trois niveaux de #SEVEN deviennent : observé (défaut), guidé, imposé (`enforceSteps`). | S |
| **B3. Rôles qui changent pendant la procédure, et « même acteur »** | effets d'étape `grantRole` / `revokeRole` **limités aux rôles que la procédure déclare**, jamais `admin` ni éditeur (prendre l'outil → rôle « Visseur » pour la durée de l'exécution) ; `sameActorAs: "Etape1"` pour réserver une suite d'étapes à l'acteur qui l'a commencée (continuum d'activité). | M |
| **B4. Sous-procédures** | une étape `call: "AutreProcedure"` qui se termine quand la sous-procédure réussit (but intermédiaire). Profondeur bornée, pas de récursion. | M |
| **B5. Impasses** | le banc d'essai (lot 3) vérifie, sur le graphe des étapes, que la fin reste **atteignable** depuis chaque étape (graphe fini et borné, analyse statique) et le signale sinon. | S |

Règles inchangées : sans les nouveaux champs, une procédure se comporte exactement comme avant (`test/equivalence.test.mjs` et les suites e2e restent vertes) ; tout est borné ; l'état d'exécution n'est pas persisté ; les agents restent déterministes par graine.

## Ordre proposé

B1, puis B2 (gains rapides, faible risque, fort intérêt pour le travail collaboratif) ; puis A (plus gros changement, le plus visible) ; puis B3, B5, B4 selon les besoins des scénarios réels.

## Questions à trancher

1. Le premier jeu de déclencheurs de la partie A (`use`, `select-both`, `near`) suffit-il, ou faut-il d'abord un cas concret (atelier de sécurité du guide de l'auteur, laboratoire) pour le choisir ?
2. Les relations se rangent-elles au niveau du domaine (proposé) ou dans les classes ?
3. Accepte-t-on qu'une procédure change les rôles (B3), même limité aux rôles qu'elle déclare ? C'est le point le plus sensible pour les droits.
4. Faut-il un éditeur, ou le JSON, la génération assistée (lot G) et les diagrammes suffisent-ils pour écrire ces relations et procédures ?

## Sources

- Xareus : <https://xareus.insa-rennes.fr/> (documentation des moteurs de scénarios et de relations). La page <https://team.inria.fr/hybrid/xareus/> a refusé l'accès lors de la lecture (erreur 403).
- G. Claude, V. Gouranton, R. Bouville Berthelot, B. Arnaldi, « #SEVEN, a Sensor Effector Based Scenarios Model for Driving Collaborative Virtual Environment », ICAT-EGVE 2014 (hal-01086237 ; texte non lu, accès refusé).
- G. Claude, V. Gouranton, B. Arnaldi, « Versatile Scenario Guidance for Collaborative Virtual Environments », GRAPP 2015, p. 415-422 (lu : réseaux de Petri 1-sûrs, capteurs et effecteurs, attributions de rôles dynamiques, places initiales et finales, continuum d'activité, impasses, comparaison avec UML et HAVE ; cas d'usage : changer une roue à plusieurs).
- R. Bouville, V. Gouranton, T. Boggini, F. Nouviale, B. Arnaldi, « #FIVE: High-Level Components for Developing Collaborative and Interactive Virtual Environments », SEARIS 2015 (hal-01147734 ; texte non lu, accès refusé).
- Rapport d'activité 2024 de l'équipe Hybrid (IRISA), § 7.1.2 : Xareus en C# avec intégration Unity, éditeur de scénarios ; nouveautés : arbres de décision, programmation visuelle ; utilisé avec l'IRT b<>com.
- G. Longfils, M. Cauz, A. Blouin, X. Devroey, « System Test Generation for Virtual Reality Applications using Scenario Models », arXiv 2605.07534, 2026 : les scénarios Xareus servent d'oracle pour générer des tests système d'applications VR.
- J.-M. Fazzari, S. Kubicki, R. Querrec, « PRISME: Toward a model linking tangible interaction and domain-specific tasks in mixed reality environments » (MASCARET + typologie d'interacteurs).
