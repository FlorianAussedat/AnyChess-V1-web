# 05E — Examiner les versions conservées avant de choisir

Point de départ du lot, fusion de #274 sur bcb410ff8d7bcf229382acc4afd8d37fe8d7cdd6. La campagne C04 porte sur le staging. Les volumes au-delà de 100 parties, les sauvegardes segmentées distantes au-delà de 32 Mio et la qualification Pixel restent ouverts.

## Première étape en lecture seule

Le module sync/conflictReview.ts expose les entités ayant des versions conservées, y compris celles issues d’une restauration sans reçu distant. Le compteur donne le nombre de versions enregistrées. Il ne mesure ni les décisions à prendre ni les publications incomplètes.

La liste des entités et celle des versions sont paginées séparément, par défaut à 20 et au maximum à 50. Reprendre avec le dernier élément de la page. Les deux listes excluent les charges. L’ouverture d’une version lit uniquement son contenu, vérifie le compte, la variante, l’entité, la révision, l’opération et l’empreinte. Une erreur impose de relire la liste. Une suppression se reconnaît au type d’opération, jamais au texte vide.

Les pages reflètent la base à chaque lecture. Repartir de la première page après synchronisation ou restauration. L’ordre de lecture ne donne aucune priorité. Conserver séparément le conflit initial et le dernier état distant suivi par le moteur. Une nouvelle version peut arriver après affichage.

## Suite et critères de validation

Reprendre les onze cas de [la matrice 05A](lot05-conflits-restauration.md).

- Cas 1 et 9. Deux imports indépendants doivent survivre, même à empreinte égale.
- Cas 2 et 3. Proposer de conserver les deux versions. Vérifier la cible du commentaire et préserver la suppression en conservant la modification sous forme de copie si nécessaire.
- Cas 4, 5 et 8. Fusionner les champs indépendants, refuser les cycles et protéger les enfants modifiés avant toute suppression de dossier.
- Cas 6 et 7. Préparer les contrats des domaines à venir pour l’union des tentatives et la fusion des préférences par champ. Garder le choix Wi-Fi local.
- Cas 10 et 11. Rejouer les retours tardifs avec suppression encore connue puis expirée, horloges décalées et modifications locales non publiées.

Avant toute résolution, vérifier à nouveau la session, l’époque de restauration, la cible, toutes les versions et la révision distante. Tester l’arrivée d’une troisième version pendant le choix. Valider ensemble la décision, les écritures métier et l’outbox. Interrompre avant et après validation, puis vérifier deux redémarrages, l’expiration de session et la perte d’acquittement. Aucune décision implicite par date.

Cette étape ne branche aucun écran, ne tranche aucun conflit et ne modifie ni schéma ni activation produit.
