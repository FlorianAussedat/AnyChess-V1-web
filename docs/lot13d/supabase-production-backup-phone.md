# Sauvegarde production réelle · manipulations minimales (téléphone + poste)

Objectif : prouver une **sauvegarde restaurable** de `zqfxnzwtptepulmgpxhb` hors staging.  
Le staging Singapour (`ennjmfxmjqkxqmjazqqy`) et GitHub Actions restent **interdits** comme destination de restauration.

**NO GO production** tant que les étapes 4–6 n’ont pas réussi.

## Depuis le téléphone (inventaire Dashboard)

1. Ouvre le Dashboard Supabase → projet **production** `zqfxnzwtptepulmgpxhb` (vérifier le ref affiché).
2. **Database → Backups** :
   - noter forfait, rétention, PITR oui/non ;
   - horodatage UTC du dernier point récupérable ;
   - RPO estimé.
3. Capture / notes **privées** (hors issue GitHub, hors chat) : forfait + dernier point.
4. **Project Settings → Database / Connect** : repérer l’URI **lecture seule** ou le rôle dédié backup (ne pas coller le secret dans un message).
5. Ne lance **aucune** migration, aucun SQL d’écriture, aucun restore sur production.

## Sur un poste de confiance (preuve restaurable)

Prérequis : client **PostgreSQL 17+**, stockage chiffré hors dépôt, pas de runner GHA.

1. Configurer un service libpq local, par ex. `service=anychess_backup_readonly` :
   - hôte / user / db depuis Connect ;
   - `sslmode=verify-full` + CA appropriée ;
   - mot de passe via `PGPASSFILE` ou coffre — jamais en clair dans l’historique shell partagé.
2. Contrôle lecture seule rapide (agrégats seulement, pas de payloads) :

```bash
psql -X 'service=anychess_backup_readonly' -c "select current_user, current_database();"
```

3. Dump logique :

```bash
umask 077
pg_dump 'service=anychess_backup_readonly' --format=custom \
  --schema=public --schema=auth \
  --file="$backup_dir/anychess-prod-before.dump"
sha256sum "$backup_dir/anychess-prod-before.dump" | tee "$backup_dir/anychess-prod-before.sha256"
pg_restore --list "$backup_dir/anychess-prod-before.dump" > "$backup_dir/anychess-prod-before.list"
```

4. Restaurer sur une **machine / instance isolée** (pas staging Singapour, pas prod) :
   - neutraliser e-mails sortants, webhooks, clés Edge ;
   - `pg_restore` (ou procédure plateforme) puis comparer agrégats, FK, révisions, comptes non orphelins **sans** exporter le contenu utilisateur.
5. Conserver SHA-256, horodatage UTC, résultat du test de reprise dans le dossier d’intervention privé.
6. Pour une recovery réelle plus tard : rapprocher les écritures **postérieures** au point de sauvegarde avant toute correction de la base en service.

## Ce que le téléphone ne peut pas remplacer

- `pg_dump` / `pg_restore` et la comparaison d’agrégats exigent un poste avec réseau autorisé et outil PG17.
- Le téléphone sert à **ouvrir le bon projet**, noter Backups/PITR, et vérifier qu’on n’agit pas sur staging par erreur.
