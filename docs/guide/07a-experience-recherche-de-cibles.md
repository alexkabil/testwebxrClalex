# 7a — Mener une expérience « recherche de cibles »

[← Guide](../00-guide-utilisateur.md) · précédent : [6 — Rôles, droits et appareils](06-roles-droits-appareils.md) · suivant : [7b — Humains et agents](07b-humains-et-agents.md)

**Public** : l’expérimentateur. **Durée** : 15 minutes avec des participants simulés (une séance réelle dure ce que vous décidez).

## Objectif

Mesurer **combien de temps** chaque participant met pour une même tâche, **comment** il s’y prend (ordre des étapes, détours) et **sur quel appareil** (ordinateur, smartphone, casque), puis obtenir des tableaux (CSV) à ouvrir dans un tableur ou un logiciel de statistiques.

La tâche s’appelle **`TrouverLesCibles`**. C’est une **procédure** : une suite d’étapes que le serveur *observe* sans en refuser une (il mesure, il n’empêche rien : c’est le comportement par défaut ; une procédure **imposée** refuse ce qu’aucune étape n’attend, [chapitre 5](05-environnements-domaines.md) et [7f](07f-de-la-description-a-l-analyse.md)). Chaque participant a sa propre exécution, démarrée en même temps pour tous :

| Étape | Ce que fait le participant | Ce que le serveur attend |
|---|---|---|
| `Chercher` | vise un objet et le sélectionne (clic ou gâchette) | l’objet est tenu par ce participant |
| `Evaluer` | règle **Trouvé** = Oui dans l’info-bulle de l’objet tenu | `found` vaut vrai |
| `Etiqueter` | choisit une **étiquette** (cible, leurre, neutre) | `tag` n’est plus « aucune » |

> **À savoir — participants simulés.** Dans ce chapitre, les participants ne sont **pas des personnes** : quatre petits programmes (`docs/guide/exemples/simuler-participants.mjs`) se connectent comme des navigateurs, déclarent un appareil, marchent, se téléportent et exécutent la tâche avec des durées différentes. Ils servent à produire de **vraies sorties** sans réunir quatre personnes. Les chiffres ci-dessous décrivent donc le *script*, pas un comportement humain. Avec de vrais participants, seul le déroulé change : chacun ouvre l’adresse du jeu (chapitre 2) au lieu du script.

## Préparation

1. Ouvrez un terminal PowerShell dans le dossier du projet, puis lancez le serveur **avec le domaine `monde-initial`** (c’est lui qui contient la procédure ; voir le [chapitre 5](05-environnements-domaines.md)). Pour ne pas toucher à votre monde habituel, on utilise ici un dossier de données jetable :

   ```powershell
   $env:DATA_DIR = "$env:TEMP\xr-guide-7a"; $env:DOMAIN = "domains/monde-initial.xrm.json"; npm start
   ```

   Le serveur écrit notamment :

   ```text
   [info] [server] Démarré — HTTPS :8443, HTTP :8080, 24 objets
   [info] [server] Domaine « monde-initial » chargé (7 classes instanciables) : …\domains\monde-initial.xrm.json
   [info] [server] Droits (allowedActions) : Participant limité à 8 action(s), Editeur limité à 2 action(s), Admin limité à 13 action(s), Moniteur limité à 2 action(s) ; …
   [info] [server] Comportements : machine(s) active(s) SelectionMachine — la sélection est exécutée par le modèle
   [info] [server] Procédures : TrouverLesCibles (individual)
   ```

   La dernière ligne confirme que la procédure est connue. Laissez ce terminal ouvert.

2. Dans un navigateur **sur la machine du serveur**, ouvrez `http://localhost:8080/monitor` (le **monitoring**, la page de l’expérimentateur). Deux encadrés vous intéressent : **Procédures** et **Enregistrement & analyse**.

3. Dans l’encadré **Enregistrement & analyse**, tapez un nom de session (« Recherche de cibles ») et cliquez sur **● Démarrer**. Le badge `REC` apparaît. Les joueurs déjà connectés sont inclus ; ceux qui arrivent ensuite le sont aussi.

   > Équivalent en ligne de commande : `POST /api/rec/start` avec le corps `{ "name": "Recherche de cibles" }` et l’en-tête `X-Requested-With: xr-monitor` (voir le [chapitre 8](08-reference-rapide.md)).

## Déroulé

