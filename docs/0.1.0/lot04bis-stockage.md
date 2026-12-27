# Lot 04 bis — Stockage et reprise

## Références et consolidation

Le propriétaire a validé le parcours Pixel 8 Pro sur com.anychess.next.preview vc5. Le tag annoté [preview/0.1.0-vc5](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/preview/0.1.0-vc5) désigne les sources 1b35f08f217795f6c2ed7ce8223f5a05e55d9e89. Aucune release n’a été créée. Le workflow APK de ce commit est manuel et le workflow Supabase ne cible que certaines branches. La base 843350dc65a120481c4790c88798b078c075edd0 diffère de cette compilation par quatre documents.

La branche officielle major-update/0.1.0 conserve les avances rapides depuis #242 via #245, #246, #248 à #255, #257, #258, #260, #261, #262, #264 puis #266. Ces 17 PR ont été fermées après intégration. Voir le [contre-audit historique](contre-audit-independant.md) et la [trajectoire actuelle](../audit-sante-architecture/trajectoire-0.1.0.md). Le brouillon #259 reste distinct car il conserve les inventaires détaillés et mesures des branches historiques. #263 demeure dans main. #267 reste le travail indépendant de Cursor.

## Journal cloud

Le format des phases candidate, active-moved et swapped est inchangé. Le journal publié reste la référence pendant l’écriture du fichier voisin .tmp. Après synchronisation du fichier si disponible, le protocole compare la relecture au texte attendu et vérifie la structure. Il renomme ensuite le temporaire sur le journal sans supprimer la destination, puis synchronise le répertoire si disponible. Les erreurs remontent. Une phase temporaire seule ne décide jamais d’un échange.

Dans expo-file-system, la méthode moveAsync de FileSystemLegacyModule.kt appelle File.renameTo pour les URI file locales et signale un échec si le renommage échoue. Le temporaire et la destination partagent le même répertoire interne. Le renommage local sur Android/Linux permet le remplacement atomique. Le chemin SAF par copie est exclu. writeAsStringAsync ferme son flux. Expo Legacy n’expose pas de fsync du fichier ou du répertoire. La coupure électrique reste une limite distincte de la mort du processus. Le port Node synchronise les deux.

Avant d’ouvrir une base de compte, la reprise compare le chemin au chemin dérivé du propriétaire. Un journal vide ou illisible est distingué d’une absence. Si la base active manque et que la famille .cloud-pre-restore est récupérable, la reprise réunit ses fichiers annexes, valide l’identité et l’intégrité, puis republie une décision de retour avant de déplacer la base. Un état ambigu bloque l’ouverture. Conserver les fichiers et copier le code affiché. Ne pas réinstaller. Un échange non adopté reste journalisé. Une erreur de rechargement après adoption signale que la copie a déjà été appliquée et ne propose pas de restauration immédiate.

### Preuve avant et après

La sonde initiale a été rejouée sur 843350dc avec deux fichiers SQLite synthétiques. Les tests permanents utilisent deux espaces de compte SQLite et la validation métier. Le processus enfant s’arrête sans dérouler les gestionnaires d’erreur immédiatement après déplacement de la base locale. Avant correction, la panne visait le journal publié. Après correction, elle vise le temporaire. Les scénarios legacy reproduisent aussi les dommages directs de vc5.

| Injection | Avant | Après, premier démarrage | Deuxième démarrage |
|---|---|---|---|
| control, avant écriture | rolled-back | rolled-back | idle, originale vérifiée |
| empty, zéro octet | idle, active absente | rolled-back | idle, originale vérifiée |
| partial, 12 caractères | journal_unreadable, active absente | rolled-back | idle, originale vérifiée |
| legacy-empty, legacy-partial, legacy-absent | Ancien format endommagé ou perdu | Famille précédente validée et restaurée | idle, originale vérifiée |
| Avant et après renommage de phase | Non mesuré | rolled-back | idle, originale vérifiée |
| swapped publié | Non mesuré | completed, copie distante validée | idle, ancienne base conservée |

