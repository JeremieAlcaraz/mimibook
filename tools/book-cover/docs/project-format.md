# Format de projet de couverture

Le projet de couverture est un document JSON versionné. Il conserve les entrées nécessaires pour rouvrir une composition et prouver à quel PDF intérieur elle correspond, sans transformer la géométrie recalculable en état canonique.

## Version courante : schéma v2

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

## Fraîcheur

`assessCoverProjectFreshness(project, currentInterior)` compare SHA-256, taille, nombre de pages et version actuelle des règles. Le chemin source et les métadonnées PDF ne déterminent pas la fraîcheur.

## Persistance de l'éditeur

Le workspace conserve automatiquement le projet v2 dans `localStorage` sous `book-cover:workspace:v2`. Un projet v1 présent est migré lors du chargement. Une donnée invalide est ignorée au profit d'un workspace vide ; un dépassement de quota est signalé sans interrompre l'édition.

Cette persistance locale prépare les commandes de projet et de release sans prétendre remplacer leur futur stockage explicite.
