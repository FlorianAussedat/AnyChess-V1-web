# AnyChess 0.0.8 · Statistiques d’ouvertures

La branche de travail `cursor/openings-stats-dashboard-252d` part de `major-update/0.0.8` à `36f32b59fe8679cf59760945928e33dc365b8881`. Cette référence descend du build Preview vc19 `b83c42cade42513d1cd13c3b441a9cf1639c9083` et de l’intégration #183. Aucun fichier de configuration native ni de stockage n’a été modifié. Aucune APK n’a été générée.

## Diagnostic vc19 et résultats

| Point | Diagnostic vérifié | Résultat |
| --- | --- | --- |
| Deux graphiques apparemment vides | La largeur était calculée à partir du nombre de dates. Avec 31 points, deux SVG de 868 px dépassaient largement un écran de 412 px. Les données étaient concentrées à droite. | Les SVG mesurent leur conteneur. Les tests dans Chromium vérifient les bords à 320 et 412 px. |
| Axes répétés et dates tronquées | L’axe d’un compte maximal de 1 était divisé en trois puis arrondi. Le texte des dates était coupé par position dans la chaîne. | L’axe des exercices comporte des valeurs entières distinctes. Les dates utilisent la locale. Le profil débutant dessine une barre jaune entre 0 et 1 le jour de l’exercice. |
| Découvertes et lignes travaillées | Les découvertes décrivent le répertoire actuel. Les lignes travaillées décrivent l’activité dans la période. Les anciens historiques sans date peuvent contribuer au premier total. Les lignes simplement prévues dans une session pouvaient gonfler le deuxième. | Les lignes travaillées proviennent des tentatives attribuables avec activité. La courbe de découvertes utilise les traces datées. |
| Sessions et tentatives | La grille d’activité comptait des sessions. Les performances développaient les sessions en tentatives par ligne. Le détail du jour utilisait un troisième chemin de calcul, par session. | La grille garde le volume de sessions. Le détail et l’histogramme reprennent les compteurs par tentative. Un test confirme 1 session multilignes, 2 tentatives, 2 exercices évaluables et une seule durée. |
| Précision et mauvais coups | Une position peut recevoir plusieurs mauvais coups ou corrections. Les événements techniques ne fournissent pas de position évaluable. Le regroupement par jour pouvait recompter la même position si un nouvel essai passait minuit. | Le calcul déduplique les positions avant la répartition en périodes. Les détails conservent les mauvais coups connus. Un test couvre le passage de minuit. |
| Avec ou sans échiquier | L’ancienne vue pouvait afficher une comparaison calculée sur les lignes communes tandis que le chiffre global portait sur toute la sélection. Les anciens événements `review` ne décrivent pas la visibilité de l’échiquier. | Le résumé montre les effectifs du même périmètre et la part historique de modalité inconnue. |
| Historique | Les records insuffisants étaient invisibles. La fiche calculait son taux sans aide à partir du nombre total de cases récentes alors que ces cases pouvaient inclure des interruptions. | La légende distingue pause et résultat inconnu. Les performances de la fiche utilisent leurs propres effectifs évaluables. |
| Difficultés | La détection comptait déjà les présentations distinctes par ligne, révision et position. Un filtre sans événement réaffichait cependant les difficultés de tout l’historique. | La période choisie s’applique. Le taux d’erreur est visible et les détails ponctuels restent dans les tentatives. |

## Comment lire les compteurs

- **Précision au premier essai** = positions réussies au premier essai ÷ positions évaluables. Dans le profil débutant, 54 ÷ 63 donne 86 % après arrondi. Une tentative interrompue peut fournir des positions évaluables.
- **Sans aide** = exercices parfaits ou terminés après correction ÷ exercices terminés évaluables. Dans ce profil, le seul exercice terminé donne **1/1**, et le nombre d’exercices parfaits vaut **0**.
- **Parfaits** = exercices parfaits ÷ exercices terminés évaluables. La priorité reste révélation, aide, correction, parfaite.
- **Calendrier** = sessions comportant une activité. Le jour sélectionné sépare sessions, tentatives, résultats terminés et interruptions. La durée est comptée une fois par session. Lorsqu’une session mêle plusieurs dossiers, l’ancienne durée ne permet pas de la répartir précisément entre eux.
- **Progression** = jours pour 7 et 30 jours, semaines pour 90 jours, mois depuis le début. Les taux utilisent les positions de chaque période. Les jours sans position évaluable laissent des blancs. La courbe du répertoire rejoue les traces datées des lignes actuelles et ne peut pas reconstituer les anciennes suppressions ou tous les états intermédiaires après remplacement d’un PGN.
- **Modèle de données**. Le stockage et les chemins d’écriture restent ceux de la vc19. Jouer appelle `persistPlayOpeningStats`, Réciter `persistReciteOpeningStats`. Réviser prépare la ligne et lance l’un de ces deux modes. La classification de ses nouveaux coups dépend de ce mode. Les anciens événements `review` restent sans modalité. La vérification sur appareil des écritures et de leur persistance après redémarrage reste à faire.

