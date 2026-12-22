# 7d — Tester un nouveau domaine avant de l’utiliser

[← Guide](../00-guide-utilisateur.md) · précédent : [7c — Environnement reproductible](07c-environnement-reproductible.md) · suivant : [7e — Importer une scène FBX](07e-importer-une-scene-fbx.md)

**Public** : le développeur (écrit un domaine), puis l’expérimentateur (le charge et l’essaie).

## Objectif

Vérifier qu’un domaine **fonctionne** avant de le charger pour de bon chez des participants : structure correcte, objets constructibles, droits cohérents avec la procédure, comportements qui terminent, agents actifs, interfaces utilisables. Puis **jouer soi-même** avec un rôle et un appareil précis (« jouer en tant que Participant sur smartphone ») pour voir ce que verrait le participant.

Le **banc d’essai** fait cela. Il vérifie le domaine **couche par couche**, puis fait jouer des **participants simulés** dans un **serveur éphémère isolé** : un processus fils qui écoute un port aléatoire sur la boucle locale, avec des données temporaires, tué et supprimé à la fin. **Le monde en cours n’est jamais touché.**

Les huit couches :

| Couche | Ce qu’elle vérifie |
|---|---|
| Structure | le modèle est valide (classes, propriétés, machines, procédures…) |
| Instanciation | les objets de la scène se construisent et respectent les contraintes de classe |
| Rôles et droits | qui peut faire quoi (`allowedActions`) ; les listes restreintes sont signalées |
| Comportements | les machines à états actives tournent sans cascade infinie |
| Procédures | chaque étape est **faisable** par son rôle ; une procédure est jouée par un participant simulé |
| Agents | chaque classe d’agent est observée en action |
| Interfaces | l’info-bulle et le pupitre offrent ce que les rôles peuvent faire |
| Appareils | ordinateur, smartphone, tablette, casque obtiennent les mêmes droits et résultats quand le modèle ne dépend pas de l’appareil ; sinon, les droits servis sont ceux que le modèle calcule pour chaque appareil, et jamais plus que sans filtre d’appareil ([chapitre 6](06-roles-droits-appareils.md)) |

## Préparation : un domaine volontairement défectueux

Le dossier `docs/guide/exemples/` contient deux domaines :

- `labo` : un domaine minimal qui fonctionne (voir le [chapitre 5](05-environnements-domaines.md)) ;
- `labo-visite` : le même, mais le rôle `Participant` n’a le droit que de **regarder, pointer, changer de couleur et de pseudo** (`"allowedActions": [ "hover", "point", "setColor", "rename" ]`). Une visite guidée où l’on ne touche à rien… mais la procédure `Regler` demande de **sélectionner** une lentille. Le banc doit le détecter.

## Déroulé

### 1. Depuis la ligne de commande

```powershell
npm run bench -- docs/guide/exemples/labo-visite.xrm.json --static
```

`--static` saute la partie « serveur éphémère » (quelques secondes au lieu d’une demi-minute). Résultat réel :

```text
BANC D’ESSAI — domaine « labo-visite » (Laboratoire (visite))
Résultat global : ✗ ÉCHEC  —  2026-12-10T23:18:03.281Z, 0.0 s

✔ Structure — ok : 3 classes, 0 machine, 4 rôles, 1 procédure, 0 classe d’agent, 0 générateur
✔ Instanciation — ok : 3 objets construits (Lentille 2, Miroir 1) ; 0 contrainte évaluée(s), 0 violée(s)
⚠ Rôles et droits — avertissement : 4 rôles (1 restreint(s), 3 sans restriction « tout »), 0 action sans titulaire
    avert. [rôle Participant] liste restreinte à 4 action(s) ; la liste d’origine en avait 8 : manque select, deselect, setParam, agent
             → domaine dérivé avant le lot 2 ? régénérez-le (npm run derive / npm run xmi) ou complétez la liste ; sinon ces joueurs perdent ces actions
✔ Comportements — ok : 0 machine (0 active(s)), 0 événement simulé(s) contre le BehaviorEngine
✗ Procédures — échec : 1 procédure, 2 étapes analysée(s)
    ERREUR [procédure Regler étape Prendre] le rôle « Participant » n’a pas le droit « select », nécessaire à l’action « user.select » : l’étape est infaisable
             → ajoutez « select » à allowedActions du rôle
    ERREUR [procédure Regler étape Declarer] le rôle « Participant » n’a pas le droit « setParam », nécessaire à l’action « setProperty:regle » : l’étape est infaisable
             → ajoutez « setParam » à allowedActions du rôle
✔ Agents — ok : aucun agent
✔ Interfaces — ok : 2 rôles joueur(s) × 2 classes concrète(s) ; le pupitre offre 2 classes
✔ Appareils — ok : aucune expression ne dépend de l’appareil (statique)
```

