# 7f — De la description en français à l’analyse par appareil

[← Guide](../00-guide-utilisateur.md) · précédent : [7e — Importer une scène FBX](07e-importer-une-scene-fbx.md) · suivant : [8 — Référence rapide](08-reference-rapide.md)

**Public** : le développeur d’un environnement et l’expérimentateur. **Durée** : 20 minutes avec des participants simulés.

## Objectif

Enchaîner, sur **un seul exemple**, les fonctions récentes de l’application : **faire écrire** un petit domaine par un assistant (génération assistée, [chapitre 5](05-environnements-domaines.md) § 7), le **vérifier** (banc d’essai, [7d](07d-tester-un-domaine.md)), le **charger**, le **jouer en tant que casque XR**, lui faire **imposer** sa procédure ([chapitre 5](05-environnements-domaines.md), « Imposer une procédure »), puis **lire l’analyse par appareil** ([chapitre 6](06-roles-droits-appareils.md) § 8). L’exemple est une **serre** : quatre plantes à arroser, un jardinier virtuel (agent) qui suit la même procédure que les participants.

> **Ce qui est vrai et ce qui ne l’est pas dans ce chapitre.**
> - **Aucun modèle de langage n’a été interrogé.** Les trois réponses de l’assistant sont des fichiers **écrits à la main** (`docs/guide/exemples/generation/04-serre-agents/reponse-1.txt` à `reponse-3.txt`) : ils exercent l’outil de vérification, ils ne mesurent pas la qualité d’un vrai assistant.
> - **Les participants sont simulés** (`docs/guide/exemples/scenario-serre.mjs`) : *Alice* (déclare un ordinateur), *Bruno* (joue « en tant que casque XR » par un billet de test) et le *jardinier* (un agent qui simule un ordinateur) **ne sont pas des personnes**. Les durées décrivent un programme.
> - **Aucun casque réel.** Le « casque XR » de Bruno est un navigateur de bureau dont l’appareil est **forcé** par un billet ; le jardinier « simule » un ordinateur. Ni l’un ni l’autre n’est un casque.
> - **Les sorties sont réelles** (Windows 10, Node 26), abrégées par `…` ; les durées d’une exécution à l’autre varient (horloge réelle), les empreintes non.

## 1. Faire écrire le domaine

La description tient en trois phrases (`docs/guide/exemples/generation/04-serre-agents/description.txt`) : quatre plantes en pots déclarables « arrosées », une procédure « Arroser » (prendre une plante, puis la déclarer arrosée), un agent jardinier qui la suit avec le rôle `Jardinier`, que seuls les agents tiennent. L’outil fabrique la **consigne** à coller dans l’assistant de votre choix :

```powershell
npm run llm-prompt -- --fichier docs/guide/exemples/generation/04-serre-agents/description.txt --out consigne.txt
```

```text
✔ consigne écrite dans consigne.txt
consigne : 21817 caractères (borne 60000) — role 591, format 111, regles 5325, m2 9998, exemples 5242, description 540
Copiez-la dans l’assistant de votre choix, collez sa réponse dans un fichier, puis : npm run llm-check -- <fichier>
```

L’application **n’envoie rien** : c’est vous qui collez. Ne mettez dans la description ni nom de participant ni donnée de `data/` (voir la mise en garde du [chapitre 5](05-environnements-domaines.md) § 7).

## 2. Vérifier la réponse, la faire corriger

On vérifie **chaque réponse** comme un document hostile (extraction bornée, schéma, validateurs, banc d’essai statique). Rejoué sur les trois réponses du jeu d’essai (la première cite une étape qui n’existe pas, la deuxième donne à un agent un rôle réservé aux humains, la troisième est juste) :

```powershell
npm run llm-check -- docs/guide/exemples/generation/04-serre-agents/reponse-1.txt --out sortie --retour retour.txt
```

```text
Résultat : ✗ NON VALIDE — domaine « serre »
Étapes : extraction ✔ · contenu (gardes, schéma, validateurs) ✗ · banc d’essai statique –
Erreurs (1) :
  ✗ [validateur] domaine › organisation.procedures[0].steps[0].next[0] : étape inconnue : « Arrosage »
——— RETOUR À RECOLLER À L’ASSISTANT (aussi écrit dans retour.txt) ———
RETOUR DU VÉRIFICATEUR : la réponse n’est pas encore valide.
1. domaine › organisation.procedures[0].steps[0].next[0] : étape inconnue : « Arrosage »
   → Cite une étape déclarée dans « steps » de la même procédure.
```

