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

## H-02 — Sélection multi-ligne, observation brute

**Verdict provisoire : PASS**

- Sélection étendue sur plusieurs lignes.
- Début et fin visuellement corrects.
- Rectangles intermédiaires correctement couverts.
- Aucun débordement sur une ligne voisine observé.
- Export JSON et sourcing détaillé restent à vérifier.
