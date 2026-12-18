# Qualification Android SQLite — Lots 1–2 / Rehearsal vc11 (`cc26ea63`)

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**SHA produit embarqué (APK Pixel) :** `cc26ea63534d1aa177ac161912ac29f505b1e552`  
**Package :** `com.anychess.storage.rehearsal` · versionCode **11** · arm64-v8a  
**APK :** [téléchargement](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc11-cc26ea63/AnyChess-Storage-Rehearsal-0.0.9-vc11.apk)  
**SHA-256 APK :** `d2b6e94b5d3fb12bbf141f4a734e44003a6c7b89a161c6f2537664a48ae1d3b0`  
**Certificat :** `F2:64:A3:FE:…:CC:80` (nouvelle clé ; désinstallation de l’ancienne Rehearsal requise)

Aucune fusion. Aucun changement du `versionCode` Preview. Aucune activation SQLite sur Preview / Stable / Dev. Aucune reconstruction d’APK dans cette passe.

---

## 1. Preuves consolidées — distinguer les environnements

Les résultats **émulateur** et **Pixel physique** ne se substituent pas. L’émulateur est x86_64 (Stockfish arm64 limité). Le Pixel prouve arm64 et Stockfish ; il n’a **pas** rejoué A–G.

### 1.1 Émulateur CI (x86_64) — scénarios A–J

| Scénario | Contenu | Run / SHA | Résultat |
| --- | --- | --- | --- |
| A | Boot / bibliothèque synthétique | [49980932814](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49980932814) · `62d76365` | PASS |
| B | Navigation / lecture | même run | PASS |
| C | Hub Ouvertures | [49988935429](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49988935429) · `91cc08df` | PASS (2ᵉ essai) |
| D | Force-stop réel | run `62d76365` | PASS |
| E | Artefact create `.anychess` | run `62d76365` | PASS |
| F | Exception simulée restore `after_prepare` (pid vivant) | run `91cc08df` | PASS |
| G | Force-stop réel restore `after_prepare` + reprise | [49994082810](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49994082810) · `cc26ea63` | PASS |
| H | Import journal 8/9, reprise sans kill | run `62d76365` | PASS → 109 parties |
| I | Import 8/9 + force-stop + reprise | run `62d76365` | PASS → 118 parties |
| J | Import 8/9 + force-stop + **abandon** + backup/restore des 8 | run `91cc08df` | PASS |

Les scénarios déjà validés n’ont pas été relancés sans cause de non-régression. Les preuves sont réparties sur les runs qui les ont exécutés.

### 1.2 Pixel 8 Pro physique (arm64) — périmètre exécuté

APK Rehearsal vc11 `cc26ea63`, données fictives uniquement. Rapport Florian (validation manuelle positive).

| Contrôle | Environnement | Résultat |
| --- | --- | --- |
| Démarrage : SQLite v1, 100 parties, intégrité OK, handle vivant, écriture OK | Pixel | PASS |
| H — import 8/9, reprise sans redémarrage → 109 parties | Pixel | PASS |
| I — import 8/9, arrêt forcé, écran récupération, reprise → 118 parties | Pixel | PASS |
| J — import 8/9, arrêt forcé, **abandon**, conservation des 8 → 126 parties | Pixel | PASS |
| Vérification « Huit parties J OK » | Pixel | PASS |
| Sauvegarde huit parties J | Pixel | PASS |
| Sauvegarde / restauration personnelle « Personal .anychess OK » | Pixel | PASS |
| Post-restauration : « Huit parties J OK », 126 parties | Pixel | PASS |
| État final : handle OK, écriture OK, aucune restauration ni import en attente | Pixel | PASS |
| Stockfish arm64 — partie classique, évaluation +0,34, profondeur 12 | Pixel | PASS |

**Non exécutés sur Pixel :** A, B, C, D, E, F, G. Ne pas présenter H–J + Stockfish comme une qualification physique complète A–J.

### 1.3 Anomalie non bloquante

Les boutons secondaires de la console Rehearsal apparaissent grisés alors qu’ils restent cliquables. Ergonomie seulement ; n’invalide pas la recette.

---

## 2. Audit — préparation à une future intégration SQLite Preview

Objectif : readiness **sans activation**. Preview reste sur AsyncStorage tant qu’aucune décision explicite n’autorise la bascule.

| Domaine | État | Preuve / risque |
| --- | --- | --- |
| Migration des données existantes | **Partiel** | Moteur journalé + publication atomique prouvés sur fixtures synthétiques (Lab / Rehearsal / Node). `migrateSynthetic` refuse Preview/Dev/Stable (`synthetic_only`). Aucun chemin d’upgrade en place d’une bibliothèque AsyncStorage réelle Preview. |
| Sauvegardes / restaurations personnelles | **Partiel** | `.anychess` + projection live + reprise multi-documents validés Rehearsal (émulateur E/F/G/J + Pixel J). Port workspace requis ; UI boot Preview pour restore workspace encore incomplète vs console Rehearsal. |
| Bibliothèque, dossiers, parties, annotations, préférences | **Partiel** | Mutations ciblées SQLite (dossiers, annotate, delete, add) via store publié. `importPgnText` / persist documentaire → `consumer_suspended` une fois publié. Préférences restent KV (gates pendant ops exclusives). |
| Répertoire d’ouvertures, progression, statistiques | **Séparé / OK moteur** | Corpus openings déjà SQLite (0.0.8). Score / corpus coordonnés en restore workspace. Hors bascule bibliothèque parties. |
| Imports PGN, Lichess, Chess.com | **Partiel / Lot 03** | `addGames` journalé (Lots 1–2, H/I/J). Pipeline produit (`importPipeline` → `importPgnText`) **cassé** sur store publié. Lot 03 non démarré. |
| Synchronisation / compatibilité | **Suspendu / risque** | Sync bibliothèque SQLite refusée (Lot 06). Pas de dual-write permanent. Hydrate cloud court-circuité en Rehearsal. |
| Interruptions / erreurs | **Solide (moteur)** | Journaux migration + import, barrières démarrage, frontiers restore, abandon/reprise. Preuves Node + émulateur A–J + Pixel H–J. |
| Stratégie de retour arrière | **Conservatrice** | Rollback Preview = **ne pas activer**. Après publication `sqlite_v1`, retour KV non prévu comme procédure de récupération. Conservation des sources historiques jusqu’à décision explicite. |

