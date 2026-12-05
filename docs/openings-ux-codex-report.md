# AnyChess 0.0.8 · Ergonomie des ouvertures

Travail à la suite de `c6655839bf10bacbaa01c03b9e70d84a507662a5` sur la branche de la PR brouillon #185, basée sur `major-update/0.0.8`. [PR #185](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/185)

## Audit et choix graphiques

| Écran | Constat sur la version de référence | Présentation livrée |
| --- | --- | --- |
| Jouer | Le réglage Stockfish et plusieurs boutons pleine largeur précédaient l’action de reprise. Le coup attendu et son commentaire se trouvaient après le menu. | Le coup fautif apparaît dans le bandeau. « Réessayer » est l’action principale sous l’échiquier. L’indice et la révélation du coup restent visibles, avec les autres actions dans un menu dépliable. Le coup révélé et son commentaire suivent l’échiquier. Un commentaire long peut se déplier. |
| Aides | Les trois niveaux avaient un poids visuel similaire. Après révélation complète, le premier SAN affiché pouvait être celui du début de la partie. | L’indice surligne la case de départ et affiche un repère partiel. La flèche départ–arrivée est affichée après demande du coup. La révélation complète met en évidence le prochain SAN dans la suite affichée et remonte l’accès au cours lorsqu’il est disponible. |
| Réciter | Cartes de statut, historique haut et trois boutons d’aide empilés occupaient l’espace au-dessus du clavier. Le panneau de fin plaçait les actions après le bilan détaillé et le gabarit d’échiquier. | Le tour et la progression tiennent sur une rangée adaptable. L’historique compact distingue les deux camps, avec les coups récents à portée de lecture. Le commentaire du PGN suit le SAN lorsqu’il existe. La fin présente le résultat et l’action principale avant le ressenti optionnel. La notation jouée reste consultable après la fin. L’échiquier de relecture est monté à la demande. |
| Fin de ligne | La révision en mode Jouer ouvrait un bilan modal, et Réciter utilisait un menu séparé. | Une seule présentation pour les deux modes. « Ligne suivante » depuis une révision, « Recommencer la ligne » depuis un cours. Le menu reprend les actions disponibles du modèle, dont le changement de variante si le cours en contient une autre. Le résultat utilise la qualification existante, un libellé et un repère coloré. |
| Révision | Deux grandes cartes de lancement et la note permanente sur le mode libre repoussaient la liste. | Quatre stratégies en grille, une description pour la sélection active, deux commandes compactes et un accès à la liste des PGN. Les informations de plan restent issues du planificateur. |
| Cours PGN | Les commandes de lancement et d’analyse suivaient la transcription et toutes les variantes. | Les commandes Jouer, Réciter, Analyser et Annoter sont regroupées sous les flèches PGN. L’analyse reçoit toujours le PGN complet et le `nodeId` sélectionné via `openCourseLineInAnalyzer`. |
| Records | L’onglet des ouvertures renvoyait directement vers les statistiques et ne présentait pas les catégories déjà calculées. | Sélecteur pour les catégories ayant des données. L’historique non attribuable a son propre onglet. Les valeurs sont lues dans le modèle existant. |
| Détail d’une tentative | Le fond de la route pouvait hériter d’une surface claire et rendre les textes pâles. La position sélectionnée apparaissait en fin de liste. | Fond Éclipse explicite sur la route et sur l’écran, contraste du libellé assuré par les tokens, position dépliée à côté du coup joué, du coup attendu et des aides. Les compteurs gardent la distinction entre zéro et donnée indisponible. |

## Captures sur données de démonstration

Les captures utilisent Chromium et les composants React Native Web du dépôt. Format principal **412 × 860 px CSS**. Le fond gris du conteneur de démonstration est identique avant et après pour rendre visible l’héritage du fond de la route. Les états de partie dans Jouer sont fournis par une fixture. Le clavier de Réciter est le clavier d’échecs de l’application. Les données PGN et statistiques des captures sont fictives.

