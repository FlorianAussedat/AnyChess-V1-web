# Lot 10 — Architecture sync multi-appareils & sauvegardes cloud

## Local-first

1. Toute écriture métier passe par le stockage local.
2. `notifyLocalMutation` planifie un sync différé (debounce ~800 ms).
3. Sync au démarrage / retour réseau / bouton manuel.
4. Hors ligne : l’app reste utilisable ; statut `offline` ou `waiting_wifi`.

## Verrou inter-opérations

`CloudOperationCoordinator` sérialise ou refuse :

- Acquisition sous `acquireGate` + **token** unique ; `endByToken` seulement (pas de libération stale).
- `liveStorage` pour vérifier le propriétaire réel (`CLOUD_ACTIVE_USER_KEY`).
- `personal-restore`, `cloud-backup-restore`, `cloud-backup-create` → **refus immédiat** si busy.
- `boot-recovery`, `sign-in`, `sign-out`, `account-switch`, `sync`.
- Auth/logout **préempte** un sync en cours (le `bumpSession` invalide le transfert).
- Journal / recovery non résolu bloque restore et changements de compte.

## Règles de conflits

| Donnée | Stratégie |
|--------|-----------|
| Dossiers / fichiers distincts | Union par id + tombstones |
| Même PGN (index) | Recovery id `~recovery-…` si contenu différent |
| Body shard PGN | Winner + `syncConflict.alternatePgnText` (conservé au rewrite) |
| Fiches pédagogiques | Union de blocs indépendants ; sinon `syncConflict.alternate` (sections/blocks) |
| Activations de lignes | LWW par clé + tombstones |
| Stats / tentatives | Merge par id d’événement (pas de doublon) |
| Mastery / knowledge | `attemptLedger` par id ; legacy : somme si timestamps distincts (pas `Math.max`) |
| SRS | Reconstruit depuis le ledger stats (play/recite séparés) |
| Prefs compte | Merge sémantique ; **Wi‑Fi only** + auto-sync restent device-local |
| Workspace generation | Prefer higher `generation` |

## Reprise post-restore (A/B/C)

Hold lot 09 conservé jusqu’à décision **vérifiée** :

- **A** `keep-local` — safety + replace distant vérifié + bump `workspaceGeneration` ; hold levé après succès.
- **B** `take-remote` — safety de l’état *courant* + pull ; rollback vers cette safety ; hold levé après succès.
- **C** `defer` — hold inchangé, usage hors ligne.
- Génération distante > locale → sync pull-only (ancien appareil).

## Sauvegardes cloud privées

- Format `.anychess` (lot 09).
- Stockage `user_private_backups` (distinct de `user_documents`).
- Dedup sur digest docs (pas sur timestamps d’export).
- Rétention soft : ~7 daily + 4 weekly, plafond 14 (application-side).

## UI

Route `/mes-donnees` (lien depuis Paramètres) : statut sync honnête, hold, A/B/C, liste cloud, Wi‑Fi only, lien lot 09 `/sauvegardes`.