La deuxième réponse (`reponse-2.txt`) donne : `scène › agents[0].role : le rôle « Jardinier » est réservé aux humains (actorKind: "human") : un agent ne peut pas le tenir`. La troisième (`reponse-3.txt`, qui change `actorKind` en `"agent"`) :

```text
Résultat : ✔ VALIDE — domaine « serre »
Étapes : extraction ✔ · contenu (gardes, schéma, validateurs) ✔ · banc d’essai statique ✔
✔ Structure — ok : 1 classe, 0 machine, 5 rôles, 1 procédure, 1 classe d’agent, 0 générateur
✔ Instanciation — ok : 4 objets construits (Plante 4) ; 0 contrainte évaluée(s), 0 violée(s)
…
✔ écrit : sortie\serre.xrm.json
✔ écrit : sortie\serre.xrs.json
Prochaines étapes (RIEN n’a été chargé) : …
```

Les deux fichiers sont écrits, **rien n’est chargé**. C’est le modèle de langage qui a fait le plus gros du travail, mais le domaine produit est **sans contrainte imposée, sans procédure imposée, sans classe d’appareil** : une description en trois phrases ne les demandait pas.

## 3. Compléter à la main

On part du domaine écrit et on ajoute **trois choses** (fichiers livrés : `docs/guide/exemples/serre-complete.xrm.json` et `.xrs.json` ; un test vérifie que le domaine livré est la réponse 3 **plus ces trois ajouts**, au nom, à l’identifiant et à la description près) :

```json
{ "id": "Arroser", "mode": "individual", "enforceSteps": true, "timeLimitSec": 120, "steps": [ … ] }
```

```json
"devices": [
  { "id": "poste",  "kind": "computer",   "capabilities": ["pointer:mouse", "locomotion:keyboard", "text-input", "display:2d"] },
  { "id": "casque", "kind": "xr-headset", "capabilities": ["pointer:ray6dof", "locomotion:teleport", "hands:controllers", "display:stereo", "haptics"] }
]
```

```json
{ "id": "JardinierVirtuel", "mode": "procedure", "simulates": "computer", … }
```

- `enforceSteps: true` rend la procédure **imposée**, et `timeLimitSec: 120` lui donne un **délai** (sans lui, une procédure imposée peut bloquer un participant : [chapitre 5](05-environnements-domaines.md), « Attention aux blocages »).
- `devices` décrit un **poste** et un **casque** : le banc d’essai et l’analyse s’en servent ; **aucun droit n’en découle** ([chapitre 6](06-roles-droits-appareils.md)).
- `simulates` fait jouer le jardinier **comme un ordinateur** ; il formera une ligne « (simulé) » de l’analyse, jamais mélangée aux humains.

```powershell
npm run derive -- --verify docs/guide/exemples/serre-complete.xrm.json docs/guide/exemples/serre-complete.xrs.json
```

```text
✓ domaine « serre-complete » (1 classes) et scène (4 instances) valides → monde de 4 objets
```

## 4. Passer le banc d’essai complet

```powershell
npm run bench -- docs/guide/exemples/serre-complete.xrm.json
```

