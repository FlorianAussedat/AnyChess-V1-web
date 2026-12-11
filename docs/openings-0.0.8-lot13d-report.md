# Lot 13D · Synchronisation, sauvegardes et recette

Base vérifiée `ba3684236b9f96c192a450834b593a5260c76eb9`, après les fusions #220 et #221.

## Cartographie du point de départ

Les documents privés transitent par `user_documents`, avec propriétaire Supabase et révision conditionnelle. Le coordinateur des lots 09–10 encadre les changements de compte, les sauvegardes et la reprise A/B/C. Les protections distantes ci-dessous sont des propriétés du code et des migrations préparées, à confirmer sur une instance autorisée.

| Données | Backend local et propriétaire | Format, fusion et suppression | Sauvegarde et tests | Risque |
|---|---|---|---|---|
| Dossiers, index PGN et corps | SQLite corpus, espace actif du compte | JSON index et shards par `fileId`. Union par identité, tombstones, variante de récupération pour conflits de contenu | Inclus. Lots 09/10, corpus SQLite, shards | Une page distante manquante doit rester une erreur |
| Variantes, annotations, commentaires PGN | SQLite corpus, même propriétaire que le PGN | Dans le corps PGN. Le comportement de conflit et les révisions de contenu suivent le fichier | Inclus avec le corps. Imports, lots 10/11 | Un changement de texte peut laisser un corps alternatif qui doit rester consultable |
| Fiches et enrichissements | SQLite corpus, compte | Documents sidecar. Fiches fusionnées par bloc, variante de conflit si nécessaire. Enrichissements fusionnés selon le document et ses tombstones | Inclus. Lots 09/10, fiches | Vérifier la cohérence fiche/dossier après restauration |
| Activations manuelles | SQLite corpus, compte | Sidecar par identité de ligne, fusion horodatée et tombstones | Inclus. Lot 03, lots 09/10 | Un téléchargement communautaire doit laisser les lignes désactivées |
| Historique pédagogique | SQLite corpus, compte | Meta et batches mensuels ou shardés. Union par identifiants, filtres et tombstones existants | Inclus. Lots 09/10 et suites openingStats | Dépendance entre meta et lots pendant transfert |
| Maîtrise et échéances | SQLite corpus pour la maîtrise persistée, compte | Ledger de maîtrise fusionné par tentative. Échéances et états adaptatifs reconstruits à partir des tentatives et de la révision du contenu | Sauvegarde des sources. Suites SRS et lots 09/10 | L’ordre et la révision de contenu influencent la reconstruction |
| Journal du score | SQLite séparée par propriétaire et journal invité séparé | Événements par tentative/séquence. Projections dérivées et récupérables | Local sur la base de départ. Suites score SQLite | Un remplacement de génération sans coordination peut réintroduire un journal ancien |
| Provenance et compteur en attente | Stockage KV du compte | Documents syncables, union des entrées, retries idempotents avec sécurité version | Inclus. Lot 11 | Un import valide suivi d’une interruption demande la reprise du compteur |
| Publications, téléchargements, signalements | Tables Supabase communautaires, auteur/lecteur/déclarant | Payload pédagogique allowlisté, digest canonique, version CAS. RPC de comptage et signalement, retrait côté catalogue | Copies PGN privées incluses si téléchargées. Catalogue hors sauvegarde privée. Lot 11 | Vérifier RLS, autorisations RPC et absence de lecture des signalements par l’auteur |
| Préférences et profil | AsyncStorage dans l’espace actif. Réglages téléphone séparés | Documents compte fusionnés par règles métier. Réglages téléphone locaux, dont Wi-Fi uniquement | Réglages de compte inclus. Tests préférences, wifi et isolation | Un refus AsyncStorage peut arrêter la synchronisation des documents |
| Bibliothèque personnelle et traductions | AsyncStorage, espace actif du compte | Documents métier existants, fusion dédiée et suppressions existantes | Inclus. Tests quotas, bibliothèque, lots 09/10 | Capacité AsyncStorage hors corpus. Migration générale 0.0.9 séparée |
| Auth, sessions d’exercice, caches et journaux techniques | SQLite ou AsyncStorage selon la fonctionnalité, durée locale | Jetons et sessions locales, caches calculables, staging de restauration et import réservé à la reprise | Exclus. Tests isolation/recovery | Une opération asynchrone doit garder son propriétaire d’origine |

