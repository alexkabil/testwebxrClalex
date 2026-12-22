# 5 — Vérifier, essayer, lancer

[← Guide de l’auteur](00-lisez-moi.md) · précédent : [4 — Évaluer](04-evaluer.md)

**Vous saurez** : contrôler votre fichier **avant** de faire venir du monde, comprendre les messages d’erreur, essayer l’atelier **sans participants**, et lancer une vraie séance avec une liste de contrôle.

## La boucle de travail

Vous modifiez le fichier, vous vérifiez, vous recommencez. Cinq temps, du plus rapide au plus complet :

| # | Je veux savoir… | Je lance | Durée |
|---|---|---|---|
| 1 | mon fichier est-il **juste** ? | `npm run derive -- --verify` | 1 s |
| 2 | qui peut quoi ? | `npm run roles` ([chapitre 3](03-roles-et-droits.md)) | 1 s |
| 3 | tout **fonctionne-t-il** quand on joue ? | `npm run bench` | 15 s |
| 4 | **qu’est-ce que verra** un stagiaire ? | « Jouer en tant que… » (administration) | à la main |
| 5 | la **mesure** donne-t-elle ce que j’attends ? | une séance simulée | 40 s |

Les commandes se tapent dans un terminal, dans le dossier du projet. Elles ne modifient **ni vos fichiers ni le monde en cours**.

## 1. Mon fichier est-il juste ?

```powershell
npm run derive -- --verify docs/auteur/exemples/atelier-securite.xrm.json docs/auteur/exemples/atelier-securite.xrs.json
```

```text
✓ domaine « atelier-securite » (6 classes) et scène (5 instances) valides → monde de 5 objets
```

Quand il y a une faute, l’outil **dit où**. Trois fautes typiques, provoquées pour de vrai sur l’exemple :

| Ce que j’ai fait | Ce que l’outil affiche | Comment le lire |
|---|---|---|
| un **oubli de virgule** entre deux lignes | `✗ … : Expected ',' or '}' after property value in JSON at position 1118 (line 16 column 30)` | message **en anglais** du lecteur de texte : **ligne 16, colonne 30** ; cherchez une virgule oubliée **juste avant** |
| j’ai écrit un **rôle qui n’existe pas** (« Stagiaire ») dans une étape | `✗ domaine invalide : • organisation.procedures[0].steps[2].role : rôle inconnu : « Stagiaire »` | le **chemin** se lit de gauche à droite : dans l’organisation, la 1ʳᵉ procédure, la 3ᵉ étape (on compte à partir de 0), le champ `role` |
| j’ai mal orthographié une **classe** (« Extincteurs ») | `✗ domaine invalide : • organisation.procedures[0].steps[0].on : classe inconnue : « Extincteurs »` | la classe citée n’existe pas : comparez avec la liste `classes` |

Toutes les erreurs sont listées, pas seulement la première. Un champ que le programme ne connaît pas est un simple **avertissement**.

**Voir son domaine en image.** Une fois le fichier juste, la documentation HTML (`npm run docs`, groupe « Diagrammes générés » du menu, page « Domaine atelier-securite ») le dessine : les classes avec leurs propriétés et qui peut les modifier, une machine à états par comportement, la procédure en couloirs par rôle. Ces dessins sont **produits depuis le fichier**, jamais à la main : ils montrent ce que le programme a compris. Pour votre propre domaine : `npm run diagrams -- mon-domaine.xrm.json --out mon-domaine-diagrammes.md`.

## 2. Le banc d’essai : tout fonctionne-t-il quand on joue ?

Le **banc d’essai** vérifie votre domaine **couche par couche**, puis le fait **jouer** par des participants simulés dans un serveur jetable (le monde en cours n’est jamais touché).

```powershell
npm run bench -- docs/auteur/exemples/atelier-securite.xrm.json
```

```text
BANC D’ESSAI — domaine « atelier-securite » (Atelier de sécurité)
Résultat global : ✔ OK  —  14.3 s

✔ Structure — ok : 6 classes, 5 machines, 5 rôles, 1 procédure, 0 classe d’agent, 0 générateur
✔ Instanciation — ok : 5 objets construits (Extincteur 2, Distributeur 1, Voyant 1, Porte 1) ; 0 contrainte évaluée(s), 0 violée(s)
✔ Rôles et droits — ok : 5 rôles (1 restreint(s), 4 sans restriction « tout »), 0 action sans titulaire
✔ Comportements — ok : 5 machines (5 active(s)), 404 événement(s) simulé(s) contre le BehaviorEngine
    info   [serveur éphémère] actions 3D vues par un joueur : 3 apparitions (spawn), 1 disparition (despawn), 1 objet déplacé(s) (move), 0 clip changé(s) (playClip)
✔ Procédures — ok : 1 procédure, 3 étapes analysée(s)
    info   [procédure Controle] réussie par Banc-1 en 3.3 s : 3/3 étape(s), 0 détour
✔ Interfaces — ok : 3 rôles joueur(s) × 5 classes concrète(s) ; le pupitre offre 5 classes
…
```

