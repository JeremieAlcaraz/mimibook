# Workflow de préparation et de release d’une couverture Lulu

Ce document décrit le cycle complet. Le viewer sert à faire les choix éditoriaux et graphiques ; la release sert à vérifier et empaqueter le résultat. La release ne choisit jamais une image ou un texte à la place de l’humain.

## Rendu dérivé de la quatrième

Lorsque le panneau `back` possède une composition déclarative, la commande suivante produit une image aplatie pour la vue finale de l’application :

```bash
just book-cover-render-back books/le-monde-va-vite-pas-nous
```

Elle charge uniquement le registry, le background, `back.yaml` et les fontes. Aucun PDF intérieur n’est requis : la quatrième ne dépend pas de la largeur du dos. Les sorties atomiques et ignorées vivent sous `build/<book-id>/cover/` :

```text
back-composite.png
back-composite.manifest.json
SHA256SUMS
```

Le PNG ne devient jamais une source et n’est pas recopié dans la release. La vue **Modifier** conserve les calques ; **Voir l’image finale** affiche ce rendu et son statut actuel ou périmé. `cover.pdf` continue d’incorporer le fond raster et les textes vectoriels.

## Le cycle en dix étapes

1. Ouvrir le viewer Book Cover avec le livre explicitement sélectionné.
2. Sélectionner l’image de première de couverture.
3. Ajouter le titre et les autres textes de première.
4. Sélectionner l’image éventuelle de quatrième.
5. Ajouter le texte de quatrième, la bio ou les autres éléments éditoriaux.
6. Ajouter le texte du dos si la pagination et la largeur du dos l’autorisent.
7. Ajuster les positions, tailles, alignements et zones sûres dans le viewer.
8. Sauvegarder le projet de couverture, par exemple `cover-project-v1.json`.
9. Lancer la release avec ce projet et le PDF intérieur déclaré.
10. Laisser le preflight contrôler la cohérence ; la release est produite uniquement si les contrôles bloquants passent.

## Ce que l’humain choisit

Le viewer est l’espace de décision pour :

- les images de première et de quatrième ;
- les textes, leur contenu et leur famille de police ;
- le texte du dos ;
- la position, la taille, l’ordre et la visibilité des éléments.

Ces choix sont conservés dans le projet de couverture. Les images sont stockées comme assets avec leur type et leur SHA-256 ; les textes et les frames sont également persistés. Le projet sauvegardé est donc l’entrée explicite de la release.

Les panneaux déclaratifs du livre (`cover/cover.yaml` et les éventuels fichiers Markdown des faces) fournissent le contenu canonique du livre. Le projet de couverture v2 conserve en plus l’état de composition visuelle nécessaire à l’export.

## Ce que l’automatisation fait

La commande de release prend un livre, un projet et un PDF intérieur explicites. Elle :

```text
projet choisi
→ inspection du PDF intérieur et fingerprint
→ génération déterministe du PDF couverture
→ preflight Lulu
→ manifeste de release
→ checksums SHA-256
→ paquet final
```

Elle ne doit pas :

- choisir silencieusement un autre projet ;
- inventer ou remplacer une image ;
- réécrire un texte ;
- envoyer automatiquement un fichier à Lulu ;
- produire un paquet si le preflight contient une erreur bloquante.

## Si le PDF intérieur change

Le projet de couverture reste réutilisable si la composition est encore compatible, mais il faut relancer la génération. Le fingerprint du PDF intérieur est l’identité exacte de l’artefact associé au projet.

Exemple :

```text
PDF intérieur modifié
→ le fingerprint change
→ le preflight compare l’ancien et le nouveau projet
→ pagination ou géométrie changée : release bloquée
→ simple nouvel artefact compatible : avertissement, puis régénération obligatoire
```

Une couverture ne doit donc jamais être publiée avec un ancien PDF intérieur par accident.

## Résultat attendu

Une release validée contient au minimum :

```text
books/<book-id>/releases/<version>/cover/
├── cover.pdf
├── manifest.json
└── SHA256SUMS
```

Le manifeste doit permettre de retrouver le livre, le projet, le PDF intérieur, la pagination, le profil Lulu, les versions de règles, les fingerprints, le résultat du preflight et les checksums.

## Commandes

La commande d’orchestration reçoit toujours un contexte de livre et un projet explicites, par exemple :

```bash
just book-cover-release \
  books/le-monde-va-vite-pas-nous \
  books/le-monde-va-vite-pas-nous/cover/cover-project-v1.json \
  v1
```

Elle reconstruit le PDF intérieur déclaré, génère la couverture, lance le preflight et écrit le paquet final. Le principe ne change pas : **le viewer prépare, la release vérifie et empaquette**.
