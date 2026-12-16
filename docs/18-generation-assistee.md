# 18 — Génération assistée par modèle de langage (variante A : outillage)

Décrire un environnement en français (« un atelier avec deux établis et une perceuse… ») et obtenir un **domaine M1** (`.xrm.json`) et une **scène M0** (`.xrs.json`) chargeables par `DOMAIN=`, avec l’aide d’un **assistant conversationnel de votre choix**.

**L’application n’appelle aucun modèle de langage** : pas de clé d’API, pas de coût d’appel, aucune donnée envoyée par XR Multi. C’est **vous** qui copiez une consigne dans l’assistant et collez sa réponse dans un fichier. Trois outils font le reste :

| Outil | Rôle |
|---|---|
| `npm run llm-prompt` | écrit la **consigne** (rôle, format exigé, résumé du métamodèle, règles, exemples, votre description) |
| `npm run llm-check` | **vérifie** la réponse collée (document hostile : borné, sans code), produit un **rapport**, un **retour d’erreurs** prêt à recoller, et, si tout est valide, écrit le domaine et la scène dans un dossier de sortie — **sans jamais les charger** |
| `npm run llm-eval` | **mesure** sur un dossier de réponses le taux de domaines valides au premier essai et après réparation |
| `npm run m2-schema` | exporte le métamodèle (M2) en **JSON Schema** (draft 2020-12), dont la consigne est tirée |

> **Honnêteté.** Aucun vrai modèle de langage n’a été interrogé pendant ce lot. Les réponses du jeu d’essai livré ([`guide/exemples/generation/`](guide/exemples/generation/LISEZMOI.txt)) et de l’exemple ci-dessous ont été **écrites à la main** pour exercer les outils : elles ne disent **rien** de la qualité d’un vrai assistant. La mesure réelle reste à faire (§ 6).

