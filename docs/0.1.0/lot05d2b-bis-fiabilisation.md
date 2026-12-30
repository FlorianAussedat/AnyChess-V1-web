# Lot 05D.2B bis — Fiabilisation du banc distant

## Références

| Élément | Valeur |
| --- | --- |
| PR | #274, brouillon |
| SHA de départ | `62c93e732a4c9e0082ba842e8f91e3de7dfa6b9a` |
| SHA applicatif testé | `69837284d63faf092f090bf16b39464a5516749b` |
| SHA audité C02 | `62c93e732a4c9e0082ba842e8f91e3de7dfa6b9a` |
| Base | `major-update/0.1.0` à `fc362d3bd4348324424886e12762ee599de9cee4` |
| Staging | `ovpjzkkqoecqrrvxpygf` uniquement |

C02 a réussi 13 groupes sur 14 après adaptation temporaire du banc. Cette passe intègre les corrections dans la branche. Aucune migration distante, aucun droit ajouté, aucune suppression distante. `REMOTE_SYNC_ENABLED` reste faux.

Les tests distants n'ont pas été rejoués dans Cursor : cet environnement n'a ni clé publiable ni comptes de staging. Codex exécutera C03.

## Matrice

| Id | Gravité | Cause | Correction |
| --- | --- | --- | --- |
| I1 | P1 | Chaque campagne ouvrait de nouvelles installations jusqu'au quota 20 | Créneaux SQLite persistants et plan fixe. Une base garde son `install_id`. `quota_exceeded` devient `blocked`. |
| I2 | P1 | Le transport ouvrait l'identité `raw-open` | Réouverture avec l'`install_id` déjà enregistré. |
| I3 | P1 | Espaces distants partagés, totaux absolus | Identifiant de campagne, marqueurs `C03-…`, assertions par identifiant. |
| F1 | P1 | `pending` attendu avant armement | Zéro opération tant que la fondation est désarmée. |
| F2 | P1 | Commentaire posé sur le troisième demi-coup, contrôle du deuxième | `mainLineNodeIds[1]` et conservation du premier commentaire. |
| F3 | P1 | Une base déjà synchronisée n'est plus une première publication | Mode `virgin-local` ou `resume`, enregistré dans le rapport. |
| A1 | P1 | Renouvellement accepté même `unavailable` | `renewed` obligatoire, même identité, session persistée. |
| A2 | P1 | Déconnexion seulement avant le cycle | Scénario séparé après observation réelle de la requête retenue. |
| A3 | P2 | Changement de compte et session expirée non prouvés | Publication refusée sous le compte B. Jeton expiré sans refresh non utilisable. |
| V1 | P1 | Base Preview avec transport Dev, verrou global | Variante liée à chaque ouverture, mutation, sync et redémarrage. Même variante concurrente autorisée. |
| D1 | P2 | Publication différentielle sans accord initial | Consentement explicite, une modification isolée, cycle vide, entités précédentes inchangées. |
| C1 | P1 | Réimport d'une partie déjà connue | Cas A : deux imports indépendants conservés. Cas B : réimport ignoré. |
| R1 | P1 | Lecture SQLite après fermeture, total absolu | Le runtime ferme et rouvre. Comparaison des entités, identité, époque, refus. |
| S1 | P2 | Isolation Storage absente du banc permanent | Liste, téléchargement, empreinte, propriétaire, refus croisé, reprise après interruption. |
| P1 | P2 | Paliers sans contrôle d'identifiants | Identifiants, contenu, empreintes, files, conflits, requêtes, octets, froid et chaud. |
| K1 | P2 | Cleanup bloqué sans inventaire | Inventaire local et Storage en lecture seule. Rien n'est supprimé. |
| L1 | P2 | Le lanceur écrasait les rapports | Un dossier par campagne, inventaires avant/après, bilan négatif si un groupe manque. |

## Cycle de vie des installations

Le contrat SQL actuel, non modifié, conserve au plus 20 installations par compte et variante. Une nouvelle identité est refusée par `quota_exceeded` tant que la plus ancienne a été vue depuis moins de 180 jours. Au-delà, l'ouverture peut retirer la plus ancienne. Une installation connue revue après 180 jours passe en `expired`. Un curseur discontinu passe en réconciliation. Les suppressions restent 180 jours. Les conflits non résolus restent pour 05E.

État C02, non revérifié ici :

| Compte | Variante | Installations |
| --- | --- | ---: |
| A | preview | 20/20 |
| A | dev | 3/20 |
| B | preview | 13/20 |
| B | dev | 4/20 |

