# Storage Rehearsal — passe de fiabilisation post-vc5

## Causes corrigées

### 1. `sqlite_handle_expired` après restauration

`RecoveryPort.db` était une **copie figée** du handle. `resumeWorkspaceRestore` / migration ferment et rouvrent via `port.reopen()`, qui mettait à jour la variable locale de session, **pas** `port.db`. Vérify / backup suivants tapaient le handle fermé → `sqlite_handle_expired`.

**Correctif :** `port.db` est un getter ; `reopen` ferme proprement puis remplace le handle courant.

### 2. `lastVerify` sticky (`restorePending` / `writableBlocked`) vs console « Prêt »

Après restore réussi, `restore_intent` est vidé (`''`) mais la clé reste. `inspectDurableStorageBarrier` traitait `map.has('restore_intent')` comme barrière live → `recoverable` forever. Le rapport mémorisait ce `lastVerify` historique alors que la console affichait le verrou process (= aucun) et « Prêt ».

**Correctifs :**
- marqueurs durables non vides seulement (`restore_intent` / `restore_lock`)
- rapport : `lastVerify` (historique + `capturedAtIso`) vs `liveLocks` (process-local à l’export)
- console : barrière durable, verrou process, restore pending, écriture, handle SQLite distincts ; « Prêt » seulement si intégrité + pas de pending/block/expired

## Preuves Node

- Round-trip `.anychess` : parties, coups, dossiers, annotations, ouvertures (export), préférences ; restore ≠ fixture reload
- 3 restaurations successives + verify handle live
- Getter db vs handle fermé
- Barrière vide non sticky
- recovery04 + mutations AsyncLike + androidVariants : verts

## CI Android (Maestro E)

Nouveau bouton console `rehearsal-personal-anychess` : create → drift → restore fichier réel → verify. Scenario E affirme `Personal .anychess OK` + handle live / restore pending non / writable ok, **en plus** des fixtures.

## Contraintes

Pas de vc6 sans preuves Pixel + accord. Pas de fusion, activation SQLite, Stable/Preview/Lab.
