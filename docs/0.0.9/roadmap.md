# v0.0.9 · feuille de route proposée

Lot 01 intégré par #227. 02A fusionné dans `major-update/0.0.9` (#228). 02B intégré par #229. La [qualification synthétique Pixel vc13](lot02c-storage-lab-vc13.md) est terminée. #231 cible la branche de #230, qui cible `major-update/0.0.9`. Les deux PR restent en brouillon. La revue produit du lot 02C reste ouverte. Ordre recommandé 02A → 02B → 02C → 03 → 04 → 05 → 06 → 07 → 08 → 09. Les mesures et les contrôles de récupération commencent dans chaque lot. Le lot 08 les expose à l’utilisateur. La reprise du déploiement serveur reste une décision séparée.

|Lot et dépendances|Objectif et risque principal|Recette et condition d’acceptation|Condition APK|
|---|---|---|---|
|02A · Protection du démarrage, après 01|Retirer le reset, qualifier les deux moteurs, le propriétaire, les journaux et l’accès transactionnel. Risque de blocage préventif sur une ancienne installation.|[Contrat](lot02a-startup-contract.md) et [tests](lot02a-recovery-tests.md). Conservation à chaque coupure, aucune publication en cas d’ambiguïté. Confirmer le comportement natif avant diffusion.|Aucun APK dans ce lot. Recette sur client compatible autorisé uniquement.|
|02B · Architecture SQLite des parties, après 02A|Tables et dépôts par espace dans la base corpus, indices, lecture paginée, journal 02C. Risque de divergence avec les formats existants.|[Rapport](lot02b-report.md), [schéma](lot02b-sqlite-schema.md), [perf](lot02b-performance.md), [contrat 02C](lot02c-migration-contract.md). Fixtures isolées, FK, concurrence, versions futures. Aucun déplacement de source ni bascule active.|Tests locaux. Aucune Preview.|
|02C · Migration et récupération, après 02B|Copie progressive dans une génération isolée, journal SQL, contrôles, publication atomique et conservation des écritures tardives. Risque de panne entre moteurs.|Quota AsyncStorage à 100 %, coupure à chaque lot, deux reprises, identités et digests identiques. Source intacte jusqu’à validation explicite. Aucun nettoyage automatique.|Recette sur espace synthétique isolé. APK seulement sur demande si nécessaire pour tester la mise à jour en place.|
|03 · Imports, après 02C|Unifier bilan par fichier, mois et sélection, séparer préférence et persistance, pagination et contrôle du contenu. Risque de doublons ou d’ouverture d’une partie absente.|Réponses simulées des deux plateformes, lots invalides, interruption et communauté. Bilan réconcilié, relecture à froid, reprises sans doublon ni succès partiel ambigu.|Réutiliser Dev compatible. Regrouper les essais Pixel, aucune livraison autonome prévue.|
|04 · Sauvegardes, après 02A–03|Définir couverture, cohérence, lecture progressive et preuve de remise. Risque de perdre le score ou les écritures concurrentes.|Tests de seuils, lecture indépendante, remise tronquée et rotation retardée. Inventaire exact et digest après réouverture. Aucun repli v1 silencieux. Conserver lecteurs historiques.|Dev existant pour SAF. Regrouper avec 05, jamais distribuer un nouveau format sans lecteur validé.|
|05 · Restaurations, après 04|Prévisualisation, génération isolée, conservation du présent et reprise multi-base. Risque d’écrasement des changements tardifs.|Corpus v1/v2, comptes croisés, coupures à chaque phase et rollback indisponible. Reprise unique, score conforme, écritures plus récentes récupérables et cloud suspendu jusqu’au choix.|Jalon Pixel 02A–05 sur client compatible. Preview seulement si indispensable à la validation autonome et autorisée.|
|06 · Synchronisation, après 05|Révisions, reprise paginée, conflits, changements de compte et générations. Risque de résurrection par ancien client.|Deux clients simulés, mode avion prolongé, pertes d’accusés, ordre inversé, choix local/distant/report. Convergence ou conflit explicite sans double score. Suspendre tout chemin nécessitant un contrat serveur indisponible.|Dev réutilisé, aucun déploiement serveur ou APK par défaut.|
|07 · Gros volumes, après 03–06|Profiler mémoire, I/O, index, rendu et contention. Risque de mesures Node trompeuses.|Comparer trois paliers au [plan](validation-plan.md), distinguer web et Android. Fixer budgets sur appareil avant optimisation. Publier mesures reproductibles, respecter budgets et refus contrôlés sans blocage ni données perdues.|Réutiliser le binaire compatible. Variante de mesure seulement si le mode Dev biaise une décision et sur demande.|
|08 · Diagnostic, après 02C et mesures 07|Rapport par source, libellés stables, estimation explicite et annulation. Risque de diagnostic qui sature lui-même le téléphone.|Stockage vide, plein, illisible et mutation concurrente, FR/EN, session absente. Rapport partiel borné, aucune écriture, aucun secret, aucun undefined. Comparer aux manifestes et fichiers physiques.|Regrouper avec la candidate 09, sans build dédié.|
|09 · Stabilisation, après 02A–08|Recette de mise à jour en place, compatibilité et procédures de secours. Risque de régression de version ou de récupération.|Typecheck et suite mobile, scénarios Pixel/web, archives historiques et reprise à froid. Aucun risque critique ou élevé non traité, SHA et limites documentés, accord Florian sur les écarts.|Candidate Preview uniquement sur demande après validation, même package et certificat, code supérieur à celui installé lors de cette future livraison. Aucune Stable automatique.|

