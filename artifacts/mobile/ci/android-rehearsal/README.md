# Android emulator CI — Storage Rehearsal (internal)

Automated validation **outside** the Cursor pod (GitHub-hosted `ubuntu-latest` + KVM).  
**Not** a Florian APK delivery. Pixel APKs remain **arm64-v8a**.

## Trigger (without touching `main`)

`workflow_dispatch` only appears for workflows present on the default branch. Until this workflow is on `main` (Florian must approve that separately), run via:

1. Edit / bump `TRIGGER` on `cursor/library-product-02c-252d`, `cursor/sqlite-lot1-atomicity-7282`, or `cursor/android-rehearsal-ci-*`.
2. Push — path filter starts `.github/workflows/rehearsal-android-emulator.yml`.

Optional later: `gh workflow run rehearsal-android-emulator.yml --ref <branch>` once the file exists on the default branch **and** the caller has `actions: write`.

## What it builds

- Rehearsal release APK via `node scripts/build-android-apk.mjs rehearsal`
- `ANYCHESS_ANDROID_ABI=x86_64` (internal only)
- Hermes + Expo SQLite + AsyncStorage + product screens; Supabase off

## Limits

| Topic | Status |
| --- | --- |
| KVM on GitHub ubuntu-latest | Expected present after udev rule |
| Stockfish jniLib | **arm64-only** — analyzer engine limited on x86_64 |
| Vosk | Depends on vosk-android AARs (multi-ABI typical) |
| Scenarios D–J | D = mutate + `am force-stop`; E = sauvegardes; F/G = restore frontier `after_prepare`, exception then real force-stop; H/I = import journal `import.journal.*`, exception then real force-stop and resume; J = same journal cut, real force-stop, then abandon and keep the eight games through backup and restore |
| Repair run | After A, B, D, E, H and I passed on `62d76365`, the push default is `C,F,G,J`. Those four are the failed or not-yet-run scenarios. |
| Cursor bot `workflow_dispatch` | Often **403** — use TRIGGER push instead |
| `android-emulator-runner` `script:` | **Each YAML line is a separate `sh -c`** — keep a single command; pass env via step `env:` |

## Known failure (run 49452154065)

APK build + KVM boot succeeded; recipe failed because multi-line `export` did not persist. Fixed by single-line `script: bash …/run-emulator-recipe.sh`.

## Evidence

Uploaded as Actions artifact `rehearsal-android-evidence-<shortsha>`: screenshots, anonymized logcat, Maestro JUnit, `boot-timeline.ndjson`, `summary.json`.
