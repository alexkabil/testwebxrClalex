# 7c — Générer un environnement reproductible

[← Guide](../00-guide-utilisateur.md) · précédent : [7b — Humains et agents](07b-humains-et-agents.md) · suivant : [7d — Tester un domaine](07d-tester-un-domaine.md)

**Public** : l’expérimentateur et le développeur.

## Objectif

Obtenir un environnement (24 objets placés dans trois anneaux) **produit par un programme** plutôt que posé à la main, et pouvoir le **refaire à l’identique** : même graine, même monde, au bit près. Utile pour donner à chaque groupe de participants un environnement équivalent mais pas identique, ou au contraire le même à tous.

Un **générateur** est une recette déclarée dans le domaine (`generators[]`) : « trois anneaux de 8, 10 et 6 objets, classes Balise, Relais et Borne à tour de rôle, décalés un peu au hasard, jamais à moins de 0,4 m l’un de l’autre ». La scène le lance (`generate[]`) avec une **graine** (un entier : la même graine redonne le même résultat). Trois types existent : `ring` (anneaux), `grid` (grille), `scatter` (semis aléatoire). Le domaine d’exemple est `domains/anneaux-genere`.

## Préparation

Rien à lancer : on commence **sans serveur**, avec l’outil en ligne de commande.

## Déroulé

### 1. Voir ce que donne une graine, sans rien écrire

```powershell
npm run generate -- domains/anneaux-genere.xrm.json domains/anneaux-genere.xrs.json --seed 42 --dry
```

```text
Modèle « anneaux-genere » · scène « Anneaux générés » · graine imposée : 42

Générateur « anneaux » (ring, entrée generate[0]) · graine 42 : 24 objet(s) · 24 essai(s), 300 évaluation(s) de contraintes
   classes : Balise 8, Relais 8, Borne 8
   positions : x [-7.9 ; 8]  y [1 ; 1.8]  z [-8.94 ; 9.1]  ·  obj-0 … obj-23

Monde : 24 objet(s) (24 généré(s) + 0 explicite(s)), prochain id obj-24
   par classe : Balise 8, Relais 8, Borne 8
Empreinte du monde (sha256) : 373d3d303f1c0662…  (deux exécutions de mêmes graine et paramètres donnent la même)
```

L’**empreinte** résume le monde entier : si vous relancez avec la même graine, vous obtenez la même ; avec la graine 7 :

```powershell
npm run generate -- domains/anneaux-genere.xrm.json domains/anneaux-genere.xrs.json --seed 7 --dry
```

```text
   positions : x [-7.82 ; 8]  y [1 ; 1.8]  z [-8.99 ; 8.96]  ·  obj-0 … obj-23
Empreinte du monde (sha256) : e6ec0b1bad083461…
```

### 2. Figer un monde

Pour garder le résultat (le monde au format `world.json` et la scène figée avec la graine choisie) :

```powershell
npm run generate -- domains/anneaux-genere.xrm.json --seed 7 --out "$env:TEMP\monde.json" --scene-out "$env:TEMP\essai7.xrs.json"
```

```text
Écrit : …\Temp\monde.json, …\Temp\essai7.xrs.json
```

(`monde.json` : 30 Ko, `essai7.xrs.json` : 9 Ko.)

### 3. Démarrer le serveur sur ce domaine

```powershell
$env:DATA_DIR = "$env:TEMP\xr-guide-7c"; $env:DOMAIN = "domains/anneaux-genere.xrm.json"; npm start
```

La scène génère les 24 objets avec la graine 42 **à chaque démarrage sur données neuves**. Vérifié en démarrant deux fois sur deux dossiers de données vides : le serveur sert **le même monde** (empreinte de la liste des objets servie par `/api/state` identique les deux fois : `1012efc4d7c7e4fa`, premier objet `obj-0` « sphère de classe Balise » en `[3.16, 1, 0.62]`).

### 4. Prévisualiser et appliquer dans l’administration

Ouvrez `http://localhost:8080/admin`. Dans la colonne de gauche, l’encadré **Générateurs** liste `anneaux (ring)` ; réglez la **graine**, le **mode** (**Ajouter aux objets** ou **Remplacer tout**) et, si vous voulez, les paramètres JSON, puis **Prévisualiser** : les objets prévus apparaissent en pointillés sur le plan, **sans rien changer** pour les joueurs.

