# AnyChess v0.0.8 — Lot 12B : refonte graphique pilote du module Répertoire d’ouvertures

## Mission et contexte

Implémenter la direction artistique **Éclipse Focus** validée par Florian, uniquement pour le module Répertoire d’ouvertures. Le design retenu est hybride : **C (grille de cartes) pour le menu principal des ouvertures ; B (Focus, sobre et épuré) pour l’entraînement, les statistiques, l’apprentissage et les autres écrans de travail.** Les cartes servent à mettre en valeur les menus, les actions et les informations essentielles ; les longues listes privilégient des lignes compactes et des séparateurs fins. Ne pas uniformiser tous les écrans en les transformant en grilles de cartes.

Le dossier de référence contient :
- `CHARTE-ECLIPSE-FOCUS.md` : source normative pour couleurs, hiérarchie et composants ;
- `maquettes/` : 21 références PNG numérotées, à ouvrir et examiner avant de modifier le code ;
- `index.html` : galerie locale des références.

Les données, textes d'exemple, chiffres, états sélectionnés et positions démonstratives des maquettes sont fictifs : conserver les données, fonctions, règles, libellés traduits et conditions réels du produit. Adapter les maquettes aux interactions et états réellement présents. Les maquettes ne sont ni des assets d'interface à afficher dans l'application ni une autorisation de supprimer une fonctionnalité. Si une disposition semble incompatible avec un comportement existant, préserver ce comportement et signaler l'écart.

## Base de travail et garde-fous

1. Repository `FlorianAussedat/AnyChess-V1-web`. Partir du dernier HEAD distant de `major-update/0.0.8`. Vérifier l'intégration effective des lots 01–11, ainsi que l'état de la branche et des PR existantes avant de commencer. Ne pas écraser ni réintégrer à la main des changements en cours. Respecter tous les AGENTS.md applicables.
2. Créer une branche dédiée (ex. `cursor/lot12b-eclipse-focus-openings`) à partir de cette base et une PR **en brouillon** vers `major-update/0.0.8`.
3. Examiner les routes et composants actuels sous `artifacts/mobile/app/openings/`, les composants de répertoire, jeu, lecteur PGN, arbre, stats, communauté et les composants partagés réutilisés. Recenser les écrans, variantes, modales et états (chargement, erreur, vide, invité, hors ligne, accès non configuré).
4. Refonte **graphique et ergonomique uniquement**. Pas de nouvelle fonctionnalité, logique métier, calcul, migration, reset, changement de données ou modification des règles d'accès. Pas de dépendance lourde ajoutée pour le graphisme. Pas de refonte globale de navigation. Conserver les routes, actions, paramètres, raccourcis, testID utiles et comportements existants.

## Architecture graphique

Le projet a déjà `DesignTokens`, `useColors`, un système de composants partagés et Inter. Les auditer et s'appuyer dessus. Ne pas écraser la palette globale actuelle : cela recolorerait le reste de l'application.

Mettre en place une palette et des tokens **Éclipse Focus réutilisables, activés uniquement dans le périmètre Répertoire**. Choisir le mécanisme le plus sûr après inspection (thème contextualisé/variant explicite par route ou composant). Les composants partagés doivent conserver le comportement et l'apparence historiques par défaut en dehors du module. Éviter les forks de composants et les couleurs littérales dispersées. L'accès aux styles doit être stable même pour les modales/portails et les écrans partagés. Gérer le fond de l'empilement de navigation, du contenu, des safe areas et des overlays sans flash blanc/gris clair. Un thème global ne sera envisagé qu'au Lot 12C après validation.

Conserver la police Inter fournie par le projet, les illustrations/mascottes, les pièces, les thèmes d'échiquier et la logique des coordonnées. Les maquettes d'illustration sont rendues avec une police sans-serif de remplacement ; Inter est la référence de production. Appliquer les valeurs de la charte aux clés sémantiques existantes ou introduire des clés bien nommées si nécessaire.