**Lecture du rapport.** Chaque couche a un état : ✔ ok, ⚠ avertissement (à lire, sans bloquer), ✗ échec. L’échec est dans **Procédures** : les deux étapes sont *infaisables*, et le rapport dit pourquoi (le rôle n’a pas le droit `select`, ni `setParam`) et comment corriger (« ajoutez `select` à `allowedActions` du rôle »). L’avertissement de **Rôles et droits** dit la même chose autrement : la liste du rôle `Participant` est plus courte que la liste d’origine (8 actions).

Le **code de sortie** vaut 1 (au moins une couche en échec). Les codes : **0** (aucune couche en échec ; les avertissements ne comptent pas), **1** (échec), **2** (usage ou fichier illisible ; essayé avec un fichier absent : `✗ … : modèle (M1) introuvable`, code 2). Sans `--static`, le banc joue vraiment la procédure dans le serveur éphémère et ajoute : `ERREUR [procédure Regler] exécution run-1 (Banc-1) toujours en cours après 23 s : 0/2 étape(s) faite(s)` (33 s au total).

Options : `--json` (rapport pour une machine), `--layers structure,roles,comportements` (certaines couches seulement), `--quiet`. Le domaine qui fonctionne, lui, donne :

```powershell
npm run bench -- docs/guide/exemples/labo.xrm.json
```

```text
BANC D’ESSAI — domaine « labo » (Laboratoire)
Résultat global : ✔ OK  —  2026-12-10T23:05:12.734Z, 12.1 s

✔ Structure — ok : 3 classes, 0 machine, 4 rôles, 1 procédure, 0 classe d’agent, 0 générateur
✔ Instanciation — ok : 3 objets construits (Lentille 2, Miroir 1) ; 0 contrainte évaluée(s), 0 violée(s)
✔ Rôles et droits — ok : 4 rôles (0 restreint(s), 4 sans restriction « tout »), 0 action sans titulaire
✔ Comportements — ok : 0 machine (0 active(s)), 0 événement simulé(s) contre le BehaviorEngine
✔ Procédures — ok : 1 procédure, 2 étapes analysée(s)
    info   [procédure Regler] réussie par Banc-1 en 1.8 s : 2/2 étape(s), 0 détour
✔ Agents — ok : aucun agent
✔ Interfaces — ok : 2 rôles joueur(s) × 2 classes concrète(s) ; le pupitre offre 2 classes
✔ Appareils — ok : aucune expression ne dépend de l’appareil (statique)
```

### 2. Depuis l’administration (niveau MetaAdmin)

Le banc d’essai est réservé au rôle **MetaAdmin** : l’administration doit être ouverte avec `?level=meta`, sinon le bouton le rappelle. Les contrôles d’accès sont ceux de l’administration (machine locale ou jeton).

1. Lancez le serveur avec les deux dossiers de domaines dans la bibliothèque (les dossiers se séparent par `;` sous Windows) :

   ```powershell
   $env:DATA_DIR = "$env:TEMP\xr-guide-7d"; $env:DOMAINS_DIR = "domains;docs/guide/exemples"; $env:DOMAIN = "domains/monde-initial.xrm.json"; npm start
   ```

2. Ouvrez `http://localhost:8080/admin?level=meta`. Le badge « MetaAdmin » apparaît. Dans l’encadré **Banc d’essai**, cliquez sur **Banc d’essai…**, choisissez `exemples/labo-visite` dans la liste des domaines (qui vient de la bibliothèque : `domains/*` et `exemples/*`) et **Lancer le banc d’essai**. Un compte rendu de progression s’affiche (« comportements : protocole réel sur le serveur éphémère », « procédures : exécution par des participants simulés »…), puis le rapport, **couche par couche** :

   ![Rapport du banc d’essai sur labo-visite : résultat global « échec », avertissement sur les rôles, échec sur les procédures avec le conseil de correction](../img/10-banc-d-essai-rapport.png)

   *Figure — Rapport du banc d’essai (33,4 s) : le serveur éphémère est arrêté et son dossier temporaire supprimé (« port 57896, arrêté ✔, dossier temporaire supprimé ✔ »).*

   Notez que **« Charger pour de bon… » et « Jouer en tant que… » sont grisés** dans ce cas (le rapport est en échec, et `labo-visite` n’est pas le domaine en service : la fenêtre dit « chargez-le d’abord »).

3. **Corrigez** (ici : ajoutez `select`, `deselect` et `setParam` à `allowedActions`, ou retirez la liste : c’est le domaine `labo`). Relancez avec `exemples/labo` : tout est ✔ (résultat réel : « Résultat global : ok — domaine « labo », 12.1 s »). Les boutons **Exporter (JSON)** et **Exporter (texte)** gardent le rapport.