### Blocages avant activation Preview

1. Aucune surface d’activation distribuée : `ANDROID_PRODUCT_REHEARSAL = false` ; migration réelle Preview absente.
2. Aucune preuve d’upgrade en place d’une installation Preview avec données personnelles.
3. Imports produit non branchés sur `addGames` (Lot 03).
4. Sync cloud bibliothèque publiée refusée (Lot 06).
5. Pas de bascule Preview « soft » (feature flag revue) : seulement package / compile-time / runtime Rehearsal.

---

## 3. Garde-fous — Rehearsal ne s’active pas dans Preview / production

| Contrôle | Comportement |
| --- | --- |
| Package | Preview `com.anychess.preview` ≠ `com.anychess.storage.rehearsal` |
| `extra.productRehearsal` | Uniquement variante `rehearsal` |
| `ANDROID_PRODUCT_REHEARSAL` | Littéral `false` dans le code source |
| Runtime | `isProductRehearsalRuntime()` : env client/variant `rehearsal` **ou** identité package / flag peints |
| Breakpoints / coupures import | `rehearsal_only` / no-op hors runtime |
| Console `/rehearsal`, boutons `rehearsal-import-*` | Refusés / masqués hors runtime |
| Boot | Preview → `startLocalWorkspace` + migrations KV ; pas `bootstrapProductRehearsalWorkspace` |
| Preview CI / EAS | `EXPO_PUBLIC_APP_CLIENT=preview` validé ; refuse un autre client |

**Risque résiduel (moyen, hors pipeline officiel) :** un bundle local mal configuré avec env vide pourrait faire charger `.env.rehearsal` par Metro. Les profils Preview EAS/GHA ne sont pas dans ce cas. Les modules Rehearsal sont présents dans le code commun ; la sécurité est le **gated runtime**, pas l’élimination du code mort.

---

## 4. Plan d’intégration court (sans activation)

Ordre concret. Chaque étape exige un GO explicite avant exécution lourde ou livraison Preview.

1. **Clôturer la recette Rehearsal** (cette note) : émulateur A–J + Pixel H–J/Stockfish consignés, périmètres séparés.
2. **Lot 03 — imports produit** : brancher `importPipeline` / PGN / Lichess / Chess.com sur `addGames` + journal ; conserver abandon/reprise ; tests Node puis Rehearsal ciblés (pas de rejeu A–J sans cause).
3. **Chemin de migration réelle (design + GO)** : remplacement contrôlé de `synthetic_only` pour un profil Preview de test isolé ; conservation des sources ; aucun nettoyage auto.
4. **Preuve upgrade Preview isolée** : copie de bibliothèque personnelle sur install de test Preview (pas Stable) ; digests ; reprise à froid ; backup `.anychess` avant/après.
5. **Lot 06 — sync** : protocole paginé pour bibliothèque publiée ; garder le refus cloud tant que non prêt.
6. **Retour arrière documenté** : procédure « rester sur KV » / « ne pas publier » / conservation archives ; pas de dual-write improvisé.
7. **Candidate Preview** : uniquement après GO Florian ; même package/certificat Preview ; `versionCode` > installé ; activation SQLite séparée et explicite.

Hors chemin critique : corriger le grisé trompeur des boutons secondaires console Rehearsal.

---

## 5. Verdict

| Question | Verdict | Argument |
| --- | --- | --- |
| Recette Rehearsal (périmètre Lots 1–2 Android) | **GO** | Émulateur A–J prouvé. Pixel : démarrage, H, I, J, backup/restore personnel, Stockfish arm64 prouvés. Anomalie UI non bloquante. |
| Qualification physique complète A–J | **Non atteinte** | Pixel n’a pas exécuté A–G. Ne pas l’exiger pour clôturer H–J/Stockfish déjà prouvés. |
| Activation SQLite sur Preview / production | **NO GO** | Migration réelle, imports produit, sync et upgrade en place manquent. |
| Prochaine étape (préparer l’intégration sans activer) | **GO** | Enchaîner le plan §4 à partir du Lot 03 / design migration, sans APK Rehearsal ni bump Preview tant qu’un GO dédié ne l’autorise. |

**Travaux réellement nécessaires avant une mise à jour Preview qui activerait SQLite :** points 2–6 du plan, puis GO activation + bump `versionCode` Preview. Une Preview qui ne fait **que** embarquer le code SQLite **désactivé** (gates inchangés) reste une décision séparée et n’est pas demandée ici.

Arrêt pour validation.
