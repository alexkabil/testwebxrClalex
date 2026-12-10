# Génération assistée par modèle de langage — notes de reprise

**Statut : repoussée** (décision de l'utilisateur, 2026-12-10). Rien n'est implémenté. Ce document garde l'analyse pour reprendre sans repartir de zéro.

## Objectif

Décrire un environnement en français (« un laboratoire avec trois lentilles et un tiroir, deux rôles, une procédure de mesure ») et obtenir un **domaine M1** (`.xrm.json`) et une **scène M0** (`.xrs.json`)
chargeables par `DOMAIN=` (voir [docs/07](../docs/07-guide-modelisation-de-domaine.md)).

## Pourquoi c'est raisonnable ici

Le M1 est de la **donnée validée**, pas du code : un modèle de langage ne produit jamais de JavaScript exécuté. Tout ce qui sort passe par les validateurs existants, qui rapportent des erreurs précises
(chemin JSON + cause), idéales pour une boucle de réparation : `validateDomain`, `validateScene` (`public/js/metamodel.js`), analyse des expressions (`public/js/expr.js`), contraintes des générateurs
(`server/generators.js`), vérification d'aller-retour (`tools/derive-lib.mjs`).

## Deux variantes

### A. Outillage sans appel d'API (recommandée pour commencer) — taille S à M
- `tools/llm-prompt.mjs` : construit la consigne (schéma du M2 + 2 ou 3 exemples tirés de `domains/` + la description de l'utilisateur) et l'écrit dans un fichier ou la sortie standard.
- `tools/llm-check.mjs` : relit la réponse collée dans un fichier, la valide, et produit un **retour d'erreurs prêt à recoller** (« classes[2].properties[0].range : min supérieur à max ») pour la tentative suivante.
- Pas de clé, pas de coût d'appel, aucune donnée envoyée par l'application. L'utilisateur fait le copier-coller avec l'assistant de son choix.
- **Prérequis utile** : exporter le M2 en **JSON Schema** (aujourd'hui les validateurs sont écrits à la main) ; le schéma sert à la fois de documentation pour la consigne et de contrôle de forme.

### B. Intégrée à l'administration — taille M
- Un bouton « Générer » appelle l'API d'un modèle de langage **depuis le serveur** (administrateur local uniquement, comme tout l'admin), boucle de réparation automatique (3 essais), aperçu (nombre de classes,
  rôles, procédures, avertissements), diff avec le domaine courant, **approbation humaine obligatoire** avant tout chargement (le lot 1 charge à chaud, avec sauvegarde).
- **Points durs** : stockage de la clé d'API (le projet n'a aucun secret aujourd'hui ; ne jamais la mettre dans `data/world.json` ni dans le dépôt), coût par appel, **confidentialité** (ce qui est envoyé à un
  service externe : description seule, jamais les enregistrements de sessions ni les noms de joueurs), disponibilité réseau, qualité variable.

## Garde-fous à conserver dans tous les cas

- Sortie traitée comme un document hostile : mêmes bornes (`M_LIMITS`), pas de `__proto__`, taille maximale, expressions analysées par `expr.js` (jamais évaluées avant validation).
- Actions opaques : **noms enregistrés seulement** (`server/actions.js`), jamais de code produit par le modèle.
- Un domaine généré n'est **jamais chargé automatiquement** : validation, rapport, confirmation.
- Tests avec **réponses enregistrées** (fixtures) : jamais d'appel réseau dans `npm test`.

## Étapes de reprise proposées

1. Exporter le M2 en JSON Schema (`tools/m2-schema.mjs`) et le tester contre `domains/*.xrm.json`.
2. Variante A : `llm-prompt` + `llm-check`, avec 5 à 10 descriptions d'exemple et leurs réponses enregistrées.
3. Évaluer la qualité réelle (taux de domaines valides au premier essai, après réparation).
4. Seulement ensuite, décider de la variante B.

## Dépendances

- Le **lot 1** (rechargement à chaud) pour charger un domaine généré sans redémarrer.
- Le **lot 3** (banc d'essai) pour **tester** un domaine généré couche par couche avant de le charger : c'est le complément naturel de cette fonction.