```text
BANC D’ESSAI — domaine « serre-complete » (Serre (complétée à la main))
Résultat global : ✔ OK  —  14.7 s
✔ Structure — ok : 1 classe, 0 machine, 5 rôles, 1 procédure, 1 classe d’agent, 0 générateur
✔ Instanciation — ok : 4 objets construits (Plante 4) ; 0 contrainte évaluée(s), 0 violée(s)
✔ Rôles et droits — ok : 5 rôles (0 restreint(s), 5 sans restriction « tout »), 0 action sans titulaire
✔ Comportements — ok : 0 machine (0 active(s)), 0 événement simulé(s) contre le BehaviorEngine
✔ Procédures — ok : 1 procédure, 2 étapes analysée(s) dont 1 imposée
    info   [procédure Arroser] réussie par Jardinier en 3.6 s : 2/2 étape(s), 0 détour
    info   [procédure Arroser] réussie par Banc-1 en 2.0 s : 2/2 étape(s), 0 détour
    info   [procédure imposée Arroser] aucun objet sélectionnable hors de la classe attendue : la sélection hors étape n’est pas jouée
    info   [procédures imposées] 1 procédure imposée jouée(s) : 0/0 action(s) hors étape refusée(s), 1/1 action(s) attendue(s) acceptée(s)
✔ Agents — ok : 1 classe d’agent, 1 agent dans la scène
    info   [agent JardinierVirtuel (« Jardinier », mode procedure)] simule ordinateur et se déplace en « walk » comme le modèle le prévoit …
✔ Interfaces — ok : 3 rôles joueur(s) × 1 classe concrète(s) ; le pupitre offre 1 classe
✔ Appareils — ok : 2 classes d’appareil, 0 rôle par appareil, … , 1 agent simulant un appareil
    info   [appareils] « jouer en tant que » joué dans le serveur éphémère (rôle Participant) : casque XR/vr forcé, ordinateur/desktop forcé …
```

À lire : le banc a **joué la procédure imposée** (action attendue acceptée), mais **pas** de refus hors étape : dans cette serre, **tous les objets sont des plantes**, donc il n’y a aucun objet « hors de la classe attendue » à sélectionner pour provoquer un refus (le banc le dit au lieu de le taire). Les refus sont rejoués plus bas, avec un script. Dans l’interface (`/admin?level=meta`, **Banc d’essai…**), le même rapport s’affiche en 14,7 s.

## 5. Charger le domaine

```powershell
$env:DATA_DIR = "$env:TEMP\xr-guide-7f"; $env:DOMAIN = "docs/guide/exemples/serre-complete.xrm.json"; npm start
```

```text
[info] [server] Démarré — HTTPS :8443, HTTP :8080, 4 objets
[info] [server] Domaine « serre-complete » chargé (1 classes instanciables) : …\docs\guide\exemples\serre-complete.xrm.json
[info] [server] Droits : aucun rôle restreint (allowedActions vides : tout est permis)
[info] [server] Comportements : aucune machine active — règles de sélection intégrées
[info] [server] Procédures : Arroser (individual, imposée)
[info] [server] Agents : classe(s) JardinierVirtuel ; 1 agent(s) démarré(s) Jardinier [JardinierVirtuel, mode procedure, graine 1334786952]
```

(Depuis un serveur déjà en marche, **Domaines…** dans l’administration charge le même domaine à chaud, après l’avoir copié dans un dossier de la bibliothèque : [chapitre 5](05-environnements-domaines.md) § 3.) La **graine de l’agent** (`1334786952`) est calculée à partir de la graine de la scène (11) et de l’identifiant de l’agent dans la scène (`jardinier1`) : deux démarrages donnent le même agent. Empreinte de son exécution, sans serveur ni réseau :

```powershell
node docs/guide/exemples/empreinte-agents.mjs docs/guide/exemples/serre-complete Arroser jardinier1 60
```

```text
Jardinier      simule : computer / desktop   locomotion : walk     actions : 3
{"hash":"8ecbc0c6","actions":3,"ends":"Arroser:success"}
```

Rejoué deux fois : la même empreinte (`8ecbc0c6`, 3 actions). Elle a été calculée sur Windows / Node 26 et **jamais comparée à un autre système**.

## 6. Jouer en tant que casque XR

Dans l’administration au niveau **MetaAdmin** (`http://localhost:8080/admin?level=meta`), **Banc d’essai…**, lancez le banc sur `exemples/serre-complete` (la bibliothèque doit contenir `docs/guide/exemples` : `$env:DOMAINS_DIR = "domains;docs/guide/exemples"`), puis, dans **Jouer en tant que…** : cochez `Participant`, choisissez l’appareil **casque XR (forcé)** (le mode passe à `vr`) :

![Fenêtre du banc d’essai : « Jouer en tant que… » avec le rôle Participant coché, l’appareil « casque XR (forcé) » et le mode « vr », et les raccourcis « en tant que casque XR… »](../img/11-banc-jouer-en-tant-que-casque.png)

