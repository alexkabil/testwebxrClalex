# 7b — Comparer humains et agents

[← Guide](../00-guide-utilisateur.md) · précédent : [7a — Recherche de cibles](07a-experience-recherche-de-cibles.md) · suivant : [7c — Environnement reproductible](07c-environnement-reproductible.md)

**Public** : l’expérimentateur (et le développeur pour la dernière section).

## Objectif

Faire exécuter la même tâche (`TrouverLesCibles`) par un **humain** et par un **agent**, avec les mêmes règles, et lire la comparaison dans l’analyse.

Un **agent** est un joueur virtuel qui vit **dans le serveur** : il entre dans la liste des joueurs comme un humain (nom, couleur, avatar marqué « AGENT »), perçoit les objets dans un rayon et un champ de vue limités, et agit par **les mêmes messages** qu’un navigateur (se déplacer, sélectionner, régler une valeur). Il n’a **aucun privilège** : ce que le serveur refuse à un humain, il le refuse à un agent. Ce n’est pas une intelligence artificielle : il suit la procédure ou un but simple, avec des choix tirés d’une **graine** (un nombre qui rend les tirages reproductibles).

Le domaine d’exemple `domains/monde-agents` déclare trois classes d’agent et en instancie trois dans la scène :

| Agent | Mode | Ce qu’il fait |
|---|---|---|
| `Robbie` (classe `Chercheur`) | suit la procédure | exécute `TrouverLesCibles` comme un participant |
| `Verif` (classe `Verificateur`) | poursuit un but | veut que tous les objets qu’il perçoit soient « trouvés » ; attend d’être démarré (`autoStart: false`) |
| `Veilleur` | réactif, immobile | attend, répond aux messages ; attend d’être démarré |

## Préparation

1. Lancez le serveur avec ce domaine (dossier de données jetable) :

   ```powershell
   $env:DATA_DIR = "$env:TEMP\xr-guide-7b-1"; $env:DOMAIN = "domains/monde-agents.xrm.json"; npm start
   ```

2. Ouvrez l’administration (`http://localhost:8080/admin`) : `Robbie` apparaît dans « Joueurs connectés » avec le badge `agent` et sur le plan (figure plus bas). D’après la documentation, le monitoring a aussi une section **Agents** (mode, étape, position, objets perçus), non rejouée ici.

3. Démarrez un enregistrement (bouton **● Démarrer**, ou en ligne de commande) :

   ```powershell
   $h = @{ 'X-Requested-With' = 'xr-monitor' }
   Invoke-RestMethod -Method Post -Uri http://localhost:8080/api/rec/start -Headers $h -ContentType 'application/json' -Body '{"name":"Humains et agents"}' | ConvertTo-Json -Compress
   ```

   ```text
   {"ok":true,"id":"rec-20261211-000947-humains-et-agents","name":"Humains et agents","startedAt":1796944109339}
   ```

## Déroulé

1. **Faites entrer un participant humain.** Ici, un participant simulé (ordinateur) qui vise un objet **loin de celui de l’agent** (`--decalage 12`, voir l’encadré plus bas : ce n’est plus nécessaire pour que la tâche réussisse) :

   ```powershell
   node docs/guide/exemples/simuler-participants.mjs --serveur http://localhost:8080 --participants "Alice:computer" --decalage 12
   ```

