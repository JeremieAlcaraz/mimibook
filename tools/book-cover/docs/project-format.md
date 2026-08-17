# Format de projet de couverture

Le projet de couverture est un document JSON versionné. Il conserve les entrées nécessaires pour rouvrir une composition et prouver à quel PDF intérieur elle correspond, sans transformer la géométrie recalculable en état canonique.

## Schéma v1

```json
{
  "schemaVersion": 1,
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
  "content": {
    "backCover": [],
    "spine": [],
    "frontCover": []
  }
}
```

Le fichier de référence exécutable est `tests/fixtures/projects/cover-project-v1.json`.

## Responsabilité des champs

- `schemaVersion` choisit le parseur et la future chaîne de migrations.
- `projectId` est un identifiant stable sous forme de slug, pas un titre utilisateur.
- `profile.id` sélectionne les règles du printer.
- `profile.ruleVersion` permet de signaler qu'un projet a été créé avec une ancienne règle même lorsque le PDF intérieur est inchangé.
- `interior.sourcePath` est un locator pratique. Un déplacement de fichier ne rend pas le projet périmé si les octets sont identiques.
- `interior.fingerprint` est l'identité canonique produite par `inspectInteriorPdf`.
- `content` possède dès v1 les trois régions sémantiques dans l'ordre quatrième, dos, première.

Les tableaux de contenu restent vides en v1. Le contrat des éléments texte et image appartient à l'édition contrainte (#164) et exigera un schéma plus récent accompagné d'une migration explicite. V1 refuse les éléments inconnus plutôt que de tolérer des coordonnées sans sémantique.

## Données volontairement absentes

Le projet ne persiste jamais comme vérité canonique :

- largeur du dos ;
- dimensions du canvas ;
- bleed calculé ;
- guides ;
- rectangles de première, dos et quatrième ;
- zones sûres ;
- coordonnées physiques dérivées de la pagination.

Ces valeurs proviennent toujours de :

```text
profile.id + interior.fingerprint.pageCount
→ computeCoverGeometry()
```

Changer le PDF intérieur rend le projet périmé ; cela ne justifie jamais de faire confiance à une ancienne largeur enregistrée.

## Validation et sérialisation

`parseCoverProject` et `validateCoverProject` appliquent une validation stricte :

- objets et champs requis exacts ;
- aucune propriété inconnue ;
- profil supporté ;
- hash SHA-256 minuscule sur 64 caractères ;
- entiers positifs sûrs pour taille et pagination ;
- contenu v1 vide.

`serializeCoverProject` reconstruit d'abord la forme canonique, écrit une indentation de deux espaces et termine par une nouvelle ligne. Un round-trip produit donc les mêmes octets JSON.

## Fraîcheur

`assessCoverProjectFreshness(project, currentInterior)` compare :

- SHA-256 ;
- taille en octets ;
- nombre de pages ;
- version actuelle des règles du profil.

Le résultat est `current` ou `stale` avec une liste stable de raisons. Le chemin source et les métadonnées PDF ne participent pas à cette décision.

## Stratégie de migration

Lorsqu'une version 2 sera nécessaire :

1. conserver le parseur strict de v1 et sa fixture ;
2. ajouter le type, le parseur et la fixture v2 ;
3. écrire une fonction pure `migrateV1ToV2` sans modifier l'objet source ;
4. tester `v1 → v2 → serialize → parse` ;
5. ne jamais deviner le sens d'un champ inconnu ;
6. refuser explicitement toute version future sans migrateur disponible.

Une version inconnue produit aujourd'hui `UNSUPPORTED_SCHEMA_VERSION`. Aucune migration silencieuse n'est autorisée.

## Limites

Ce format ne définit pas encore les éléments éditables, les ressources graphiques, les coordonnées relatives de contenu, l'historique d'édition ni le format de release. Ces couches seront ajoutées par des versions et migrations dédiées, sans réintroduire de géométrie printer dérivée comme état canonique.