## Premier incrément disponible

- Validation structurelle des événements vc29 et fusion SQLite par pages de 250. Écriture du journal puis projection selon le contrat de continuité #221.
- Déduplication exacte, y compris si JSONB a réordonné les clés. Une identité divergente conserve les deux variantes dans une table de diagnostic et est écartée du calcul quelle que soit l’arrivée. La métadonnée est invalidée dans la transaction de collision, puis la reconstruction répare les projections.
- Le bonus acquis portant la même échéance SRS exacte est attribué une seule fois par ligne et révision. Les événements vc29 où seule la valeur booléenne est connue gardent leur comportement. Leur échéance historique ne peut pas être déduite sans risque. Le +10 continue de suivre l’ordre déterministe et le délai de 18 heures.
- Un codec interne prépare une pièce jointe portable et vérifiable par SHA-256, liée au propriétaire et à la version. Les exports et restaurations de l’application n’appellent pas encore ce codec.

## Contrat de transport et de restauration à implémenter

Choix proposé pour le transport : journal distant privé par événement, avec identifiant d’ingestion attribué sous sérialisation par propriétaire, pagination bornée et acquittements locaux SQLite. La sérialisation d’ingestion est nécessaire pour qu’un curseur ne saute pas une transaction validée en retard. Des lots de documents immuables réduiraient les requêtes mais compliqueraient la collision inter-lots, la visibilité des pages et la génération de workspace. Une projection distante serait incapable de reconstruire les bonus.

La génération de workspace doit être vérifiée côté serveur pour chaque envoi. La décision A doit publier le remplacement des documents et le nouveau journal sous le même contrat atomique. La décision B doit préparer deux images locales et passer par le journal de récupération du lot 09. La décision C maintient le hold. Un appareil ancien ne doit pas réémettre sa file sous une génération plus récente. La branche ne branche pas encore ces opérations.

Pour `.anychess`, distinguer l’absence de pièce jointe dans un fichier historique, une pièce jointe vide valide et un fichier invalide. Une restauration ancienne conserve le score. Une archive avec un score doit annoncer les données visées dans l’aperçu et préparer la copie de sécurité du score dans SQLite avant application. La phase durable du journal doit rendre la restauration et le rollback rejouables dans les deux backends. L’inventaire et l’avertissement utilisateur restent ceux du format actuel jusqu’au branchement.

## Recette et contrôles

- Baseline `ba368423` : contrôle TypeScript et six fichiers de tests ciblés des lots 09, 10, 11 et score, y compris le benchmark score existant.
- Incrément : tests Node et SQLite sur l’ordre d’arrivée, les doublons, la collision, l’échéance et le digest. MemoryCloud et MemoryCommunityRemote restent des simulations.
- Supabase réel : aucun staging identifié. Docker est joignable dans le Cloud avec autorisation, sans image locale préchargée. La recette A1/A2/B, les vérifications RLS et les migrations du score restent ouvertes.
- Ordre de préparation à vérifier sur un environnement dédié : schéma `user_documents`, migration des révisions, sauvegardes privées, génération, remplacement atomique, communauté. Vérifier ensuite l’isolation et la génération du score avant branchement au client.
- Le SQL communauté prévoit les signalements privés et le compteur RPC-only. Pour la recette, vérifier la lecture du catalogue, le CAS auteur, le refus d’écriture directe, la confidentialité du déclarant et le retrait sans action sur les copies téléchargées.

## Checklist Android et future migration

- [ ] Deux clients du même compte avec score hors ligne, concurrence et convergence.
- [ ] Reprise Wi-Fi, session expirée, fermeture forcée et refus AsyncStorage.
- [ ] Ancienne sauvegarde, nouveau format, corruption, autre propriétaire et interruption à chaque phase.
- [ ] Publication complexe, variantes, FEN, commentaires, téléchargement partiel, provenance et compteur.
- [ ] Confirmer SQLite native, affichage des états et captures sur Pixel.
- [ ] Avant production, valider les migrations et la recette RLS sur une instance autorisée, avec comptes fictifs et mesures sur 10 000 et 100 000 événements.
