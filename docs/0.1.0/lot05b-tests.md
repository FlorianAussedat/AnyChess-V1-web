# Lot 05B — Tests

Les tests utilisent de vraies bases SQLite Node (`node:sqlite`), pas seulement des mocks.

Fichier : `artifacts/mobile/lib/sqlitePreview/__tests__/sqlitePreviewLot05bSyncFoundation.test.ts`.

| Cas | Attendu |
| --- | --- |
| Base vierge | Schéma 2, fondation désarmée, réouverture |
| Base vc5 remplie | Migration, dossier conservé, seconde migration sans effet |
| Migration interrompue | Schéma 1, données intactes, pas de table d’outbox |
| Stockage plein simulé | Erreur, schéma 1 |
| Dossier, partie, commentaire | Annotation persistée, opérations en outbox |
| Renommage avant envoi | Une seule opération pending, même `op_id` |
| Déplacement après `in_flight` | Nouvelle opération |
| Échec d’outbox | Dossier non créé |
| Réouverture | Opérations encore présentes |
| Restauration | `install_id` local rétabli, opération pending conservée en conflit |
| Digest | Inchangé si seules les tables techniques changent |
| Propriétaires | Invité et autre compte séparés ; mutation d’un autre propriétaire refusée |
| Désarmé | Aucune opération |
| Même `op_id`, contenu divergent | Les deux versions restent, statut conflit |
| Séquence après restauration | Trois mutations suivantes, séquences uniques |
| Séquence partagée | Renumérotation, mutation suivante possible |
| Conflit non résolu | Pas de nouvelle opération pending |
| Tombstone puis recréation | Conflit, tombstone conservé |
| Variante | Preview et Dev refusés s’ils ne correspondent pas |
| Interruption | Processus tué après capture, remplacement et réconciliation, deux reprises |

## Résultats de ce lot

- Tests 05B : 17 succès.
- `test:sqlite-preview` : 254 succès Node, 8 succès Metro.
- `test:game-library-sqlite` : 287 succès.
- Typecheck application et typecheck tests : succès.
- Authentification Preview : 50 succès.

Aucune APK n’a été compilée. Aucune mesure appareil n’est revendiquée.
