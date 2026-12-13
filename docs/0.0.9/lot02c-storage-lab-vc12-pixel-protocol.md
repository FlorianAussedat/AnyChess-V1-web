# Protocole Pixel minimal — Storage Lab vc12

## Prérequis

- Pixel avec Storage Lab **vc11** (ou antérieur même package) installé.
- APK `AnyChess-StorageLab-arm64-v8a-vc12.apk` (même signature).
- Mode avion recommandé. Aucun compte réel.

## Étapes

| # | Action | Attendu |
| --- | --- | --- |
| 1 | Installer vc12 (maj in-place) | Package `com.anychess.storagelab`, vc=12, git SHA affiché |
| 2 | Vérifier l’environnement | SHA backend OK, sonde PSS liée |
| 3 | Chip **1000** → Lancer la matrice | Préflight OK ; carte Perf : total, copy, verify, SHA×, INSERT×, SELECT×, PSS, db/wal/shm, integrity |
| 4 | Chip **5000** (Recette 5000) → Lancer | Idem ; durée ≫ 1k ; noter ratio temps et PSS |
| 5 | Exporter rapport (fichiers) | Partage système de fichiers ; TXT + JSON complets (pas Intent message) |
| 6 | after_commit (optionnel) | Bannière force-stop **seulement** si armed=true ; sinon « preuve historique / ne pas forcer » |

## Hors scope cette passe

- Matrice 10 000 / 50 000
- Optimisation moteur
- Migration réelle / Supabase / Preview / Stable

## Restitution

Reporter pour 1k et 5k : durée totale, copy/verify exclusifs, top 5 buckets, appels SHA/INSERT, PSS (before/peak/after + interval demandé/observé + samples), tailles db/wal/shm, integrity, digests courts.
