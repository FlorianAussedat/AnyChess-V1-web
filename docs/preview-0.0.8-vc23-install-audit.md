# Preview vc23 install failure — binary audit (vc22 vs vc23)

## Verdict

Published GitHub APKs **vc22** and **vc23** are PackageManager-compatible for an in-place update.
ADB PackageInstaller session **vc22 → vc23 = Success** on Android 14 and Android 16 emulators
(no `INSTALL_FAILED_*`). The Pixel UI string is a generic failure; it is **not** explained by a
package / certificate / ABI / SDK / zipalign / EAS-toolchain regression between the two APKs.

## Artifacts audited

| | vc22 | vc23 |
|---|---|---|
| Release | `v0.0.8-preview-641df9f` | `v0.0.8-preview-42b9ff1` |
| APK | `AnyChess-Preview-0.0.8-vc22-641df9f.apk` | `AnyChess-Preview-0.0.8-vc23-42b9ff1.apk` |
| SHA-256 | `2ce65cac291c03aade2f12556320e433b6b243d87c997a342a319b58aba56dd4` | `df7063fa62f0c5fc1ab5645b67dd5ce9b9648c86a9bcb82ff3a98a13f9da4347` |
| Size | 210 447 648 | 210 470 320 |
| EAS build | `d7dffc01-4517-4c5d-b1f3-7827b8a3e0af` | `88eb4096-cb74-488d-8a5c-015793a05a60` |

GitHub bytes == EAS artifact bytes for vc23 (`df7063fa…`).

## Comparison (real APKs)

| Check | vc22 | vc23 | Match |
|---|---|---|---|
| package | `com.anychess.preview` | same | yes |
| versionCode | 22 | 23 | higher |
| versionName | 0.0.8 | 0.0.8 | yes |
| cert SHA-256 | `83:CB:…:31:2C` | same | yes |
| Signature schemes | v1=false, **v2=true**, v3=false | same | yes |
| minSdk / targetSdk | 24 / 36 | same | yes |
| compileSdk | 36 | same | yes |
| native-code | `arm64-v8a` only | same | yes |
| extractNativeLibs | true | true | yes |
| zipalign -c 4 | OK | OK | yes |
| ZIP testzip | OK | OK | yes |
| DEX magic/checksum | OK | OK | yes |
| Native `.so` content | 29 libs | identical SHA-256 | yes |
| Manifest XML | — | only `versionCode` differs | yes |
| EAS image | `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57` | same | yes |
| AGP / Gradle | 8.11.0 / 8.14.3 | same | yes |

Entry-level content diffs (expected): `AndroidManifest.xml`, `assets/app.config`,
`assets/index.android.bundle`, `classes.dex`, `assets/dexopt/baseline.prof`.

## ADB reproduction

Host: x86_64 emulator with `libndk_translation` (ABI list `x86_64,arm64-v8a`).

```text
# Android 14 (API 34)
adb install vc22.apk          → Success
adb install -r vc23.apk       → Success
pm dump … versionCode=23

# Android 16 (API 36)
adb install vc22.apk          → Success
adb install -r vc23.apk       → Success
pm dump … versionCode=23

# PackageInstaller session (API 34)
pm install-create -r -S <size>
pm install-write … / commit  → Success
logcat: Update package com.anychess.preview … Retain data and using new
```

Forced controls:

- Downgrade vc23→vc22 → `INSTALL_FAILED_VERSION_DOWNGRADE`
- Low free space (~80 MiB) → `Requested internal only, but not enough space`
  (UI would use the distinct “Mémoire insuffisante” dialog, not the generic string)

## Note on libstockfish.so

`libstockfish.so` is an **ET_EXEC** (static Android binary) with some `PT_LOAD` `p_align=4096`.
All other 28 `.so` files are 16 KB ELF-aligned. With `extractNativeLibs=true` this sets a
16 KB app-compat flag rather than rejecting install on current AOSP. Present in **both**
vc22 and vc23.

## Follow-up (vc24)

Install-only hardening without pedagogy / graphics / Supabase changes:

1. `versionCode` **24** (still > 22 for in-place over vc22).
2. Force Preview release signing **v2 + v3** (vc22/vc23 were v2-only; v3 verified on the shipped APK).
3. Pin EAS Android image to `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57` (no `latest` drift).

Shipped: https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-4a0fe44/AnyChess-Preview-0.0.8-vc24-4a0fe44.apk  
Docs: `docs/preview-0.0.8-vc24.md`
