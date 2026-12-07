# Éclipse Focus — Charte du pilote AnyChess (Lot 12A → 12B)

**Direction choisie par Florian :** disposition C pour le menu des ouvertures ; B pour entraînement, statistiques, apprentissage et design général. Les cartes sont réservées aux menus, aux actions importantes, aux regroupements qui clarifient une information, aux visualisations complexes et aux résultats. Les longues listes restent épurées, avec séparateurs. C'est une direction graphique, pas une refonte fonctionnelle.

## Palette sémantique
| rôle | Hex |
|---|---|
| Fond de page | #10141D |
| Carte/surface | #1D2635 |
| Surface élevée | #28364A |
| Bordure/séparateur | #303B4C |
| Action primaire / sélection | #DDA047 |
| Texte principal | #F2F0EA |
| Texte secondaire | #A7B4C7 |
| Réussite / acquis | #53BA90 |
| Apprentissage | #79A7DC |
| Fragile / à consolider / erreur | #E18579 |
| Neutre / non travaillé | #8995A5 |

Texte sombre #10141D sur l'ambre et sur les aplats clairs. L'ambre marque action, sélection ou échéance, pas un état de maîtrise supplémentaire. Conserver quatre états de maîtrise distincts (acquis, apprentissage, à consolider, non travaillé), et qualifier séparément l'activation / échéance de révision. Historique de résultats distinct : parfait vert ; après correction ambre ; avec aide bleu ; avec révélation corail. Utiliser aussi libellés/icônes, jamais la couleur seule. Les éléments destructifs emploient le corail avec confirmation explicite. Les couleurs des échiquiers et pièces existantes ne sont pas modifiées.

## Typographie et géométrie
Police **Inter** existante (régulière, semi-grasse, grasse), sans empattements, sans capitales généralisées, sans style décoratif.
| rôle | référence en dp |
|---|---|
| Titre de page | 26–28, gras |
| Titre de section | 18–20, semi-gras/gras |
| Titre d’élément | 15–17, semi-gras |
| Corps | 14–16 |
| Secondaire | 12–14 |
| Indicateur clé | 28–36, gras, chiffres tabulaires si possible |
| Marge latérale | 16 |
| Espacements | multiples de 4 ; 8, 12, 16, 24 |
| Cartes | rayon 14, remplissage 14–16, bordure fine si nécessaire |
| Boutons | rayon 10, hauteur 44–48 au moins |
| Chips / contrôles | rayon 10 ; surface cible adaptée |
| Séparateurs | 1, couleur bordure |
| Zone tactile | au moins 44 × 44 |

Ces mesures sont des repères, pas des dimensions fixes imposées : vérifier les libellés longs, petites largeurs et texte augmenté. Pas de troncature forcée à des fins esthétiques. Pas de gros dégradés, ombres massives, néons ou textures. Laisser respirer l'interface sans créer de grandes zones vides gratuites. Éviter les cartes imbriquées inutiles.

## Règles de composition
- Menu Ouvertures : résumé du répertoire compact (si les données disponibles), mise en avant de l'entraînement, puis grille à deux colonnes. Deux colonnes seulement lorsque les libellés et zones tactiles restent confortables ; adapter de manière responsive. Conserver les points d'entrée et leurs droits.
- Pages de travail : en-tête simple, titres bien identifiés, filtres compacts, une seule priorité visuelle, éléments secondaires peu encadrés. Les sélecteurs et boutons ont un état actif visible. Pas de couleur ambre partout.
- Entraînement : une carte contenant les quatre compteurs **en lignes** ; actions de démarrage sous le programme ; recommandations et échéances en liste.
- Statistiques : chiffres clés grands et lisibles, effectifs explicites, distribution horizontale, séparateurs entre sections, graphiques clairs, cellules d'historique avec icônes, accès aux détails. Garder le modèle de données et les calculs existants, la distinction période/historique et le périmètre fonctionnel.
- Listes/dossiers : regroupement hiérarchique, lignes compactes avec icône, statut et information secondaire, séparateurs ; cartes uniquement pour une fiche importante ou un résumé. Préserver contrôle et navigation de l'arborescence.
- Jeux et étude : échiquier, tour, voix et clavier prioritaires ; aides accessibles et commentaires lisibles. Dans Réciter, conserver l'affichage à l'aveugle. Pas de navigation additionnelle qui détourne de l'exercice. Afficher le bilan et les actions selon leur contexte.
- Arbre : surface distincte pour la visualisation, contour de sélection ambre indépendant des états, légende, contrôle pan/zoom et modes existants. Réutiliser les vues et composants fonctionnels.
- Dialogues/états vides : une action principale visible, état et message précis, danger clairement marqué, boutons et confirmation cohérents ; préserver sécurité et droits existants.

## Références
Les images du dossier maquettes montrent les dispositions souhaitées. Elles sont illustratives (données fictives, typographie de rendu de substitution, exemples de coups et positions, vues scrollables représentées en pleine hauteur). La vraie app conserve sa police Inter et ses composants d'échiquier/mascottes, ses libellés i18n, ses événements et ses fonctionnalités. Les formulations et données de démonstration ne sont pas un cahier des charges métier. Notamment : conserver les vrais compteurs et conventions de présentation ; aucune donnée d'exemple en production.

Ne pas modifier la palette globale des autres modules pendant le pilote. Concevoir des primitives partageables et prévoir l'extension de leur thème seulement après validation du Lot 12B.
