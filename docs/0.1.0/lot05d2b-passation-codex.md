# Lot 05D.2B — Passation du banc distant

Le schéma de staging est déjà installé (migration `20261229123214`, `anychess_lot05d2b_staging_sync_v2_backups`). Ne pas rejouer les cinq scripts. Ne pas lancer `apply-staging.sh`.

Projet autorisé uniquement : `ovpjzkkqoecqrrvxpygf` / `https://ovpjzkkqoecqrrvxpygf.supabase.co`.

## Prérequis

- Node 22 et les dépendances `pnpm` déjà installées.
- Aucune clé de service dans le banc client.
- Comptes synthétiques A et B déjà créés, e-mail confirmé, sans envoi vers une adresse réelle.

## Variables à injecter

| Variable | Rôle |
| --- | --- |
| `ANYCHESS_REMOTE_SYNC_STAGING=1` | Déverrouille le banc |
| `ANYCHESS_STAGING_PROJECT_REF=ovpjzkkqoecqrrvxpygf` | Refuse tout autre projet |
| `ANYCHESS_STAGING_SUPABASE_URL=https://ovpjzkkqoecqrrvxpygf.supabase.co` | Origine unique |
| `ANYCHESS_STAGING_ANON_KEY` | Clé publiable de staging |
| `ANYCHESS_STAGING_USER_A_EMAIL` / `_PASSWORD` | Compte synthétique A |
| `ANYCHESS_STAGING_USER_B_EMAIL` / `_PASSWORD` | Compte synthétique B |
| `ANYCHESS_STAGING_REPORT_DIR` | Dossier du rapport, défaut `/tmp/anychess-lot05d2b` |
| `ANYCHESS_REMOTE_PERF_LEVEL` | `1` défaut, `2` ou `3` |
| `ANYCHESS_REMOTE_PERF_ALLOW_MAX=1` | Obligatoire pour le niveau 3 |

Ne jamais coller ces valeurs dans Git, un rapport ou une conversation.

## Vérification d'un staging existant

```sh
# Lecture seule, après contrôle d'identité du projet.
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/lot05d2b/verify-existing.sql
```

## Commandes

```sh
# Première synchronisation A1/A2
ANYCHESS_REMOTE_SYNC_STAGING=1 \
ANYCHESS_STAGING_PROJECT_REF=ovpjzkkqoecqrrvxpygf \
ANYCHESS_STAGING_SUPABASE_URL=https://ovpjzkkqoecqrrvxpygf.supabase.co \
bash scripts/lot05d2b/remote-staging.sh first-sync

# Storage
bash scripts/lot05d2b/remote-staging.sh storage

# Restauration
bash scripts/lot05d2b/remote-staging.sh restore

# Performances, niveau 1 par défaut
bash scripts/lot05d2b/remote-staging.sh perf

# Suite complète
bash scripts/lot05d2b/remote-staging.sh all
```

Groupes : `environment`, `auth`, `transport`, `first-sync`, `differential`, `convergence`, `isolation`, `concurrency`, `incidents`, `conflicts`, `storage`, `restore`, `perf`, `cleanup`.

## Rapport

`results.jsonl` puis `summary.json` :

- `passed` uniquement si `remote: true` et le scénario a réellement parlé au staging
- `failed`
- `blocked` si une variable, une session ou un droit manque
- `not_run`

Le lanceur sort `2` si le verrou ou la destination est incorrect, `3` si un scénario est bloqué, échoué, ou si aucun succès distant n'a été obtenu.

## Budgets

| Niveau | Parties | Condition |
| --- | --- | --- |
| 1 | 10 puis 100 | Défaut |
| 2 | 1 000 puis 2 000 | `ANYCHESS_REMOTE_PERF_LEVEL=2` après lecture des quotas |
| 3 | 5 000, 10 000 seulement si autorisé | `ANYCHESS_REMOTE_PERF_LEVEL=3` et `ANYCHESS_REMOTE_PERF_ALLOW_MAX=1` |

Arrêter avant tout dépassement prévisible du forfait Free. Aucune dépense.

## Nettoyage

Le rôle `authenticated` n'a que SELECT et INSERT sur les sauvegardes. Le banc ne contourne pas ces droits. La proposition `docs/0.1.0/lot05d2b-supabase/differential-storage-cleanup.sql` n'est pas appliquée. Le nettoyage administratif des comptes et objets synthétiques reste une opération Codex séparée, après conservation du rapport.

## Résultats attendus pour `first-sync`

Même contenu métier sur A1 et A2, aucun doublon, aucun conflit injustifié, acquittements conservés, cycle à vide après redémarrage.
