# 7e — Importer une scène depuis un FBX et lui donner des classes et des paramètres

[← Guide](../00-guide-utilisateur.md) · précédent : [7d — Tester un domaine](07d-tester-un-domaine.md) · suivant : [8 — Référence rapide](08-reference-rapide.md)

**Public** : l’expérimentateur, le graphiste qui prépare un environnement dans un logiciel 3D, le développeur.

## Objectif

Partir d’une **scène 3D** faite dans un logiciel de modélisation (un fichier `.fbx` contenant plusieurs objets : une chaise, une table, un sol…) et obtenir, dans le monde, **un objet XR par objet du fichier**, **placé comme dans le fichier**, avec ses réglages d’expérience (sélectionnable ou non, trouvé, confiance, étiquette) ou, avec un domaine, sa **classe** et ses **valeurs**.

Le serveur n’accepte que des fichiers **`.glb`** (glTF binaire). Un `.fbx` est donc **converti dans le navigateur de l’administrateur** (chargeur FBX de three.js, puis export glTF), puis envoyé et contrôlé comme un `.glb` (25 Mo au plus, textures intégrées, aucun lien externe).

## Où écrire les paramètres ? Dans le nom du nœud

Le chargeur FBX ne transmet pas les propriétés personnalisées. On écrit donc les paramètres **dans le nom de l’objet**, séparés par deux tirets bas :

```text
Chaise__selectable=0__found=1
```

Clés reconnues : `selectable` (sélectionnable), `rayon` (le rayon de pointage s’arrête sur l’objet), `forme` (l’objet change de forme quand on le tient), `found`, `level` (confiance, 0 à 5), `tag` (`none`, `target`/`cible`, `decoy`/`leurre`, `neutral`/`neutre`), `label`, `category`. Les booléens s’écrivent `0`/`1`/`oui`/`non`. Pour un `.glb`, les propriétés personnalisées du logiciel (Blender : *Custom Properties*) sont lues aussi.

## Préparation

Le fichier d’exemple est `test/fixtures/scene-exemple.fbx` (2 Ko, trois cubes de 1 m, 0,5 m et 2 m, en centimètres). Ses trois nœuds s’appellent :

| Nom du nœud dans le fichier | Ce que cela veut dire |
|---|---|
| `Chaise__selectable=0__found=1` | non sélectionnable, déjà « trouvée » |
| `Table__tag=cible__level=3` | étiquette « cible », confiance 3 |
| `Sol__rayon=0__selectable=0` | non sélectionnable et le rayon passe à travers |

Lancez le serveur **sans domaine** (monde d’origine à 24 objets), sur un dossier de données jetable :

```powershell
$env:DATA_DIR = "$env:TEMP\xr-guide-7e"; npm start
```

et ouvrez `http://localhost:8080/admin`.

## Déroulé

### Cas 1 : sans domaine

1. Dans la colonne de gauche, cliquez sur **Scène 3D…** et choisissez `test/fixtures/scene-exemple.fbx` (ou glissez-le sur le plan).
2. Une fenêtre liste les **3 objets détectés**. L’unité proposée est « centimètres » (un FBX l’est le plus souvent ; vous pouvez la changer), et vous pouvez **poser la scène sur le sol** (le point le plus bas à y = 0). Chaque ligne cochée devient un objet, et les cases et champs sont **déjà remplis d’après les noms** : *Chaise* a « Sélect. » décoché et « Trouvé » coché ; *Table* a « Conf. » à 3 et « Étiquette » à « Cible » ; *Sol* a « Sélect. » et « Rayon » décochés.

3. Cliquez sur **Importer 3 objets**. Le serveur répond « 3 objet(s) importé(s) » ; la bibliothèque de modèles gagne trois modèles (`Chaise.glb`, `Table.glb`, `Sol.glb`, 1,5 Ko chacun environ) et le compteur passe de 24 à 27 objets.

**Résultat réel** (lu côté serveur après l’import) :

| Objet | Position (m) | Sélectionnable | Rayon | `found` | `level` | `tag` |
|---|---|---|---|---|---|---|
| `obj-27` Chaise | 2 ; 0,5 ; 0 | **non** | oui | **oui** | 0 | none |
| `obj-28` Table | −2 ; 0,25 ; 1 | oui | oui | non | **3** | **target** |
| `obj-29` Sol | 0 ; −1 ; 0 | **non** | **non** | non | 0 | none |

