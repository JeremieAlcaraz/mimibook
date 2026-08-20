# Runbook H — précision des highlights texte

## Préparation

Dans le laboratoire #127 :

```bash
cd /tmp/book-generator-pdf-review-lab
CI=true pnpm --dir apps/book-pdf-review/chat install --frozen-lockfile
CI=true pnpm --dir apps/book-pdf-review/webapp install --frozen-lockfile
just pdf-review
```

Utiliser une fenêtre propre ou vider les annotations locales. Pour chaque cas, noter l’ID, la page et conserver une capture du PDF avec le highlight et du panneau Annotation.

## H-01 — mot unique

1. Sélectionner un mot isolé au milieu d’un paragraphe.
2. Observer le highlight avant d’ouvrir le formulaire.
3. Vérifier le premier et le dernier mot visibles.
4. Sauvegarder avec le commentaire `H-01 mot unique`.
5. Exporter JSON.
6. Vérifier `quote`, `selection.rects`, `source.file`, `source.block_id` et `reliability`.

**Attendu :** un seul mot, aucune lettre ou espace voisin inclus.

## H-02 — sélection multi-ligne

1. Sélectionner une phrase qui passe sur deux ou trois lignes.
2. Vérifier chaque rectangle à gauche et à droite.
3. Vérifier que la quote commence et finit au bon caractère.
4. Sauvegarder avec `H-02 multi-ligne`.
5. Exporter et vérifier les rectangles groupés par page.

**Attendu :** tous les fragments sont couverts, sans débordement sur la ligne voisine.

## H-03 — stabilité viewport

À partir d’une annotation sauvegardée :

1. fermer puis rouvrir la sidebar Annotation ;
2. modifier la largeur de la fenêtre ;
3. ouvrir/fermer la sidebar Source files ;
4. modifier la largeur disponible du PDF ;
5. recharger la page.

Après chaque action, comparer le highlight avec les mêmes glyphes.

**Attendu :** le highlight change de taille avec le zoom mais reste attaché aux mêmes glyphes.

## Tableau de mesure

| Cas | Page | Quote exacte ? | Premier mot | Dernier mot | Voisin inclus ? | Rectangle stable ? | Source | Fiabilité | Verdict |
|---|---:|---|---|---|---|---|---|---|---|
| H-01 | | | | | | | | | |
| H-02 | | | | | | | | | |
| H-03 | | | | | | | | | |

Classification : `exact`, `probable`, `incorrect`, `non applicable`.

Un défaut doit inclure la page, le cas, une capture avant/après, la quote exportée et le fichier/bloc source observé.
