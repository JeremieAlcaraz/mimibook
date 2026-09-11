# Plan de livraison du Copilot autonome

## But

Permettre à Jérémie d’utiliser le Copilot depuis `https://host.tailnet.example/review/` même lorsque Marigold est éteint, sans jamais modifier le miroir runtime ni publier une correction avant une acceptation humaine explicite.

Le parcours cible est le suivant :

```text
Demande dans PDF Review
  -> worktree Git isolé sur Buttercup
  -> changements non commités visibles immédiatement
  -> diff visible avant la fin du rebuild
  -> PDF de preview correspondant à la même révision
  -> Reject ou Regenerate sans commit ni push
  -> Accept explicite de la révision affichée
  -> commit + push vers copilot/* uniquement
  -> intégration humaine ultérieure dans main
```

## Principes non négociables

1. Gitea est le rendez-vous Git partagé ; Marigold n’est pas requis pour produire une proposition.
2. `/srv/mimibook/repo` reste le miroir Mutagen du runtime et n’est jamais édité par le Copilot.
3. Mutagen reste unidirectionnel ; aucun canal bidirectionnel de sources n’est ajouté.
4. Chaque proposition possède son propre worktree et son commit de départ exact.
5. Les changements restent non commités pendant la review et apparaissent dans l’UI au fil des révisions.
6. Le diff doit devenir visible indépendamment du rebuild PDF, avec une cible inférieure à une seconde après observation de l’écriture par le backend en charge normale.
7. Une modification invalide toujours les anciens diff, PDF et jetons d’acceptation.
8. Reject et Regenerate ne créent ni commit ni branche distante.
9. Seul un Accept distinct, lié à la révision et aux empreintes affichées, autorise commit et push.
10. Le Copilot ne peut ni pousser ni fusionner `main`.
11. Les credentials Gitea ne sont jamais accessibles au processus agent ni stockés dans un worktree.
12. Aucun commit, push, secret, changement Tailscale, activation de service ou mutation distante n’est implicite.

## État actuel