Les positions sont celles du fichier converties de centimètres en mètres (`200 cm → 2 m`). La table est tournée de 45° dans le fichier : l’objet gardé a une rotation `[0, 0, 0]` et une taille de 0,354 ; la rotation est donc absorbée dans le modèle importé (non approfondi).

### Cas 2 : avec un domaine — la classe dans le nom

Avec un domaine chargé, chaque objet se rattache à une **classe** (voir le [chapitre 5](05-environnements-domaines.md)) : ses propriétés sont validées par le serveur et l’info-bulle est générée à partir d’elles. On écrit alors `class=` dans le nom, puis les valeurs des propriétés de la classe.

Le fichier `docs/guide/exemples/paillasse.fbx` reprend la scène d’exemple avec des noms pour le domaine `labo` (classes `Lentille` et `Miroir`, propriétés `regle` et `temperature`) :

```text
LentilleC__class=Lentille__temperature=31__regle=oui
MiroirD__class=Miroir__temperature=18
Sol__rayon=0__selectable=0
```

1. Chargez le domaine `labo` : administration → **Domaines…** → `exemples/labo` → **Charger** (la bibliothèque doit contenir `docs/guide/exemples` : `$env:DOMAINS_DIR = "domains;docs/guide/exemples"` avant `npm start`, ou `$env:DOMAIN = "docs/guide/exemples/labo.xrm.json"` pour le démarrer directement).
2. **Scène 3D…** → `docs/guide/exemples/paillasse.fbx`. La fenêtre montre pour chaque nœud la classe (modifiable) et les **valeurs lues** :

   ![Fenêtre d’import avec un domaine : LentilleC de classe Lentille (regle=true, temperature=31), MiroirD de classe Miroir (temperature=18), Sol sans classe](../img/14-import-scene-fbx-classes.png)

3. **Importer 3 objets**.

**Résultat réel** : `obj-24` (LentilleC) de classe `Lentille` avec `regle = true` et `temperature = 31` ; `obj-25` (MiroirD) de classe `Miroir` avec `temperature = 18` ; `obj-26` (Sol) sans classe, non sélectionnable. Un joueur qui tient la lentille voit dans son info-bulle *Réglée* et *Température* **sans que le code de l’application sache ce qu’est une lentille** : tout vient du domaine.

### Deux pièges constatés

- **La classe dans le nom, pas dans la liste déroulante.** Dans la fenêtre, **choisir une classe dans la liste déroulante** remet *Sélect.*, *Rayon* et *Forme* aux valeurs par défaut de la classe : essayé avec le fichier d’exemple original (`Chaise__selectable=0__found=1`) et le domaine `labo`, la case *Sélect.* de la chaise s’est **recochée** et le `selectable=0` du nom a été perdu. Avec `class=` **dans le nom**, la classe s’applique d’abord et les paramètres explicites passent **par-dessus** (cas 2 ci-dessus). Écrivez donc la classe dans le nom.
- **Clés ignorées.** Les clés que la classe ne connaît pas sont ignorées (l’infobulle de la colonne *Valeurs lues* les liste). Avec un domaine, les clés historiques `found`, `level`, `tag` ne sont valables que si la classe les déclare (`labo` ne le fait pas). La fenêtre cite aussi, pour chaque nœud, une clé « originalName » parmi les « ignorés » : c’est une information interne du chargeur, sans conséquence (voir le [chapitre 10](10-limites-et-suite.md)).

## Ce qu’on lit ensuite

Rien de particulier dans l’analyse : les objets importés se comportent comme tous les autres. Dans l’enregistrement d’une session, leur ajout apparaît comme un événement `scene` (modification de la scène par l’administrateur).

## Pour aller plus loin

- **Autres formats** (`.obj`, `.gltf`, `.dae`, `.blend`…) : exportez-les en `.glb` depuis le logiciel d’origine.
- **Un seul modèle** plutôt qu’une scène : bouton **Importer .glb / .fbx** (ou glisser-déposer) : tout le fichier devient un objet unique, animations comprises.
- **Paramètres dans un fichier JSON** : un fichier `{ "Chaise": { "selectable": false } }` peut fournir les paramètres (bouton « Paramètres depuis un .json… » de la fenêtre).
- **Sauvegarder / transférer** une scène complète : exportez-la au format JSON (bouton **Exporter** de l’administration) ; l’import JSON la restaure avec ses modèles et tous ses paramètres.
- **Non vérifié** : un FBX exporté par un vrai logiciel (Blender, Maya…) n’a pas été essayé ; seul le fichier d’exemple fabriqué à la main l’a été. Les gros fichiers (une ville entière) pèsent sur la conversion, qui se fait dans le navigateur.
