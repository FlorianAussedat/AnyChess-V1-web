# Storage Lab vc8 — Interblocage force-stop (correctif urgent)

## Symptôme Pixel (vc7)

- SHA embarqué `343eed9f…`
- Après « Préparer » : phase `inside_batch`, cursor `0`, armed, interrupts `0`, backend `async_v1`, games `0`, UI figée
- Reprise impossible tant que le processus reste bloqué ; après kill, la même lecture DB depuis `point()` recreusait le piège

## Cause

`prepareAndHoldForcedClose` / `resumeForcedCloseMigration` appelaient `readOperationSnapshot(session.db)` dans le callback `point`.

Dans `migrationCoordinator`, `point('inside_batch')` et `point('before_commit')` s’exécutent **dans** `db.withTransaction`. Sur Expo, le handle externe est sérialisé : la transaction occupe la file ; un `getFirst` externe depuis le callback s’ajoute derrière → **interblocage**.

Même risque pour `before_publish` / `publishing`. Après `close`, le handle est expiré (`closed`).

## Correctif

- Classification des stages (`pointDbAccess.ts`) : lectures externes uniquement hors TX et hors `closed`
- Preuves durables **après commit** (`after_commit`) uniquement
- `diagnoseForcedCloseStall` : diagnostic sans 2ᵉ migration
- Reprise **sans reset** pour l’opération armée existante
- Restauration matrice / env depuis l’historique AsyncStorage à l’ouverture
- Tests de file transactionnelle Expo-like + contrat source

## Livraison

| Champ | Valeur |
| --- | --- |
| versionCode | 8 |
| SHA | `95adea32e70225f709fb6fd0cf9956b52775290f` |
| APK | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc8/AnyChess-StorageLab-arm64-v8a-vc8.apk |
| SHA-256 | `1981126fef7a1d832aabffdda085ba5e5eef06bf96e5d926059448dba153b208` |
| Certificat | identique vc7 |

## Procédure de reprise (opération bloquée)

1. Installer vc8 par-dessus vc7.
2. Diagnostiquer le blocage (bouton dédié — pas de migrate).
3. **Ne pas** relancer Préparer.
4. Reprendre sans reset.
5. Exporter le rapport consolidé ; vérifier preuves / digests / absence de duplication.
