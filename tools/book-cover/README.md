# Book Cover

`book-cover` est le futur outil de préparation des couvertures de livres pour l’impression. Son objectif est de produire des fichiers conformes aux exigences du printer sélectionné, avec Lulu comme profil par défaut.

## État actuel

Ce dossier contient la fondation documentaire et le premier moteur de domaine du projet :

- un point d’entrée reproductible avec [`justfile`](justfile) ;
- les exigences officielles de Lulu dans [`docs/lulu/`](docs/lulu/) ;
- un moteur TypeScript pur sous [`src/domain/`](src/domain/) ;
- un inspecteur déterministe du PDF intérieur sous [`src/io/`](src/io/) ;
- le profil audité `lulu-pocketbook-paperback` et ses tests.

Aucune interface ni génération de couverture n’est encore implémentée.

## Périmètre visé

À terme, l’outil devra permettre de :

- choisir un printer et utiliser Lulu par défaut ;
- saisir les paramètres nécessaires au calcul d’une couverture ;
- composer le dos, la première et la quatrième de couverture ;
- générer un fichier prêt à être contrôlé puis transmis au printer ;
- expliquer les contraintes appliquées et signaler les données invalides.

Ce périmètre reste indicatif. Les formats, paramètres, règles de calcul et choix d’export seront cadrés dans des issues dédiées à partir des sources officielles.

## Moteur géométrique

L’API publique calcule la planche physique sans pixels ni arrondi d’affichage :

```ts
import { computeCoverGeometry } from "./src/index";

const geometry = computeCoverGeometry("lulu-pocketbook-paperback", 204);
```

Le résultat décrit le dos, le canvas, les régions de quatrième/dos/première, les guides, les zones sûres et la faisabilité du texte de dos. Le nombre de pages reste toujours une entrée dynamique.

## Inspection du PDF intérieur

L’inspecteur fournit l’entrée canonique sans modifier le fichier :

```ts
import { computeCoverGeometry, inspectInteriorPdf } from "./src/index";

const inspection = await inspectInteriorPdf("../../releases/v1/le-monde-va-vite-pas-nous-v1-lecture.pdf");
const geometry = computeCoverGeometry("lulu-pocketbook-paperback", inspection.fingerprint.pageCount);
```

Le résultat contient le SHA-256 des octets, la taille, le nombre de pages, les dimensions physiques de chaque page, leur uniformité et les métadonnées disponibles. Le chemin source reste un diagnostic et ne fait pas partie du fingerprint.

## Hors scope actuel

Cette étape n’inclut pas :

- le scaffolding Vite/React ;
- une interface utilisateur ;
- la lecture du nombre de pages dans un PDF ;
- la création, l’import ou l’export d’un PDF ;
- la validation automatique d’un fichier ;
- les hardcovers, jaquettes, autres formats ou autres printers.

## Commandes

Depuis ce dossier :

```bash
just
just check
just status
```

`just check` installe les dépendances verrouillées, vérifie la documentation, exécute le typecheck et les tests du moteur et de l’inspecteur. Ces commandes ne génèrent pas encore de couverture.

## Documentation Lulu

Commencer par lire :

1. [`docs/lulu/README.md`](docs/lulu/README.md) pour la méthode de documentation ;
2. [`docs/lulu/sources.md`](docs/lulu/sources.md) pour les exigences déjà confirmées et leurs sources officielles ;
3. [`docs/lulu/spine-calculation.md`](docs/lulu/spine-calculation.md) pour le premier profil géométrique audité, Pocketbook paperback.

Les pages officielles Lulu restent la référence. Les notes locales servent à rendre les décisions traçables, pas à remplacer la documentation du printer.
