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

### Observation complémentaire H-03 / reflow

Après export/rechargement, le contenu de l’annotation n’a pas changé mais le highlight visible a dérivé : il commence visuellement plus loin dans la quote et déborde partiellement sur la ligne suivante. Le JSON conserve pourtant la quote et les rectangles d’origine.

**Verdict : FAIL supplémentaire** — la géométrie persistée n’est pas suffisamment stable après reflow/resize/reload. Hypothèse à confirmer dans une issue de correction : les rectangles sauvegardés restent exprimés en pixels du layout de capture et la re-projection/re-matching n’est pas déclenchée ou n’est pas appliquée au bon moment pour ce cas multi-bloc.

## H-02-R1 — Rejeu après correction #135

**Verdict géométrique provisoire : PASS**

- Annotation recréée après le correctif #135.
- Vérifications effectuées : sauvegarde, panneau fermé/réouvert, resize, sidebars et reload.
- Le highlight semble rester attaché aux mêmes glyphes et lignes.
- Aucun déplacement ni débordement visuel observé.
- Export/sourcing de ce rejeu vérifiés ci-dessous.

### Export H-02-R1

- Page : `7`
- Rectangles : `9`
- `page_sizes[7]` : `705 × 997`
- Quote exportée : complète et inchangée.
- Géométrie persistée : cohérente avec le rendu observé après reload/resize/sidebar.
- Source candidate : `00-introduction-avant-meme-de-sortir-du-lit-b0024`
- Score : `0.60`
- Fiabilité : `verify`
- Warning : `Confidence is 0.60; verify before editing.`

Le résultat est correct pour #135 : la géométrie est stable et le système n’annonce pas une fiabilité forte. La quote traverse toutefois `b0023` et `b0024`; l’amélioration de la représentation multi-bloc reste le scope de #136.

## H-02-R2 — Rejeu après correction #136, première tentative

**Verdict : FAIL / cas non couvert**

- Quote longue sur la page 7.
- Géométrie visuelle correcte : 23 rectangles, page size `674 × 953`.
- Sourcing : `source: null`, `reliability: unsupported`, warning `No source match found.`

La sélection couvre plus de six blocs source (`b0016` à `b0023`). Le matcher multi-bloc était borné à six blocs et ne trouvait donc pas la plage complète. Ce cas a été enregistré comme défaut complémentaire de #136 ; le correctif a ensuite étendu la recherche jusqu’à 24 blocs contigus.

Le rejeu suivant a encore retourné `source:null` : une différence d’espacement autour de la ponctuation entre blocs empêchait le match exact. Ce second défaut de normalisation est corrigé dans `818608e`, avec un test sur les vrais blocs `b0015` à `b0023`. H-02-R2 doit être rejoué une dernière fois sur ce commit.

## H-02-R2 — Rejeu après #137, #138 et mode HMR

**Verdict : PASS pour la géométrie et le sourcing multi-bloc**

- Quote complète : `char_count: 2156`, jusqu’à « entre ceux qui ont ».
- Page : `7`.
- Géométrie : `29` rectangles, couvrant maintenant les lignes finales de la sélection ; le précédent arrêt à « bruit de fond » n’est plus présent dans l’export.
- `page_sizes[7]` : `704 × 996`.
- Sourcing : score `1`, `match_type: multi_block`.
- Blocs détectés : `b0015` à `b0024` contigus, dans le bon fichier.
- Fiabilité : `verify`, avec l’avertissement attendu pour une plage de 10 blocs adjacents.

Le résultat est désormais cohérent : la quote, `pdf_context.selected_text`, la géométrie et le contexte source représentent la même sélection. Le statut `verify` est correct et empêche une édition automatique malgré la correspondance exacte.

## Expérimentation #145 — B/C : modes lecture et annotation

**Verdict utilisateur : PASS — 9/10**

- Mode lecture jugé beaucoup plus fluide et agréable.
- Navigation entre pages redevenue utilisable.
- Les 82 canvases sont rendus sans text layers en mode lecture.
- Agent Browser : long tasks observées au scroll de 131 ms et 50 ms, contre plusieurs secondes auparavant.
- Réserve : l’ergonomie et les performances du passage en mode annotation restent à confirmer.

Le mode lecture B/C est le meilleur candidat actuel. La variante D (viewers séparés) peut maintenant être comparée comme expérimentation distincte.

### Variante D — viewers séparés

**Verdict utilisateur : REJETÉE / UX incompréhensible**

- La séparation `ReadingPdfViewer` / `AnnotationPdfViewer` n’est pas claire dans l’interface.
- Le changement de mode donne l’impression d’un refresh complet du viewer.
- La position de lecture revient en haut du PDF, ce qui rend la transition pénible.
- L’utilisateur ne comprend pas suffisamment ce qui change ni pourquoi.

La variante D est abandonnée comme stratégie de produit. Le checkpoint `0406f16` permet d’y revenir pour analyse, mais la référence reste la méthode B notée 9/10.

