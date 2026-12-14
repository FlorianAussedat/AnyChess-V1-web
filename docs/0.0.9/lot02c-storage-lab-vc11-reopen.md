# Storage Lab vc11 — Double fermeture à la reprise

## Identité

| Champ | Valeur |
| --- | --- |
| versionCode | **11** |
| SHA | `c61de60c46a4e6a104e002489874ff2bb1bc883f` |
| APK | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc11/AnyChess-StorageLab-arm64-v8a-vc11.apk |
| SHA-256 | `8bc757849bf9c01c6528d5b48e16af82d615e5b88bfa7730db4ff49ffae7497b` |
| Certificat | identique vc1–vc10 (`ea287e0c…6f07`) |

Acquis vc10 (reset SQLite, preuve after_commit durable) **conservés**. L’opération vc10 en cours (op `d035fb6b…`, cursor preuve=100) doit être **reprise sans reset**.

## Cause Pixel vc10

Après force-stop validé, **Reprendre** échouait en `unreadable`, dernière phase `closed`.

Chaîne exacte :

1. `migrationCoordinator` : `await db.close()` → `point('closed')` → `port.reopen()`
2. `NativeLabSession.reopen` rappelait `closeLabConnectionStrict` → second `handle.close()`
3. Handle déjà fermé → `sqlite_handle_expired` → `safeFailure` → **`unreadable`**
4. Le registre ne synchronisait pas `closedAt` après une fermeture native externe

## Correctifs

| Domaine | Mesure |
| --- | --- |
| Close idempotent | `ExpoOpeningsSqlDatabase` / `NodeOpeningsSqlDatabase` : `nativeCloseState` open/closed/unknown |
| Registre | `syncOrCloseLabConnection` — sync si moteur déjà fermé ; vraie erreur native propagée |
| Reopen | une seule fermeture native effective, puis nouveau handle enregistré |
| Point handler | `db: () => session.db` après reopen (plus de handle figé) |
| Reprise | pas de reset ; journal inspecté (`copyCompleteBeforeResume`) ; preuve cursor=100 séparée du cursor validating |
| Diagnostics | `labCapture` sur prepare/resume ; `failedAttempts` durables exportés |
| Rapport UI | durable avant historique ; export preuves + tentatives échouées même avant reprise réussie |

## Protocole Pixel

1. Installer vc11 **par-dessus** vc10 (même package/cert) — **ne pas** Préparer à nouveau.
2. Contrôler armed + preuve cursor=100 + operationId inchangé.
3. **Reprendre la migration** (sans reset) → publication 202, integrity ok.
4. Si échec : exporter rapport (labCapture phase/fn/stack/connectionId).
5. Exporter rapport consolidé vc11.

## Tests hors Pixel

`test:storage-lab` **79/79** · typecheck OK · `sqliteLifecycleVc11` (sync externe, migrate+reopen, rapport durable).

## Hors scope

#230/#231 brouillon · pas Preview/Stable · pas Supabase · pas lot 03 · pas de purge.