- Epic produit : [mimibook#193](https://host.tailnet.example/jeremiealcaraz/mimibook/issues/193), en cours.
- [mimibook#194](https://host.tailnet.example/jeremiealcaraz/mimibook/issues/194) est terminé dans `bbdb317` : modèle durable, révisions, transitions, idempotence, SQLite et API.
- [infra#764](https://host.tailnet.example/jeremiealcaraz/infra/issues/764) est terminé : contrôleur, worktrees, bot borné, canary Git et restauration Restic sont certifiés sur Buttercup.
- `GET /__review/proposals` fonctionne sur Buttercup.
- `mimibook#195` raccorde le runtime produit à cette frontière avec un contexte de proposition obligatoire, sans exposer commit ou push.
- Le chat reste volontairement désactivé : `chat=false`, aucun provider actif côté runtime public.

## Ordre des issues

| Ordre | Issue | Résultat attendu |
| --- | --- | --- |
| 1 | [infra#764](https://host.tailnet.example/jeremiealcaraz/infra/issues/764) | Buttercup sait créer et gérer des worktrees isolés derrière un contrôleur sans exposer les credentials Git. |
| 2 | [mimibook#195](https://host.tailnet.example/jeremiealcaraz/mimibook/issues/195) | Les outils du Copilot lisent, éditent et rebuildent uniquement dans le worktree de la proposition. |
| 3 | [mimibook#196](https://host.tailnet.example/jeremiealcaraz/mimibook/issues/196) | L’UI montre très vite la révision, les fichiers et le diff, puis le PDF correspondant ; Reject et Regenerate sont disponibles. |
| 4 | [mimibook#197](https://host.tailnet.example/jeremiealcaraz/mimibook/issues/197) | Accept autorise le commit et le push de la révision exacte vers `copilot/*`, jamais vers `main`. |
| 5 | [mimibook#198](https://host.tailnet.example/jeremiealcaraz/mimibook/issues/198) | Le parcours complet est certifié avec Marigold éteint, pannes, conflits, redémarrage et restauration. |
| 6 | Activation explicite | Le provider et le chat sont activés seulement après certification et approbation finale. |

# Infrastructure livrée : infra#764

## Pourquoi

Le produit possède désormais un modèle durable de proposition, mais il n’existe aucun espace où l’agent puisse réellement travailler sans toucher au miroir Mutagen. `infra#764` doit fournir cette frontière d’exécution sûre avant de connecter `edit_file` dans `mimibook#195`.

Le problème n’est pas seulement de lancer `git worktree`. Le contrôleur doit empêcher :

- une sortie de `/srv/mimibook/workspaces` ;
- l’accès au worktree d’une autre proposition ;
- l’accès du processus agent aux credentials ;
- un push vers une branche autre que `copilot/*` ;
- la suppression d’un worktree encore actif ou contenant une preuve non publiée ;
- la modification de `/srv/mimibook/repo` ;
- une dépendance à Marigold pour fetch, preview ou récupération.

## Architecture prévue

```text
/srv/mimibook/repo
  miroir Mutagen runtime, sans .git, non éditable par le Copilot

/srv/mimibook/git/mimibook.git
  dépôt Git de contrôle géré par un service dédié

/srv/mimibook/workspaces/<proposal-id>
  worktree borné et éditable de la proposition

/var/lib/mimibook
  SQLite Review Core + métadonnées et previews durables, sauvegardées par Restic

/run/mimibook-workspaces/controller.sock
  frontière locale bornée entre Mimibook et le contrôleur Git
```

Un utilisateur système dédié, prévu sous le nom `mimibook-git`, possédera le dépôt de contrôle et les credentials. Le runtime applicatif `mimibook` n’obtiendra qu’un accès borné au socket et aux fichiers éditables du worktree. L’agent ne recevra ni shell arbitraire ni credential Git.

## Scope repository-first prévu pour infra#764

### Nouveaux fichiers probables

```text
hosts/buttercup/services/mimibook/workspaces/controller.py
hosts/buttercup/services/mimibook/workspaces/config.json
hosts/buttercup/services/mimibook/workspaces/mimibook-workspace-controller.service
hosts/buttercup/services/mimibook/workspaces/mimibook-workspace-controller.socket
hosts/buttercup/services/mimibook/workspaces/README.md
hosts/buttercup/services/mimibook/secrets/mimibook-workspaces.yaml.example
tests/inventory/test-mimibook-workspaces.sh
```

Les noms exacts pourront être ajustés si les conventions existantes imposent une autre disposition, mais les responsabilités ne devront pas être regroupées dans le runtime Mutagen.

### Fichiers existants probablement modifiés

```text
hosts/buttercup/inventory.yaml
hosts/buttercup/runbook.md
hosts/buttercup/services/mimibook/README.md
hosts/buttercup/services/mimibook/install-runtime.sh
hosts/buttercup/services/mimibook/deploy-live.sh
hosts/buttercup/services/mimibook/check.sh
hosts/buttercup/services/mimibook/smoke.sh
hosts/buttercup/services/mimibook/backup/config.yaml
hosts/buttercup/services/mimibook/backup/README.md
hosts/buttercup/scripts/apply.sh
justfile
tests/inventory/test-mimibook-live.sh
```

La déclaration Mutagen ne doit pas changer de mode. `hosts/marigold/services/mimibook-sync/live-mirror.json` ne sera modifié que si un test ou une exclusion supplémentaire est nécessaire pour prouver que les nouveaux chemins ne recouvrent jamais le miroir ; aucun `two-way-*` ne sera introduit.

## Hors scope d’infra#764

- modification des outils IA du produit ;
- nouvelle UI ;
- activation du chat ;
- choix final du modèle IA ;
- commit ou push déclenché depuis une conversation ;
- merge automatique ;
- synchronisation Mutagen bidirectionnelle ;
- partage des credentials personnels de Marigold ;
- mutation de Tailscale, Notion ou Proxmox ;
- changement du manuscrit.

## Isolation de l’intervention

La phase initiale est strictement repository-first dans `~/code/infra` : déclarations, contrôleur, fixtures, tests et documentation. Elle ne contacte pas Buttercup et ne crée aucun secret réel.

Avant de commencer, l’état Git d’`infra` doit être résolu explicitement : le checkout est actuellement en avance de deux commits sans rapport avec Mimibook (`8d5d64db` et `f3637ee3`, tous deux `mimirelation`). Ils ne doivent pas être mélangés à infra#764 ni poussés implicitement.

Les étapes suivantes restent séparées :

1. revue et commit des déclarations infra#764 ;
2. push explicite ;
3. création du bot/token Gitea avec approbation séparée ;
4. écriture SOPS du credential avec approbation séparée ;
5. application sur Buttercup avec approbation séparée ;
6. smoke live, sans activation du chat.

## Bénéfices attendus d’infra#764

- l’agent pourra travailler avec Marigold éteint ;
- aucune édition ne pourra être écrasée par Mutagen ;
- les propositions concurrentes seront isolées ;
- les credentials resteront hors du processus agent ;
- chaque worktree sera rattaché à un commit et une branche déterministes ;
- les previews et métadonnées seront couvertes par le backup existant ;
- les erreurs, conflits et nettoyages seront fail-closed ;
- `mimibook#195` disposera d’un contrat d’exécution stable.

## Tests prévus pour infra#764

### Tests offline sans mutation distante

- création de deux worktrees fixtures depuis deux commits épinglés ;
- absence de contamination entre propositions ;
- refus d’un identifiant, commit ou nom de branche invalide ;
- refus de traversal et de symlink escape ;
- refus des chemins hors allowlist éditoriale ;
- refus explicite de `main` et de toute branche hors `copilot/*` ;
- quotas de fichiers, taille de diff, durée et espace disque ;
- idempotence de create, inspect et cleanup ;
- cleanup refusé pour une proposition non terminale ;
- absence de credential et de chemin absolu dans les réponses et logs ;
- validation systemd, users, groupes, permissions, sandbox et socket ;
- validation de l’inventaire et des frontières de backup ;
- `just inventory-guardrails` et tests ciblés Mimibook.

### Tests live après approbations distinctes

- fetch Gitea avec Marigold indisponible ;
- création et reprise d’un worktree après redémarrage du contrôleur ;
- coexistence de deux propositions ;
- indisponibilité Gitea visible et récupérable ;
- preuve que le bot peut viser `copilot/*` mais pas `main` ;
- preuve que `/srv/mimibook/repo` reste inchangé ;
- restauration de `/var/lib/mimibook` et rattachement des preuves ;
- `just host-check buttercup` vert avec chat toujours désactivé.

# Étapes produit restantes

## mimibook#195 — connecter les outils au worktree, livraison actuelle

Fichiers probables :

```text
apps/book-pdf-review/chat/src/proposals/workspace.ts
apps/book-pdf-review/chat/src/ai/tools.ts
apps/book-pdf-review/chat/src/runtime.ts
apps/book-pdf-review/chat/src/ai/providers/*
apps/book-pdf-review/chat/src/server.ts
apps/book-pdf-review/chat/tests/proposal-*.test.mjs
apps/book-pdf-review/chat/tests/ai-*.test.mjs
```

Résultat : l’agent reçoit le worktree de la proposition comme seul contexte éditable. Aucun commit ou push n’est disponible.

Tests principaux : miroir runtime inchangé, deux propositions isolées, allowlist, stale commit, rebuild dans le bon workspace, interruption et reprise.

## mimibook#196 — feedback UI immédiat, livraison actuelle

Fichiers probables :

```text
apps/book-pdf-review/webapp/src/lib/reviewCoreClient.ts
apps/book-pdf-review/webapp/src/hooks/useProposals.ts
apps/book-pdf-review/webapp/src/components/DocumentAIChatPanel.tsx
apps/book-pdf-review/webapp/src/components/ProposalReviewPanel.tsx
apps/book-pdf-review/webapp/src/App.tsx
apps/book-pdf-review/chat/src/review/http.ts
apps/book-pdf-review/chat/src/proposals/*
```

Résultat : le diff et les fichiers changés apparaissent dès la nouvelle révision, sans attendre le PDF. Le rebuild affiche son progrès puis fournit le PDF et la source map liés à la même révision et aux mêmes digests. Les URLs d’artefacts sont bornées et revérifiées sans exposer les chemins Buttercup. Reject et Regenerate restent sans effet Git distant, et aucun bouton Accept n’est encore présent.

Tests principaux : latence diff, états loading/error/conflict, PDF jamais associé à la mauvaise révision, invalidation, accessibilité et parcours navigateur.

## mimibook#197 — Accept devient la frontière Git, livraison actuelle

Fichiers probables :

```text
apps/book-pdf-review/chat/src/proposals/service.ts
apps/book-pdf-review/chat/src/proposals/workspace.ts
apps/book-pdf-review/chat/src/review/http.ts
apps/book-pdf-review/webapp/src/components/ProposalReviewPanel.tsx
apps/book-pdf-review/webapp/src/lib/reviewCoreClient.ts
```

Résultat : une action Accept séparée lie l’identifiant, le commit de base, la révision, les digests contenu/diff/PDF/source map, puis autorise un commit contextuel et un push vers la branche dérivée `copilot/*`. Toute modification intermédiaire invalide l’acceptation. Une panne laisse la proposition approuvée mais non publiée et réutilise la même tentative idempotente ; le commit, la branche et leurs URLs Gitea deviennent des preuves durables après succès.

Tests principaux : acceptation périmée, double clic idempotent, panne réseau, retry, branche interdite, preuve d’absence de push `main`, Reject sans commit.

## mimibook#198 — certification et activation

Cette task teste le parcours réel complet avec Marigold éteint, redémarrage de Buttercup, conflit, panne Gitea, restauration Restic et reprise. Elle met à jour les runbooks et produit la preuve avant activation.

L’activation finale modifiera explicitement `PDF_REVIEW_CHAT_ENABLED=false` seulement après :

- provider IA dédié installé ;
- credential dédié injecté sans exposition à l’agent ;
- #195, #196 et #197 terminées ;
- #198 verte ;
- approbation humaine finale de la mutation runtime.

## Définition du but atteint

Le but est atteint quand Jérémie peut, depuis PDF Review et avec Marigold éteint :

1. demander une correction ;
2. voir presque immédiatement les fichiers et le diff non commités ;
3. voir le PDF correspondant dès la fin du rebuild ;
4. rejeter ou demander autant de variantes que nécessaire sans historique Git distant ;
5. accepter explicitement une révision exacte ;
6. retrouver ensuite un commit sur une branche `copilot/*` dans Gitea ;
7. constater qu’aucun push ou merge vers `main` n’a été effectué automatiquement ;
8. reprendre la proposition après un redémarrage ou une panne sans perte silencieuse.