Les redémarrages des tests réinstancient le runtime Node sur les mêmes fichiers. Les tests injectent également ENOSPC, une écriture incomplète, un refus de renommage, des erreurs de synchronisation, une panne d’adoption, une interruption après adoption et une erreur de réouverture. Aucun résultat ne détermine la cause de la fermeture vc4.

## Empreinte et doublons

Le format v1 reste compatible avec vc5. La projection ordonnée RESTORABLE contient les 12 tables et 91 colonnes. Le contrôle utilise sqlite_master et table_xinfo. Les tables internes réservées sqlite_* et la disposition physique des pages ne font pas partie du contenu. Il n’y a actuellement aucune exclusion métier dans EXCLUDED. Chaque exclusion future requiert une justification non vide. Le test compare la référence calculée sur 843350dc, modifie chaque colonne et contrôle l’ordre et les valeurs nulles. Une extension non classée fait échouer ce contrôle sur les DDL du produit. En exécution, elle suspend uniquement la comparaison logique. Le SHA physique reste obligatoire.

Au lot 05, décider séparément du contenu métier, des révisions de conflit, de la file sortante et des curseurs propres à chaque appareil. Ne jamais inclure automatiquement les états de transport. Toute modification de sens de l’empreinte exige une nouvelle version avec tests des anciennes copies.

Une correspondance physique ou logique identifiée est relue et contrôlée par taille et SHA avant confirmation. Une absence ou une corruption interrompt la confirmation. Aucune réparation distante automatique. La recherche considère les empreintes connues avant les anciennes copies vc4 sans empreinte. Ces dernières peuvent encore nécessiter plusieurs transferts.

## Validation ciblée sur appareil

Ces essais restent obligatoires pour la [recette consolidée de fin du lot 05](lot05-recette-consolidee.md). Conserver la vc5 sur le Pixel jusqu’à cette campagne. Réserver les injections de panne à un appareil de test.

1. Mettre à jour vers la Preview instrumentée de même signature. Restaurer une copie vc5 dont les dossiers et annotations diffèrent de la base courante. Vérifier la publication successive des trois phases et deux redémarrages.
2. Avec des points d’arrêt de test, arrêter le processus pendant l’écriture temporaire puis après publication de swapped sur deux essais distincts. Vérifier respectivement l’ancienne puis la nouvelle copie, les annotations et l’absence d’espace vierge après deux démarrages.
3. Simuler un refus d’écriture par manque de place sur le temporaire. Vérifier la conservation de la famille locale, le diagnostic copiable et la reprise après libération d’espace. Ne pas saturer le téléphone personnel.
4. Provoquer un échec du rechargement après adoption sur données jetables. Vérifier le message et l’absence de nouvelle restauration au redémarrage.

## Réserves planifiées

| Lot | Travail restant |
|---|---|
| 04 bis, qualification | Essais Android ciblés ci-dessus. Évaluer un port natif avec fsync si la résistance aux coupures électriques devient une exigence. |
| 05 | Deux clients puis deux appareils, invalidation des curseurs après restauration, conflits, mutations atomiques et réponses perdues. |
| 06 | Parité des parcours et rapprochement ciblé des assertions de confirmation #263. |
| 07 | Rétention, espace libre, nettoyage des temporaires, rapprochement prudent des objets orphelins, pagination, cache des comparaisons historiques et mesures mémoire/réseau. |
| 08 | CI de branche, contrôle des références autorisées pour les builds et mises à jour signées. |
| 10 | Qualification globale et décision de production. |

## Contrôles exécutés dans artifacts/mobile

Node 24.19.0 et pnpm 11.25.0, sans accès à un compte réel.

- `pnpm run typecheck` a validé les configurations application et tests.
- `pnpm run test:sqlite-preview` a validé 259 tests SQLite/Android et 8 tests Metro, sans échec ni test ignoré.
- `node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test lib/cloud/__tests__/{authFlow,authReliability,previewAuth}.test.ts` a validé 46 tests d’authentification dans Bash.
- `pnpm run check:android-pipeline` et `pnpm run check:android-autolinking` ont réussi.

Ces résultats ne couvrent ni une compilation ni une exécution sur Android.
