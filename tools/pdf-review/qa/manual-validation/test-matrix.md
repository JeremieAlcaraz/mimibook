# Matrice de validation manuelle

| ID | Cas | Résultat attendu | Observation |
|---|---|---|---|
| H-01 | Mot unique | premier/dernier mot exacts, highlight sans voisin | |
| H-02 | Sélection multi-ligne | rectangles alignés, quote complète | |
| H-03 | Zoom/resize/sidebar | aucune dérive visuelle | |
| V-01 | Capture marge/tableau/image | crop fidèle au rectangle | |
| V-02 | Capture après resize/scroll | coordonnées page-relative stables | |
| V-03 | Capture sans texte | sourcing marqué non applicable/probable | |
| T-01 | Annotation texte + thread | commentaire initial distinct du suivi | |
| T-02 | Annotation visuelle + thread | miniature, page et région conservées | |
| A-01 | Ask agent | commentaire, historique, question et contexte transmis | |
| S-01 | Sourcing | fichier/bloc/lignes et confiance vérifiés | |
| R-01 | Rebuild réussi | agent-resolved possible, human-verified manuel | |
| R-02 | Rebuild échoué | pas de fausse résolution | |
| R-03 | Reopen | statut à revoir et preuve conservée | |
| P-01 | Reload/export | état et preuves restaurés | |
| L-01 | Legacy explicite | chemin legacy toujours consultable | |

## Classification du sourcing

Pour chaque annotation :

- **exact** : texte, page, bloc et lignes concordent ;
- **probable** : candidat utile mais confirmation nécessaire ;
- **incorrect** : mauvais bloc, fichier ou bornes ;
- **non applicable** : zone purement visuelle sans source fiable.
