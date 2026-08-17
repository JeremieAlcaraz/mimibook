# Calcul de couverture Lulu — Pocketbook paperback

Cette spécification décrit le premier profil géométrique que `book-cover` pourra implémenter. Elle ne couvre ni les hardcovers, ni les jaquettes, ni les reliures coil ou saddle stitch.

## Sources et statut

- **Source officielle principale :** [Lulu Book Creation Guide](https://assets.lulu.com/media/guides/en/lulu-book-creation-guide.pdf), pages 11 et 13, puis 17–18 pour les tolérances.
- **Source officielle complémentaire :** [Upload Your Cover File](https://help.lulu.com/en/support/solutions/articles/64000282777).
- **Guide PDF daté par ses métadonnées :** 21 janvier 2026.
- **Vérification du présent relevé :** 17 août 2026.
- **Statut :** exigences confirmées pour une couverture intégrée Pocketbook paperback.
- **Gabarit personnalisé audité :** 17 août 2026, 204 pages, Paperback Perfect Bound, Standard Black & White, papier 60# Cream Uncoated, finition Glossy.

Le gabarit personnalisé produit par Lulu après sélection du papier, de la reliure, du format et du nombre de pages reste la référence finale de validation. Il fait ici autorité lorsque son MediaBox diffère des dimensions génériques publiées.

## Entrées du profil

| Paramètre | Type | Règle |
| --- | --- | --- |
| `page_count` | entier | Lu dans le PDF intérieur final ; minimum paperback : 32 pages |
| `trim_width_in` | décimal | `4.25` pouces pour Pocketbook |
| `interior_trim_height_in` | décimal | `6.875` pouces dans le guide générique ; concerne le PDF intérieur |
| `cover_trim_height_in` | décimal | `6.87` pouces dans le gabarit de couverture personnalisé audité |
| `bleed_in` | décimal | `0.125` pouce sur chaque bord extérieur |
| `binding` | enum | `paperback` pour ce profil |

Le nombre de pages est une entrée dynamique. La valeur actuelle de 204 pages ne doit jamais devenir une constante applicative.

## Formule officielle du dos

Lulu donne les deux écritures suivantes pour les paperbacks :

```text
spine_width_in = page_count / 444 + 0.06
spine_width_mm = page_count / 17.48 + 1.524
```

L’implémentation doit utiliser la formule impériale comme calcul canonique, car les dimensions Pocketbook impériales sont exactes tandis que leurs équivalents métriques publiés sont arrondis. La conversion est effectuée ensuite avec `1 in = 25.4 mm`, sans arrondi intermédiaire.

## Géométrie de la planche intégrée

L’ordre horizontal attendu est :

```text
[ quatrième de couverture ][ dos ][ première de couverture ]
```

Avec :

- `T = trim_width_in` ;
- `H = cover_trim_height_in` ;
- `S = spine_width_in` ;
- `B = bleed_in`.

Les dimensions de la page PDF sont :

```text
cover_width_in  = 2 × B + 2 × T + S
cover_height_in = 2 × B + H
```

Les limites horizontales, mesurées depuis le bord gauche de la page PDF, sont :

```text
0                  : bord extérieur du bleed gauche
B                  : coupe gauche de la quatrième
B + T              : quatrième / dos
B + T + S          : dos / première
B + 2T + S         : coupe droite de la première
2B + 2T + S        : bord extérieur du bleed droit
```

La même valeur `B` sépare les bords supérieur et inférieur du PDF des lignes de coupe.

## Exemple non normatif — 204 pages

Cet exemple sert uniquement de fixture de test :

```text
S = 204 / 444 + 0.06
  = 0.5194594595 in
  ≈ 13.19427027 mm

largeur = 2 × 0.125 + 2 × 4.25 + S
         = 9.2694594595 in
         ≈ 235.44427027 mm

hauteur = 2 × 0.125 + 6.87
        = 7.12 in
        = 512.64 pt
        = 180.848 mm
```

Le gabarit officiel a un MediaBox de `667.4 × 512.64 pt`. La largeur calculée vaut `667.401081… pt` : l'écart de `0.001081… pt` provient de la quantification du MediaBox et reste sous la tolérance explicite de `0.01 pt`. La hauteur du gabarit (`7.12 in`) est en revanche une contrainte de profil, pas une tolérance appliquée à la hauteur générique `7.125 in`.

Changer `page_count` doit recalculer le dos, la largeur totale et toutes les limites horizontales sans déplacer arbitrairement les zones de quatrième et de première.

## Zones de sécurité et tolérances

Exigences Lulu confirmées :

- fond perdu : `0.125 in / 3.175 mm` au-delà de chaque ligne de coupe ;
- marge de sécurité générale : `0.5 in / 12.7 mm` à l’intérieur des lignes de coupe pour le texte et les éléments importants ;
- texte du dos : au moins `0.125 in / 3.175 mm` entre le texte et chacun des deux bords du dos ;
- 80 pages ou moins : aucun texte sur le dos ;
- au-delà de 80 pages, cette recommandation ne garantit pas à elle seule assez de largeur : le moteur exige aussi une largeur positive après les deux retraits de `0.125 in` ; avec la formule officielle, la première valeur entière qui satisfait les deux règles est 85 pages ;
- tolérance de coupe annoncée : `0.125 in / 3.175 mm` vers la première ou la quatrième ;
- le fond ou graphisme du dos doit rester cohérent avec le reste de la couverture.

Le fichier exporté ne doit pas contenir les traits de coupe, de bleed ou de marge. Ces repères peuvent apparaître dans l’interface et dans les sorties de diagnostic, mais pas dans le PDF prêt à imprimer.

## Précision et arrondis

- effectuer les calculs avec des décimaux, pas des pixels ni des flottants arrondis prématurément ;
- conserver les pouces du gabarit personnalisé comme unité canonique du profil de couverture ;
- convertir en points PDF avec `1 in = 72 pt` ;
- convertir en millimètres uniquement pour l’affichage et les diagnostics ;
- ne jamais recalculer depuis les valeurs métriques arrondies `108 × 175 mm` ;
- ne pas silencieusement remplacer la hauteur intérieure `6.875 in` par la hauteur de couverture `6.87 in` : les deux champs restent distincts ;
- écrire le MediaBox en points PDF et comparer avec une tolérance maximale de `0.01 pt` ;
- accepter les valeurs affichées par Lulu à trois décimales avec une tolérance maximale de `0.0005 in`.

## Fixture personnalisée auditée

Le manifeste suivi par Git se trouve dans `tests/fixtures/lulu/pocketbook-paperback-204-cream-glossy.json`. Il enregistre les paramètres produit, le SHA-256, le MediaBox, les libellés observés, les guides nominaux et les tolérances. Le PDF Lulu tiers reste externe au dépôt.

Le hash de référence est :

```text
bd699870408e9d966d036552629ff938ee8bd662cfe00a9110298a0ebd4949a2
```

La validation locale relie ainsi les observations auditées aux octets exacts sans dépendre d'une API privée Lulu ni committer leur document. Un changement de hash est un échec d'identité ; il demande un nouvel audit, même lorsque le MediaBox est inchangé.

## Validation attendue

Avant de considérer un export comme prêt à imprimer :

1. lire le nombre de pages du PDF intérieur final ;
2. recalculer toute la géométrie ;
3. enregistrer le hash du PDF intérieur, son nombre de pages et la version de cette règle ;
4. refuser ou signaler un export devenu obsolète après modification du PDF intérieur ;
5. comparer au moins une fixture de chaque profil supporté au gabarit personnalisé Lulu ;
6. vérifier dimensions, polices incorporées, résolution des images et absence de sécurité PDF.

## Hors scope

Cette règle n’encode pas :

- le tableau de dos hardcover ;
- les jaquettes et leurs rabats ;
- les couvertures de comics ou magazines sur deux pages ;
- les couvertures d’ebook ;
- les combinaisons papier/reliure non validées par une fixture Lulu.