1. **Faites entrer les participants.** Ici, dans un second terminal PowerShell, lancez le simulateur (quatre participants : un ordinateur, un smartphone, deux casques ; `--rythme 2` double toutes les durées pour avoir le temps de regarder le monitoring) :

   ```powershell
   node docs/guide/exemples/simuler-participants.mjs --serveur http://localhost:8080 --rythme 2
   ```

   ```text
   4 participants simulés (ce ne sont pas des personnes) → ws://localhost:8080/ws
   [  0.0 s] Alice   connecté (computer, u2)
   [  0.0 s] Bruno   connecté (xr-headset, u3)
   [  0.0 s] Chloe   connecté (smartphone, u4)
   [  0.0 s] Dan     connecté (xr-headset, u5)
   ```

   Dans le monitoring, le compteur **Clients** passe à 4 et le tableau « Clients connectés » liste la classe d’appareil et le mode de chacun.

2. **Démarrez la procédure** : dans l’encadré **Procédures**, ligne `TrouverLesCibles`, cliquez sur **▶ Démarrer**. Une exécution est créée **pour chaque participant connecté** (`run-1` à `run-4`). Chaque joueur voit apparaître le panneau **« Tâche en cours »** (étape, rôle, consigne). Vu sur ordinateur : « TÂCHE EN COURS · TROUVERLESCIBLES — Étape 1/3 : Chercher [Participant] — Visez un objet et sélectionnez-le (gâchette ou clic). », avec une barre de progression en trois segments. En VR, d’après la documentation, c’est une petite carte fixée à la tête, jamais cliquable (non vérifié au casque).

   > Un participant qui arrive *après* le clic n’a pas d’exécution : démarrez quand tout le monde est là (ou mettez `"autoStart": true` à la procédure du domaine, voir le [chapitre 5](05-environnements-domaines.md)).

3. **Regardez avancer les exécutions.** Le tableau montre, pour chaque participant, l’étape active, l’état, l’avancement (`2/3`), les détours et le temps écoulé :

   ![Monitoring : quatre exécutions de TrouverLesCibles en cours, toutes à l’étape Etiqueter (2/3)](../img/05-monitoring-procedures.png)

   *Figure — Monitoring pendant la tâche : une ligne par exécution ; « faisable » signifie que l’étape active peut être accomplie maintenant.*

4. **Attendez la fin.** Le simulateur affiche ce que fait chacun, puis `terminé` :

   ```text
   [  4.9 s] Alice   procédure démarrée, cherche obj-0
   [ 14.3 s] Bruno   sélectionne obj-3
   [ 27.2 s] Alice   procédure terminée : success, 22.3 s
   [ 27.7 s] Dan     hésite : prend obj-10
   [ 31.9 s] Dan     procédure terminée : success, 27.0 s
   [ 32.0 s] Chloe   procédure terminée : success, 27.1 s
   terminé
   ```

   Dan *hésite* exprès : il prend un autre objet que le sien puis le repose, ce qui fabrique deux détours à mesurer. Le tableau « Dernières exécutions » du monitoring affiche quatre « réussie ».

5. **Arrêtez l’enregistrement** : cliquez sur **■ Arrêter**. Le serveur écrit le fichier brut et le **fichier d’analyse**, puis affiche l’analyse dans la page.

## Résultat attendu

