# Book Cover

`book-cover` est le futur outil de préparation des couvertures de livres pour l’impression. Son objectif est de produire des fichiers conformes aux exigences du printer sélectionné, avec Lulu comme profil par défaut.

## État actuel

Ce dossier contient uniquement la fondation documentaire du projet :

- un point d’entrée pour les futures commandes avec [`justfile`](justfile) ;
- un espace réservé aux exigences officielles de Lulu dans [`docs/lulu/`](docs/lulu/) ;
- une séparation explicite entre règles vérifiées et décisions de conception à venir.

Aucune application ni génération de couverture n’est encore implémentée.

## Périmètre visé

À terme, l’outil devra permettre de :

- choisir un printer et utiliser Lulu par défaut ;
- saisir les paramètres nécessaires au calcul d’une couverture ;
- composer le dos, la première et la quatrième de couverture ;
- générer un fichier prêt à être contrôlé puis transmis au printer ;
- expliquer les contraintes appliquées et signaler les données invalides.

Ce périmètre reste indicatif. Les formats, paramètres, règles de calcul et choix d’export seront cadrés dans des issues dédiées à partir des sources officielles.

## Hors scope de cette fondation

Cette première étape n’inclut pas :

- le scaffolding Vite/React ;
- une interface utilisateur ;
- un modèle de paramètres ;
- le calcul du dos ou des dimensions finales ;
- la création, l’import ou l’export d’un PDF ;
- la validation automatique d’un fichier ;
- la prise en charge d’un autre printer.

## Commandes

Depuis ce dossier :

```bash
just
just check
just status
```

Ces commandes documentent et vérifient uniquement la fondation actuelle. Elles ne génèrent pas de couverture.

## Documentation Lulu

Commencer par lire :

1. [`docs/lulu/README.md`](docs/lulu/README.md) pour la méthode de documentation ;
2. [`docs/lulu/sources.md`](docs/lulu/sources.md) pour les exigences déjà confirmées et leurs sources officielles ;
3. [`docs/lulu/spine-calculation.md`](docs/lulu/spine-calculation.md) pour le premier profil géométrique audité, Pocketbook paperback.

Les pages officielles Lulu restent la référence. Les notes locales servent à rendre les décisions traçables, pas à remplacer la documentation du printer.
