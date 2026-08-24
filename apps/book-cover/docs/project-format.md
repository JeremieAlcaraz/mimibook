# Format de projet de couverture

Le projet de couverture est un document JSON versionné. Il conserve les entrées nécessaires pour rouvrir une composition et prouver à quel PDF intérieur elle correspond, sans transformer la géométrie recalculable en état canonique.

## Version courante : schéma v2

Le contenu éditorial canonique des faces est désormais chargé depuis `build/<book-id>/book.registry.json`, compilé à partir de `cover/cover.yaml`. Un panneau peut référencer une composition sémantique YAML (`composition: cover/back.yaml`) contenant le fond, les blocs, leurs rôles et leur typographie. L’état de composition visuelle reste un projet v1/v2 séparé : il ne remplace jamais les panneaux déclaratifs.

Le schéma v2 ajoute les éléments texte/image et les ressources incorporées aux trois régions sémantiques :

```json
{
  "schemaVersion": 2,
  "projectId": "le-monde-va-vite-pas-nous-cover",
  "profile": {
    "id": "lulu-pocketbook-paperback",
    "ruleVersion": "lulu-personalized-template-2026-08"
  },
  "interior": {
    "sourcePath": "releases/v1/interior.pdf",
    "fingerprint": {
      "algorithm": "sha256",
      "sha256": "…64 caractères hexadécimaux minuscules…",
      "byteSize": 1234567,
      "pageCount": 204
    }
  },
  "assets": [],
  "content": {
    "backCover": [],
    "spine": [],
    "frontCover": []
  }
}
```

Fixtures exécutables :

- `tests/fixtures/projects/cover-project-v1.json` ;
- `tests/fixtures/projects/cover-project-v2.json`.

## Éléments de contenu

Chaque élément appartient à un tableau régional. Sa région n'est donc jamais déduite d'une coordonnée globale.

Champs communs :

- `id` stable et unique dans tout le projet ;
- `name` pour l'interface ;
- `frame` normalisé avec `x`, `y`, `width`, `height` compris entre 0 et 1 ;
- `rotationDegrees` ;
- `opacity`.

Un élément texte ajoute `text`, `fontFamily`, `fontSizePoints`, `color` et `align`. Un élément image référence un `assetId` et choisit `contain` ou `cover`.

L'ordre des éléments dans chaque tableau est l'ordre des calques, du fond vers le premier plan.

## Ressources image

Les images PNG, JPEG et WebP sont incorporées sous forme de data URL avec :

- nom original ;
- type MIME ;
- SHA-256 ;
- identifiant stable.

Le projet reste ainsi autonome après rechargement. Cette stratégie convient au premier profil local ; une future archive avec sidecars nécessiterait une nouvelle version explicite.

## Coordonnées relatives

Le frame est relatif à sa région :

```text
position physique = rectangle de région courant × frame normalisé
```

Quand le dos grandit :

- les éléments de quatrième ne bougent pas ;
- les éléments de première suivent automatiquement la première ;
- les éléments du dos restent attachés au dos.

`contentLayout.ts` effectue cette conversion et signale les sorties de zone sûre. Les mouvements et redimensionnements sont contraints à la région, sans modifier silencieusement l'intention de zone sûre.

## Données volontairement absentes

Le projet ne persiste jamais comme vérité canonique :

- largeur du dos ;
- dimensions du canvas ;
- bleed calculé ;
- guides ;
- rectangles physiques de première, dos et quatrième ;
- zones sûres ;
- coordonnées physiques dérivées de la pagination.

Ces valeurs proviennent toujours de :

```text
profile.id + interior.fingerprint.pageCount
→ computeCoverGeometry()
```

## Validation et sérialisation

`parseCoverProject` et `validateCoverProject` valident strictement v1 et v2 :

- objets et champs exacts ;
- aucune propriété inconnue ;
- ids uniques ;
- image référant un asset existant ;
- data URL cohérente avec le type MIME ;
- frame restant dans sa région ;
- types et bornes de style explicites.

`serializeCoverProject` reconstruit la forme canonique, écrit deux espaces d'indentation et termine par une nouvelle ligne.

## Migration v1 → v2

Le parseur v1 et sa fixture restent disponibles. `migrateCoverProjectV1ToV2` :

1. valide v1 ;
2. ne modifie jamais l'objet source ;
3. ajoute `assets: []` ;
4. conserve les trois régions vides ;
5. retourne un projet v2 validé.

`migrateCoverProjectToLatest` applique cette migration uniquement lorsque nécessaire. Une version future inconnue produit toujours `UNSUPPORTED_SCHEMA_VERSION` ; aucune migration silencieuse ou heuristique n'est autorisée.

## Identité de l’artefact et fraîcheur de la couverture

`assessCoverProjectFreshness(project, currentInterior)` sépare désormais deux questions :