## Captures des composants

Les deux profils utilisent les routes React Native `stats.tsx`, `stats-line.tsx` et `stats-attempt.tsx`, les vraies cartes, les vrais graphiques et les vrais calculs. Le banc de rendu charge des PGN et des événements de test par les interfaces de lecture. Le routeur, les préférences et les stores externes sont raccordés au banc de rendu uniquement. Les profils ne font partie d’aucun chemin de production.

| Vue | Débutant | Régulier |
| --- | --- | --- |
| Résumé | [Capture](openings-stats-dashboard-captures/implementation/beginner-resume.png) | [Capture](openings-stats-dashboard-captures/implementation/regular-resume.png) |
| Progression | [Capture](openings-stats-dashboard-captures/implementation/beginner-progression.png) | [Capture](openings-stats-dashboard-captures/implementation/regular-progression.png) |
| Ouvertures | [Capture](openings-stats-dashboard-captures/implementation/beginner-ouvertures.png) | [Capture](openings-stats-dashboard-captures/implementation/regular-ouvertures.png) |
| Difficultés | [Capture](openings-stats-dashboard-captures/implementation/beginner-difficultes.png) | [Capture](openings-stats-dashboard-captures/implementation/regular-difficultes.png) |
| Fiche | [Capture](openings-stats-dashboard-captures/implementation/beginner-fiche.png) | [Capture](openings-stats-dashboard-captures/implementation/regular-fiche.png) |

Comparaison à 412 px avec les composants du SHA vc19 et les mêmes profils. [Avant · Résumé](openings-stats-dashboard-captures/vc19/beginner-resume.png) · [Avant · Progression](openings-stats-dashboard-captures/vc19/beginner-progression.png) · [Avant · Régulier](openings-stats-dashboard-captures/vc19/regular-progression.png)

La maquette a guidé les onglets courts, le fond bleu nuit, les cartes sans bordure systématique, l’orange d’AnyChess, la mise en avant des effectifs, les petits graphiques et les dossiers repliables. La recommandation est une carte à part, entre le répertoire et les performances. Le profil débutant reproduit 108 lignes, 9 découvertes dont 1 découverte ancienne non datée dans le jeu d’essai, 8 lignes travaillées dans la période, 54/63, 30 coups avec échiquier à 83 %, 33 historiques et 6 minutes. Les 9 sessions synthétiques ont chacune une tentative, dont 8 interruptions et 1 exercice après correction. Le cas multiligne est couvert séparément. Dans un enregistrement historique sans identifiant de présentation par ligne, deux répétitions de la même ligne au sein d’une seule session ne peuvent pas être distinguées. Les captures vc19 fournies ici sont des reproductions Chromium du SHA ancien, les captures originales du Pixel n’étaient pas jointes.

### Reproduire les captures

Avec les dépendances du dépôt installées, depuis `artifacts/mobile` :

```bash
node scripts/stats-preview/build.mjs /tmp/anychess-preview
python -m http.server --bind 127.0.0.1 --directory /tmp/anychess-preview 39829
```

Dans un autre terminal, démarrer une instance Chromium dédiée :

```bash
chromium --headless --remote-debugging-port=33341 --user-data-dir=/tmp/anychess-chromium about:blank
```

Puis lancer les contrôles et captures :

```bash
node scripts/stats-preview/capture.mjs
node scripts/stats-preview/capture.mjs http://localhost:39829/ /tmp/anychess-captures 33341 narrow
```

