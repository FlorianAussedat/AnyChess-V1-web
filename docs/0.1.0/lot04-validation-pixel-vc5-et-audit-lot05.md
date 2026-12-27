# Lot 04 — Recette Pixel vc5 et préparation du lot 05

## Décision du 27 décembre 2026

**GO fonctionnel sur Pixel 8 Pro** confirmé par le testeur pour la Preview 0.1.0 vc5, paquet `com.anychess.next.preview`. Les mentions NO-GO antérieures à la recette décrivent la situation avant ce retour. Pas de GO production.

- Source APK : `1b35f08f217795f6c2ed7ce8223f5a05e55d9e89`.
- SHA-256 communiqué : `b3dedcb1aa1933d2b9ce50ac603d25fd7cf56d2cfdbac753beba5152a68cbc9e`.
- Revue de #266 au commit `2b6bb13301550097c68a4f888dce6e41cd892d45`. Seuls trois documents diffèrent du commit compilé.
- Preuve : confirmation utilisateur du parcours physique. Pas de nouvelle exécution Android indépendante, de Logcat ou de relevé détaillé vc5 joint. Aucun résultat GitHub Actions renvoyé sur les deux SHA.

| Parcours | Résultat rapporté |
|---|---|
| B2 / E2 | Copie inchangée reconnue, nouvelle version après modification |
| D3 | Pas de fermeture rapportée lors de la coupure, données conservées. Cause native de la fermeture vc4 non établie |
| E4 | Séparation confirmée. Le signalement initial vc4 avait été retiré |
| Réinstallation | Copies retrouvées après désinstallation et réinstallation sur le même Pixel |
| Restauration | Données récupérées et conservées après redémarrage |

La [trajectoire proposée dans #259](https://github.com/FlorianAussedat/AnyChess-V1-web/blob/a44f0028b3910cc7a70f8190efd041d9b992aae3/docs/audit-sante-architecture/trajectoire-0.1.0.md) est un brouillon distinct. Pour satisfaire toute sa matrice de sortie, compléter les preuves suivantes avant qualification élargie.

1. Sur deux appareils de test avec le même paquet Preview et le même compte de test, créer un dossier, une partie et une annotation sur A. Restaurer la copie sur B, redémarrer et comparer les contenus. Modifier uniquement l’annotation sur B, produire une seconde copie et vérifier son retour sur A avec des données jetables.
2. Vérifier sur un second compte de test que ses seules copies sont proposées. Couvrir le refus des copies étrangères par les tests automatisés du contrat de propriété.
3. Simuler un espace insuffisant durant la préparation, vérifier la lisibilité de la base originale puis la réussite après libération d’espace. Documenter la rétention et la gestion du quota avant diffusion.

## Lot 05 — Audit statique du chemin SQLite Preview

La trajectoire prévoit déjà la synchronisation au lot 05. Garder les sauvegardes versionnées pour revenir à un état choisi, indépendamment de la propagation des modifications.

| Constat au SHA compilé | Décision proposée |
|---|---|
| `CloudSyncEngine.ts` bloque le moteur historique dans le runtime SQLite Preview, indépendamment du drapeau de configuration. | Garder ce verrou pendant les essais. Brancher explicitement le nouveau flux sur le propriétaire actif. |
| `sqlitePreview/guestAccess.ts` écrit les documents `kv_docs` par clé et valeur dans une transaction. Le chemin examiné ne consigne pas de modification distante en attente. | Inventorier les écritures, mises à jour et suppressions. Inscrire la mutation sortante dans la même transaction que la donnée locale. Vérifier également les écritures directes et les éventuels déclencheurs SQLite. |
| `sqliteCloudLogicalDigest.ts` couvre les révisions des parties et dossiers de parties, les annotations et les suppressions. Les domaines n’ont pas tous les mêmes champs. | Vérifier la stabilité des identifiants entre installations et définir une révision par entité. Distinguer identifiant distant, propriétaire, variante, espace local et génération de restauration. |
| `sqliteCloudBackupSession.ts` compare les copies historiques sans empreinte logique en téléchargeant les fichiers. La boucle peut les relire à chaque nouvelle recherche. | Mesurer le volume réseau, mémoriser localement les comparaisons vérifiées par propriétaire, variante, empreinte physique et version logique si nécessaire. Garder le SHA-256 physique pour l’intégrité. |

### Première étape proposée avant activation

- Cartographier par domaine les données synchronisées, les réglages locaux et les documents exclus. Prévoir un test de couverture pour chaque nouvelle table restaurable.
- Commencer avec un dossier, une partie et une annotation. Créer un identifiant durable par opération, une révision serveur attendue et un curseur de lecture. Conserver les suppressions jusqu’à une reprise sûre des clients retardataires.
- Enregistrer localement hors ligne. Au retour du réseau, publier par lots et ne retirer une opération qu’après accusé durable. Rejouer une réponse perdue sans doublon. Ignorer les retours tardifs après changement de compte.
- Pour deux modifications concurrentes de la même annotation, garder les deux versions jusqu’à résolution. Tester aussi suppression contre modification. Une nouvelle installation vide ne doit jamais publier une suppression globale.
- Avant toute restauration manuelle, suspendre les échanges. Réconcilier la copie avec les révisions distantes et les écritures locales en attente avant reprise. Ne jamais republier automatiquement une ancienne base comme état courant.
- Valider sur deux clients indépendants, puis deux appareils. Mesurer requêtes, octets et durée de convergence en ligne, après coupure, redémarrage et changement de compte. Exiger zéro perte silencieuse et zéro opération appliquée deux fois.

Aucune activation de synchronisation, migration distante ou modification du code applicatif dans ce document.