*Figure — Le banc d’essai de `serre-complete` (résultat ✔ ok) et, en bas, le choix de l’appareil forcé. Les boutons restent grisés tant qu’aucun rôle n’est coché.*

Le billet ouvre le jeu dans un nouvel onglet. Pour voir une **procédure imposée** du point de vue du joueur : démarrez **Arroser** (monitoring, **▶ Démarrer**), cliquez une plante puis une deuxième :

![Client joueur en session de test : bandeau « SESSION DE TEST · rôle : Participant · appareil FORCÉ : casque XR / vr », carte « Tâche en cours · Arroser, étape 2/2 : Declarer », et un refus lisible dans le journal](../img/16-refus-cote-joueur-casque-force.png)

*Figure — La session de test (bandeau jaune), la carte de tâche (la première plante est tenue, l’étape attendue est « Declarer ») et le refus de la deuxième sélection : « Refusé : procédure imposée « Arroser » : sélectionner Menthe n’est pas permis maintenant ; étape attendue : « Declarer » (setProperty:arrosee sur Plante, rôle Participant) ». La première plante est le « Romarin » : l’agent a pris le « Basilic » avant le clic.*

Vu dans le navigateur intégré (ordinateur, pas casque) : bandeau, carte, refus, info-bulle de la plante tenue (« Arrosée : Non »).

## 7. Rejouer le scénario avec des participants simulés

Le script `docs/guide/exemples/scenario-serre.mjs` fait tout ce qui précède **sans navigateur** : il fabrique le billet « casque XR » (protocole d’administration, niveau MetaAdmin, en local), connecte *Alice* (ordinateur) et *Bruno* (billet), démarre la procédure imposée, joue les actions (dont deux erreurs d’Alice), puis lit l’analyse. Serveur lancé comme à la section 5 :

```powershell
node docs/guide/exemples/scenario-serre.mjs --serveur http://localhost:8080
```

```text
billet de test créé : rôles ["Participant"], appareil forcé xr-headset / vr, valable 300 s (adresse /?ticket=…)
enregistrement « rec-20261216-160357-serre-poste-contre-casqu » démarré
Alice : rôles ["Participant"] ; Bruno : rôles ["Participant"], session de test = oui (appareil forcé xr-headset)
procédure « Arroser » (imposée) démarrée par l’expérimentateur

Alice (ordinateur) :
  sélectionne Thym (obj-2)            : accepté
  la repose tout de suite             : REFUSÉ (forbidden, cause « procedure »)
      procédure imposée « Arroser » : désélectionner Thym n’est pas permis maintenant ; étape attendue : « Declarer » (setProperty:arrosee sur Plante, rôle Participant)
  sélectionne Basilic (obj-0)         : REFUSÉ (forbidden, cause « procedure »)
      procédure imposée « Arroser » : sélectionner Basilic n’est pas permis maintenant ; étape attendue : « Declarer » (setProperty:arrosee sur Plante, rôle Participant)
Bruno (casque XR forcé) :
  sélectionne Menthe (obj-1)          : accepté
  la déclare arrosée                  : accepté
Alice :
  la déclare arrosée                  : accepté
  la repose, la procédure est finie   : accepté

Procédures par appareil (participants SIMULÉS, pas des personnes) :
procédure  appareil            exécutions  réussies  durée d’une réussite (s)
Arroser    computer                    1         1                       3.3
Arroser    xr-headset (forcé)          1         1                       2.4
Arroser    computer (simulé)           1         1                       3.8

Refus enregistrés (cause « procedure ») : 2 — par étape {"Declarer":2}, par appareil {"computer":2}, par action {"deselect":1,"select":1}
Analyse sans les sessions de test (?excludeTest=1) : computer : 1 exécution(s) ; computer (simulé) : 1 exécution(s)
```

Lecture :

- les **deux** erreurs d’Alice sont refusées **avant** d’être appliquées, parce que la procédure est imposée ; elle les corrige et **termine avec succès** (une procédure seulement observée aurait accepté ces gestes et les aurait comptés comme détours) ;
- Bruno joue sous l’appareil **forcé** « casque XR » : le billet lui donne `Participant`, jamais plus ; sa déclaration (un ordinateur) est **ignorée** ;
- le jardinier suit la procédure **sans aucun refus** : il fait ce que la procédure attend.