La deuxième commande produit une [capture en anglais à 320 px](openings-stats-dashboard-captures/implementation/regular-progress-320-en.png). Les scripts vérifient les compteurs du profil débutant, l’existence de la barre jaune, les graduations 0 et 1, la largeur des SVG et le détail interactif de la précision. Ils ouvrent aussi la vue annuelle, [le détail d’une journée](openings-stats-dashboard-captures/implementation/beginner-calendrier-jour.png), la fiche d’une ligne à découvrir et l’échiquier d’une position difficile. Les captures sont prises en navigateur, avec une taille d’écran émulée. Le banc n’inclut pas la barre de navigation globale.

## État des exigences

| Exigence | État |
| --- | --- |
| Quatre onglets compacts et filtres période, couleur, dossier | Réalisée |
| Résumé réordonné, effectifs, recommandations et historique par tentative | Réalisée. Les recommandations de lignes ciblent leurs fiches et leurs boutons Jouer/Réciter. La recommandation de difficulté cible la fiche de la ligne concernée. |
| Trois graphiques, dates locales, point isolé, barre jaune à 1 et comparaison vc19 | Réalisée et vérifiée avec React Native Web. |
| Calendrier mensuel et annuel, unités, détail du jour et résultats | Réalisée. La durée exacte par ligne dans une session mixte reste indisponible. |
| Ouvertures imbriquées, recherche, tri, état, variantes distinctes | Réalisée avec pagination par dossier de 24 lignes. Performance avec 1 000 variantes sur Pixel non vérifiable dans cet environnement. |
| Difficultés à partir de trois présentations et accès à la ligne/position | Réalisée pour les positions que l’on peut reconstituer. La fiche propose Jouer ou Réciter et le plateau quand les données le permettent. |
| Fiche, validations, prochaine échéance et détails des tentatives | Réalisée. La fiche est consultée depuis le répertoire, la difficulté ou un exercice. |
| Ressenti, SQLite, SRS, synchronisation, PGN, Stockfish et Vosk | Chemins de production préservés. Persistance, hors ligne et mise à jour vc19 sur appareil non vérifiables ici. |
| FR et EN, captures reproductibles pour les deux profils | Réalisée dans Chromium. |
| Android, police agrandie et Pixel 8 Pro | Non vérifiable ici. Aucun émulateur Android utilisable n’était disponible. |
| APK avant validation visuelle | Aucune APK générée. |

## Recette Pixel 8 Pro

1. Mettre à jour en place uniquement après validation des captures et disponibilité d’une Preview signée compatible. Relever les compteurs existants, la synchronisation et les variantes PGN avant et après la mise à jour.
2. Ouvrir les quatre onglets en français et en anglais. Tester le téléphone en portrait, la taille d’affichage agrandie et la police Android agrandie. Vérifier les titres, la possibilité de faire défiler les cartes et les cibles tactiles.
3. Rejouer les filtres 7, 30, 90 jours et Depuis le début. Vérifier les axes 0–100 %, la colonne jaune à 1, le détail tactile et les périodes vides. Passer de Mois à Année et ouvrir une journée active, inactive et future.
4. Faire une tentative dans Jouer, une dans Réciter et une lancée depuis Réviser. Terminer, corriger et interrompre selon le scénario. Comparer les détails et les effectifs, fermer l’application puis relire les résultats hors ligne.
5. Tester Découvrir sur une ligne vierge et Réviser sur une ligne échue. Vérifier le dossier, la couleur, la variante et le retour vers la fiche. Ouvrir une position difficile et comparer le coup attendu et le plateau au détail disponible.
6. Vérifier les relectures PGN, Stockfish et Vosk FR/EN, ainsi que la reprise de la synchronisation au retour du réseau.

## Tests

- `npm run typecheck` a réussi.
- Tests métier, libellés FR/EN et raccordements des écrans, **183 réussis, 0 échec**.
- Chromium a généré **12 captures** de l’implémentation et **4 captures** comparatives vc19. Les contrôles du scénario débutant et les interactions sur la courbe de précision ont réussi.
- La suite mobile complète standard a exécuté **269 fichiers de test, 266 réussis et 3 en échec**. Les fichiers en échec couvrent la confirmation web (serveur local refusé par le sandbox) et deux intégrations Stockfish. Ces trois fichiers, relancés séparément avec le réseau local disponible, ont réussi **6 tests sur 6**, dont le contrôle sur 50 positions de finales.
