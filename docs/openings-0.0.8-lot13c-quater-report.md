# AnyChess 0.0.8 · Lot 13C quater — clôture + Preview vc29

Base vc28 : `cc0499cb07dcf9455e4405119a007a18b4144c07`  
Branche : `cursor/lot13c-quater-revision-score-252d` · PR #220  
Package Preview : `com.anychess.preview` · **versionCode 29**

## Décisions produit (acceptées)

Barème, éligibilité 18 h, crédits partiels, score commun Jouer/Réciter : inchangés.  
Sauvegarde / sync du journal de score : **reportées au lot 13D** (avertissement Sauvegardes conservé).  
Pas de chantier stockage 0.0.9 ni migration Supabase production.

## A. Projection SQLite incrémentale

- `flushScore` n’écrit que les lignes touchées : lecture des événements de la ligne, `DELETE`/`INSERT` ciblés dans `score_results`, meta `event_count` dans la même transaction.
- Reconstruction complète (`rebuildScoreProjection` / `ensureProjection`) réservée à la récupération (meta absente ou `event_count` divergent) et migration.
- Adaptateur Expo : `withTransaction` bascule les écritures sur le handle `txn` de `withExclusiveTransactionAsync` (pas la connexion externe).
- Sérialisation : file `journal.tail` par propriétaire.
- Pending mémoire retiré seulement après commit durable des inserts.
- Interruption mid-projection : rollback des `score_results` ; le journal d’événements reste canonique.
- Échec de lecture total : exception (`scoreReadFailed`), jamais un faux score à zéro.

## B. Benchmarks pipeline réel (Node + adaptateur de test)

Source : `docs/lot13c-quater/node-benchmarks.json`  
(`appendScoreEvent` / `flushScore` / `loadScore` / `rebuildScoreProjection`)

| Opération | 1k épisodes | 10k | 100k |
|-----------|-------------|-----|------|
| rebuildScoreProjection | ~27 ms | ~254 ms | ~2573 ms |
| append+flush (1 événement, ligne locale) | ~0,7 ms | ~0,3 ms | ~0,5 ms |
| loadScore hub après append | ~4 ms | ~39 ms | ~482 ms |

Coût résiduel : `scorePresentation` charge encore `openingStatsStore.loadAll` puis filtre à la ligne avant pédagogie/SRS.

## C. Vérifications automatisées (cette passe)

- `pnpm run test:opening-score` → 18/18
- `pnpm run typecheck` → OK
- Régressions ciblées Stockfish / Lot 06 / layout / activityDefaults / openings SQLite → OK
- Aide utilisateur : délai **18 heures** explicite (barème RevisionScore)
- Régressions vc28 documentées ; aucune nouvelle régression score acceptée

## D. Sauvegardes

Écran Sauvegardes : `backup.scoreLocalOnly` (FR/EN) — journal SQLite hors fichier.  
Exigence 13D : pièce jointe / sync du journal (contrat `attachments['opening-score-journal.v1']` ci-dessous).

```ts
attachments?: {
  'opening-score-journal.v1'?: {
    ownerId: string;
    encoding: 'sqlite-gzip-base64' | 'events-json-gzip-base64';
    digest: string;
    payload: string;
  };
};
```

## E. Recette graphique

Huit maquettes 13C quater : à comparer sur appareil (non livrées dans le dépôt).  
Captures web de préparation : `docs/lot13c-quater/captures/` — **ce n’est pas une recette Pixel**.

Écrans à valider sur vc29 : Accueil Ouvertures, Progression > Score, Historique ligne, Bilan, Score par ouverture, valeurs négatives, explication barème (18 h).

## F. Preview vc29

Chaîne GHA validée vc28 : build `48705288420`, publish `48707928260` — workflow `preview-apk.yml` non modifié.

Lancement unique proposé (si `workflow_dispatch` autorisé) :

- `mode=build`
- `git_ref=<SHA complet sur major-update/0.0.8 après merge>`
- `expected_version_code=29`
- `publish_release=true`
- `run_tests=true`

Contrôles bloquants inchangés (versionCode source, provenance, signature, refus doublon).  
Ne jamais publier un binaire non vérifié.

## Vocabulaire / barème / éligibilité

Inchangés par rapport à la passe précédente (épisode, ligne, +10/+1/−3/−2/−10, plancher −10/ligne, gap 18 h, due SRS pour +1, crédits partiels/withheld sans faux parfait).

## Checklist Pixel vc29

Voir `docs/lot13c-quater/pixel-checklist.md` — cases ouvertes jusqu’à installation APK.
