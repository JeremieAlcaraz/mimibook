# Documentation Lulu

Ce dossier centralise les exigences officielles Lulu utiles à `book-cover`.

## Rôle du dossier

Il doit permettre de répondre, pour chaque règle implémentée :

- quelle page officielle la définit ;
- quand cette page a été consultée ;
- ce que Lulu exige exactement ;
- ce qui relève encore d’une hypothèse ou d’une décision du projet ;
- quelles parties de l’outil dépendent de cette règle.

[`sources.md`](sources.md) indexe les sources vérifiées. [`spine-calculation.md`](spine-calculation.md) formalise le premier profil géométrique audité : Pocketbook paperback.

## Règles de mise à jour

Lors de chaque ajout ou modification :

1. consulter une source officielle Lulu ;
2. enregistrer son titre, son URL et la date de consultation ;
3. résumer uniquement les faits nécessaires au projet ;
4. distinguer clairement une **exigence confirmée**, une **recommandation Lulu** et une **question ouverte** ;
5. indiquer toute contradiction entre plusieurs pages ou entre la documentation et le comportement du service ;
6. ne jamais convertir une hypothèse en valeur par défaut sans audit ou décision explicite.

## Source de vérité

Les pages officielles Lulu sont la source de vérité. Les notes de ce dossier sont une synthèse traçable et peuvent devenir obsolètes.

Les contenus officiels ne sont pas recopiés intégralement ici. Cette approche évite de figer une documentation susceptible d’évoluer et conserve un lien direct avec sa version publiée.

## Organisation future

Le calcul du premier profil est isolé dans `spine-calculation.md`. Si le volume augmente, les autres notes pourront être séparées par sujet, par exemple :

- `print-cover.md` ;
- `dust-jacket.md` ;
- `ebook-cover.md` ;
- `preflight.md`.

Cette séparation devra être motivée par l’audit documentaire, pas créée à l’avance.