![Administration : encadré Générateurs avec la graine 7, le mode « Remplacer tout » et le résultat de l’aperçu](../img/09-generateurs-apercu.png)

*Figure — Panneau « Générateurs » : graine 7, mode « Remplacer tout », aperçu « 24 objet(s) (Balise 8, Relais 8, Borne 8) · graine 7 · 24 essai(s). Remplacera les 24 objet(s) actuels. »*

**Un piège réel.** Avec la graine 7 en mode **Ajouter aux objets**, l’aperçu est **refusé** :

```text
génération refusée : generators[0] : générateur « anneaux » : impossible de placer l’objet n°1, anneau n°1 après 30 essai(s) — contrainte « distance(self, other) > 0.4 » non satisfaite avec obj-0. … Agrandissez la zone, réduisez le nombre d’objets ou assouplissez les contraintes (ou « onReject »: "skip")
```

C’est voulu : les 24 objets d’origine occupent déjà les mêmes anneaux, et la contrainte « jamais à moins de 0,4 m » ne peut pas être respectée. Le générateur **refuse plutôt que de tronquer** le résultat en silence. Choisissez **Remplacer tout**.

Cliquez sur **Appliquer** : une confirmation demande « Remplacer les 24 objets actuels par 24 objets générés ? (Annulable avec Ctrl+Z.) » ; confirmez avec **Remplacer**. Résultat constaté :

```text
Appliqué : 24 objet(s) ajouté(s), 24 retiré(s) (graine 7). Ctrl+Z pour annuler.
```

Les nouveaux objets ont de **nouveaux identifiants** (`obj-24` à `obj-47`) ; le premier est en `[3.02, 1, 0.53]` au lieu de `[3.16, 1, 0.62]`, et l’empreinte du monde change (`2c31203237306db2`).

### 5. Annuler

Ctrl+Z (ou la flèche ↶ au-dessus du plan) annule l’application : « Génération annulée (24 objet(s) retiré(s), 24 remis). » Le monde revient à l’**identique** : même empreinte qu’avant (`1012efc4d7c7e4fa`). Ctrl+Y rétablit.

### 6. Une contrainte impossible est une erreur claire

Dans une copie du domaine où la contrainte devient `distance(self, other) > 5` (impossible avec 24 objets dans ces anneaux), l’outil s’arrête avec un code de sortie 1 et explique :

```text
✗ génération impossible :
   • generate[0] : générateur « anneaux » (generate[0]) : impossible de placer l’objet n°2, anneau n°1 après 30 essai(s) — contrainte « distance(self, other) > 5 » non satisfaite avec obj-0. Raisons : … (×30). Agrandissez la zone, réduisez le nombre d’objets ou assouplissez les contraintes (ou « onReject »: "skip")
```

## Résultat attendu

- Une graine ⇒ un monde, vérifié par l’empreinte (CLI) et par l’identité de deux démarrages successifs du serveur.
- Une application dans l’administration est **annulable** et **n’affecte que les objets** (ni les joueurs, ni les enregistrements).
- Le monde appliqué est **sauvegardé** comme toute modification (la pastille « ✓ Sauvegardé » de l’administration l’indique) ; d’après la documentation, un `world.json` existant est relu au démarrage suivant au lieu de relancer le générateur, et pour repartir de l’état initial du domaine on pose `$env:DOMAIN_RESET = "1"` (l’ancien monde est alors sauvegardé dans `data/backups/`) — voir [docs/14](../14-rechargement-et-bibliotheque-de-domaines.md) ; ce redémarrage n’a **pas** été rejoué ici.

## Ce qu’on lit dans l’analyse

Rien de nouveau : les objets générés se comportent comme tous les autres. Notez la **graine** (et le nom du domaine) dans le nom de la session d’enregistrement (par exemple « anneaux graine 7 ») : c’est elle qui permet de refaire exactement le même environnement pour une autre séance.

## Pour le développeur

- Paramètres des trois types de générateur (`ring`, `grid`, `scatter`), contraintes de placement (`distance(self, other) > 0.4`), bornes (200 objets, zone navigable) : [docs/12](../12-generateurs.md).
- Le générateur « anneaux » de `domains/monde-initial` reproduit **exactement** les 24 objets d’origine (vérifié par un test).
- `fromTemplate` n’est **pas réalisé** (à venir, faible priorité : voir [todo/TODO.md](../../todo/TODO.md)).
