# Sources officielles Lulu

Dernière vérification : **17 août 2026**.

Ce relevé couvre uniquement les premières exigences nécessaires au cadrage. Il ne constitue pas encore une spécification complète de génération.

## Upload Your Cover File

- **Source officielle :** [Upload Your Cover File](https://help.lulu.com/en/support/solutions/articles/64000282777)
- **Page indiquée comme modifiée par Lulu :** 11 juin 2026
- **Consultée le :** 17 août 2026
- **Statut :** exigences confirmées pour une couverture personnalisée de livre imprimé

### Exigences confirmées

- Le fichier de couverture print est un PDF d’une seule page formant une planche intégrée.
- L’ordre horizontal attendu est : quatrième de couverture, dos, première de couverture.
- Le PDF contient l’ensemble des éléments de la couverture.
- Les images incorporées ont une résolution minimale de 300 PPI et ne dépassent pas 600 PPI.
- Les polices sont correctement incorporées.
- Les calques transparents et objets vectoriels sont aplatis ; Lulu précise également que les images vectorielles sont rasterisées.
- Le format de page correspond aux dimensions prévues pour le livre et inclut le fond perdu.
- Le fond perdu indiqué est de 0,125 pouce.
- Lulu demande une marge de sécurité de 0,5 pouce pour le contenu.
- Le fichier final ne contient pas de traits de coupe, de fond perdu ou de marge.
- Pour la distribution, l’ISBN/EAN est noir sur fond blanc, mesure `2 × 1.2 pouces` (`50.8 × 30.5 mm`) et reste à au moins `0.25 pouce` (`6 mm`) du bord coupé ([Mandatory Print Book Distribution Requirements](https://help.lulu.com/en/support/solutions/articles/64000255462), vérifié le 22 août 2026).
- Le gabarit personnalisé Pocketbook 204 pages réserve une zone plus grande que le symbole : `3.622 × 1.26 pouces` (`92 × 32 mm`), à `0.5 pouce` (`12.7 mm`) du bord de bleed. Cette zone de dégagement, et non la seule empreinte du symbole, pilote le preset d’éditeur ; ses mesures sont conservées dans la fixture `pocketbook-paperback-204-cream-glossy.json` liée à l’issue #189.
- Le PDF n’utilise aucune protection par mot de passe ou autre sécurité de fichier.
- Lulu fournit, dans son parcours de création, un gabarit personnalisé selon le papier, la reliure, le format et le nombre de pages.
- Le gabarit téléchargé depuis le calculateur est la référence finale de MediaBox pour le profil produit exact ; son acquisition reste manuelle car aucune API publique stable de génération n'est documentée.

### Cas particuliers déjà signalés par Lulu

- Les comics et magazines pouvant imprimer l’intérieur des couvertures utilisent un PDF de deux pages.
- Une couverture rigide avec jaquette possède des contraintes supplémentaires pour les rabats et le marquage du dos.
- Une couverture d’ebook suit un autre format et ne doit pas être assimilée à la planche print.

### Questions ouvertes

- Quelles combinaisons exactes de formats, papiers et reliures faut-il proposer après le premier profil Pocketbook paperback ?
- La marge de sécurité de 0,5 pouce doit-elle être interprétée de façon uniforme autour du dos et des plis pour tous les produits ?
- Les profils supplémentaires devront-ils chacun conserver une fixture par combinaison de papier et de reliure, ou certaines combinaisons pourront-elles partager une preuve géométrique ?

Ces questions nécessitent un audit documentaire dédié avant d’être encodées dans l’application.

## Lulu Book Creation Guide

- **Source officielle :** [Lulu Book Creation Guide](https://assets.lulu.com/media/guides/en/lulu-book-creation-guide.pdf)
- **PDF daté par ses métadonnées :** 21 janvier 2026
- **Consulté le :** 17 août 2026
- **Statut :** formule paperback et géométrie Pocketbook confirmées
- **Spécification locale :** [`spine-calculation.md`](spine-calculation.md)

### Exigences confirmées

- Le guide générique publie le Pocketbook à `4.25 × 6.875 pouces`; les valeurs `108 × 175 mm` publiées sont arrondies.
- Le gabarit de couverture personnalisé audité affiche toutefois un trim de couverture de `4.25 × 6.87 pouces` et un MediaBox haut de `7.12 pouces`. Le profil distingue donc désormais la hauteur intérieure publiée de la hauteur de couverture effectivement générée.
- Le dos paperback suit `page_count / 444 + 0.06 pouce`, ou `page_count / 17.48 + 1.524 mm`.
- Un paperback exige au moins 32 pages.
- Lulu déconseille tout texte sur le dos pour 80 pages ou moins.
- Le texte du dos conserve au moins `0.125 pouce / 3.175 mm` de chaque bord du dos.
- Le guide confirme un bleed de `0.125 pouce` et une marge de sécurité de `0.5 pouce`.

L’implémentation utilise les dimensions impériales du gabarit personnalisé comme valeurs canoniques de couverture afin de ne pas accumuler les arrondis des équivalents métriques. Le PDF intérieur conserve son propre contrôle dimensionnel.

## What is Full Bleed?

- **Source officielle :** [What is Full Bleed?](https://help.lulu.com/en/support/solutions/articles/64000255584)
- **Consultée le :** 17 août 2026
- **Statut :** principes confirmés ; article principalement consacré aux fichiers intérieurs

### Faits utiles au cadrage

- Lulu définit le fond perdu comme la zone d’un visuel qui dépasse la ligne de coupe afin que l’impression atteigne le bord après rognage.
- Lulu distingue le format fini, la taille totale du document avec fond perdu et les marges de sécurité.
- La coupe connaît une variation ; les éléments importants ne doivent donc pas être placés près de la ligne de coupe.

### Limite d’utilisation

Cette page explique surtout la préparation des pages intérieures. Les valeurs propres à la couverture doivent être confirmées à partir de la page dédiée à la couverture et du gabarit personnalisé fourni par Lulu.

## Règle d’implémentation

Aucune valeur de cette synthèse ne doit être transformée en constante applicative sans :

1. relire la source officielle au moment de l’implémentation ;
2. identifier le produit Lulu concerné ;
3. ajouter un test ou une fixture représentant la règle ;
4. conserver la référence source à proximité de la spécification correspondante.
