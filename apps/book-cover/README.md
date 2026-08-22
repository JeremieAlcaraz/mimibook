# Book Cover

`book-cover` est le futur outil de préparation des couvertures de livres pour l’impression. Son objectif est de produire des fichiers conformes aux exigences du printer sélectionné, avec Lulu comme profil par défaut.

## État actuel

Ce dossier contient la fondation documentaire et le premier moteur de domaine du projet :

- un point d’entrée reproductible avec [`justfile`](justfile) ;
- les exigences officielles de Lulu dans [`docs/lulu/`](docs/lulu/) ;
- un moteur TypeScript pur sous [`src/domain/`](src/domain/) ;
- un inspecteur déterministe du PDF intérieur sous [`src/io/`](src/io/) ;
- un validateur de gabarit personnalisé sous [`src/lulu/`](src/lulu/) ;
- un format de projet JSON versionné sous [`src/project/`](src/project/) ;
- une application Vite/React responsive sous [`src/app/`](src/app/) ;
- un éditeur contraint de textes et images attachés aux régions ;
- le profil audité `lulu-pocketbook-paperback`, ses fixtures et ses tests.

L'interface prévisualise et édite la composition ; `generateCoverPdf()` produit déjà le PDF print intégré. Le preflight de release et l’orchestration d’un paquet de release restent à réaliser.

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

Le résultat décrit le dos, le canvas, les régions de quatrième/dos/première, les guides, les zones sûres et la faisabilité du texte de dos. Le nombre de pages reste toujours une entrée dynamique. La hauteur intérieure publiée (`6.875 in`) et la hauteur de couverture observée dans le gabarit personnalisé (`6.87 in`) sont volontairement distinctes.

## Inspection du PDF intérieur

L’inspecteur fournit l’entrée canonique sans modifier le fichier :

```ts
import { computeCoverGeometry, inspectInteriorPdf } from "./src/index";

const inspection = await inspectInteriorPdf("/chemin/vers/interior.pdf");
const geometry = computeCoverGeometry("lulu-pocketbook-paperback", inspection.fingerprint.pageCount);
```

Le résultat contient le SHA-256 des octets, la taille, le nombre de pages, les dimensions physiques de chaque page, leur uniformité et les métadonnées disponibles. Le chemin source reste un diagnostic et ne fait pas partie du fingerprint.

## Validation du gabarit personnalisé

La référence auditée de 204 pages conserve uniquement les mesures, paramètres produit et hash du fichier tiers :

```ts
import { loadLuluCoverTemplateReference, validateLuluCoverTemplate } from "./src/index";

const reference = await loadLuluCoverTemplateReference(
  "tests/fixtures/lulu/pocketbook-paperback-204-cream-glossy.json",
);
const report = await validateLuluCoverTemplate("/path/to/cover_template.pdf", reference);
```

`report.valid` n'est vrai que si l'identité du fichier, son MediaBox, le dos, le bleed et tous les guides correspondent dans les tolérances documentées. Le PDF Lulu n'est pas versionné et le validateur ne dépend d'aucune API privée du calculateur.

Pour exécuter aussi le smoke test du fichier officiel local :

```bash
LULU_COVER_TEMPLATE_204=/path/to/cover_template.pdf pnpm test
```

## Projet de couverture versionné

Le schéma courant v2 conserve le profil, la version des règles, le fingerprint, les éléments régionaux et leurs images incorporées, mais jamais la largeur du dos ou les guides recalculables :

```ts
import {
  assessCoverProjectFreshness,
  createCoverProject,
  serializeCoverProject,
} from "./src/index";

const project = createCoverProject({
  projectId: "le-monde-va-vite-pas-nous-cover",
  profileId: "lulu-pocketbook-paperback",
  sourcePath: inspection.sourcePath,
  fingerprint: inspection.fingerprint,
});

const json = serializeCoverProject(project);
const freshness = assessCoverProjectFreshness(project, inspection);
```

`freshness.status` distingue maintenant `current`, `artifact-changed` et `stale`. Le SHA-256 reste l’identité exacte du PDF de release ; un rebuild dont seules les métadonnées volatiles changent peut être signalé comme nouvel artefact tout en gardant `freshness.cover.status === "compatible"`. Une simple fingerprint sans tailles de pages produit `unverified`, jamais une compatibilité inventée.

Le contrat complet et la stratégie de migration sont documentés dans [`docs/project-format.md`](docs/project-format.md).

## Export PDF print

`generateCoverPdf(project, { fonts })` génère une page physique unique quatrième–dos–première à partir de la même géométrie et du même layout que l’aperçu. Le résultat contient les octets, leur SHA-256, le MediaBox, le fingerprint intérieur associé et la liste des ressources utilisées.

