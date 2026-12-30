# Lot 05D.2B bis — Fiabilisation du banc distant

## Références

| Élément | Valeur |
| --- | --- |
| PR | #274, brouillon |
| SHA audité C02 | `62c93e732a4c9e0082ba842e8f91e3de7dfa6b9a` |
| Base | `major-update/0.1.0` à `fc362d3bd4348324424886e12762ee599de9cee4` |
| Staging | `ovpjzkkqoecqrrvxpygf` uniquement |

C02 a réussi 13 groupes sur 14 après adaptation temporaire. Cette passe intègre les corrections dans la branche. Aucune migration distante, aucun droit ajouté, aucune suppression distante.

## Matrice

| Id | Gravité | Cause | Correction |
| --- | --- | --- | --- |
| I1 | P1 | Chaque campagne créait de nouvelles installations jusqu'à 20 | Créneaux SQLite persistants par compte et variante. Réutilisation du même fichier et du même `install_id`. `quota_exceeded` devient `blocked`. |
| I2 | P1 | Espaces distants partagés, assertions de totaux | Identifiant de campagne et marqueurs `C03-…`. Assertions par identifiant. |
| F1 | P1 | `pending` attendu avant armement ; mauvais index de commentaire | Zéro opération avant armement. Premier coup conservé, second modifié. |
| A1 | P1 | Renouvellement accepté même `unavailable` | `renewed` obligatoire, même identité. |
| A2 | P2 | Déconnexion seulement avant le cycle | Scénario séparé pendant un échange retenu par le relais. |
| V1 | P1 | Base Preview avec transport Dev | Variante posée à la création, l'ouverture, le redémarrage et la sync. Groupes sérialisés. |
| D1 | P2 | Publication différentielle sans accord initial | `initialPublication: 'grant'`, puis une seule opération, puis cycle vide. |
| C1 | P1 | Réimport d'une partie déjà connue | Cas A : deux imports indépendants conservés. Cas B : réimport ignoré. |
| R1 | P1 | Lecture SQLite après fermeture, total absolu | Comparaison des entités avant sauvegarde, après restauration et après refus. |
| S1 | P2 | Isolation Storage absente du banc | Liste et téléchargement refusés pour B. |
| P1 | P2 | Paliers sans contrôle d'identifiants | Identifiants créés revérifiés. Paliers > 100 non lancés sans autorisation. |
| K1 | P2 | Cleanup bloqué sans inventaire | Inventaire en lecture seule. Rien n'est supprimé. |
| L1 | P2 | Le lanceur écrasait les rapports | Un dossier par campagne. Bilan négatif si un groupe requis manque. |

## Cycle de vie des installations

Le contrat actuel garde au plus 20 installations par compte et variante. Une installation inactive depuis moins de 180 jours n'est pas évincée. Au-delà, la plus ancienne peut être retirée pour laisser entrer une nouvelle.

| Option | Avantage | Risque |
| --- | --- | --- |
| Augmenter 20 | Simple | Ne traite ni la perte d'appareil ni les conflits orphelins |
| Évincer la plus ancienne même récente | Débloque une réinstallation | Peut retirer un appareil encore utilisé |
| Révocation explicite par l'utilisateur | Contrôle réel | Demande un parcours produit, hors de cette passe |
| Réutiliser l'identité après restauration | Conserve curseur et acquittements | Interdit de copier l'identité vers une autre base |

**Recommandation.** Ne pas relever 20 dans cette passe. Le produit devra plus tard permettre de révoquer un appareil perdu, conserver l'identité lors d'une restauration de la même installation, et traiter une base neuve comme une nouvelle installation. Une réapparition après 180 jours reste une réconciliation `expired`. Les conflits non résolus restent pour 05E.

Le banc ne contourne pas le quota. Si A Preview est déjà à 20/20, C03 doit réutiliser `ANYCHESS_STAGING_STATE_DIR` contenant les bases déjà enregistrées, ou obtenir une décision séparée sur les installations synthétiques. Sans ces bases, une nouvelle ouverture sera `blocked`.

## Droits DELETE

Le nettoyage client n'est pas nécessaire pour inventorier. SELECT et INSERT suffisent à la sauvegarde et à la restauration. Un DELETE borné ne sera utile que pour une procédure administrative de campagne, après décision séparée. Aucun droit n'est modifié ici.

## Validation

Les tests distants de cette passe n'ont pas été rejoués dans Cursor : pas de clé publiable ni de comptes dans cet environnement. Codex exécutera C03.

Suites locales de cette passe : `test:sqlite-preview` 627 / 627, Metro 8 / 8, bibliothèque SQLite 287 / 287, typecheck, pipeline et autolinking Android, plus auth, lecteur, sauvegardes, 05C et 05D.1.
