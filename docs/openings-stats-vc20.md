# AnyChess 0.0.8 · Finalisation avant la vc20

## Résumé exécutif

La PR #184 conserve les quatre onglets et la présentation validée. Cette passe clarifie les petits échantillons, rend les tentatives plus faciles à relire et donne au joueur un accès aux erreurs récentes dès les premières séances. Le périmètre des coups par modalité et celui des tentatives multiligne ont été corrigés. La revue produit peut se faire sur les captures. La recette Pixel reste le dernier contrôle avant de produire une APK.

## Ce que voit le joueur

- **Débutant.** Le résumé affiche 86 %, 54/63 au premier essai, 1/1 sans aide et 0/1 parfaite, avec « Peu de données ». Il peut découvrir une ligne vierge ou ouvrir les erreurs récentes même en l’absence de difficulté récurrente. Dans ce profil, la barre jaune à 1 indique un exercice terminé après correction.
- **Régulier.** Les graphiques montrent les tendances et la composition des résultats. La fiche permet de sélectionner une catégorie dans la légende de ses dix dernières tentatives. L’onglet Difficultés sépare les positions manquées de façon récurrente et les dernières erreurs observées.
- **Répertoire.** Les dossiers restent repliables. Un menu court remplace le ruban de tri. Les états ont des libellés colorés et la fiche garde la séquence complète de la variante. Les variantes gardent leurs identifiants fichier et chemin.
- **Tentative.** Le détail affiche le nom de la ligne et distingue mauvais coups, positions manquées, coups révélés, indices enregistrés et solution complète. La position et les coups sont disponibles lorsque l’enregistrement les contient ou que la ligne permet de retrouver la position. Le ressenti est facultatif. Les trois cavaliers modifient uniquement ce renseignement.

## Audit du scénario débutant

| Point contrôlé | Résultat et explication |
| --- | --- |
| Répertoire | 108 lignes, 9 découvertes, 99 non travaillées, 0 acquise. Le répertoire donne l’état actuel. |
| Dernier point daté | 8 découvertes et 0 acquise au dernier point du jeu d’essai. La neuvième découverte provient d’un ancien historique sans date. Le graphique précise le dernier point connu quand il diffère du total actuel. |
| Lignes travaillées | 8 lignes distinctes dans la période. Une ligne peut être rejouée plusieurs fois. L’historique d’une découverte sans date ne lui attribue aucune séance dans la période. |
| Réviser (6) | Le moteur marque six identités de ligne distinctes comme échues dans le jeu d’essai. La projection vérifie le statut SRS à la date du tableau de bord et ne compte une ligne qu’une fois même si plusieurs modes la suivent. Ce nombre est indépendant des découvertes et du volume récent. |
| Précision et modalité | 54/63 = 86 % après arrondi. 30 positions avec échiquier et 33 positions historiques de modalité inconnue, soit 63. La répartition reprend la modalité du premier événement évaluable pour chaque position. Un essai ultérieur ne peut pas la compter une seconde fois. Un coup peut entrer dans la période même si sa session se termine hors période. |
| Qualité | 1 terminé, après correction, donc 1/1 sans aide et 0/1 parfaite. Les 8 interruptions restent hors du dénominateur. |
| Activité | 9 sessions avec activité et 6 minutes. Dans le profil débutant, chacune porte une tentative. Un autre scénario automatisé vérifie 1 session, 2 tentatives et une seule durée. |
| Fiche et difficultés | Depuis le tableau de bord, les difficultés de la fiche reprennent la même période et la même date de référence. Les performances et validations personnelles de la fiche restent cumulées. Depuis un exercice, les difficultés de la fiche couvrent l’historique disponible. |
| Deux mauvais coups sur la même position | Jouer enregistre désormais le nombre de mauvais coups. La position manquée et la présentation restent uniques. Les anciens compteurs de Jouer ne permettent pas toujours de retrouver les répétitions. |
| Solution complète | La demande de solution est affichée séparément du nombre de coups révélés. Elle conserve la priorité Avec révélation lorsqu’un exercice est terminé. |
| Modification du ressenti | La relecture d’un store neuf a révélé que le premier choix pouvait l’emporter sur un deuxième choix local. L’édition remplace désormais le champ de la session existante. Le schéma, les compteurs objectifs et la fusion cloud sont préservés. |
| Détail d’une tentative multiligne | Les mauvais coups et résultats sont attribués à la ligne ouverte. Une durée ou une demande de solution disponible seulement au niveau session n’est pas réattribuée à une ligne. |
| Erreurs ponctuelles | La liste présente jusqu’à cinq positions récemment manquées, à raison d’une entrée par tentative et par position. Le seuil récurrent reste trois présentations distinctes. |

