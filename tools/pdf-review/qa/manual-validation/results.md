# Résultats de validation humaine

## H-01 — Mot unique

**Verdict : PASS**

- Annotation test : `ann-1786379299946-787adb`
- Quote : `proches`
- Page : `4`
- Rectangle : `x=274.5, y=588.1, width=46.8, height=15.5`
- Premier/dernier mot : `proches` / `proches`
- Mot voisin inclus : non observé
- Fichier source : `book/manuscript/chapters/00-avant-propos-remerciements.md`
- Bloc source : `00-avant-propos-remerciements-b0006`
- Score : `1`
- Fiabilité : `reliable`
- Avertissements : aucun

### Limite observée

Le sourcing est exact au niveau **fichier + bloc source**, mais l’export ne fournit pas encore de plage de lignes Markdown (`line_start` / `line_end`). Le résultat est donc classé :

```text
texte exact · page exacte · bloc exact · lignes non représentées
```

Une annotation antérieure longue était également présente dans l’export. Elle confirme un mapping de bloc fiable sur une sélection multi-ligne, mais n’est pas comptée dans H-01.

## H-02 — Sélection multi-ligne

**Highlight géométrique : PASS**

- Annotation test : `ann-1786430262495-e405ff`
- Page : `6`
- Rectangles : `7`, tous sur la page 6
- Début et fin visuellement corrects.
- Rectangles intermédiaires correctement couverts.
- Aucun débordement sur une ligne voisine observé.
- Quote exportée : complète et conforme à la sélection visuelle.

**Sourcing : À REVOIR**

La quote se termine par :

```text
Puis il a cessé de demander.
```

Le bloc source associé `b0008` s’arrête avant cette phrase ; la phrase appartient au bloc suivant `b0009`. Pourtant l’export indique :

```text
score: 0.9508196721311475
reliability.status: reliable
warnings: []
```

Ce résultat devrait être classé `verify` ou `probable`, pas `reliable`, car la sélection traverse deux blocs source. Défaut confirmé : le matcher courant choisit un seul bloc et ne signale pas suffisamment les sélections multi-blocs.