La variante C a également été rejetée après essai : elle n’apporte pas une compréhension ou une transition suffisamment claire par rapport à B. Retour confirmé à B comme stratégie active.

## Navigation source/annotation — issue #146

**Verdict utilisateur : PASS — 100%**

- Clic sur les annotations : téléportation fonctionnelle vers la zone attendue.
- Clic sur les fichiers Markdown : téléportation fonctionnelle vers le chapitre attendu.
- Les ancres de titres répétées dans la table des matières sont ignorées.
- La normalisation PDF/source tolère les espaces, ponctuations et césures variables.
- Les chapitres testés incluent l’introduction, 02, 05, 06, 07 et 10.
- La navigation est validée comme conforme aux attentes utilisateur.

## H-03 / P-01 — Persistance après annotation, resize et reload

**Verdict : PASS sur l’export et le sourcing ; stabilité visuelle à confirmer par observation directe**

Deux annotations sont présentes dans l’export :

- Annotation page 32 : quote de 367 caractères, entièrement contenue dans `b0118`, score `1`, fiabilité `reliable`, sans avertissement. Le mapping fichier/bloc est exact.
- Annotation H-02-R2 page 7 : quote complète de 2 156 caractères, 29 rectangles, `page_sizes: 704 × 996`, blocs contigus `b0015` à `b0024`, score `1`, `match_type: multi_block`, fiabilité `verify`. Le warning de vérification est attendu.

L’export contient donc bien les deux annotations après le cycle de test et conserve les géométries, quotes et mappings. Le JSON ne permet toutefois pas de prouver à lui seul l’absence de dérive visuelle après chaque resize/reload ; ce point reste validé par l’observation manuelle du highlight, pas par les seules données exportées.

L’utilisateur confirme que les highlights restent visuellement correctement positionnés après reload, resize et fermeture/réouverture du panneau. H-03 / P-01 est donc validé.

## V-01 — Capture visuelle d’un problème de mise en page

**Verdict : PASS**

- Annotation visuelle créée sur la page 10 pour signaler l’indentation des phrases seules.
- Région page-relative conservée : `x=0.0610`, `y=0.2238`, `width=0.8902`, `height=0.2968`.
- Crop disponible en WebP, taille de sortie `627 × 296`.
- `quote` vide et `source: null` sont corrects : la remarque porte sur la composition visuelle.
- Fiabilité : `unsupported`, avec vérification humaine attendue.

La capture constitue un bon cas de remarque visuelle sur la mise en page.

## V-03 — Capture visuelle d’une zone blanche

**Verdict : PASS**

- Annotation visuelle créée sur la page 5.
- Commentaire : « Bcp de blanc sur cette page ... »
- Région page-relative conservée : `x=0.2212`, `y=0.2690`, `width=0.6808`, `height=0.4578`.
- Crop disponible en WebP, taille de sortie `480 × 456`.
- `quote` vide et `source: null`, ce qui est correct pour une capture purement visuelle.
- Fiabilité : `unsupported` avec l’avertissement attendu « Visual region has no guaranteed text-to-source mapping; verify before editing. »

La capture est correctement représentée comme preuve visuelle, sans mapping source artificiellement fiable.

## V-02 — Capture après resize/scroll

**Verdict : PASS**

- La capture visuelle de la page 5 survit au resize et au scroll.
- La région reste exprimée en coordonnées normalisées : `x=0.2212`, `y=0.2690`, `width=0.6808`, `height=0.4578`.
- Le crop WebP reste disponible et cohérent (`480 × 456`).
- Les annotations texte existantes conservent également leurs géométries et `page_sizes`.
- Le statut `unsupported` reste approprié pour la capture visuelle et ne dégrade pas le sourcing texte.

La géométrie relative est donc stable après changement de viewport ; la validation visuelle utilisateur confirme l’alignement du rectangle.

## UI-147 — Indicateur de pagination du viewer

**Verdict : PASS**

- Badge visible en haut à droite du viewer.
- Pagination PDF et pagination imprimée clairement distinguées.
- Vérification confirmée sur la page viewer 10 : `PDF 10 / 82` et `Livre p. 7`.
- Mise à jour et maintien visuel du badge pendant la navigation validés.

## T-01 — Thread sur une annotation texte

**Verdict : PASS**

- Thread ouvert sur une annotation texte existante.
- Message ajouté : `T-01 réponse de test`.
- Le message est visible dans le thread après rechargement.
- L’export JSON reste inchangé sur les données d’annotation, ce qui est attendu : les threads sont persistés séparément dans le stockage local.

## T-02 — Thread sur une annotation visuelle

**Verdict : PASS**

- Thread ouvert sur l’annotation visuelle d’indentation de la page 10.
- Réponse de test ajoutée et visible après rechargement.
- Annotation visuelle et crop conservés.
- `source: null` et `reliability: unsupported` restent corrects pour cette annotation.
- La persistance du thread est indépendante de l’export JSON, comme pour T-01.

## A-01 — Ask agent

**Verdict : PASS pour la transmission du contexte**

Le contexte envoyé à l’agent contient bien :