Prévoir des composants réutilisables (ou une variante des composants existants) : en-tête, section, carte, tuile menu 2 colonnes, ligne à séparateur, indicateur chiffré, bouton principal/secondaire/destructif, chips/filtres, badges de maîtrise, barres de distribution, historique des tentatives, graphiques, états vides, modales. Privilégier les composants React Native natifs existants.

## Périmètre et référence écran par écran

| Maquette | Écran / règle |
|---|---|
| 01 | Menu Ouvertures : résumé compact en haut si les mesures réelles sont disponibles, carte ambre Mon entraînement, grille 2 colonnes des six autres entrées. Ne pas rendre le hub dépendant d'un calcul lourd ou réseau pour l'afficher. La gestion PGN reste accessible selon droits existants. |
| 02 | Mon entraînement : programme dans une seule carte, quatre compteurs en lignes, CTA Jouer / Réciter, raisons en liste séparée, échéances compactes. Conserver filtres et options réels. |
| 03 | Réviser : stratégies en liste compacte, sélection lisible, CTA principaux, pool activé. Conserver stratégies et durées/choix réellement disponibles. |
| 04–06 | Apprentissage et dossiers : hiérarchie blanche/noire/non classée, listes, états de maîtrise visibles, activation de révision distincte. Fiche pédagogique : contenu éditorial, positions/liens en cartes ciblées, lecture/édition/import existants. |
| 07 | Gestion PGN : création, import, recherche, filtres, dossiers et fichiers ; actions existantes et sélections multiples. |
| 08 | Lecteur PGN : échiquier prioritaire, navigation des coups, commentaires/notation/variantes, état d'activation et retour à l’exercice si contexte. Conserver toutes les actions existantes et leurs conditions. |
| 09–11 | Jouer, Réciter, bilan : commandes vocales et clavier prioritaires, progression, assistance, liste des coups, résultat, ressenti AnyChess, actions de fin et activation si éligible. Réciter reste à l'aveugle. |
| 12–13, 19–20 | Statistiques : principaux chiffres dans une composition ouverte, séparateurs de sections, graphiques et historique, filtres stables, onglets Résumé/Progression/Lignes/Difficultés. |
| 14 | Arbre : vues et modes de lecture existants, couleurs sémantiques stables, sélection ambre distincte, fiche du nœud et actions. |
| 15–16 | Progression d'une ligne et détail d'une tentative : résultats, effectifs, historique, SRS, erreurs/positions et assistance selon les données réelles. |
| 17, 21 | Communauté : liste/catalogue, fiche de publication, prévisualisation, publication et mes publications ; état non configuré réel. |
| 18 | Exemples état vide et confirmation : fond sombre, action explicite, distinction destructif. Les deux exemples sont des états indépendants, pas un écran unique à reproduire. |

Inclure toutes les routes et les sous-états existants, même lorsque non représentés individuellement (import, annoter, modification des fiches, choix de variante, recherche, confirmations, publication/preview/mine, erreurs ou chargement...). Ne pas créer de fonctionnalités à partir des éléments conceptuels des références. Voir `CHARTE-ECLIPSE-FOCUS.md` pour les détails.

## Invariants fonctionnels à préserver