- **s’agit-il exactement du même fichier ?** Le SHA-256 et la taille répondent à cette question et restent la preuve utilisée pour associer l’intérieur exact à une release ;
- **la couverture calculée reste-t-elle compatible ?** Le nombre de pages, les dimensions physiques, l’uniformité des pages et la version des règles répondent à cette question.

Les trois statuts de premier niveau sont :

- `current` : l’artefact exact et la couverture sont inchangés ;
- `artifact-changed` : les octets ont changé, mais cela ne suffit pas à déclarer la couverture périmée ; avec une inspection complète, `cover.status` indique `compatible`, sinon `unverified` ;
- `stale` : la pagination, les dimensions physiques, l’uniformité ou les règles printer invalident réellement la couverture.

La comparaison physique accepte une tolérance de 0,5 mm afin de reconnaître le format intérieur documenté `108 × 175 mm` et les libellés Lulu arrondis `4.25 × 6.875 in` comme le même format, sans accepter un changement matériel de trim.

Typst incorpore notamment `CreationDate` et `ModDate`. Un rebuild peut donc changer le SHA-256 sans modifier le texte, la pagination ou le rendu. Ce cas produit `artifact-changed` avec une couverture `compatible` lorsque l’inspection complète confirme les dimensions attendues.

Le chemin source et les métadonnées ne sont jamais eux-mêmes des raisons d’obsolescence. Le format persistant reste en schéma v2 : les projets v1/v2 existants conservent leur fingerprint exact et ne nécessitent aucune migration de données pour utiliser cette évaluation structurée.

## Composition sémantique d’un panneau

Une composition déclarative utilise des frames normalisés relatifs à la `TrimBox`, avec origine en haut à gauche. Elle peut contenir :

- une clé `background` distincte, référencée par `assetId`, avec `reference: bleedBox`, `focalPoint`, `fit`, `opacity` et texte alternatif ;
- des blocs `text` ou `richText` munis d’un `role` éditorial stable ;
- une typographie reproductible (`fontFamily`, graisse, style, points, interligne, interlettrage, couleur et alignement) ; les familles locales disponibles sont `Lora`, `Montserrat` et `Kalam` ;
- des `reservedArea`, manuelles avec une `frame` ou pilotées par un preset physique.

Pour un ISBN destiné à la distribution Lulu, la source déclare uniquement l’intention et l’ancrage :

```yaml
- id: back-barcode-reserve
  type: reservedArea
  name: Réserve code-barres Lulu
  role: printer-barcode
  preset: isbn-barcode
  placement: bottom-back
```

Le profil distingue le symbole ISBN/EAN minimal (`2 × 1.2 in`, à au moins `0.25 in` du trim) de la zone complète à laisser libre sur le gabarit personnalisé (`3.622 × 1.26 in`, soit `92 × 32 mm`). Le preset matérialise cette seconde zone, avec son bord inférieur à `0.5 in` du bord extérieur incluant le bleed et son bord côté dos à `0.5 in` du trim. La conversion en frame normalisée dépend uniquement des dimensions physiques du panneau arrière : une variation de pagination modifie le dos et la planche, jamais la réserve. Une frame manuelle reste disponible pour les réserves non normalisées, mais elle est mutuellement exclusive avec le preset.

Le fond avec `reference: bleedBox` est le seul élément étendu automatiquement au-delà du trim vers les bords extérieurs de la planche. Le parseur migre encore l’ancien `bleed: true` vers cette forme canonique avec un point focal centré, sans conserver deux vérités. Les textes restent contrôlés par la zone sûre. La `MediaBox`, la taille physique et les conversions en points ou millimètres sont toujours dérivées du profil et de la pagination ; elles ne sont pas persistées dans le YAML.

Le registry conserve la composition parsée avec le chemin, la taille et le SHA-256 de sa source. Sans `editorState`, l’éditeur matérialise directement cette composition. Le texte n’a donc pas besoin d’être recopié dans un projet JSON.

## Panneaux déclaratifs et état visuel

`loadDeclarativeCoverPanels` accepte les trois panneaux historiques (`front`, `spine`, `back`) et les deux panneaux optionnels (`insideFront`, `insideBack`). Il vérifie les références d’assets et conserve le Markdown compilé avec son chemin et son SHA-256. `loadCoverWorkspace` matérialise ensuite les assets depuis leurs chemins déclarés, vérifie leurs octets, et charge séparément l’`editorState` lorsqu’il est déclaré.

Le workspace de l’éditeur conserve automatiquement l’état v2 dans `localStorage` sous `book-cover:workspace:v2`. Cet état est migré depuis v1 si nécessaire ; il ne contient pas les panneaux déclaratifs ni leur provenance. Une donnée invalide est ignorée au profit d'un workspace vide ; un dépassement de quota est signalé sans interrompre l'édition.

Cette séparation permet de recompiler le Markdown d’une face et de le relire sans écraser l’état visuel sauvegardé.
