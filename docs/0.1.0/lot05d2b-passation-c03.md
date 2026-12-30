# Passation C03 — qualification distante indépendante

Projet unique : `ovpjzkkqoecqrrvxpygf`. Ne pas rejouer les migrations. Ne rien supprimer.

## Variables

`ANYCHESS_REMOTE_SYNC_STAGING=1`
`ANYCHESS_STAGING_PROJECT_REF=ovpjzkkqoecqrrvxpygf`
`ANYCHESS_STAGING_SUPABASE_URL=https://ovpjzkkqoecqrrvxpygf.supabase.co`
`ANYCHESS_STAGING_ANON_KEY`
`ANYCHESS_STAGING_USER_A_EMAIL` / `ANYCHESS_STAGING_USER_A_PASSWORD`
`ANYCHESS_STAGING_USER_B_EMAIL` / `ANYCHESS_STAGING_USER_B_PASSWORD`
`ANYCHESS_STAGING_STATE_DIR` — bases persistantes. Obligatoire si un espace est déjà à 20 installations.
`ANYCHESS_STAGING_REPORT_DIR` — les campagnes précédentes sont conservées.

## Avant C03

```sql
-- scripts/lot05d2b/inventory-installs.sql
-- scripts/lot05d2b/verify-existing.sql
```

Si A Preview vaut 20 et que les fichiers SQLite de C02 ne sont pas disponibles, arrêter. Ne pas augmenter le quota.

## Ordre

```sh
bash scripts/lot05d2b/remote-staging.sh environment
bash scripts/lot05d2b/remote-staging.sh auth
bash scripts/lot05d2b/remote-staging.sh first-sync
bash scripts/lot05d2b/remote-staging.sh all
```

Les groupes de `all` s'exécutent l'un après l'autre et réutilisent les mêmes créneaux.

Paliers 1 000 et plus : `ANYCHESS_REMOTE_PERF_LEVEL=2` seulement après contrôle de consommation et autorisation.

## GO / NO-GO

GO de clôture seulement si chaque groupe requis a un scénario `passed` avec `remote: true`, si les inventaires avant/après sont conservés, et si aucun secret n'apparaît dans le rapport.

NO-GO si un groupe est `blocked`, `failed` ou absent, ou si une campagne recrée des installations jusqu'au quota.
