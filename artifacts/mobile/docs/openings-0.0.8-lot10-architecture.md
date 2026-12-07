# Lot 10 — Architecture sync multi-appareils & sauvegardes cloud

## Local-first

1. Toute écriture métier passe par le stockage local.
2. `notifyLocalMutation` planifie un sync différé (debounce ~800 ms).
3. Sync au démarrage / retour réseau / bouton manuel.
4. Hors ligne : l’app reste utilisable ; statut `offline` ou `waiting_wifi`.

## Verrou inter-opérations

`CloudOperationCoordinator` sérialise ou refuse :

- `personal-restore`, `cloud-backup-restore` → **refus immédiat** si busy (pas de file d’attente).
- `boot-recovery`, `sign-in`, `sign-out`, `account-switch`, `sync`.
- Auth/logout **préempte** un sync en cours (le `bumpSession` invalide le transfert).
- Journal / recovery non résolu bloque restore et changements de compte.

## Règles de conflits

| Donnée | Stratégie |
|--------|-----------|
| Dossiers / fichiers distincts | Union par id + tombstones |
| Même PGN (index) | Recovery id `~recovery-…` si contenu différent |
| Body shard PGN | Winner + `syncConflict.alternatePgnText` |
| Fiches pédagogiques | Winner + `syncConflict.alternate` si corps incompatible |
| Activations de lignes | LWW par clé + tombstones |
| Stats / tentatives | Merge par id d’événement (pas de doublon) |
| Knowledge / SRS | Merge keyed records |
| Prefs compte | Merge sémantique ; **Wi‑Fi only** reste device-local |

## Reprise post-restore (A/B/C)

Hold lot 09 conservé jusqu’à décision :

- **A** `keep-local` — clear hold, push local comme nouvelle référence distante.
- **B** `take-remote` — safety locale, remplace par cloud, clear hold.
- **C** `defer` — hold inchangé, usage hors ligne.

## Sauvegardes cloud privées

- Format `.anychess` (lot 09).
- Stockage `user_private_backups` (distinct de `user_documents`).
- Dedup sur digest docs (pas sur timestamps d’export).
- Rétention soft : ~7 daily + 4 weekly, plafond 14 (application-side).

## UI

Route `/mes-donnees` (lien depuis Paramètres) : statut sync honnête, hold, A/B/C, liste cloud, Wi‑Fi only, lien lot 09 `/sauvegardes`.