- SRS, stratégies de sélection, activation par ligne et états de maîtrise inchangés : un import n'active pas automatiquement une ligne ; l'activation ne se propage pas aux sœurs. Les couleurs ne modifient aucun état.
- Jouer/Réciter : assistance (indices, révélation du coup/de la ligne), variantes alternatives, transpositions, attribution/crédit SRS, accès au cours, analyser, retour à l'exercice parké sans duplication de tentative, bilans identiques en comportement. Réciter ne montre pas le plateau pendant l'exercice sauf révélations explicitement prévues par les comportements déjà validés (pas de nouvelle révélation automatique).
- Stats : conserver tous les dénominateurs et effectifs corrects ; 1er essai = coups, sans aide et parfaite = exercices ; quatre résultats exclusifs ; historiques 20/10 ; erreurs fréquentes à partir du seuil existant validé (au moins 3 présentations distinctes) et possibilité d'ouvrir la position. Ne pas recalculer les mesures au niveau du composant graphique. Les pourcentages et échantillons faibles/absents restent honnêtes.
- PGN : imports/exports, FEN, RAV, NAG, commentaires, annotations, variantes, tutoriels/fiches, stockage local SQLite et sync/cloud inchangés. Pas de migration SQL appliquée, pas d'activation de services nouveaux, pas de changement Supabase en production.
- Communauté : conserver droits, compteurs, journal d'import, provenance, statut non configuré/erreur/hors ligne et absence de fausses publications. Aucun test qui modifie la production.
- Préserver le chargement rapide du hub (navigation immédiate ; données lourdes asynchrones), les listes longues et gros répertoires (1 000 / 5 000 lignes). Éviter les recalculs ou rechargements déclenchés par les styles.
- Tout hors du module reste visuellement et fonctionnellement identique (accueil, partie classique, tactiques, mémorisation, vision, culture, paramètres, utilisateur, records). Si une route partagée est ouverte depuis Ouvertures, appliquer la variante seulement si le contexte le justifie, sans affecter les autres usages.

## Plan d'implémentation (une PR, étapes vérifiables)

1. Audit des fichiers, inventaire des routes, risques de régression et capture de référence.
2. Tokens scoppés, primitives et modes de sélection. Vérifier hors périmètre immédiatement.
3. Menu en grille + entraînement, révision, apprentissage/dossiers/gestion/fiches.
4. Jeu, récitation, lecteur, assistance et bilans.
5. Statistiques, arbre, communauté, modales et états particuliers.
6. Passe finale mobile : contrastes, lisibilité, espacements, translation FR/EN, tailles d'écran, gestes, scroll et clavier, données réelles, performances.

## Critères d'acceptation et vérifications

- Reprendre l'identité validée : fond #10141D, ambre #DDA047, cartes #1D2635, gris bleutés ; pas de nouveau style par écran.
- Contrôler FR et EN, largeurs 320, 360, 412 dp (Pixel 8 Pro en priorité), tailles de texte augmentées, zones de toucher d'au moins 44 dp, orientations prises en charge par le projet, libellés non tronqués, scroll et clavier. Conserver les safe areas Android, barre système et navigation.
- Prioriser l'échiquier et les commandes essentielles dans les exercices, sans imposer un verrou de hauteur qui coupe les contenus. Les vues longues sont des ScrollView/listes appropriées. Aucun flash blanc, y compris modales et état chargement.
- Fournir des tests et captures comparables avant/après des écrans principaux, et des cas non nominal (vide, invité, erreur, hors ligne, révision non activée, catalogue non configuré et écran partagé hors périmètre).
- Exécuter typecheck, lint si configuré, tests ciblés (notamment i18n, stats, SRS, assistance, variante, PGN, arbre, sync et community), tests de non-régression existants pertinents, puis suite mobile si possible. Ajouter des tests pertinents pour l'isolation du thème et les nouveaux composants. Ne pas affirmer qu'un test a passé s'il n'a pas été exécuté.
- Générer des captures **du rendu réellement implémenté**, avec exemples reproductibles, et distinguer rendu web de vérification Android native. Ne pas présenter les maquettes comme des captures d'application.

## Livraison

Créer/pousser la PR brouillon et remettre :
- lien PR, branche, SHA de base et HEAD, liste des écrans traités et des écrans/états restant à vérifier ;
- rapport des différences visuelles avec les références, décisions d'adaptation et limitations ;
- captures avant/après en FR/EN et tailles testées, dont une preuve de non-changement des autres modes ;
- résultats de tests et checklist de recette Pixel (y compris volume et hors ligne).

**Ne pas fusionner, ne pas bump versionCode, ne pas lancer EAS ni publier d’APK, ne pas entamer le Lot 12C, ne pas déployer/migrer Supabase sans validation séparée.** Attendre le retour de Florian sur les captures ; préparer ensuite une APK Preview autonome pour la recette Pixel sur autorisation. Le Lot 12B constitue un pilote à valider avant toute généralisation.
