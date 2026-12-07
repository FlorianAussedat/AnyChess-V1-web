# Lot 10 — Audit sécurité / RLS

## Existant `user_documents`

- RLS propriétaire déjà en place (lots antérieurs).
- Client : clé **anon** + JWT utilisateur uniquement.
- Aucune clé `service_role` embarquée.

## Nouveau `user_private_backups` (préparé)

- Policy `for all using (auth.uid() = user_id) with check (auth.uid() = user_id)`.
- Isolation compte : un JWT ne peut ni lire ni écrire les snapshots d’un autre `user_id`.
- Contenu `.anychess` : pas de secrets auth ; logs app restent allowlistés (pas de dump docs).

## Tests

- Memory remote isole par `userId` (deux buckets).
- Suite `accountIsolation` : pas de fuite A→B pendant sync/sign-out.
- Tests lot 10 : create/list/restore sous le même `userId` memory.

## Tests 2 comptes réels Supabase

À exécuter **après** application manuelle de la migration (hors CI locale sans projet) :

1. Compte A crée un private backup.
2. Compte B `list` / `get` → vide / 0 row.
3. Compte B tente `PATCH`/`GET` avec id A → RLS deny.

## Protections versions

- Upsert `user_documents` reste conditionné par `revision`.
- Remplacement global post-restore A : push local après clear hold.
- Remplacement B : safety locale avant pull.
- Ancien appareil : hold / décision empêche de republier un état obsolète sans choix.