| Parcours | Référence | Refonte |
| --- | --- | --- |
| Jouer · erreur | [Avant](openings-ux-captures/avant/jouer-erreur.png) | [Après](openings-ux-captures/apres/jouer-erreur.png) |
| Jouer · coup attendu | [Avant](openings-ux-captures/avant/jouer-coup-revele.png) | [Après](openings-ux-captures/apres/jouer-coup-revele.png) |
| Jouer · fin avec aide | [Avant](openings-ux-captures/avant/jouer-fin-aidee.png) | [Après](openings-ux-captures/apres/jouer-fin-aidee.png) |
| Réciter · clavier, interface EN | [Avant](openings-ux-captures/avant/reciter-clavier-en.png) | [Après](openings-ux-captures/apres/reciter-clavier-en.png) |
| Réciter · indice | [Avant](openings-ux-captures/avant/reciter-indice-en.png) | [Après](openings-ux-captures/apres/reciter-indice-en.png) |
| Réciter · coup attendu | [Avant](openings-ux-captures/avant/reciter-coup-revele-en.png) | [Après](openings-ux-captures/apres/reciter-coup-revele-en.png) |
| Réciter · fin et ressenti | [Avant](openings-ux-captures/avant/reciter-fin.png) | [Après](openings-ux-captures/apres/reciter-fin.png) |
| Stratégies de révision | [Avant](openings-ux-captures/avant/revision.png) | [Après](openings-ux-captures/apres/revision.png) |
| Lecteur PGN | [Avant](openings-ux-captures/avant/cours-pgn.png) | [Après](openings-ux-captures/apres/cours-pgn.png) |
| Records d’ouverture | [Avant](openings-ux-captures/avant/records.png) | [Après](openings-ux-captures/apres/records.png) |
| Détail d’une tentative | [Avant](openings-ux-captures/avant/tentative.png) | [Après](openings-ux-captures/apres/tentative.png) |

États supplémentaires de la refonte · [indice avant erreur](openings-ux-captures/apres/jouer-indice.png) · [ligne complète révélée](openings-ux-captures/apres/jouer-ligne-revelee.png) · [erreur sans solution en Réciter](openings-ux-captures/apres/reciter-erreur.png) · [fin parfaite](openings-ux-captures/apres/jouer-fin-parfaite.png) · [fin depuis un cours](openings-ux-captures/apres/jouer-fin-cours.png) · [Réciter depuis un cours en 320 px, interface EN](openings-ux-captures/apres/reciter-fin-cours-320-en.png) · [commentaire long déplié en 360 px, interface EN](openings-ux-captures/apres/jouer-commentaire-360-en.png).

## Validation

- Typecheck mobile avec `npm run typecheck` réussi. Les 27 fichiers de tests ciblés passent. Ils couvrent les contrats d’assistance, Réciter, la qualification, la révision, les records, le lecteur PGN et les traductions.
- Les deux suites de statistiques PR05 passent isolément, avec 52 tests au total. Le test d’intégration du corpus SQLite passe aussi isolément. Les vérifications ciblées distinctes du câblage des statistiques, de Réciter et de l’analyse PGN passent également.
- Les deux passages de la suite mobile élargie ont terminé à 260 fichiers sur 270. Les relances ciblées des suites de statistiques, de SQLite et du câblage des écrans ont réussi. Six fichiers échouent aussi sur la référence dans cet environnement, pour l’orientation Stockfish, l’intégration de l’hôte d’authentification, la notation d’une finale par le moteur et trois suites historiques de répertoire (`balancedTraining`, `openingFolderTree`, `openingMastery`). Les assertions de présentation devenues obsolètes ont été adaptées et vérifiées dans les tests ciblés.
- Dans Chromium, vérification de « Réessayer » dans le premier écran portrait, de l’ordre bloc PGN puis actions, de l’indice sans SAN complet, de la présence du lien vers le cours après révélation de la ligne, de la révélation explicite de l’échiquier en fin de Réciter, du changement de stratégie, du zéro dans le détail et de la sélection des trois catégories de records. Une fin lancée depuis un cours à variante unique masque « Tester une autre variante ».
- Vérification du différentiel sur les modèles de sélection, les règles SRS et de maîtrise, la qualification, les écrivains SQLite, la structure des records, les identifiants de tentative et le moteur Stockfish. La refonte appelle leurs modèles et lecteurs existants.
- L’environnement dispose de Chromium. Il ne fournit ni appareil Android actif ni émulateur Android. L’export web intégral de la référence s’arrête dans Metro sur la résolution de `wa-sqlite.wasm`. Les captures utilisent le banc React Native Web avec des dépendances de test pour le stockage, la navigation et l’audio. Les zones système Android, le cycle de vie lors des allers-retours et le lancement réel de Stockfish restent à vérifier sur Pixel. Le produit utilise la même palette applicative dans les modes système clair et sombre.

