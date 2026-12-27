# AnyChess 0.1.0 — Feuille de route officielle

Chaque lot validé est intégré dans **major-update/0.1.0**. Après le lot 06 complet, une fusion dans **main** pourra être envisagée seulement après une nouvelle validation physique globale et une autorisation explicite du propriétaire. Aucune fusion automatique. Une publication Stable exige une décision distincte.

La nouvelle lignée démarre avec SQLite comme autorité locale. Aucune reprise des anciennes installations AsyncStorage n’est exigée. Les mises à jour de cette lignée doivent préserver les données déjà créées. Dev et Preview ont des identités et des espaces séparés. Le graphisme, les moteurs Stockfish et Vosk et les fonctions historiques sont à préserver jusqu’aux évolutions explicitement validées.

| Lot | Périmètre | Décision ou preuve attendue |
|---|---|---|
| 01 | Fondations SQLite | Validé |
| 02 | Consolidation | Validé |
| 02 bis | Environnements Android | Validé |
| 03 | Authentification | Validé |
| 04 | Sauvegardes cloud | GO fonctionnel Pixel 8 Pro vc5 |
| 04 bis | Fiabilisation finale du stockage | [Corrections et tests](../0.1.0/lot04bis-stockage.md) à revoir |
| 05 | Synchronisation automatique | Convergence de deux clients puis deux appareils, idempotence, conflits, suppressions, reprise hors ligne et coûts |
| 06 | Parité fonctionnelle, répertoires partagés et communauté | Matrice ci-dessous, droits de partage et séparation du contenu privé |
| 07 | Fiabilité et performances | Mesures sur appareil, stockage saturé, mémoire, stabilité et temps de réponse |
| 08 | Finalisation Dev et Preview | Installation, mise à jour, signatures, identité, langues et provenance vérifiées |
| 09 | Refonte graphique | Évolution progressive des thèmes, plateau, fiches, éditeur et analyse sans migration implicite |
| 10 | Qualification finale | Recette globale, risques résiduels, décision explicite de livraison |

## Parité à qualifier

| Domaine | Parcours à préserver |
|---|---|
| Jeu et analyse | Partie classique, Stockfish, cadences, assistance, analyseur, navigation entre coups et variantes. |
| Voix | Dictée et reconnaissance FR/EN, fonctionnement hors ligne, arrêt/reprise, permissions. |
| Ouvertures | Import, édition, dossiers, arbre, étude, récitation, révision intelligente, maîtrise et progression. |
| Bibliothèque | Parties, dossiers, PGN/FEN, commentaires, annotations, import/export, analyse et reprise de lecture. |
| Pédagogie | Puzzles, finales théoriques, défense de nulle, mémorisation, visualisation, quiz, écoute, jeu à l'aveugle. |
| Résultats | Scores, statistiques, records, historique, sessions et règles de crédit. |
| Identité | Création de compte, confirmation mail, mot de passe, profil, avatar, préférences, déconnexion et suppression. |
| Données | Sauvegarde/restauration locale, sauvegarde cloud, synchronisation, séparation des propriétaires. |
| Communauté | Publication, consultation, téléchargement, retrait, signalement et protection des données privées. |
| Présentation | Écrans et graphisme historiques jusqu'au lot graphique, FR/EN, accessibilité. |

Pour chaque parcours, consigner variante, SHA, test, observation sur appareil et réserves. Comparer les traces de révision entre écrans et les règles de crédit des scores. Vérifier la reprise du lecteur après sauvegarde différée et le retour depuis une analyse. Conserver les annotations, variantes et sources PGN dans les échanges.

## Sélection des six documents de la PR #259

[Instantané historique a44f0028](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/a44f0028b3910cc7a70f8190efd041d9b992aae3/docs/audit-sante-architecture). Les relevés historiques restent consultables à cette adresse.

| Source | Décision retenue |
|---|---|
| README.md | Garder les moteurs métier et simplifier les accès aux données par étapes. Vérifier les composants ensemble au SHA livré. |
| donnees.md | Distinguer documents à clés dynamiques, corpus SQL, bibliothèque, historique et scores. Ne pas reconstruire les compteurs officiels à partir d’une vue dérivée. |
| historique.md | Vérifier le graphe avant intégration. La [cartographie actualisée](../0.1.0/contre-audit-independant.md) remplace la liste historique de PR. |
| mesures.md | Au lot 07, relever p50 et p95 à froid et à chaud, sur au moins 30 lancements. Comparer 1 000, 10 000 et 50 000 parties, WAL, temporaires et mémoire JS/native. Les anciens temps Node ne qualifient pas Android. |
| metier.md | Conserver la matrice de parité, les règles pédagogiques et les essais vocaux hors ligne. Vérifier les rôles de publication, retrait et signalement. |
| trajectoire-0.1.0.md | Conserver le périmètre SQLite indépendant et les critères de sortie. Les statuts préliminaires et les prochaines actions sur #258 sont caducs. |