Lecture : **✔** = la couche est bonne ; **⚠** = avertissement (à lire) ; **✗** = échec (à corriger). Ici, le banc a **joué** votre porte (1 déplacement), votre distributeur (3 apparitions), un objet jeté (1 disparition) et votre tâche « Controle », que le participant simulé a **réussie en 3,3 s**.

Le banc a aussi servi de **relecteur** : la **première version** de cet exemple avait deux défauts, qu’il a relevés pour de vrai :

```text
⚠ Rôles et droits — avertissement : …
    avert. [rôle Participant] liste restreinte à 7 action(s) ; la liste d’origine en avait 8 : manque agent
⚠ Comportements — avertissement : 4 machines (4 active(s)), 404 événement(s) simulé(s) contre le BehaviorEngine
    avert. [classes Gants] des machines font apparaître ces objets (spawn) mais aucune machine ne retire jamais d’objet (despawn) : ils s’accumulent jusqu’au maximum du monde (200 objets), puis spawn échoue
```

Le premier signalait que la liste d’actions du stagiaire n’avait pas `agent` (parler à un participant virtuel) ; le second, que les gants distribués ne disparaissaient jamais. Les deux ont été corrigés (ajout de `agent`, ajout de la machine `Jetable`) : **un avertissement du banc d’essai est presque toujours un vrai défaut ou une vraie décision à prendre**. Le [guide d’utilisation, chapitre 7d](../guide/07d-tester-un-domaine.md) détaille le rapport et le bouton **Banc d’essai…** de l’administration (page `/admin?level=meta`).

## 3. Qu’est-ce que verra un stagiaire ?

Dans l’administration au niveau **MetaAdmin** (`http://localhost:8080/admin?level=meta`), le banc d’essai propose **Jouer en tant que…** : cochez le rôle `Participant`, un onglet s’ouvre **comme si vous étiez un stagiaire** (bandeau jaune « SESSION DE TEST »). Vous voyez l’info-bulle **sans** la case « Validé », vous essayez la porte, le voyant, le distributeur. Cette session est **marquée « test »** pour ne pas fausser vos mesures ([chapitre 4](04-evaluer.md)). Détail et captures : [guide d’utilisation, 7d](../guide/07d-tester-un-domaine.md).

## 4. Une séance simulée, de bout en bout

Le script `docs/auteur/exemples/essai-atelier.mjs` fait jouer l’atelier à deux **participants simulés** : *Alex* (stagiaire) et *Camille* (formateur, à qui le script donne le droit d’éditeur comme le ferait l’administrateur). **Ce ne sont pas des personnes** : le script sert à vérifier **votre environnement et vos mesures** avant la vraie séance.

Lancez le serveur sur le domaine (demandez à votre collègue technique, ou) :

```powershell
$env:DATA_DIR = "$env:TEMP\xr-atelier"; $env:DOMAIN = "docs/auteur/exemples/atelier-securite.xrm.json"; npm start
```

```text
[info] [server] Démarré — HTTPS :8443, HTTP :8080, 5 objets
[info] [server] Domaine « atelier-securite » chargé (5 classes instanciables) : …\docs\auteur\exemples\atelier-securite.xrm.json
[info] [server] Droits (allowedActions) : Participant limité à 8 action(s) ; les autres rôles sont sans restriction
[info] [server] Comportements : machine(s) active(s) Prise, Coulisse, Interrupteur, Jetable, Distribue — la sélection est exécutée par le modèle
[info] [server] Procédures : Controle (individual)
```

Dans un **second** terminal :

```powershell
node docs/auteur/exemples/essai-atelier.mjs --serveur http://localhost:8080
```

```text
Alex    : rôles ["Participant"], 8 actions permises
Camille : droit d’éditeur donné par l’administrateur (monitoring : connectée)
procédure « Controle » démarrée

Comportements (Alex) :
  sélectionne la porte                                 : la porte passe en [1, 1, -4]
  la sélectionne encore                                : la porte revient en [0, 1, -4]
  appuie sur le distributeur (1)                       : un objet apparaît : oui
  appuie sur le distributeur (2)                       : un objet apparaît : oui
  appuie sur le distributeur (3)                       : un objet apparaît : oui
  appuie sur le distributeur (4)                       : Le distributeur est vide.
  objets « Gants » dans la scène : 3

Rôles et droits :
  Alex prend l’extincteur A                            : accepté, message : « Vérifiez la goupille et le manomètre avant de continuer. »
  Alex déclare « Validé » (réservé au formateur)       : REFUSÉ (forbidden) — Réglage d'objet refusé (forbidden — valide : réservée aux rôles Formateur, Admin)
  Alex déclare « Vérifié »                             : accepté
  Alex sélectionne le voyant                           : allumé : true
  Camille prend l’extincteur B, le vérifie, le déclare « Validé » : accepté
  11 secondes plus tard, le voyant est                 : allumé : false
  Camille le sélectionne à son tour                    : allumé : true

Mesure (participants SIMULÉS, pas des personnes) :
  run-1 Alex : success, 4.06 s, étapes Prendre > Verifier > Allumer
  run-2 Camille : success, 16.67 s, étapes Prendre > Verifier > Allumer
  « Controle » : 2 exécution(s), 2 réussie(s), durée moyenne 10.37 s
```