2. **Démarrez la procédure** pour tout le monde (humain **et** agent) : bouton **▶ Démarrer** de l’encadré « Procédures », ou

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://localhost:8080/api/proc/start -Headers $h -ContentType 'application/json' -Body '{"procedure":"TrouverLesCibles"}' | ConvertTo-Json -Compress
   ```

   ```text
   {"ok":true,"runs":["run-1","run-2"],"skipped":[]}
   ```

   Deux exécutions : `run-1` pour `Robbie` (agent), `run-2` pour `Alice` (humaine). Le monitoring les distingue par un badge **AGENT** / **HUMAIN**.

3. **Attendez la fin** (une trentaine de secondes) et arrêtez l’enregistrement (**■ Arrêter**).

   ```text
   [  3.0 s] Alice   procédure démarrée, cherche obj-12
   [ 10.4 s] Alice   sélectionne obj-12
   [ 14.2 s] Alice   procédure terminée : success, 11.2 s
   ```

   Le même moment vu depuis l’agent, dans le fichier d’enregistrement brut (`data\recordings\<session>.jsonl` ; temps écoulé depuis le démarrage de la procédure) :

   ```text
     2.1 s ag-chercheur1 select obj-0
     2.8 s ag-chercheur1 param obj-0 found true
     3.8 s ag-chercheur1 param obj-0 tag neutral
   ```

> **Deux acteurs, un même objet.** Dans le monde, un objet ne peut être tenu que par un joueur à la fois et, **par défaut, le dernier qui sélectionne prend l’objet** (« prise de contrôle »). Si l’humain et l’agent visent le **même** objet, la tâche de l’humain **réussit** : l’agent a fini en 3,7 s et marqué `obj-0` « trouvé » ; l’humain simulé le reprend à 7,5 s, règle « Trouvé = Oui » (la valeur l’est déjà), et l’étape `Evaluer` est **accomplie quand même** ; son exécution finit en succès (11,2 s). Rejoué avec le simulateur sans `--decalage` (les deux visent `obj-0`) sur la version corrigée. Dans le fichier d’enregistrement, le `step.end` de `Evaluer` de l’humain porte `unchanged: true` et **aucun événement `param`** n’est écrit pour ce réglage (rien n’a changé dans le monde) ; les durées, les détours et les réussites sont donc fidèles, mais le décompte des réglages par objet et par joueur ne voit pas ce geste. Détail du choix : [docs/10 § 3](../10-activites-et-procedures.md). Avant ce correctif, l’exécution finissait « abandonnée » et il fallait répartir les objets ; l’option `--decalage` du simulateur reste utile pour **éviter qu’un humain reprenne l’objet que l’agent tient encore** (la prise de contrôle fait perdre l’objet à l’agent, dont l’étape devient infaisable, [docs/11](../11-agents.md)).

## Résultat attendu

L’analyse gagne un bloc **`agents`** (dans le JSON ; dans la page, une comparaison humains / agents). Résultat réel de cette séance (une exécution de chaque genre) :

| | Humain (Alice, simulée) | Agent (Robbie) |
|---|---|---|
| Exécutions / réussites | 1 / 1 | 1 / 1 |
| Durée moyenne d’une réussite | 11,2 s | 3,8 s |
| Détours | 0 | 0 |
| Marche pendant l’exécution | 7,78 m | 0,54 m |
| Écart de durée (agent − humain) | | **−7,4 s** |

L’agent est plus rapide parce qu’il n’a pas de geste à faire et marche très peu ; l’humain simulé suit un script avec des pauses. **Ces chiffres montrent comment lire le bloc, pas ce que font de vraies personnes.** Les fichiers CSV portent une colonne `actor_kind` (`human` / `agent`) dans `joueurs.csv`, `procedures.csv` et `steps.csv`.

Pour une étude, il faut **plusieurs exécutions de chaque genre** : relancez la procédure (■ Arrêter puis ▶ Démarrer) ou ajoutez des agents depuis l’administration (panneau **Agents** → **+ Agent**).

## Reproductibilité : la graine

Les choix d’un agent (quel objet viser parmi les trois plus proches, quelle valeur donner, où se déplacer) sont tirés d’un générateur dont la **graine** vient de la scène (`seed`, ici 2026) et de l’identifiant de l’agent. Même scène + même graine ⇒ **mêmes choix**.

Vérifié ici en lançant l’expérience deux fois sur deux serveurs neufs (données vides, même domaine) : l’agent a fait exactement la même suite d’actions.

| Serveur | Sélection | Trouvé | Étiquette |
|---|---|---|---|
| n° 1 (graine 2026) | `obj-0` à 2,1 s | `true` à 2,8 s | `neutral` à 3,8 s |
| n° 2 (graine 2026) | `obj-0` à 2,0 s | `true` à 2,8 s | `neutral` à 3,8 s |

Les **choix** sont identiques ; seules les **durées** varient d’un dixième de seconde (l’horloge est réelle). Avec une autre graine, les choix changent. On copie la scène, on change `seed`, et on la donne au serveur (`DOMAIN_SCENE`) :

```powershell
$s = Get-Content domains/monde-agents.xrs.json -Raw -Encoding UTF8 | ConvertFrom-Json; $s.seed = 7; $s | ConvertTo-Json -Depth 20 | Set-Content "$env:TEMP\monde-agents-graine7.xrs.json" -Encoding UTF8
```

```powershell
$env:DATA_DIR = "$env:TEMP\xr-guide-7b-3"; $env:DOMAIN = "domains/monde-agents.xrm.json"; $env:DOMAIN_SCENE = "$env:TEMP\monde-agents-graine7.xrs.json"; npm start
```

Résultat avec la graine 7 (même procédure, même humain) :

```text
  3.0 s ag-chercheur1 select obj-4
  3.6 s ag-chercheur1 param obj-4 found true
  4.2 s ag-chercheur1 param obj-4 tag decoy