| Situation utilisateur | Effet actuel | Risque |
| --- | --- | --- |
| Réinstallation ou données Android effacées | Nouvelle base, nouvel `install_id` | Consomme une place. À 20, ouverture refusée. |
| Changement de téléphone | Nouvel appareil, l'ancien reste inscrit | Même quota. L'ancien curseur reste valide tant qu'il est revu. |
| Téléphone perdu | L'installation reste comptée | Pas de révocation produit. |
| Restauration d'une ancienne sauvegarde | Même fichier restauré, époque incrémentée | L'identité locale doit rester celle de cette base. |
| Appareil inutilisé plusieurs mois | Après 180 jours, mode `expired` | Réconciliation, pas une nouvelle place automatique. |
| Plusieurs appareils simultanés | Jusqu'à 20 | Au-delà, refus. |
| Réapparition d'un ancien appareil | Même `install_id` si la base est conservée | Une base neuve avec l'ancien identifiant est interdite. |

| Option | Avantage | Risque |
| --- | --- | --- |
| Augmenter 20 | Simple | Ne traite ni la perte ni les installations abandonnées |
| Évincer la plus ancienne même récente | Débloque une réinstallation | Peut retirer un appareil encore utilisé |
| Révocation explicite | Contrôle réel | Parcours produit, hors de cette passe |
| Réutiliser l'identité après restauration de la même base | Conserve curseur et acquittements | Interdit de copier l'identité vers une autre base |

**Recommandation.** Ne pas relever 20. Plus tard, le produit devra permettre de révoquer un appareil perdu, conserver l'identité lors de la restauration de la même installation, et traiter une base neuve comme une nouvelle installation. Toute modification SQL ou de quota exige une validation séparée.

### Banc

Plan fixe : A Preview 2, A Dev 1, B Preview 3, B Dev 1. Les groupes se suivent et réutilisent ces créneaux. Une campagne ultérieure reprend les mêmes fichiers.

C03 ne peut pas ouvrir A Preview si le compte est déjà à 20/20 et si les bases SQLite propriétaires des installations existantes sont absentes. Il ne faut ni copier un `install_id` dans une base neuve, ni contourner le quota. Sans ces fichiers, les groupes A Preview doivent être `blocked`. Une libération d'installations synthétiques est une décision administrative séparée.

Modes distingués par le banc :

- première installation locale sur un serveur déjà peuplé : base neuve, consentement, récupération ;
- reprise : même fichier, mêmes curseurs, nouvelles entités marquées ;
- restauration : sauvegarde puis retour au contenu précédent ;
- nouvelle campagne sur serveur peuplé : marqueurs de campagne, pas de total absolu.

La première publication sur un serveur entièrement vierge n'est pas reproductible sur les comptes C02 déjà peuplés.

## Sauvegardes et nettoyage

Contrôles permanents ajoutés : envoi, liste, téléchargement, empreinte, propriétaire, chemin, déduplication, objet absent, interruption simulée puis reprise sans seconde métadonnée, refus de B.

Non exécutable depuis le client sans droit supplémentaire : corruption d'un objet distant, inventaire des orphelins Storage. Ces contrôles restent dans le SQL de lecture seule de C03.

Sauvegardes segmentées au-delà de 32 Mio : non lancées. Estimation 05C : environ 12 Ko par partie, donc 5 000 parties dépassent 32 Mio. Une qualification volumineuse exige un volume préalable et une autorisation.

Le client n'a pas besoin de DELETE pour inventorier. Un DELETE borné ne servirait qu'à une procédure administrative limitée aux données synthétiques identifiées, après décision. Aucun droit n'est modifié ici.

Procédure proposée, non exécutée :

1. Inventaire SQL en lecture seule.
2. Identifier les installations et objets dont le marqueur de campagne est connu.
3. Conserver acquittements, conflits non résolus, suppressions de moins de 180 jours, et toute donnée non synthétique.
4. N'autoriser une suppression qu'après décision séparée, sans élargir les droits du client.

## Performances

Les mesures C02 sous Node restent indicatives : espaces déjà peuplés, client hors Pixel.

Paliers préparés : 10, 100, 1 000, 2 000, 5 000, 10 000. Le niveau 1 exécute 10 puis 100. Au-delà, `ANYCHESS_REMOTE_PERF_LEVEL` et `ANYCHESS_REMOTE_PERF_ALLOW_LARGE=1` après contrôle de consommation et autorisation.

Ordre de grandeur 05C pour 100 parties : première récupération d'environ 186 Ko. 10 000 parties : environ 18,6 Mo de récupération initiale, hors données déjà présentes. Aucune dépense n'est engagée.

## Validation locale

Rejouée sur l'arbre de cette passe, avant le commit de livraison :

| Suite | Résultat |
| --- | --- |
| `test:sqlite-preview` | 629 / 629 |
| Metro | 8 / 8 |
| Bibliothèque SQLite | 287 / 287 |
| Auth, lecteur, sauvegardes 04 et 04 bis, 05B, 05C, 05D.1, 05D.2A | 345 / 345 |
| Typecheck application et tests | OK |
| Pipeline Android | OK |
| Autolinking | OK |
| Parité PostgreSQL locale | non exécutée : Docker absent |
| Campagne distante C03 | non exécutée : pas de clé ni de comptes dans Cursor |

## Droits et contraintes

Aucune modification Supabase distante. Aucun secret dans les rapports. Le lot n'est pas clôturé.
