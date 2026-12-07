# Lot 10 — Tests Supabase réels obligatoires avant publication

Ces contrôles ne sont **pas** couverts par MemoryCloud. Ils doivent réussir sur une instance staging avec migrations préparées appliquées **explicitement** (jamais en production depuis ce lot seul).

## Prérequis

1. Appliquer sur staging (ordre) :
   - `0.0.7-user-documents-revision.sql` (si absent)
   - `0.0.8-user-private-backups.sql`
   - `0.0.8-publish-workspace-generation.sql`
   - `0.0.8-replace-user-workspace-atomic.sql`
2. Deux comptes indépendants A et B (JWT distincts).
3. App buildée sur le SHA de clôture lot 10.

## Scénarios obligatoires

### 1. Isolation RLS (2 comptes)

- A crée docs sync + snapshot `user_private_backups`.
- B `select` / `get` / `delete` sur les lignes de A → 0 row / deny.
- B ne peut pas appeler `replace_user_workspace_atomic` pour l’espace de A.

### 2. Remplacement concurrent

- A et B connectés sur le même compte (2 appareils).
- A lance keep-local (RPC atomique) pendant que B upsert un doc.
- Résultat attendu : soit A gagne entièrement (inventaire cohérent + génération strictement >), soit B est rejeté ; **pas** d’état hybride mi-A mi-B.
- Sans RPC appliquée : l’app refuse keep-local (`keep_local_atomic_replace_unavailable`) — ne jamais présenter un replace séquentiel comme atomique.

### 3. Appareil ancien reconnecté

- Après keep-local réussi (génération N), appareil avec génération 0 / corpus périmé se reconnecte.
- Il peut pull/merge mais ne republie pas le corpus périmé par-dessus N.

### 4. Volumes 1 000 et 5 000 lignes

- Inventaire distant paginé (documents + backups) : aucune page partielle traitée comme inventaire complet.
- Sync / restore restent utilisables ; mesurer timeouts et taille payload.

### 5. Restauration et récupération après interruption

- Restore cloud / .anychess interrompu après safety → journal + rollback sous verrou / même propriétaire.
- Hold post-restore jusqu’à A/B/C ; bypass hold interdit.
- take-remote journalisé ; rollback jamais hors coordinateur.

## Critères de sortie

| Contrôle | Statut staging |
|----------|----------------|
| RLS 2 comptes | ☐ |
| Replace concurrent atomique | ☐ |
| Appareil ancien | ☐ |
| 1 000 / 5 000 lignes | ☐ |
| Restore / interrupt recovery | ☐ |

**Pixel / APK** : reportés à la checklist cumulative lot 13.