### Points fonctionnels à transmettre à Cursor

- À la référence `c6655839`, le lecteur de cours lit `fileId` à son ouverture. Il n’applique pas encore les paramètres `nodeId`, `pathId` et `ply` de `buildViewCourseHref`. L’accès ouvre le PGN, mais la position initiale exacte reste à raccorder.
- Le parking de Jouer conserve le contrat `ParkedOpeningExerciseAttempt.attemptId`. Le producteur existant est présent, mais la reprise n’utilise pas encore `takeParkedOpeningExerciseAttempt` dans les routes d’exercice. Le retour sans duplication après recréation de l’écran et la restauration des compteurs demandent une vérification fonctionnelle.
- En mode Jouer sans parcours PGN choisi, la révélation complète est affichée quand une continuation est disponible, notamment après une déviation. Le répertoire fusionné ne fournit pas de suite complète déterminée avant le premier écart. L’indice et la révélation du coup restent disponibles.
- En mode Jouer sur répertoire fusionné, les données agrégées peuvent être insuffisantes pour afficher « Parfaite » avec les critères de qualification existants.

## Checklist manuelle · Pixel 8 Pro

- [ ] En portrait avec gestes système, puis une petite hauteur utile, vérifier les zones sûres du haut et du bas et l’accès à « Réessayer », « Ligne suivante » et « Recommencer la ligne » sans défilement superflu.
- [ ] Dans Jouer, vérifier un indice avant toute erreur, une déviation sans révélation, le SAN et le commentaire après demande, la flèche, le prochain coup sur la ligne révélée puis l’accès au cours. Essayer un PGN avec un commentaire court et un commentaire long.
- [ ] Ouvrir les autres actions. Vérifier l’accès à l’éditeur PGN et à Stockfish avec le réglage de force. Refaire le parcours avec l’échiquier masqué.
- [ ] Dans Réciter, saisir un mauvais coup avec le clavier d’échecs ouvert. Vérifier le feedback et l’accès à la saisie, puis demander chaque niveau d’aide. Vérifier que l’échiquier reste absent, y compris après un aller-retour vers le cours.
- [ ] Terminer des exercices dans les quatre catégories. Vérifier le ressenti optionnel, puis révéler et masquer l’échiquier de relecture. Vérifier le parcours depuis une révision et depuis un cours à une puis plusieurs variantes.
- [ ] Activer chaque stratégie de révision. En Manuel, sélectionner les lignes dans les PGN actifs, puis lancer les deux modes.
- [ ] Dans un cours avec variantes et annotations, sélectionner un nœud, naviguer dans le PGN et ouvrir Analyser. Comparer la position et l’historique transmis. Éditer un commentaire et vérifier son retour dans le cours.
- [ ] Ouvrir les catégories de records selon les données présentes. Afficher une tentative avec zéro coup révélé et une tentative ancienne sans donnée correspondante. Afficher plusieurs positions et vérifier qu’elles s’ouvrent sous la bonne erreur.
- [ ] Refaire les parcours en français et en anglais, avec texte Android agrandi et les modes système clair et sombre.