Les programmes de polices sont des entrées explicites et sont réellement incorporés avec `@pdf-lib/fontkit`. Les images PNG/JPEG sont vérifiées par SHA-256 puis incorporées. WebP doit être converti avant export et produit sinon une erreur structurée : PDF-lib 1.17.1 ne sait pas l’incorporer nativement.

Voir [`docs/print-export.md`](docs/print-export.md) pour le contrat, les coordonnées, le déterminisme et un exemple Node.

Le cycle complet, depuis les choix dans le viewer jusqu’au paquet de release, est décrit dans [`docs/release-workflow.md`](docs/release-workflow.md) : **le viewer prépare, la release vérifie et empaquette**.

## Preflight de release Lulu

`preflightCoverPdf(project, inspection, generated)` produit un rapport structuré sans écrire de fichier. Il vérifie la fraîcheur de l’intérieur, le profil et sa version, le nombre de pages, le `MediaBox`, le fingerprint associé, les zones sûres, les polices, les images, la résolution minimale d’impression et la lisibilité/sécurité du PDF.

Le rapport sépare `errors` (bloquants) et `warnings` (notamment un nouvel artefact dont la géométrie reste compatible). Il est conçu pour être consommé par l’interface et par les futures commandes de release.

```ts
import { preflightCoverPdf } from "./src/index";

const report = await preflightCoverPdf(project, inspection, generatedCover);
if (!report.valid) throw new Error(`Preflight failed: ${report.errors.length} error(s)`);
```

## Aperçu interactif

Lancer l'espace de travail autonome depuis ce dossier :

```bash
just dev
```

Depuis la racine de la factory, utiliser le contexte explicite :

```bash
just book-cover-dev tests/fixtures/books/second-book
```

L'aperçu SVG utilise directement les points PDF du moteur dans son `viewBox`. Modifier la pagination recalcule le dos, la largeur de planche, les régions et les guides ; le CSS ne contient aucune formule Lulu. Les repères de coupe et zones sûres sont affichables indépendamment et ne font pas partie d'un futur export print.

La section `Contenu` ajoute des textes ou images sur la première, le dos ou la quatrième. Les éléments se déplacent à la souris ou au clavier, se redimensionnent depuis l'inspecteur et restent attachés à leur région lorsque la pagination change. Les sorties de zone sûre et le texte de dos interdit sont signalés. Le projet est sauvegardé localement après chaque modification.

Pour une quatrième déclarative, `book-cover render-back --book-root <book-root>` réutilise l’export PDF vectoriel et Poppler pour produire un PNG déterministe de `1313 × 2136 px` à 300 DPI. Le manifeste associe registry, composition, background, fontes et artefact par SHA-256. L’application bascule entre **Modifier** et **Voir l’image finale** ; l’image dérivée reste sous `build/<book-id>/cover/` et ne remplace jamais les sources ni le panneau vectoriel de `cover.pdf`.

La pagination initiale `204` est uniquement l'exemple de référence audité, jamais une constante géométrique. Toute valeur entière admissible recalcule la planche.

## Hors scope actuel

Cette étape n’inclut pas :

- l'undo/redo avancé et les outils graphiques libres de type Figma ;
- l'interface de sauvegarde et de sélection d'un projet ;
- l’envoi automatique du paquet à Lulu ;
- les hardcovers, jaquettes, autres formats ou autres printers.

## Commandes

Depuis ce dossier :

```bash
# Depuis apps/book-cover/
just
just dev
just build
just check
just status

# Depuis la racine de la factory
just book-cover-dev books/le-monde-va-vite-pas-nous
```

`just check` installe les dépendances verrouillées, vérifie la documentation, exécute le typecheck, les tests et les builds Vite de l’interface et de la CLI. `just dev` lance l’aperçu local. Depuis la racine, `just book-cover-render-back <book-root>` construit l’image finale de la quatrième ; le workflow de release reste disponible avec `just book-cover-release <book-root> <project> <version>`.

## Documentation Lulu

Commencer par lire :

1. [`docs/lulu/README.md`](docs/lulu/README.md) pour la méthode de documentation ;
2. [`docs/lulu/sources.md`](docs/lulu/sources.md) pour les exigences déjà confirmées et leurs sources officielles ;
3. [`docs/lulu/spine-calculation.md`](docs/lulu/spine-calculation.md) pour le premier profil géométrique audité, Pocketbook paperback.

Les pages officielles Lulu restent la référence. Les notes locales servent à rendre les décisions traçables, pas à remplacer la documentation du printer.