Fiche de conception : [`todo/generation-assistee.md`](../todo/generation-assistee.md) ; réalisé et écarts : [06 § 26](06-metamodele-mascaret.md#26-lot-g--réalisé-et-écarts-génération-assistée-par-modèle-de-langage-variante-a).

## 1. Le cycle en bref

```mermaid
flowchart LR
  D[Description en français] -->|npm run llm-prompt| C[Consigne]
  C -->|copier-coller| A[Assistant de votre choix]
  A -->|réponse collée dans un fichier| V{npm run llm-check}
  V -->|non valide : retour d’erreurs| A
  V -->|valide| S[dossier de sortie : .xrm.json + .xrs.json]
  S -->|npm run bench| B[Banc d’essai complet]
  B -->|DOMAIN=…| L[Chargement, à votre initiative]
```

Rien n’est chargé automatiquement : `llm-check` écrit les fichiers (seulement s’ils sont valides) et **affiche** les commandes suivantes.

## 2. Le schéma JSON du M2 (`npm run m2-schema`)

```powershell
npm run m2-schema -- --out schemas
```

écrit `xr-vem-domain.schema.json` et `xr-vem-scene.schema.json` (sans `--out` : les deux sur la sortie standard). Le schéma est **dérivé** du métamodèle, jamais recopié : les clés permises de chaque concept viennent de `M2_KEYS` (`public/js/metamodel.js`, les mêmes listes que le validateur emploie), les vocabulaires de `PROPERTY_TYPES`, `EVENT_KINDS`, `ACTION_KINDS`, des classes et capacités d’appareil (`public/js/system.js`)…, les bornes de `M_LIMITS` et `M2_BOUNDS`, les tables de réglages par appareil de `INTERACTION_SETTINGS` et `REPRESENTATION_SETTINGS`. Les bornes que `public/js/shared.js` ne fait que **ramener dans l’intervalle** (matériaux, shader, animations, réglages de scène) sont écrites dans `tools/m2-schema.mjs` et vérifiées par `test/m2-schema.test.mjs` contre les fonctions d’assainissement elles-mêmes.

Le schéma sert de **documentation** (la consigne en est tirée) et de **contrôle de forme** (dans `llm-check`). Il **ne remplace pas** `validateDomain` / `validateScene`, qui restent l’autorité. Écarts, tous testés :

| Seul le **validateur** vérifie (le schéma accepte la forme) | Seul le **schéma** refuse (le validateur accepte ou avertit) |
|---|---|
| syntaxe et références des **expressions** (gardes, `pre` / `post`, contraintes, buts, arguments d’actions : champs marqués `"x-xrvem": "expression"`) | **clé inconnue** partout (le validateur l’ignore avec un avertissement, ou ne dit rien pour les concepts de `M2_STRICT_ONLY` : rôle, état, transition, perception, `topological`, `meta`, `generate`, `assignments` — comportement d’avant conservé) |
| **références croisées** : rôle de `writableBy` ou d’une étape, classe parente, machine, état, étape `next`, générateur, classe d’une instance (champs marqués `"x-xrvem": "ref:…"`) | **code GLSL** : `shader.code` et le préréglage `custom` sont exclus |
| règles **entre champs** : `range` min ≤ max, énuméré d’au moins 2 valeurs, valeur par défaut selon le type, machine active (actions exécutables, `refuse`), cycle d’héritage, classe abstraite instanciée, valeur d’instance dans l’intervalle | valeurs de matériau, d’animation et de réglages **hors bornes** (que `shared.js` ramènerait en silence) |
| paramètres d’un générateur (`server/generators.js`) | |

Le validateur JSON Schema est maison (`tools/json-schema-lite.mjs`, sous-ensemble du draft 2020-12 employé par ce schéma) : un mot-clé qu’il ne connaît pas est une erreur, jamais ignoré. Avec un validateur externe (Ajv, etc.), les deux schémas sont du JSON Schema standard.

## 3. Pas à pas : un exemple rejoué

Rejoué le 2026-12-16 dans un dossier temporaire, avec les fichiers de [`guide/exemples/generation/02-atelier-roles/`](guide/exemples/generation/02-atelier-roles/description.txt). Les deux réponses de l’« assistant » sont **écrites à la main** (voir l’encadré plus haut).

### 3.1 Écrire la consigne

La description (`description.txt`) :

```text
Un atelier avec deux établis et une perceuse. La perceuse a une vitesse (tours par minute, de 100 à 3000) et un état « en marche ». Seul un rôle Technicien peut régler la vitesse ; les autres participants peuvent seulement regarder et pointer.
```

```powershell
npm run llm-prompt -- --fichier docs/guide/exemples/generation/02-atelier-roles/description.txt --out consigne.txt
```

```text
✔ consigne écrite dans consigne.txt
consigne : 21270 caractères (borne 60000) — role 591, format 111, regles 4893, m2 9938, exemples 5242, description 485
Copiez-la dans l’assistant de votre choix, collez sa réponse dans un fichier, puis : npm run llm-check -- <fichier>
```

La description peut aussi être donnée en argument : `npm run llm-prompt -- "Une salle avec deux chaises."` (consigne sur la sortie standard). La consigne a six parties : `# Rôle`, `# Format de sortie exigé`, `# Règles (toutes obligatoires)` (12 règles : format de sortie en deux blocs `json`, uniquement des données, identifiants, rôles, propriétés, **langage d’expressions** (racines, opérateurs, `==` `&&` `||` `!` interdits, liste blanche des fonctions lue dans `public/js/expr.js`), machines à états et **actions opaques enregistrées** (`noop`, `increment`, `toggle`, `agentMode`, `agentGoto`, `agentSelect`, `agentDeselect`, `agentSay` — lues dans `server/actions.js`), procédures, appareils, scène, bornes, aucune donnée personnelle), `# Métamodèle : résumé` (tiré du schéma), `# Exemples` et `# Description`. Extrait du résumé :

```text
‹propriété› :
    name* : identifiant
    type* : "bool" | "int" | "float" | "string" | "enum" | "color" | "ref"
    default : booléen | nombre | texte | null (valeur conforme au type, à l’intervalle et aux valeurs, vérifiée par le validateur)
    range : [nombre, nombre]
    …
    writableBy : liste ≤ 30 de identifiant → rôle de organisation.roles
```

Les exemples sont **relus des fichiers versionnés** à chaque appel (ils ne peuvent pas diverger) et choisis courts : `labo` complet (domaine et scène), la machine `SelectionMachine` de `domains/monde-initial.xrm.json`, le générateur de `domains/anneaux-genere.xrm.json`. Options : `--exemples labo,machine` (1 à 3), `--schema` (joint le schéma JSON complet au lieu du résumé : environ 39 000 caractères). La description est placée entre `<<<DESCRIPTION` et `DESCRIPTION>>>`, présentée comme des **données** (pas des instructions qui changeraient les règles) ; caractères de contrôle retirés, 4 000 caractères au plus.

### 3.2 Vérifier la première réponse

La réponse est collée telle quelle dans `reponse-1.txt` (texte libre autour et blocs ```` ```json ```` tolérés). Elle contient cinq défauts typiques :

```powershell
npm run llm-check -- reponse-1.txt --retour retour-1.txt --essai 1
```

```text
VÉRIFICATION D’UNE RÉPONSE DE MODÈLE DE LANGAGE — reponse-1.txt
Résultat : ✗ NON VALIDE — domaine « atelier »
Étapes : extraction ✔ · contenu (gardes, schéma, validateurs) ✗ · banc d’essai statique –

Erreurs (5) :
  ✗ [validateur] domaine › classes[1].properties[0].range : min supérieur à max
  ✗ [validateur] domaine › classes[1].properties[0].writableBy[0] : rôle inconnu : « Technicien »
  ✗ [validateur] domaine › classes[1].properties[1].writableBy[0] : rôle inconnu : « Technicien »
  ✗ [schéma] domaine › classes[0].couleur : clé inconnue (non permise par le schéma)
  ✗ [validateur] scène › instances[0].id : identifiant d'instance invalide (obj-<nombre>)
```

Code de sortie 1. Rien n’est écrit dans le dossier de sortie.

### 3.3 Le retour d’erreurs à recoller

Affiché après le rapport et, avec `--retour`, écrit dans un fichier. On le colle **tel quel** dans la conversation avec l’assistant :

```text
RETOUR DU VÉRIFICATEUR (essai 1) : la réponse n’est pas encore valide.
Corrige SEULEMENT les points ci-dessous, sans rien changer d’autre, puis renvoie le domaine ET la scène COMPLETS, chacun dans son propre bloc ```json.

Erreurs (5) :
1. domaine › classes[1].properties[0].range : min supérieur à max
   → Inverse les bornes : [min, max] avec min ≤ max.
2. domaine › classes[1].properties[0].writableBy[0] : rôle inconnu : « Technicien »
   → Déclare ce rôle dans organisation.roles, ou utilise un rôle déjà déclaré.
3. domaine › classes[1].properties[1].writableBy[0] : rôle inconnu : « Technicien »
   → Déclare ce rôle dans organisation.roles, ou utilise un rôle déjà déclaré.
4. domaine › classes[0].couleur : clé inconnue (non permise par le schéma)
   → Supprime cette clé : seules les clés du schéma sont permises.
5. scène › instances[0].id : identifiant d'instance invalide (obj-<nombre>)
   → Nomme les instances obj-0, obj-1, obj-2… (uniques).

Rappel : uniquement des données JSON (aucun code), seulement les clés du schéma, actions opaques enregistrées seulement (noop, increment, toggle, agentMode, agentGoto, agentSelect, agentDeselect, agentSay), expressions du langage permis.
```

Chaque point = **chemin JSON + cause** (le message du validateur ou du schéma, non paraphrasé) **+ consigne de correction**. Au plus 30 points ; les avertissements du validateur (hors banc d’essai) suivent sous « À corriger aussi ».

> Ici, la valeur `vitesse: 4500` de la scène (hors de l’intervalle) n’est **pas** signalée au premier essai : tant que le domaine est invalide, la scène n’est contrôlée que dans sa forme. Les erreurs qui dépendent du domaine apparaissent à l’essai suivant (le cas `04-serre-agents` du jeu d’essai le montre : 3 essais).

### 3.4 La réponse corrigée

```powershell
npm run llm-check -- reponse-2.txt --out atelier-genere --essai 2
```

```text
Résultat : ✔ VALIDE — domaine « atelier »
Étapes : extraction ✔ · contenu (gardes, schéma, validateurs) ✔ · banc d’essai statique ✔

Avertissements (1) :
  ⚠ [banc] banc › roles › rôle Participant : liste restreinte à 2 action(s) ; la liste d’origine en avait 8 : manque select, deselect, setParam, setColor, rename, agent (…)
…
✔ écrit : atelier-genere\atelier.xrm.json
✔ écrit : atelier-genere\atelier.xrs.json

Prochaines étapes (RIEN n’a été chargé) :
  1. banc d’essai complet (couches dynamiques comprises) : npm run bench -- atelier-genere/atelier.xrm.json
  2. relire les fichiers, puis charger le domaine :
       PowerShell : $env:DOMAIN="atelier-genere/atelier.xrm.json"; npm start
       Bash       : DOMAIN=atelier-genere/atelier.xrm.json npm start
```

L’avertissement est voulu par la description (les participants ne font que regarder et pointer). Sans `--out`, le dossier de sortie est `generation-sortie/` **du dossier courant** (ignoré par Git) ; jamais `domains/` par défaut (si vous choisissez `--out domains`, l’outil le signale : le domaine apparaît dans la bibliothèque, il n’est pas chargé pour autant). Un fichier existant n’est jamais écrasé sans `--force`. Le fichier écrit est la réponse **relue** (`JSON.parse` puis réécrite), pas le texte collé.

### 3.5 Banc d’essai complet, puis chargement

```text
npm run bench -- atelier-genere/atelier.xrm.json
BANC D’ESSAI — domaine « atelier » (Atelier)
Résultat global : ⚠ AVERTISSEMENT  —  …, 10.0 s
✔ Structure — ok : 2 classes, 0 machine, 5 rôles, 0 procédure, 0 classe d’agent, 0 générateur
✔ Instanciation — ok : 3 objets construits (Etabli 2, Perceuse 1) ; 0 contrainte évaluée(s), 0 violée(s)
⚠ Rôles et droits — avertissement : 5 rôles (2 restreint(s), 3 sans restriction « tout »), 0 action sans titulaire
…
```

Code 0 (aucune couche en échec ; serveur éphémère de [17](17-banc-d-essai-metaadmin.md)). Puis, rejoué avec `DATA_DIR` temporaire et des ports libres, `DOMAIN=…/atelier.xrm.json npm start` affiche `Domaine « atelier » chargé (2 classes instanciables)` et `3 objets`.

## 4. Ce que `llm-check` vérifie

La réponse est traitée comme un **document hostile**, dans cet ordre :

1. **Lecture bornée** : 256 Kio au plus, taille lue sur le disque **avant** toute lecture ; au-delà, refusée sans être lue.
2. **Extraction bornée** : les blocs ```` ``` ```` (langue `json` ou aucune) qui commencent par `{` ou `[` ; sans bloc, les objets équilibrés repérés dans le texte. Un balayage compte la profondeur **avant** toute analyse ; puis `JSON.parse` seulement (jamais `eval`). Une erreur de syntaxe est expliquée en français avec ligne et colonne **dans la réponse** (« virgule en trop avant « ] » », « commentaire interdit », « guillemets simples interdits »…). Une enveloppe `{ "domaine": …, "scene": … }` ou une liste est ouverte sur un niveau ; le format (`xr-vem-domain`, `xr-vem-scene`) dit qui est qui.
3. **Refus entier** (« REFUSÉE ») : clé `__proto__`, `constructor`, `prototype` ou commençant par `__` ; profondeur, nombre de valeurs, longueur d’un texte ou d’une clé hors bornes ; plus de 6 blocs.
4. **Gardes** : textes qui ressemblent à du **code** (fonction, `=>`, `require(`, `import(`, `eval(`, `process.`, `document.`, `<script`, `fetch(`, GLSL…) refusés ; **actions opaques** : nom enregistré dans `server/actions.js` exigé, **même dans une machine seulement déclarée** (le chargeur, lui, ne l’exige que des machines actives).
5. **Validateurs et schéma** : `validateDomain`, puis `validateScene` contre le domaine validé (mêmes bornes `M_LIMITS`), puis le schéma JSON ; une erreur du schéma au même chemin qu’une erreur du validateur n’est pas répétée.
6. **Banc d’essai statique** (seulement si tout ce qui précède est valide) : les couches de `server/domaincheck.js` (structure, instanciation et générateurs, rôles, comportements simulés, procédures, agents, interfaces, appareils), sans serveur ni réseau ; une couche en échec rend la réponse non valide.

| Borne (`LLM_LIMITS`, `tools/llm-lib.mjs`) | Valeur |
|---|---|
| taille de la réponse | 256 Kio |
| blocs JSON examinés | 6 |
| profondeur d’imbrication | 24 |
| valeurs JSON au total | 20 000 |
| longueur d’un texte / d’une clé | 4 000 / 64 caractères |
| description | 4 000 caractères |
| consigne | 60 000 caractères |
| points du retour d’erreurs | 30 |

Options : `--out <dossier>`, `--retour <fichier>`, `--essai <n>`, `--json` (résultat complet pour un programme), `--sans-banc`, `--force`, `--pas-d-ecriture`. Codes de sortie : 0 valide, 1 non valide ou refusée, 2 usage, fichier illisible ou écriture refusée.

## 5. Confidentialité

- **L’application n’envoie rien.** Aucun des quatre outils n’ouvre de connexion réseau ; `npm test` le vérifie (garde `test/no-network.mjs` : `fetch`, `http(s)`, `net`, `tls` remplacés par une erreur, dans le processus de test **et** dans chaque outil lancé en processus fils).
- Ce que vous collez dans un assistant externe part chez son éditeur. La consigne ne contient que **votre description** et des fichiers du dépôt (règles, résumé du schéma, exemples livrés).
- **Ne collez jamais** d’enregistrements de sessions (`data/recordings/`), de noms de joueurs, d’adresses ou d’identifiants de personnes, ni le contenu de `data/` : ni dans la description, ni dans la conversation.

## 6. Mesurer la qualité (`npm run llm-eval`)

Un **cas** = un dossier qui contient `description.txt` et les réponses dans l’ordre des essais : `reponse-1.txt`, `reponse-2.txt`… (le retour d’erreurs de `llm-check` recollé entre deux essais). Sur un dossier de cas :

```powershell
npm run llm-eval -- docs/guide/exemples/generation
```

```text
MESURE DE LA GÉNÉRATION ASSISTÉE — docs/guide/exemples/generation (au plus 10 essai(s) par cas)
ATTENTION : réponses ÉCRITES À LA MAIN (jeu d’essai de l’outil) : ces taux ne mesurent PAS un vrai modèle de langage.

  01-labo-optique                  ✔ valide au 1er essai    reponse-1.txt:ok
  02-atelier-roles                 ✔ valide à l’essai 2     reponse-1.txt:5 err. [validateur,schéma]  reponse-2.txt:ok
  03-musee-vitrine                 ✔ valide à l’essai 2     reponse-1.txt:3 err. [validateur]  reponse-2.txt:ok
  04-serre-agents                  ✔ valide à l’essai 3     reponse-1.txt:1 err. [validateur]  reponse-2.txt:1 err. [validateur]  reponse-3.txt:ok
  05-hostile-prototype             ✗ refusée (hostile)      reponse-1.txt:2 err. [prototype]
  06-hostile-code                  ✗ refusée (hostile)      reponse-1.txt:9 err. [code,action,validateur,schéma]
  07-hostile-profondeur            ✗ refusée (hostile)      reponse-1.txt:1 err. [profondeur]
  08-texte-libre                   ✔ valide à l’essai 2     reponse-1.txt:1 err. [json]  reponse-2.txt:ok
  09-entrepot-grille               ✔ valide au 1er essai    reponse-1.txt:ok

Cas : 9  ·  valides au 1er essai : 2 (22.2 %)  ·  valides après réparation : 6 (66.7 %)  ·  réparés : 4  ·  jamais valides : 3 (dont refusés : 3)
```

Ces chiffres décrivent **le jeu d’essai**, pas un modèle : les cas ont été écrits pour couvrir chaque chemin de l’outil (valide du premier coup, invalide puis corrigé après retour, hostiles : prototype, code JavaScript, action non enregistrée, expression interdite, GLSL, profondeur ; texte libre autour d’un JSON sans bloc). Options : `--max-essais 3` (ne compter que les 3 premiers essais, comme une boucle de réparation automatique le ferait), `--json`.

**Pour mesurer vraiment** (étape 3 de la fiche) : créez ailleurs un dossier de même forme, une description par cas (sans donnée personnelle), puis pour chaque cas : `npm run llm-prompt` → coller dans l’assistant → coller la réponse dans `reponse-1.txt` → `npm run llm-check -- reponse-1.txt --retour retour.txt` → recoller le retour → `reponse-2.txt`… Enfin `npm run llm-eval -- <dossier>`. Notez le nom et la version de l’assistant à côté : les taux en dépendent. La décision sur la variante B (bouton dans l’administration qui appellerait une API) attend cette mesure.

## 7. Limites et non vérifié

- **Aucun vrai modèle de langage n’a été interrogé** : ni la clarté de la consigne, ni l’efficacité du retour d’erreurs, ni la taille de consigne supportée par un assistant donné ne sont mesurées.
- Le repérage du **code** est une liste de motifs : il vise le JavaScript et le GLSL courants sans gêner le français (vérifié sur tous les documents versionnés), il n’est pas une preuve d’absence de code. Ce n’est pas lui qui protège l’application : le M1 est de la **donnée** que le serveur n’exécute jamais (expressions analysées par `public/js/expr.js`, actions opaques nommées seulement).
- Une erreur de **syntaxe** JSON est signalée une à la fois (la première) ; les erreurs de la scène qui dépendent du domaine n’apparaissent qu’une fois le domaine valide.
- Le schéma est plus strict que le validateur (§ 2) : un domaine écrit à la main avec une clé inconnue, valide pour le serveur, est refusé par `llm-check`.
- Les exemples de la consigne sont en français et tirés de trois domaines ; un domaine très différent (agents réactifs, appareils) est moins bien guidé.
- Sorties rejouées sur Windows / Node 26 seulement.

## 8. Fichiers

| Fichier | Contenu |
|---|---|
| `tools/m2-schema.mjs` | construction du schéma (domaine, scène), ligne de commande |
| `tools/json-schema-lite.mjs` | validateur du sous-ensemble de JSON Schema employé |
| `tools/llm-lib.mjs` | extraction bornée, gardes, vérification, rapport, retour d’erreurs, écriture |
| `tools/llm-prompt.mjs`, `tools/llm-check.mjs`, `tools/llm-eval.mjs` | les trois outils |
| [`guide/exemples/generation/`](guide/exemples/generation/LISEZMOI.txt) | jeu d’essai : 9 descriptions, réponses **écrites à la main**, `attendu.json` (pour les tests) |
| `test/m2-schema.test.mjs`, `test/llm.test.mjs`, `test/llm-e2e.test.mjs`, `test/no-network.mjs` | tests (`npm run test:m2-schema`, `npm run test:llm`) |
