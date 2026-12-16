# Storage Rehearsal vc3 — Correctif définitif bootstrap Android

## Symptôme (vc2 / Pixel 8 Pro)

Écran **Stockage protégé** — `marker_missing`. Diagnostic réel :

- Package / variante / `productRehearsalDetected` OK
- Cinq clés de préférences produit présentes, marqueur absent
- `rehearsal-openings.db` présent, `owner: null`, `published: false`
- Classification vc2 : `unknown`

## Reproduction

Test `rehearsalBootVc3.test.ts` « Pixel vc2 diagnostic state » :

1. Exactement les cinq clés du diagnostic
2. Aucun marqueur, aucun propriétaire, aucune publication, aucun sceau `fixture.02c`
3. Base openings créée (schéma seul)
4. Enchaînement réel `bootstrapProductRehearsalWorkspace`

Sur le code vc2 non corrigé : `StartupBlocked('marker_missing')`.

## Cause racine

`REHEARSAL_KNOWN_KEYS` ne reconnaissait que schema / guest / fixtureSize / gameLibrary.

Les cinq écritures produit suivantes étaient donc « étrangères » :

| Clé | Origine |
| --- | --- |
| `anychess.audio.voiceEnabled.v1` | `PreferencesStore.writeLegacyMirrors` |
| `anychess.board.coordinatesVisible.v1` | idem |
| `anychess.preferences.defaultVoiceSpeed.v1` | idem |
| `anychess.preferences.user.v1` | `PreferencesStore.writeDocument` |
| `anychess.device.preferences.v1` | miroir Wi‑Fi dans `writeDocument` |

`ensureLoaded()` (via `usePreferences` / `useAudioSettings`) peut persister un document de premier lancement **sans** marqueur. `writeLegacyMirrors` n’était pas soumis à `gateStorageWrite`.

`rehearsal-openings.db` apparaît dès l’inspection (`open()` / `ensureOpeningsSchema`) pendant la classification — fichier vide ≠ preuve de contenu métier.

## Correctifs

1. Allow-list exacte des cinq préférences + validation de format (`rehearsalPreferenceKeys.ts`)
2. Classification `blocked_vc2_preferences` + récupération non destructive (conserve les préférences)
3. Blocage strict si clé inconnue, préférence corrompue, journal de restauration, session cloud, lignes `games` inattendues
4. `PreferencesStore` : sur runtime rehearsal, aucune persistance tant que le marqueur schema ≠ courant
5. Diagnostic enrichi (clés refusées, assessments, tables SQLite, sceau, étape avant blocage)
6. `versionCode` 3 — même package / même certificat que vc1–vc2

## Ordre de démarrage

detect → inspect → classify → stamp/owner → session (migrate/publish) → `loadForStartup` / écrans produit

## Non-régression

Stable / Preview / Dev : `marker_missing` inchangé avec le même résidu de préférences.
Storage Lab non modifié.