## Décisions de passage

### Fin du lot 02C côté produit

La qualification du moteur en laboratoire permet de préparer les imports. Aucune activation automatique, aucune migration réelle et aucun nettoyage des sources. Avant de proposer une bascule, documenter les résultats suivants sur des copies synthétiques isolées.

- Tester sur Android une installation existante avec bibliothèque historique directe, compressée et fragmentée, quota saturé mais lisible. Vérifier que le journal SQL progresse sans écrire dans AsyncStorage. Si lecture impossible, disque plein ou mémoire insuffisante, conserver la source, signaler la cause et vérifier la récupération à froid.
- Comparer contenus complets et compteurs à volumes courants avec PGN longs, variantes et annotations divergentes. Rejouer invité, comptes stationnés, A → B → A et coupures avant et après publication. Vérifier que les écritures SQLite ultérieures survivent sans retour à la copie historique.
- Vérifier chaque consommateur, y compris lecteur, analyse, sauvegarde, restauration et synchronisation. Suspendre explicitement les chemins incompatibles. Exiger une décision distincte avant activation sur une installation réelle.

### Préparation du lot 03, sans démarrage de l’implémentation

Priorité aux échecs rencontrés sur des volumes courants. Reproduire chaque pipeline sur fixtures avec le backend historique puis le routage SQLite isolé. Distinguer l’erreur de téléchargement, le rejet PGN, le doublon, le quota local, l’échec de persistance et l’échec de navigation. Comparer les résultats annoncés aux identifiants et contenus relus après fermeture.

| Entrée | Cas à préparer | Preuve attendue |
|---|---|---|
| Chess.com | Mois indisponible, réponse partielle, reprise du même mois | Bilan par mois, aucune duplication au rejeu |
| Lichess | Flux interrompu, réponse limitée, nouvelle tentative | Parties confirmées retrouvées, reste à reprendre explicite |
| PGN local | Fichier mixte, parties annotées, erreur de quota au milieu du lot | Motif par rejet, originaux et annotations conservés |
| Communauté | Copie répétée, interruption hors ligne, changement de compte | Provenance et propriétaire corrects, aucune écriture croisée |

Avant de figer la déduplication, arbitrer le traitement des parties aux coups identiques et annotations divergentes. En attendant, conserver les deux contenus. La migration historique reste sans déduplication. Aucun succès définitif ni ouverture automatique sur une partie dont la persistance n’a pas été confirmée.

### Travaux différés

Aucune vc14 demandée. Reporter la réduction de la PSS des très gros corpus, les optimisations SHA-256 supplémentaires, la distinction veille/temps actif et le test à 100 000 parties à une campagne ultérieure selon les besoins. Le lot 07 pourra réévaluer ces sujets sans en faire un préalable aux imports courants. La protection contre les pertes en cas de saturation reste dans 02C.

### Décisions ultérieures

Avant 04–05, choisir périmètre des analyses et favoris, compatibilité des anciens lecteurs, confidentialité, rétention et comportement par défaut pour les ajouts récents. Avant 07, définir les budgets Pixel et le niveau de durabilité web. Avant 09, confirmer la matrice de versions réellement distribuées.

En cas de doute sur l’identité, l’intégrité ou la reprise, conserver les deux états, bloquer la publication et documenter le cas. Aucune reconstruction intermédiaire pour une modification documentaire ou JS testable dans le client disponible.

### Point de décision 02C après la quatrième passe de #233

**Intégration en cours, activation bloquée.** La qualification vc13 du moteur reste acquise. Les services isolés disposent maintenant d’un journal de restauration multi-documents, d’un contrôle après arrêt de processus Node et de transitions de compte synthétiques via CloudSyncEngine. Voir le [tableau de maturité](lot02c-readiness-report.md).

1. Terminer la fabrique native isolée, le branchement des écrans et la barrière commune KV, corpus, bibliothèque et score. Traiter la récupération des copies indisponibles et le coût des éditions par génération.
2. Soumettre séparément la décision de produire une APK de recette isolée après revue de ces protections. Appliquer la [checklist Pixel](lot02c-pixel-checklist.md), sans toucher aux installations existantes.
3. Exiger les preuves de conservation, de reprise, de non-régression et de suspension des consommateurs incompatibles avant de clore 02C. L’activation réelle reste une décision distincte. Les importations du lot 03 et le contrat cloud du lot 06 restent différés.

### Point de décision 02C après la cinquième passe de #233

**B — encore bloqué avant APK de recette.** Coordination commune, mutations ciblées, diagnostic de démarrage et checklist Android sont en place sous Node ([coordination](lot02c-storage-coordination.md), [perf mutations](lot02c-mutation-performance.md), [recette Android](lot02c-android-rehearsal.md)). Reste : package Expo isolé, injection des écrans, gate score/préférences distribués, preuves physiques. Activation réelle toujours refusée. Lot 03 non démarré.

### Point de décision 02C après la sixième passe de #233

**A — prêt pour une APK de recette Android isolée.** Package Expo `rehearsal`, injection des écrans produit, gates score/préférences, session boot synthétique et harnais de frontiers physiques sont en place ([recette Android](lot02c-android-rehearsal.md), [maturité](lot02c-readiness-report.md)). Aucun APK construit : attendre l’accord explicite de Florian. Activation réelle toujours refusée. Lot 03 non démarré.