- le commentaire initial : `Testing` ;
- l’historique du thread : `You: T-01 réponse de test` ;
- la question courante ;
- la quote sélectionnée ;
- la page et le contexte source associés côté annotation.

La réponse confirme explicitement qu’aucune édition ni aucun rebuild n’ont été effectués. La qualité éditoriale de la réponse reste un sujet distinct de ce test de transmission.

## S-01 — Vérification du sourcing

**Verdict : PASS sur fichier, bloc, quote et confiance ; lignes non représentées**

- Page PDF : `32`.
- Fichier source : `book/manuscript/chapters/03-organiser-sa-vie-puis-s-y-perdre.md`.
- Bloc source : `03-organiser-sa-vie-puis-s-y-perdre-b0118`.
- Score : `1`.
- La quote sélectionnée correspond exactement au bloc `matched`.
- Le contexte avant/après est cohérent et encadre le bon passage.
- Fiabilité `reliable` sans avertissement : correcte pour ce match mono-bloc.
- La téléportation et le highlight visuel pointent vers la page PDF 32.

La plage de lignes Markdown est désormais exportée ; elle est vérifiée dans le cas réel documenté ci-dessous.

## #149 — Vérification export réel des plages Markdown

**Verdict export + handoff IA : PASS**

- Annotation réelle multi-bloc créée dans `00-avant-propos-remerciements.md`.
- Plage globale exportée : lignes `5–7`.
- Blocs détaillés : `b0003` lignes `5–5` et `b0004` lignes `7–7`.
- Vérification du manuscrit : le bloc `b0004` se termine bien à la ligne 7 ; la ligne 9 appartient au paragraphe suivant et apparaît correctement dans `source_context.after`.
- La quote sélectionnée s’arrête à « respirer un peu mieux », avant le paragraphe commençant par « Merci à celles et ceux... ».
- Le `verify` est correct car le match couvre deux blocs adjacents.

Le numéro de ligne Markdown ne correspond pas aux lignes visuelles du PDF : chaque paragraphe source tient sur une seule ligne Markdown mais se renvoie sur plusieurs lignes dans le PDF.

Le handoff accepte le lot et conserve `line_start: 5` / `line_end: 7` dans `annotations.normalized.json`, avec le warning `verify` attendu pour le match multi-bloc.

## R-01 / #151 — Reflow après changement d’interligne

**Verdict : FAIL**

Après passage de l’interligne global à `0.884em` puis reload complet du PDF, le highlight d’une annotation existante apparaît au milieu d’une zone blanche, sans glyphes correspondants.

Le PDF rebuildé est bien chargé : l’échec vient du repositionnement de l’annotation. L’ancienne géométrie n’est pas correctement recalculée lorsque la mise en page est redistribuée.

### Rejeu #151 après correction

**Verdict Agent Browser : PASS — confirmation humaine attendue**

- Annotation de régression initialement enregistrée sur la page 4.
- La même quote se trouve désormais sur la page 5 après augmentation de l’interligne.
- L’application met à jour la sélection persistée de `pages: [4]` vers `pages: [5]`.
- Les 9 rectangles sont recalculés sur la page 5 et couvrent visuellement les lignes de la quote.
- Le commentaire et l’identifiant de l’annotation restent inchangés.

La cause était double : les lignes PDF.js adjacentes perdaient leur espace lors de la recherche, et l’attente de la file de rendu se terminait avant que les couches de texte demandées soient réellement prêtes.

### Rejeu E2E sur le PDF de 94 pages

**Verdict Agent Browser : PASS — annotations utilisateur à revalider**

- PDF courant : 94 pages, interligne global `1.05em`.
- Annotation de régression injectée avec une ancienne géométrie page 4.
- Après chargement, la sélection persistée passe automatiquement à la page 5.
- Neuf rectangles sont recalculés et couvrent visuellement la quote sur la page 5.
- Le badge affiche `PDF 5 / 94`.

Le correctif fonctionne dans une session propre. Les annotations déjà corrompues ou un onglet resté sur une ancienne version du code doivent être rechargés et contrôlés séparément.

### Rejeu humain final #150 / #151

**Verdict : PASS**

- Workflow agent complet validé sans rechargement manuel : édition bornée de `reader.typ`, rebuild réussi, puis rafraîchissement automatique du PDF de 91 vers 94 pages.
- Les cinq annotations conservent leur identifiant, leur quote et leur commentaire.
- Repositionnements confirmés : pages `5`, `5`, `6`, `44–45` et `90`.
- Pour chaque annotation, `selection.pages` et `pdf_context.pages` sont synchronisés.
- Les mises à jour multiples d'un même cycle ne s'écrasent plus entre elles.
- La longue annotation traversant les pages 44–45 exclut désormais la note de bas de page et le numéro imprimé de sa géométrie.
- Le chat fournit un résultat visible même lorsque le fournisseur termine immédiatement après l'outil de rebuild.
- Validation utilisateur finale : « ça m'a l'air parfait ».

Les issues #150 et #151 satisfont donc leur critère de validation humaine sur le workflow E2E réel.
