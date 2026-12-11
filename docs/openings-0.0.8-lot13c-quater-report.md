# AnyChess 0.0.8 · Lot 13C quater

Base vérifiée sur la branche distante `major-update/0.0.8`
`cc0499cb07dcf9455e4405119a007a18b4144c07` (Preview vc28)

## Journal et attribution

Chaque demande d’indice délivrée, révélation et tentative légale incorrecte crée un événement SQLite. Jouer enregistre les déviations de théorie au point commun des entrées clavier, tactile et vocale. Réciter enregistre une erreur lorsque son compteur pédagogique d’erreurs augmente. Les échecs de reconnaissance, les entrées ambiguës et les coups illégaux ne créent pas de pénalité. Les verrous de saisie existants, la déduplication de la reconnaissance et le verrou de soumission de Réciter couvrent les doublons techniques.

L’événement utilise le couple `fileId` et `pathId` actif avant l’action, avec la révision du contenu. Un événement sur le préfixe commun appartient une seule fois à la ligne active. Si l’identité est inconnue, le journal conserve l’action avec une ligne nulle. Les commandes qui montrent l’échiquier après clôture, les commentaires finaux et l’analyse restent hors du calcul.

La complétude requiert la correspondance du parcours intégral avec les coups attendus et au moins un coup à trouver. Le résultat conserve le nombre de demi-coups attendus et observés, la révision et le type de crédit. Les parcours partiels et withheld gardent leurs actions attribuables. Leur bonus est nul. La connaissance de départ est obtenue par la projection pédagogique existante, à la date de présentation. Une ligne acquise et due au SRS garde le barème +1. Si l’état de départ ne peut pas être établi, le bonus est suspendu et le détail l’indique.

## Épisode et interruptions

Le journal mémorise l’identité de l’épisode et les tentatives successives. Le bouton Réessayer garde le même épisode. Une réouverture de la même ligne et révision dans les cinq minutes depuis le dernier événement se rattache aussi à cet épisode, même en changeant de mode. Ce délai est une règle de score et le SRS conserve son propre calendrier. À la reprise d’un écran par le cours, l’identité de l’épisode voyage avec la tentative mise en pause.

Un épisode sans départ explicite est récupérable lors de la prochaine présentation de la même ligne et révision dans le même mode. Après un arrêt forcé, la présentation peut reprendre depuis le début de la ligne. Les pénalités déjà écrites restent dans l’épisode. Une présentation qui ne possède pas de preuve complète est traitée comme interrompue. Le suivi de durée utilise une horloge monotone au premier plan. Le temps de la tentative interrompue de force est indisponible si aucune clôture ne l’a mesuré.

Une ligne produit un seul résultat net par épisode. Elle conserve le premier état pédagogique et toutes les pénalités observées. Le bonus peut être attribué une fois. La limite de −10 s’applique à chaque ligne de l’épisode. Le bilan affiché reste provisoire pendant le parcours de réessai.

## Stockage et historique

SQLite natif, via l’adaptateur Expo du corpus, ouvre une base de score par compte. Le journal est append-only et utilise une contrainte d’unicité sur l’identifiant de tentative et la séquence. Les index couvrent la ligne, l’ouverture par `fileId`, la date, le mode et l’épisode. Les insertions unitaires sont atomiques. Une écriture échouée reste dans la file mémoire pour une nouvelle tentative. Le score visible provient des événements confirmés. Si le processus meurt pendant une panne complète d’écriture, les événements qui n’ont atteint aucun stockage durable restent irrécupérables.

Le nouveau score commence à zéro et affiche sa date de début de comptabilisation. Les données pédagogiques existantes restent consultables dans Connaissances et dans les fiches de ligne. Les compteurs d’aide à la position des tentatives antérieures ne servent pas à estimer le nombre de demandes.

Un renommage ou déplacement conserve les points de la ligne. La répartition utilise son dossier courant. Si un changement du PGN remplace le `pathId`, l’ancien score passe aux archives. Une duplication avec un nouveau `fileId` commence à zéro. Une restauration sous les mêmes identifiants rattache les points locaux existants. La courbe part du solde à l’ouverture de la période et conserve les variations négatives. La qualité est comptée une fois par épisode, dans l’ordre révélation, aide, correction, parfait. Les interruptions restent à part et les comparaisons d’indices donnent le volume d’exercices de la période précédente.

Les écrans affichent les résultats par pages de vingt. L’ouverture du détail charge les événements de l’épisode par SQLite. La projection de synthèse relit encore l’ensemble des événements du périmètre. Le format des sauvegardes personnelles et le transport de synchronisation existants ne transportent pas encore ce journal local. La réinsertion d’un lot identique a été vérifiée au niveau SQLite.

## Vérifications

- TypeScript mobile et suites ciblées score, 12D, 13C bis, 13C ter, SRS, reprise, SQLite corpus, progression et i18n.
- Test du barème complet, réessais et plafond, complétude insuffisante, ambiguïté, deux fichiers avec un `pathId` commun, solde d’ouverture et historique négatif.
- Test SQLite sur fichier avec fermeture et réouverture, révélation interrompue, doublons et recherche du même épisode dans l’autre mode.
- Test de l’adaptateur de stockage avec un vrai moteur SQLite sous Node, un échec `SQLITE_FULL` injecté et un AsyncStorage qui refuse les écritures. La reprise confirme la pénalité une seule fois.
- Export JavaScript Android Expo. La vérification sur Pixel du backend natif, du mode avion et d’un refus réel d’écriture de l’AsyncStorage hors corpus reste à effectuer.
