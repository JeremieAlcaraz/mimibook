# PDF Review — laboratoire de validation humaine

Ce dossier documente la campagne manuelle de l’epic #126. Le laboratoire est une copie jetable : le manuscrit canonique ne doit jamais être modifié pendant les tests.

## Préparer le laboratoire

Depuis la racine de `book-generator` :

```bash
python3 apps/book-pdf-review/scripts/manual_validation_lab.py prepare
```

Le script :

- refuse un dépôt source non propre ;
- clone le commit courant dans `/tmp/book-generator-pdf-review-lab` ;
- laisse le laboratoire gérer ses propres dépendances ;
- écrit un manifeste de provenance ;
- confirme que le manuscrit canonique n’a pas été muté.

## Lancer le viewer

```bash
cd /tmp/book-generator-pdf-review-lab
just pdf-review
```

Installe d’abord les dépendances dans le laboratoire :

```bash
CI=true pnpm --dir apps/book-pdf-review/chat install --frozen-lockfile
CI=true pnpm --dir apps/book-pdf-review/webapp install --frozen-lockfile
```

Le viewer actif est la webapp React. Le viewer legacy reste une comparaison explicite uniquement :

```bash
just pdf-review-legacy
```

## Vérifier l’état et nettoyer

```bash
python3 apps/book-pdf-review/scripts/manual_validation_lab.py status
python3 apps/book-pdf-review/scripts/manual_validation_lab.py clean
```

La commande `clean` ne supprime qu’un dossier possédant le marqueur du laboratoire.

## Résultats

Les observations validées sont consignées dans `results.md` afin de ne pas dépendre uniquement de l’historique du Chat.

## Règle d’accompagnement IA

L’IA donne une seule consigne à la fois. Après chaque geste, le reviewer répond `OK`, `Problème` ou fournit une capture. L’IA consigne le résultat dans la matrice et ne modifie pas le code sans autorisation explicite.