Dans `DATA_DIR\recordings\` (ici `%TEMP%\xr-guide-7a\recordings\`) :

```text
index.json
rec-20261211-000616-recherche-de-cibles.jsonl           (événements bruts, un JSON par ligne)
rec-20261211-000616-recherche-de-cibles.analysis.json   (analyse complète)
```

L’identifiant (`rec-AAAAMMJJ-HHMMSS-nom`) contient la date de début et le nom nettoyé. La session de cet exemple a duré 44 s, 223 événements, 4 joueurs.

## Ce qu’on lit dans l’analyse

L’analyse s’affiche dans la page, par blocs. Les trois qui comptent ici :

**1. Joueurs et sélections** — distance parcourue, temps immobile, objets tenus et durée de tenue. Dans l’exemple : Alice et Chloe marchent 8,1 m ; les deux casques marchent 2 m et se téléportent une fois chacun (6 m et 6,3 m) ; chacun tient un objet, sauf Dan qui en tient deux (18,2 s et 1,6 s). Chaque joueur a 5 s d’immobilité (31 % du temps pour Alice, 71 % pour Bruno).

**2. Procédures** — une ligne par procédure, par étape, par acteur et par exécution (ordre réel des étapes, détours) :

![Analyse : procédures par procédure, par étape, par acteur ; Dan a 2 détours (répétition et hors modèle)](../img/07-analyse-procedures.png)

Ici : 4 exécutions, 4 réussites (100 %), durée moyenne d’une réussite 24,8 s (de 22,3 à 27,1). L’étape la plus longue est `Chercher` (12,7 s en moyenne : le temps de viser et de choisir). Les détours se lisent ainsi :

| Détour | Signification |
|---|---|
| **répétition** | une étape déjà accomplie refaite (Dan reprend un objet après avoir cherché) |
| **hors ordre** | l’action d’une étape qui n’est pas encore active (étiqueter avant d’avoir déclaré « trouvé ») |
| **hors modèle** | une action que la procédure ne prévoit pas (reposer un objet, régler « Confiance ») |

**3. Par appareil et par mode** — pour **comparer ordinateur, smartphone et casque** :

![Analyse : tableau « Par appareil et par mode » (ordinateur, smartphone, casque XR ; page 2D et VR)](../img/08-analyse-par-appareil.png)

Dans cet exemple : l’ordinateur réussit en 22,3 s, le smartphone en 27,1 s, les deux casques en 24,9 s en moyenne (22,7 à 27,0), avec 2 téléportations en tout et seulement 2 m de marche par casque (ils se téléportent), contre 8,1 m de marche pour l’ordinateur et pour le smartphone. **Rappel : ces chiffres viennent du script, qui donne exprès plus de temps au smartphone et au casque.** Avec de vrais participants, ils mesureraient des personnes. Deux précautions pour une vraie étude : (a) l’appareil est **déclaré** par le navigateur, le serveur ne peut pas le vérifier ; (b) un casque est compté « casque XR » sans distinction de modèle.

### Les fichiers CSV

Le monitoring propose, pour la session, `joueurs`, `sélections`, `procédures` et `étapes` (CSV, séparés par des virgules, accents lisibles dans Excel) et le fichier d’analyse JSON. Les mêmes adresses se téléchargent à la main :

```powershell
Invoke-WebRequest -Headers @{ 'X-Requested-With' = 'xr-monitor' } -OutFile joueurs.csv "http://localhost:8080/api/rec/rec-20261211-000616-recherche-de-cibles/analysis.csv"
```

Extraits réels (abrégés) :

`joueurs.csv` — une ligne par participant, colonnes de procédure et d’appareil à la fin :

```text
user_id,name,device,connected_s,walked_m,teleport_m,teleports,idle_s,…,proc_runs,proc_success,proc_failed,proc_total_s,proc_detours,proc_blocked,device_kind,mode_desktop_s,mode_vr_s,mode_ar_s
u2,Alice,desktop,29.1,8.062,0,0,5,…,1,1,0,22.34,0,0,computer,29.1,0,0
u3,Bruno,xr,29.5,2,6,1,5,…,1,1,0,22.73,0,0,xr-headset,0,29.5,0
u4,Chloe,desktop,33.9,8.062,0,0,5,…,1,1,0,27.14,0,0,smartphone,33.9,0,0
u5,Dan,xr,33.8,2,6.325,1,5,…,1,1,0,27.03,2,0,xr-headset,0,33.8,0
```

`procedures.csv` — une ligne par exécution :

```text
run_id,procedure,mode,actor_kinds,actor_ids,actor_names,status,success,start,end,duration_s,steps_done,steps_in_model,order,repeated_steps,detours,detour_kinds,…
run-1,TrouverLesCibles,individual,human,u2,Alice,success,1,2026-12-10T23:06:22.619Z,2026-12-10T23:06:44.962Z,22.34,3,3,Chercher > Evaluer > Etiqueter,,0,,…
run-4,TrouverLesCibles,individual,human,u5,Dan,success,1,2026-12-10T23:06:22.620Z,2026-12-10T23:06:49.652Z,27.03,3,3,Chercher > Evaluer > Etiqueter,,2,repeat:1 off-model:1,…
```

`steps.csv` — une ligne par étape (durée, attente de faisabilité) ; `selections.csv` — une ligne par sélection (objet, début, fin, durée, `closed_by`). Les dates sont en **UTC** (`Z`).

## Pour aller plus loin

- **Comparer plusieurs séances** : une session = un fichier d’analyse ; fusionnez les `joueurs.csv` dans votre tableur en ajoutant une colonne « session ».
- **Exclure des sessions de test** (jouer « en tant que », [7d](07d-tester-un-domaine.md)) : ajoutez `?excludeTest=1` à l’adresse d’analyse.
- **Vie privée** : l’enregistrement contient pseudos, positions et actions. Informez vos participants et supprimez ce qui ne sert plus (bouton **✕** de la session). Détails : [docs/05](../05-enregistrement-et-analyse.md).
- **Précision** : positions à 5 Hz, marche mesurée par pas d’une seconde ; les événements de position viennent des clients (un client modifié pourrait les falsifier), les sélections sont validées par le serveur.
- **Avec un vrai casque** : *non vérifié* dans ce lot (aucun casque n’a été utilisé pour écrire le guide) ; la page « Par appareil et par mode » n’a donc été vue qu’avec des appareils déclarés par script ou par le navigateur de bureau.
