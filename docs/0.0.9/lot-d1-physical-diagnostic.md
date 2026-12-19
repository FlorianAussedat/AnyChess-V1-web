# Lot D1 — diagnostic physique autonome

Candidate diagnostique uniquement. Aucune correction de saturation, aucune sauvegarde, aucune synchronisation, aucun nettoyage, aucune hausse de quota, aucune migration SQLite, aucune écriture Supabase production.

## Provenance

- Branche : `cursor/physical-diag-d1-7282`
- Base : sources vc32 `cursor/preview-vc32-candidate-7282` à `9fb9928d1aa03c5bf4a0380d578c849bf832c1bb`
- Compile SHA vc32 précédemment vérifié : `fc27c5164753a7a400afc77c6fd062385726efd5`
- PR #240 (`cursor/storage-recovery-diag-7282`, `d448c73531747f69c641f120a1f12962cf8a4dd7`) n’est pas la base. Les mécanismes de transfert et de sauvegarde de #240 ne sont pas repris.
- Les trois NO-GO restent en vigueur. Aucune compilation vc33 et aucune fusion sans GO explicite après contre-audit Codex.

## Contre-audit joint

Le contre-audit de la PR #240 et ses trois annexes ont été relus. Les reproductions de diagnostic ont été rejouées sur le code actuel, puis conservées dans `artifacts/mobile/lib/storage/__tests__/lotD1PhysicalDiagnostic.test.ts`.

Couverture observée sur ce code, hors appareil :

- l’entrée partagée lit `nativeStartupStorage`, pas l’adaptateur qui reconstruit les documents ;
- un document partagé de 200 000 caractères donne des blocs référencés sur le backend brut. Un adaptateur qui reconstruit les documents, avec ou sans `diagnoseStorage` dès que la valeur logique dépasse le seuil inline, ne produit pas un inventaire complet ;
- `SQLITE_FULL` est collecté avant le calcul d’hypothèse, sans `no_recent_failure` ;
- une seconde lecture suspendue, une énumération suspendue et une sonde suspendue rendent un rapport avant 1 s ;
- la session n’est pas lue, y compris pendant la passe de stabilité ;
- `getInfoAsync` est appelé avec `(uri, options)` et la base Expo est cherchée sous `files/SQLite` ;
- le panneau est monté sur l’écran de démarrage dégradé et sur `/diagnostic-stockage` ; les paramètres et le compte ouvrent cette route ;
- l’export du rapport lit le résultat du partage.

Limites qui restent : `writes: 0` décrit le chemin du diagnostic, pas les ouvertures natives d’AsyncStorage. `getAllKeys` peut ouvrir la base en écriture côté Android. Aucune mesure Pixel. Le quota effectif n’est pas observé.

Reproductions observées sur #240 avant ce lot :

- adaptateur logique : 24 octets et 0 bloc, contre 166 octets physiques et 1 bloc ;
- bloc actif classé candidat (`referencedCount: 0`, `unreferencedCandidateCount: 1`) ;
- `SQLITE_FULL` enregistré alors que l’hypothèse autonome restait `no_recent_failure` ;
- sonde et énumération suspendues au-delà de 400 ms avec un délai demandé de 50 ms ;
- source sans `getAllKeys` : `inspectStorage.partial === false` ;
- le scan de familles relisait le secret de session ;
- `getInfoAsync` natif Expo exige `(uri, options)`.

## Périmètre livré

- Moteur unique `runSharedPhysicalDiagnostic`, branché sur les paramètres, le compte et l’écran de démarrage dégradé.
- Lectures du backend physique brut, sans reconstruction par l’adaptateur logique.
- Distinction octets physiques, octets logiques et taille des bases.
- Références lues depuis les racines physiques. Inventaire incomplet : blocs protégés, candidats retenus, `cleanupAllowed: false`.
- Sonde fichiers : `RKStorage` et `AsyncStorage` sous `databases/`, bases Expo SQLite sous `files/SQLite/`, WAL/SHM/journal, espace libre, en-tête SQLite de 100 octets.
- La sonde liste `files/SQLite` et mesure les bases de score par propriétaire `anychess-opening-score-<hex>.db`, sans ouvrir SQLite.
- Le rapport publie séparément les tailles AsyncStorage et les tailles des bases d’ouvertures et de score.
- Quota configuré 32 Mio, quota mesuré inconnu tant qu’il n’est pas observé.
- Aucune ouverture SQLite, aucune écriture métier.

## Qualification Android réelle

Ne pas compiler vc33 dans ce lot.

Le workflow Preview APK n’accepte que `main`, `major-update/0.0.8` ou le SHA de confiance déjà listé. Cette branche n’y est pas ajoutée. Élargir la liste de confiance exige une autorisation distincte.

Quand un GO de compilation diagnostique sera donné, après contre-audit :

1. Faire confiance au SHA exact de cette candidate, sans élargir les branches.
2. Dispatcher `.github/workflows/preview-apk.yml` avec `mode=build`, `publish_release=false`, `run_tests=true`, `expected_version_code` seulement après autorisation vc33.
3. Vérifier package `com.anychess.preview`, certificat historique, provenance du SHA.
4. Sur le Pixel encore saturé, lancer le diagnostic physique avant toute désinstallation. Les données actuelles sont sacrifiables ; la mesure de l’installation défaillante passe avant tout reset.
5. Copier le rapport anonymisé. Ne pas purger, ne pas augmenter le quota, ne pas migrer.

Cette machine n’a ni ADB, ni Pixel, ni `/dev/kvm`. La qualification appareil n’est pas exécutée ici.

## Limites restantes

- Le quota effectif SQLite n’est pas mesuré : `max_page_count` n’est pas dans l’en-tête, et un PRAGMA exigerait d’ouvrir la base.
- Les pages et la freelist ne sont lues que si l’en-tête de 100 octets est lisible.
- Le diagnostic ne mesure pas encore le Pixel.
- Les catégories sont nommées depuis la clé, y compris les cinq clés synchronisables qui n’avaient pas de libellé.
- Une énumération refusée produit un rapport partiel dès que la sonde fichiers a mesuré la base.
- Sans `readDirectoryAsync`, la sonde mesure encore les noms fixes, mais le rapport reste partiel : une base de score par propriétaire peut manquer.
- Aucune mesure Pixel. Le quota effectif n’est pas observé.
