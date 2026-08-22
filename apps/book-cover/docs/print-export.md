# Export PDF print intégré

## Contrat

`generateCoverPdf(project, options)` produit une unique page PDF contenant, de gauche à droite, la quatrième, le dos et la première de couverture. L’exporteur réutilise `computeCoverGeometry` et `layoutCoverContent` : il ne possède aucune seconde formule Lulu et ne dessine aucun guide de l’éditeur.

Le MediaBox utilise les dimensions non arrondies du moteur en points PDF. Pour la référence auditée à 204 pages, il mesure `667.401081… × 512.64 pt`; l’écart de largeur de `0.001081… pt` avec le gabarit Lulu quantifié à `667.4 pt` reste dans la tolérance auditée de `0.01 pt`.

## Ressources explicites

Les programmes de polices `serif` et `sans` sont fournis sous forme de `Uint8Array`. L’exporteur les incorpore avec `@pdf-lib/fontkit` et active l’option de sous-ensemble de pdf-lib. Ils ne dépendent donc ni des polices système ni du navigateur qui lance la génération.

Les images PNG et JPEG stockées dans le projet sont vérifiées contre leur SHA-256 avant incorporation. PDF-lib 1.17.1 ne prend pas WebP en charge nativement : un asset WebP produit l’erreur structurée `UNSUPPORTED_IMAGE_FORMAT` et doit être converti en PNG ou JPEG avant export. Le futur preflight doit présenter cette incompatibilité avant release.

```ts
import { readFile, writeFile } from "node:fs/promises";
import { generateCoverPdf } from "../src/index";

const [serif, sans] = await Promise.all([
  readFile("fonts/SourceSerif4-Regular.ttf"),
  readFile("fonts/Inter-Regular.ttf"),
]);

const generated = await generateCoverPdf(project, {
  fonts: { serif, sans },
});

await writeFile("build/cover.pdf", generated.bytes);
```

Une police n’est requise que si un élément de la famille correspondante est utilisé. Un projet vide, notamment un projet v1 migré, reste exportable sans ressource de police.

## Coordonnées et rendu

- les coordonnées de l’éditeur partent du coin supérieur gauche ; elles sont converties vers l’origine PDF inférieure gauche ;
- les frames restent attachées à leur région après changement de pagination ;
- les rotations conservent le sens visuel de l’aperçu ;
- les éléments sont dessinés dans l’ordre régional `backCover`, `spine`, `frontCover`, puis dans l’ordre de leurs tableaux ;
- le texte respecte famille, taille, couleur, alignement, lignes, rotation et opacité ;
- les images respectent `contain` ou `cover`, rotation et opacité ;
- chaque frame forme une zone de clipping, afin qu’un rendu `cover` ne déborde pas dans une autre région ;
- un texte dont une ligne ou le bloc vertical dépasserait sa frame produit `TEXT_OVERFLOW` au lieu d’être silencieusement coupé.

Les avertissements de zone sûre restent du ressort du layout et du futur preflight. Ils ne sont jamais dessinés dans l’artefact print.

## Déterminisme et traçabilité

Pour des entrées identiques, les octets et le SHA-256 de sortie sont identiques :

- dates PDF fixées ;
- ordre d’incorporation stable ;
- ressources fournies explicitement ;
- absence de dépendance aux polices système ;
- MediaBox dérivé du profil et de la pagination.

Le SHA-256 exact du PDF intérieur est conservé dans le résultat structuré, le sujet PDF et les mots-clés. Modifier la pagination, le fingerprint intérieur, une police, une image ou le contenu modifie donc l’identité de l’export.

## Frontière avec le preflight

L’exporteur garantit la construction déterministe de l’artefact. Il ne remplace pas le preflight de release, qui contrôle notamment le MediaBox produit, l’état de fraîcheur, les zones sûres, les ressources, la sécurité PDF et le profil Lulu avant publication. Le cycle complet est documenté dans [`release-workflow.md`](release-workflow.md).

## Sources techniques

- [pdf-lib — API `PDFDocument`](https://pdf-lib.js.org/docs/api/classes/pdfdocument)
- [pdf-lib — incorporation et mesure de polices personnalisées](https://github.com/Hopding/pdf-lib#embed-font-and-measure-text)
