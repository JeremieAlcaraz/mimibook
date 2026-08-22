# `@book-factory/book-project`

Package interne partagé de contrats et de compilation des projets de livres. Il expose une bibliothèque TypeScript et une CLI : il définit les sources humaines, leur validation stricte, la résolution confinée des chemins et la compilation d’un registre JSON déterministe. Il n’est pas publié comme package externe et ne déplace aucun livre.

Il vit sous `packages/` parce que son rôle est de fournir le même contrat aux applications et pipelines présents ou futurs de la factory. La CLI est une interface pratique au-dessus de cette bibliothèque ; ce n’est pas un runtime applicatif autonome.

## Sources canoniques

Un projet de livre possède trois descripteurs YAML 1.2 :

```text
books/<book-id>/
├── book.yaml
├── publication/
│   └── publication.yaml
└── cover/
    └── cover.yaml
```

- `book.yaml` porte l’identité, les auteurs et les chemins structurants ;
- `publication/publication.yaml` porte le manifest de chapitres et les profils de sortie ;
- `cover/cover.yaml` porte le profil, les assets et les cinq faces sémantiques.

Tous les chemins sont exprimés depuis la racine du livre, même lorsqu’ils apparaissent dans un descripteur imbriqué.

## Exemple `book.yaml`

```yaml
schemaVersion: 1
id: le-monde-va-vite-pas-nous
title: Le monde va vite, pas nous
language: fr
authors:
  - id: jeremie-alcaraz
    name: Jérémie Alcaraz
paths:
  manuscriptRoot: manuscript
  publication: publication/publication.yaml
  cover: cover/cover.yaml
  editorialRoot: editorial
  researchRoot: research
  releasesRoot: releases
```

## Exemple publication

```yaml
schemaVersion: 1
chapterManifest: publication/chapters.txt
defaultProfile: reader-pocket
profiles:
  - id: reader-pocket
    format: pocket
    template: publication/reader.typ
    output: releases/v1/reader-pocket.pdf
  - id: review-a4
    format: a4
    template: publication/reader.typ
    output: build/review/reader-a4.pdf
```

Les IDs de profils sont uniques et `defaultProfile` doit en référencer un. Le pipeline Pandoc/Typst consomme déjà cette déclaration via le registre compilé ; ce package ne produit pas lui-même de PDF.

## Exemple couverture

```yaml
schemaVersion: 1
profile: lulu-pocketbook-paperback
editorState: cover/editor-state.json
assets:
  - id: portrait
    path: cover/assets/portrait.png
    mediaType: image/png
panels:
  front:
    markdown: cover/front.md
    assets: [portrait]
  spine:
    markdown: cover/spine.md
  back:
    composition: cover/back.yaml
    assets: [portrait]
```

Les faces extérieures `front`, `spine` et `back` sont requises. Leur Markdown et leur `composition` restent facultatifs. Une composition YAML peut déclarer séparément une image `background`, des blocs sémantiques typographiés et des zones réservées. Les zones ordinaires utilisent des frames normalisées relatives à la `TrimBox` ; la réserve `printer-barcode` peut utiliser le preset `isbn-barcode` afin que l’application calcule sa frame depuis les dimensions physiques du profil d’impression. `insideFront` et `insideBack` sont entièrement facultatives afin de ne pas imposer une couverture cinq faces à un paperback.

## Trois couches à ne pas confondre

1. **Source canonique versionnée** : YAML, Markdown et assets référencés.
2. **État d’éditeur** : fichier facultatif référencé par `editorState`, propre à l’interface et séparé du contenu source.
3. **Artefact dérivé** : registre JSON, PDF intérieur, PDF couverture et manifests de release. Ils sont reconstructibles et ne deviennent jamais la source humaine.

`compileBookRegistry` construit cette vue dérivée en mémoire. `writeBookRegistry` est la seule opération d’écriture du package et cible exclusivement `build/<book-id>/book.registry.json`, hors de la racine source du livre.

## Registre déterministe

Le registre versionné contient :

- identité et auteurs du livre ;
- chemins structurants relatifs en syntaxe POSIX ;
- profils, template et outputs de publication ;
- ordre des chapitres avec SHA-256 et taille ;
- faces de couverture avec Markdown UTF-8 intégré ;
- assets avec media type, SHA-256 et taille ;
- liste triée de toutes les sources canoniques ;
- fingerprint global calculé uniquement depuis les octets sources.

Il ne contient ni timestamp, ni chemin absolu, ni état d’éditeur incorporé. Les clés JSON sont triées récursivement, les collections non sémantiques sont triées, l’ordre des chapitres et des faces reste explicite, et le fichier se termine par une unique newline.

```bash
# Valide toutes les sources sans écrire
book-project validate --book-root books/example

# Écrit atomiquement build/<book-id>/book.registry.json
book-project compile --book-root books/example --output-root build
```

L’écriture passe par un fichier temporaire dans le dossier final puis un renommage. Une validation ou une lecture de source échouée ne laisse donc aucun registre partiel.

## Validation

```ts
import {
  loadBookProject,
  parseCoverDescriptor,
  resolveBookPath,
} from "@book-factory/book-project";

const project = await loadBookProject("books/le-monde-va-vite-pas-nous");
const safeOutput = await resolveBookPath(project.root, "build/reader.pdf");
```

La validation :

- refuse les champs inconnus à tous les niveaux ;
- refuse les versions de schéma inconnues ;
- refuse les clés YAML dupliquées et les alias ;
- vérifie l’unicité des IDs et les références croisées ;
- accepte l’absence des deux faces intérieures ;
- ne transforme et ne complète jamais silencieusement les données.

## Confinement des chemins

Un chemin projet doit être relatif, normalisé et écrit avec `/`. Sont notamment refusés :

- `/chemin/absolu` ;
- `C:/chemin/absolu` et les séparateurs Windows ;
- `..`, `.` ou des segments vides ;
- les URL et chemins contenant `:` ;
- une cible ou un parent symbolique résolu hors de la racine du livre.

`resolveBookPath` canonicalise le plus profond parent existant. Il protège donc également une future sortie inexistante placée sous un lien symbolique sortant.

## Schémas publics

- [`schemas/book.schema.json`](schemas/book.schema.json)
- [`schemas/publication.schema.json`](schemas/publication.schema.json)
- [`schemas/cover.schema.json`](schemas/cover.schema.json)
- [`schemas/cover-composition.schema.json`](schemas/cover-composition.schema.json)
- [`schemas/book-registry.schema.json`](schemas/book-registry.schema.json)

Ils suivent JSON Schema 2020-12 et sont exécutés avec Ajv en mode strict. Le YAML est lu en version 1.2 avec clés uniques et alias désactivés.

## Vérification

```bash
just check
just validate tests/fixtures/valid/minimal
just compile tests/fixtures/valid/minimal /tmp/book-factory/build
```

La commande `check` exécute le typecheck, construit la CLI, puis couvre contrats, évasions de chemin, fingerprints, snapshots, déterminisme, isolation de deux livres et écriture atomique. Le lockfile canonique est celui de la racine du workspace (`pnpm-lock.yaml`) ; ne lancez pas d’installation depuis ce sous-dossier.