« Peu de données » utilise deux seuils visuels existants. En dessous de 10 exercices terminés évaluables, le volume d’exercices reste présenté en fractions. En dessous de 30 positions évaluables, la précision s’affiche également sous forme de fraction dans le résumé. Aucune couleur n’attribue une note de performance à un pourcentage arbitraire. Les couleurs catégorisent les résultats, les états et les actions. Elles n’entrent dans aucun calcul pédagogique.

## Captures avant/après

Les images sont prises dans Chromium à partir des routes de statistiques React Native Web. L’environnement injecte des sessions de test par les interfaces de lecture. Pour le test de ressenti en navigateur, le banc conserve la sélection après rechargement avec son stockage local de test. Les tests métier exercent aussi le vrai store avec un stockage mémoire. Les données de test restent dans le banc de rendu.

| Vue | Avant · PR #184 au SHA `da7e060` | Après · finalisation |
| --- | --- | --- |
| Résumé débutant | [Avant](openings-stats-dashboard-captures/implementation/beginner-resume.png) | [Après](openings-stats-vc20-captures/beginner-resume.png) |
| Progression débutant | [Avant](openings-stats-dashboard-captures/implementation/beginner-progression.png) | [Après](openings-stats-vc20-captures/beginner-progression.png) |
| Ouvertures | [Avant](openings-stats-dashboard-captures/implementation/regular-ouvertures.png) | [Après](openings-stats-vc20-captures/regular-ouvertures.png) |
| Erreurs ponctuelles | [Avant](openings-stats-dashboard-captures/implementation/beginner-difficultes.png) | [Après](openings-stats-vc20-captures/beginner-difficultes.png) |
| Difficultés récurrentes | [Avant](openings-stats-dashboard-captures/implementation/regular-difficultes.png) | [Après](openings-stats-vc20-captures/regular-difficultes.png) |
| Fiche régulière | [Avant](openings-stats-dashboard-captures/implementation/regular-fiche.png) | [Après](openings-stats-vc20-captures/regular-fiche.png) |
| Détail d’une tentative (NaN Coups révélés) | [Avant · NaN](openings-stats-vc20-captures/beginner-detail-tentative-before.png) | [Après · 0](openings-stats-vc20-captures/beginner-detail-tentative-after.png) |
| Ressenti (même compteur) | [Avant · NaN](openings-stats-vc20-captures/beginner-ressenti-before.png) | [Après · 0](openings-stats-vc20-captures/beginner-ressenti-after.png) |
| Un seul point | — | [360 px](openings-stats-vc20-captures/point-isole-360.png) |

Le [dossier des captures](openings-stats-vc20-captures/) contient aussi les vues des deux profils, le calendrier détaillé et les six combinaisons français/anglais × 320, 360 et 412 px. Les scripts de reproduction figurent dans [le rapport de la refonte](openings-stats-dashboard-0.0.8.md). Le mode `filters` du script de capture vérifie les quatre périodes en plus du mode `narrow` pour les largeurs et les langues.

## Validation et limites