```

Autre objet, autre étiquette : c’est ce que vous attendez d’une graine différente. Le serveur affiche la graine de chaque agent au démarrage (`… Robbie [Chercheur, mode procedure, graine 2517977752]`). Pour une expérience publiée, **notez la graine** de la scène avec le nom de la session.

> **Limite connue.** La reproductibilité exacte entre deux *machines* (par exemple Windows et Linux) n’est **pas vérifiée** : l’empreinte de référence des générateurs et des agents a été calculée sur Windows avec Node 26 seulement.

## Parler à un agent, ajouter un agent

- **Depuis l’administration** (`/admin`), panneau **Agents** : choisir une classe, donner un nom, **+ Agent** ; l’agent en jeu a un bouton pause / reprise (⏸) et un bouton de retrait (✕), et les agents déclarés par la scène mais pas encore lancés (ici `verif1` et `veilleur1`) ont un bouton **Démarrer**.

  À l’écran, avec `monde-agents` chargé : `Robbie` est « au repos » (il attend que la procédure démarre) et se voit sur le plan (flèche rouge) ; `verif1` et `veilleur1` ont leur bouton **Démarrer**.
- **Messages** : un client peut envoyer à un agent un message `request` (« où es-tu ? », « va à… », « prends… ») et reçoit un `inform` ; le vocabulaire est fermé et tout autre message est refusé. Format et limites : [docs/11](../11-agents.md).

L’affichage du panneau a été vu pour ce guide, mais **ni l’ajout d’un agent ni l’envoi d’un message à un agent n’ont été rejoués à la main** (ils sont décrits par la documentation de la phase 4 et couverts par ses tests, `npm run test:agents`). Seul `Robbie`, démarré par la scène, a été vu à l’œuvre.

## Pour le développeur : déclarer un agent

> **Agent qui simule un appareil** (lot D) : `"simulates": "xr-headset"` (ou `computer`, `smartphone`, `tablet`, `other`) sur la classe d’agent : l’agent se déplace selon cet appareil (le casque se téléporte, l’ordinateur marche), lit `actor.device` / `hasCap` comme un joueur, ne tente pas les étapes de procédure qu’un tel appareil ne peut pas faire, et ne tient un rôle limité à des appareils que s’il en simule un. Exemple rejoué : [chapitre 6, § 8](06-roles-droits-appareils.md#8-comparer-un-poste-et-un-casque-avec-des-participants-simulés-lot-d).

Dans le **modèle** (`agents[]`), une classe d’agent donne son mode (`procedure`, `goal`, `wander`, `idle`), sa perception (`radius`, `fov`), sa vitesse ; dans la **scène** (`agents[]`, `seed`), on instancie des agents (`id`, `class`, `name`, `at`, `autoStart`). Les exemples complets sont dans `domains/monde-agents.xrm.json` et `.xrs.json`. Détails : [docs/11](../11-agents.md).