## 8. Lire l’analyse

Dans le monitoring (`http://localhost:8080/monitor`), **Analyse** de l’enregistrement, section **Procédures par appareil et par mode** :

![Analyse : avertissement « 1 session de test avec un appareil FORCÉ », puis le tableau « Procédures par appareil et par mode » : Arroser · ordinateur, Arroser · casque XR (mode VR), Arroser · ordinateur (simulé)](../img/13-procedures-par-appareil.png)

*Figure — Trois lignes : l’humain sur ordinateur (3,3 s), la session de test « casque XR » en mode **VR** (2,4 s) et l’agent « ordinateur (simulé) » (3,8 s). Le bandeau orange rappelle que l’appareil de Bruno est **forcé**, pas déclaré.*

Les refus sont dans le **journal** (niveau `WARN`, catégorie `procedure`) :

![Journal du monitoring : deux lignes WARN « Action « deselect » refusée — procédure imposée « Arroser » » et « Action « select » refusée… » pour Alice, puis les actions acceptées de Bruno](../img/15-refus-procedure-imposee-journal.png)

*Figure — Les deux refus d’Alice, avec l’étape attendue, puis la sélection et le réglage de Bruno (acceptés).*

Dans les fichiers (`GET /api/rec/<id>/procedures.csv` et `steps.csv`, [chapitre 8](08-reference-rapide.md)), la colonne **`refusals`** compte les refus par exécution et par étape, et les colonnes **`device_kinds`, `device_modes`** donnent l’appareil et le mode :

```text
run_id,procedure,…,pre_violations,device_kinds,device_modes,off_device_steps,refusals
run-1,Arroser,individual,agent,ag-jardinier1,Jardinier,success,1,…,3.75,2,2,Prendre > Declarer,…,0,simulé:computer,desktop,,0
run-2,Arroser,individual,human,u1,Alice,success,1,…,3.28,2,2,Prendre > Declarer,…,0,computer,desktop,,2
run-3,Arroser,individual,human,u2,Bruno,success,1,…,2.44,2,2,Prendre > Declarer,…,0,xr-headset,vr,,0
```

(Le JSON `analysis` contient en plus `procedures[].refusalStats` : refus par étape, par appareil, par action.) Pour **exclure** la session de test d’une étude : `…/analysis?excludeTest=1` ; l’exécution de Bruno disparaît, celles d’Alice et du jardinier restent.

> **Avec de vraies personnes.** Remplacez Alice et Bruno par des participants qui ouvrent l’adresse du jeu ([chapitre 2](02-demarrer.md)) ; un casque réel déclare `xr-headset` tout seul (pas de billet) ; démarrez l’enregistrement **quand tout le monde est là** (une exécution est créée pour chaque participant connecté au démarrage, [chapitre 9](09-depannage.md)) et excluez vos propres sessions de test.

## Ce qui est vérifié, et ce qui ne l’est pas

| | |
|---|---|
| **Rejoué pour de bon** | `llm-prompt`, `llm-check` (trois essais), la vérification du domaine complété, le banc d’essai complet (✔ OK, 14,7 s), le démarrage du serveur sur ce domaine, l’empreinte de l’agent (`8ecbc0c6`, deux fois), le script du scénario, les fichiers d’analyse |
| **Vu à l’écran** (navigateur intégré, ordinateur) | le banc d’essai de `serre-complete` et « Jouer en tant que… » avec l’appareil forcé ; la session de test, la carte de tâche et le **refus côté joueur** ; l’analyse par appareil et le journal |
| **Jamais essayé** | un vrai casque (la VR, les manettes, la téléportation réelle), un vrai téléphone ou une vraie tablette, un **vrai modèle de langage** (les trois réponses sont écrites à la main), un vrai modeleur UML ; de vraies personnes |
| **Défaut relevé** | le texte sous le tableau des procédures du monitoring dit encore « Les étapes ne sont jamais refusées : la procédure observe, elle n’empêche rien », même pour une procédure imposée ([chapitre 10](10-limites-et-suite.md) § 4) |

Ensuite : la [référence rapide](08-reference-rapide.md).