| Parcours | Vérification |
| --- | --- |
| Parfaite, après une ou deux erreurs, révélation, solution complète, interruption | Tests métier sur les résultats et leurs compteurs. Le jeu d’essai Chromium ouvre un exercice après correction avec ses coups et son échiquier. |
| Indice | La catégorie Avec aide est testée avec des événements synthétiques. Jouer et Réciter n’émettent actuellement aucun indice pédagogique. Réviser utilise ces mêmes modes. |
| Plusieurs lignes, modalités, idempotence | Tests sur les projections multiligne, les conversions des événements et le store. Le détail de la journée a été ouvert dans Chromium. |
| Découvrir, erreur récente, position difficile | Parcours dans les composants exécutés dans Chromium. La découverte est vérifiée contre les identités de lignes déjà entraînées. |
| Difficulté après trois présentations distinctes | Test automatisé qui oppose trois mauvais coups d’une même présentation à trois présentations manquées. |
| Ressenti | Valeur initialement absente, sélection, modification et relecture testées avec les cavaliers en navigateur et le store sur stockage mémoire. |
| Appareil, texte agrandi, exécution des exercices natifs, persistance SQLite après redémarrage, synchronisation réelle | Non vérifiés dans cet environnement. Aucun émulateur Android utilisable. |

### Exécutions automatisées

- Première suite mobile complète avec serveur local autorisé. **2 591 réussis, 0 échec** avant le renforcement du test de modification du ressenti et les corrections du collecteur Jouer.
- Premier contrôle renforcé après ouverture d’un store neuf. Le test a reproduit l’ancien ressenti qui restait enregistré. Après correction, la relance ciblée a réussi **185 tests sur 185**, puis la deuxième suite mobile complète **2 591 tests sur 2 591**.
- Relance ciblée étendue après correction du collecteur Jouer et de la séparation entre coup révélé et solution complète. **230 tests réussis sur 230**.
- Chromium. Les deux premières exécutions ont buté sur un attribut d’accessibilité DOM attendu par le script. La vérification a été reprise avec la valeur enregistrée et la sélection visible après rechargement. Les exécutions finales ont réussi sur les deux profils, les quatre périodes et les six combinaisons de largeur et de langue, avec **20 captures**.
- Le typecheck a réussi. Suite mobile après correctif NaN « Coups révélés » : **2 596 tests sur 2 596** avec **0 échec**.
- Correctif Cursor (post-Codex) : `fullSolutionRequested` absent (`undefined`) passait dans `Number(...)` → **NaN** affiché. Distinction désormais **0** (aucune révélation confirmée) vs **—** (donnée indisponible). Captures avant/après ci-dessus.

En Jouer, les anciens relevés ne permettent pas de reconstruire toutes les répétitions d’un mauvais coup. La recette native doit aussi vérifier les positions effectivement évaluées après une sortie puis un retour dans la théorie. Les projections gardent les positions observables.

### Recette Pixel 8 Pro

1. Vérifier les deux langues, portrait, tailles d’affichage et police agrandies. Contrôler les dates, chiffres, zones tactiles et défilements aux quatre onglets.
2. Vérifier un point seul, une barre jaune à 1, la lecture tactile des effectifs et une journée du calendrier.
3. Faire une parfaite, une correction après un mauvais coup, une après deux, une révélation, une solution complète et une interruption. Comparer les compteurs du résumé, de la fiche et de la tentative.
4. Lancer Jouer, Réciter, Réviser et Découvrir. Vérifier la couleur et la ligne lancées. Terminer plusieurs lignes et comparer sessions, tentatives et durée.
5. Produire trois erreurs sur des présentations distinctes de la même position. Ouvrir la difficulté et comparer position, coup attendu et coup joué.
6. Laisser un ressenti vide, en renseigner un puis le modifier. Fermer et rouvrir, vérifier les statistiques hors ligne puis après resynchronisation.

La PR #184 reste en brouillon vers `major-update/0.0.8`. Sa tête GitHub est la référence exacte de la livraison. Aucune fusion ni APK à cette étape.