Chaque ligne **prouve** une promesse du domaine : la porte coulisse et revient ; le distributeur s’arrête à trois et le dit ; le rappel s’affiche à la prise ; le stagiaire **ne peut pas** valider mais le formateur **le peut** ; le voyant s’éteint **tout seul** après 10 secondes ; la tâche est mesurée pour chacun. Les durées varient à chaque exécution (l’horloge est réelle) ; le reste est identique.

Vous obtenez aussi un **enregistrement** (le script en laisse un) que vous pouvez analyser dans le monitoring, exactement comme une vraie séance ([chapitre 4](04-evaluer.md)).

## 5. Lancer une vraie séance : la liste de contrôle

Avant l’arrivée des participants :

- [ ] le serveur tourne sur **votre domaine** (la ligne « Domaine … chargé » s’affiche) ;
- [ ] le **banc d’essai** est ✔ (ou chaque ⚠ est compris et accepté) ;
- [ ] vous avez **joué en tant que stagiaire** et vu ce qu’il voit ;
- [ ] les **objets** sont aux bons endroits et vous avez fait un **Exporter** de sauvegarde ([chapitre 1](01-poser-les-objets.md)) ;
- [ ] vous savez **qui est formateur** et lui avez donné le bouton **Éditeur** ;
- [ ] les participants peuvent **atteindre le serveur** : même réseau Wi-Fi, adresse `https://…:8443`, avertissement de certificat à accepter ([guide d’utilisation, chapitre 2](../guide/02-demarrer.md)) ; **à essayer avec un appareil de chaque sorte** ;
- [ ] vous avez **donné un nom** à la séance et démarré l’**enregistrement** quand tout le monde est là ([chapitre 4](04-evaluer.md)) ;
- [ ] vous avez **prévenu** les participants de ce qui est enregistré (pseudo, déplacements, durées).

## Et si je préfère faire écrire le fichier par un assistant ?

Vous pouvez **décrire votre atelier en français** et faire écrire le modèle par l’assistant conversationnel de votre choix : l’application fabrique la consigne et **vérifie** la réponse, **sans rien envoyer elle-même** ([guide d’utilisation, chapitre 5 § 7](../guide/05-environnements-domaines.md), [chapitre 7f](../guide/07f-de-la-description-a-l-analyse.md)). Une description de l’atelier est fournie, à adapter : `docs/auteur/exemples/atelier-securite-description.txt`.

```powershell
npm run llm-prompt -- --fichier docs/auteur/exemples/atelier-securite-description.txt --out consigne.txt
```

```text
✔ consigne écrite dans consigne.txt
consigne : 22460 caractères (borne 60000) — role 591, format 111, regles 5325, m2 9998, exemples 5242, description 1183
```

Puis : coller la consigne dans l’assistant, enregistrer sa réponse dans un fichier, lancer `npm run llm-check -- <fichier>`, **recoller le retour d’erreurs** si besoin. **Honnêteté** : la consigne et la vérification ont été essayées sur des réponses **écrites à la main**, **jamais avec un vrai assistant** ; ne mettez dans la description aucun nom de participant ni donnée de séance. Quoi qu’il écrive, **le fichier obtenu passe par les mêmes vérifications** que si vous l’aviez écrit : un assistant se trompe, l’outil le dit.

## Pour aller plus loin

| Je veux… | Je lis |
|---|---|
| des **participants virtuels** qui font la tâche à côté des humains | [guide d’utilisation, 7b](../guide/07b-humains-et-agents.md) |
| **imposer** l’ordre de la tâche, ou une règle de valeurs (une température maximale) | [guide d’utilisation, chapitre 5](../guide/05-environnements-domaines.md) |
| des **règles par appareil** (casque, téléphone) | [guide d’utilisation, chapitre 6](../guide/06-roles-droits-appareils.md) |
| de l’aide quand quelque chose ne marche pas | [guide d’utilisation, chapitre 9](../guide/09-depannage.md) |
| ce qui n’est **pas fait** ou pas vérifié | [guide d’utilisation, chapitre 10](../guide/10-limites-et-suite.md) |