4. **Charger pour de bon…** : une confirmation précise la conséquence — « Le monde actuel (24 objets) sera REMPLACÉ par l’état initial du domaine : une sauvegarde est faite avant ; procédures terminées, agents retirés, sélections libérées ; les joueurs restent connectés. » Après confirmation : « Domaine « labo » en service (3 objets). Sauvegarde 20261211-001731-445. » La sauvegarde du monde remplacé est dans `data/backups/<horodatage>/`. C’est le rechargement à chaud décrit au [chapitre 5](05-environnements-domaines.md).

### 3. Jouer en tant que Participant sur smartphone

Dans le même panneau, la section **Jouer en tant que…** ouvre le client joueur avec un **billet à usage unique valable 5 minutes**. On y coche le ou les **rôles** (`Participant`, `Editeur`, `Admin`, `Moniteur`), on choisit l’**appareil** (`(le vrai appareil)`, `computer`, `smartphone`, `tablet`, `xr-headset`, `other`) et le **mode** (`desktop`…), puis **Jouer en tant que…**.

- Les **rôles** que vous cochez **remplacent** ceux de la session (pas de cumul avec les droits d’administration) : vous voyez ce que verrait un participant, pas ce que verrait un administrateur.
- L’**appareil** et le **mode** sont **forcés** par le billet (ils ne changent pas votre vrai appareil, et le client ne peut pas les redéclarer) : ici `smartphone` / `desktop`.
- Le domaine en service doit être celui du rapport (sinon : « chargez-le d’abord »).

Le menu **Appareil** propose « (le vrai appareil) » et les cinq classes **(forcé)** ; choisir « casque XR (forcé) » passe le mode à `vr` ; des **raccourcis** (« en tant que casque XR »…) font les deux d’un clic :

![Fenêtre du banc d’essai sur serre-complete (résultat ok) et section « Jouer en tant que… » : rôle Participant coché, appareil « casque XR (forcé) », mode vr, raccourcis](../img/11-banc-jouer-en-tant-que-casque.png)

*Figure — « Jouer en tant que… » avec l’appareil forcé « casque XR » (le domaine est `serre-complete`, [chapitre 7f](07f-de-la-description-a-l-analyse.md)).*

Cliquez sur **Jouer en tant que…** : le client s’ouvre, avec un **bandeau jaune** « SESSION DE TEST · rôle : Participant · appareil FORCÉ : smartphone / desktop » (c’est le libellé actuel ; la capture ci-dessous date d’avant le lot D et dit seulement « SESSION DE TEST »). Cliquez sur **Continuer sur écran**, visez la lentille et sélectionnez-la : l’info-bulle, **générée à partir de la classe `Lentille`**, propose *Réglée* (booléen) et *Température* (nombre borné de −10 à 40 °C) :

![Client en session de test : bandeau « SESSION DE TEST », info-bulle de la lentille B avec « Réglée : Non » et « Température 24,5 °C »](../img/12-session-de-test-info-bulle.png)

*Figure — Ce que voit un participant du domaine `labo` : l’info-bulle vient du domaine, pas du code.*

La session est **marquée « test »** : le bandeau est visible, l’enregistrement porte `test: true` et l’analyse peut l’exclure (`?excludeTest=1`, voir le [chapitre 7a](07a-experience-recherche-de-cibles.md)). Le billet **ne marche qu’une fois** : rejouer l’adresse donne un joueur ordinaire.

> **Non vérifié.** « Smartphone » est ici une *déclaration* faite sur un ordinateur : la session n’a pas été ouverte sur un vrai téléphone, et aucun casque n’a été utilisé. Le tactile, l’écran réel et les performances d’un téléphone ne sont donc pas vus.

## Résultat attendu

- un domaine **cassé** est repéré **avant** d’être chargé, avec la cause et la correction ;
- un domaine **sain** passe (✔), se charge à chaud avec une sauvegarde du monde précédent, et s’essaie sous un rôle et un appareil choisis.

## Ce qu’on lit dans l’analyse

Les sessions de test sont enregistrées comme les autres si un enregistrement est en cours, avec la marque `test`. Pour une étude, **excluez-les** ou ne démarrez pas l’enregistrement pendant vos essais.

## Limites à connaître

- Le banc est **un filet de sécurité, pas une preuve** : il joue **une** procédure avec **un** participant simulé et l’horloge réelle (pas d’accélération) ; il ne remplace pas un essai avec de vraies personnes.
- La couche **Appareils** vérifie que l’appareil **déclaré** ne donne jamais un droit de plus ; depuis le lot D elle signale aussi une procédure qu’**aucun appareil déclaré** ne peut accomplir et un agent qui **simule** un appareil que le domaine ne prévoit pas, et elle joue « en tant que casque XR » (billet de test) dans le serveur éphémère : voir [chapitre 6, § 8](06-roles-droits-appareils.md#8-comparer-un-poste-et-un-casque-avec-des-participants-simulés-lot-d). Ce que le banc ne fait pas : essayer un vrai casque (voir [chapitre 10](10-limites-et-suite.md)).
- Détails et protocole : [docs/17](../17-banc-d-essai-metaadmin.md).
