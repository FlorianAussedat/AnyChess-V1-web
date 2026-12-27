# AnyChess 0.1.0 — Lot 05D.1 : fiabilisation après contre-audit

SHA contre-audité : `58a3a442946b09d1c8aea0ee6e20a247cb40f9b3`. Document principal : [prototype](lot05d1-prototype-sync-locale.md).

## Avant et après

| Anomalie | Avant | Après |
| --- | --- | --- |
| Annotation sur une ligne divergente | `3. Nc3 {This is Nf3}` | `3. Nc3` sans commentaire, annotation conservée en conflit |
| NAG au réenregistrement | `e5 $$1` | `e5 $1` |
| En-têtes échappés | Antislashs multipliés à chaque cycle | Stables |
| Résultat présent seulement dans le movetext | Remplacé par `*` | Conservé |
| Pendule après modification du commentaire | `clock` restait à `1:29:50` | `clock` suit le commentaire |
| Brouillon du lecteur après un renommage distant | Enregistrement refusé | Enregistrement accepté |

## 1. Identité de la cible annotée

Cause : l’annotation n’était rattachée qu’à `gameId` et `ply`.

Chaque annotation porte désormais `target`, le SHA-256 de `["anychess-move-v1", initialFen, [san…]]` jusqu’au coup annoté inclus.

| Situation | Effet |
| --- | --- |
| Coups ajoutés après la cible | Cible inchangée |
| Variante indépendante modifiée | Cible inchangée |
| Coup antérieur ou coup cible remplacé | Cible différente |
| Transposition par un autre ordre | Cible différente, par prudence |
| Position initiale différente | Cible différente |
| Variantes futures | Le même principe s’étend au chemin de la branche |

Règles :

- Le client n’applique une annotation que si sa cible correspond à la ligne locale. Sinon elle attend les pages suivantes, puis passe en conflit `target_mismatch`.
- Une partie distante qui invaliderait la cible d’une annotation locale attend le remplacement ou la suppression de cette annotation. Les deux sont alors appliquées dans la même transaction. À défaut, conflit.
- Le serveur refuse une annotation dont la cible ne correspond pas à la partie distante.
- Une modification locale de la ligne principale republie ou supprime chaque annotation dont la cible change.
- Un commentaire dont la position n’est pas identifiable reste dans la charge de la partie.
- La suppression d’une annotation s’appuie sur sa révision de base. Une annotation locale modifiée entre en conflit au lieu d’être effacée.

## 2. Fidélité du PGN

Cause : `serializeReaderGamePgn` préfixait `$` à des NAG déjà stockés sous la forme `$n`.

Corrections associées :

- Les en-têtes lus par l’analyseur sont déjà échappés. Ils ne sont plus échappés une seconde fois, ni dans `parseReaderPgn` ni dans le sérialiseur.
- Le résultat du movetext est repris lorsque l’en-tête `Result` manque.
- Le commentaire précédant un coup est écrit avant le numéro du coup.
- La mise à jour d’une partie enregistrée conserve son bloc d’en-têtes d’origine.

Le test de fidélité compare le résultat au PGN d’origine, et non deux sorties du même sérialiseur. chess.js vérifie indépendamment la ligne principale.

## 3. Champs dérivés

- `clock` est dérivé de `[%clk]` du commentaire. Toute modification ou suppression de commentaire le recalcule.
- `clock` voyage avec l’annotation. Une modification de commentaire ne produit qu’une opération `annotation`.
- `[%eval]`, `[%cal]` et `[%csl]` n’ont pas de champ dérivé dans la bibliothèque. Ils restent dans le texte du commentaire.
- `annotation_fingerprint` et `raw_pgn_sha256` sont recalculés localement.
- `game_annotations` projette le commentaire de `moves_json`.

## 4. Doublons entre appareils

| Cas | Comportement |
| --- | --- |
| Rejeu de la même opération | Une seule application, grâce à `opId` |
| Import répété sur un même appareil | Ignoré par l’empreinte locale |
| Import indépendant sur deux appareils | Deux identifiants, deux parties conservées |
| Copies annotées indépendamment | Chaque copie garde ses annotations |
| Doublon détectable par empreinte | Même `fingerprint`, aucune fusion |
| Dossiers de même nom | Conservés séparément |

Stratégie proposée pour plus tard : signaler les doublons d’empreinte dans la bibliothèque, proposer une fusion manuelle qui réunit commentaires et variantes dans une nouvelle partie, puis supprime les anciennes seulement après confirmation. Aucune fusion automatique.

## 5. Mémoire et volumétrie

Le pic de 311 Mio venait surtout de la liste complète des entités construite deux fois pendant la réconciliation, puis des copies temporaires de sérialisation. La réconciliation lit maintenant SQLite par pages de 100 parties. Le comptage des entités à publier ne construit plus de charges.

| Parties | Publication | Récupération | Pic de tas JS publication / récupération | Serveur simulé | Liste complète | Un lot |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 0,29 s, 10 req., 0,88 Mo | 0,21 s, 5 req., 0,89 Mo | 25 / 25 Mio | 0,9 Mio | 0,8 Mio | 0,8 Mio |
| 1 000 | 2,2 s, 32 req., 8,8 Mo | 1,9 s, 11 req., 8,9 Mo | 60 / 40 Mio | 8,6 Mio | 7,7 Mio | 0,8 Mio |
| 5 000 | 13,9 s, 132 req., 44,2 Mo | 10,0 s, 36 req., 44,5 Mo | 91 / 135 Mio | 42,9 Mio | 38,5 Mio | 0,8 Mio |

Le pic de récupération inclut le serveur simulé. Le RSS du processus atteint environ 500 Mio à 5 000 parties et reste élevé après la mesure ; il comprend SQLite et l’allocateur de Node. Une modification isolée coûte 41 + 29 ms à 5 000 parties. Les bases SQLite occupent 110,8 Mo côté émetteur et 62,1 Mo côté récepteur.

Architecture proposée pour la suite :

1. Découper `settleLocalOnly` en transactions de quelques centaines d’entités.
2. Enregistrer la position de reprise du snapshot et du semis dans `sync_meta`.
3. Vider la charge des opérations acquittées après un délai court, en gardant `op_id`, empreinte et preuve.
4. Envisager un encodage sans perte plus compact : empreinte dupliquée omise lorsqu’elle est identique, FEN omis seulement s’il se recalcule à l’identique.

### Coûts recalculés

Mesure PGlite sur 200 parties : charge 8 234 o, stockage 4 547 o, réponse 9 005 o, réponse gzip 1 490 o. Les hypothèses de 05C sont conservées et mises à l’échelle.

| Parties | Base par compte | Première récupération | Egress mensuel |
| --- | --- | --- | --- |
| 100 | 0,8 Mo | 0,9 Mo | 1,1 Mo |
| 1 000 | 6,1 Mo | 9,0 Mo | 1,7 Mo |
| 5 000 | 30 Mo | 45 Mo | 4,3 Mo |
| 10 000 | 60 Mo | 90 Mo | 7,4 Mo |
| 50 000 | 298 Mo | 450 Mo | 33 Mo |

Avec le mélange de référence, 100 utilisateurs occupent environ 0,65 Go et 1 000 utilisateurs environ 6,4 Go. Le quota de 256 Mio correspond à environ 32 000 parties.

## 6. Évolutions du contrat

- Annotation v2 : ajout de `target` et `clock`.
- Partie v2 : `clock` d’un coup annoté quitte la charge de la partie.
- Nouveau motif de conflit : `target_mismatch`.
- `SyncLocalAdapter` : `regroup`, `batches` et `ids` optionnels.
- SQL proposé : `anychess_sync.annotation_target` et contrôle dans `reference_conflict`.

La version 2 n’ayant jamais été déployée, elle est modifiée sur place.

## 7. Audit complémentaire

`sqlitePreviewLot05d1Hardening.test.ts` couvre la ligne divergente dans les deux ordres avec redémarrages et troisième installation, le remplacement et le raccourcissement de ligne, les variantes et commentaires simultanés, la modification pendant un envoi, renommage contre suppression, déplacement contre suppression de dossier, restauration, brouillon du lecteur et doublons.

## 8. Validation

| Suite | Résultat |
| --- | --- |
| `sqlitePreviewLot05d1LocalSync.test.ts` | 24 / 24 |
| `sqlitePreviewLot05d1Hardening.test.ts` | 16 / 16 |
| `test:sqlite-preview` | 463 / 463 et 8 / 8 Metro |
| `test:game-library-sqlite` | 287 / 287 |
| Authentification, lecteur, bibliothèque, fichiers, analyse, ouvertures, i18n | 339 / 339 |
| `typecheck` | Réussi |
| `syncSqlParity.probe.ts` | Identique |
| `syncPayloadV2Sql.probe.ts` | 38 cas identiques, dont `target_mismatch` |

## 9. Risques résiduels

- Une annotation locale d’une partie en conflit attend dans l’outbox la résolution de 05E.
- Le serveur peut contenir brièvement une annotation d’ancienne cible entre l’envoi de la partie et celui de l’annotation. Les clients ne l’appliquent pas.
- Les parties déjà réenregistrées avec `$$` restent lisibles et sont corrigées au prochain enregistrement.
- Les opérations acquittées conservent leur charge.
- Aucune exécution sur appareil.

## 10. Verdict

**GO** pour un nouveau contre-audit. **NO-GO** pour l’activation produit, toute migration distante, une APK, 05D.2 ou 05E sans nouvelle décision.

## 11. Deuxième passe après le contre-audit de 3099b859

### Reproduction et résultat après redémarrage

A remplace `1. d4 d5 2. c4 {old} *` par `1. d4 Nf6 2. Nc3 {new} *`.
B connaît la première ligne. C démarre à vide. Les deux lisent le serveur après
validation de la partie et avant retour de la première réponse à A. La perte de
cette réponse donne le même résultat après reprise.

| Installation | Avant | Après |
| --- | --- | --- |
| A | Nc3, new, 0 version en conflit | Nc3, new, 0 |
| B | c4, old, 4 versions en conflit | Nc3, new, 0 |
| C | Nc3, commentaire absent, 2 versions en conflit | Nc3, new, 0 |

### Décision

La dernière page termine une lecture. Le serveur peut encore recevoir les
annotations dans plusieurs envois. La conversion systématique des dépendances
bloquées en conflits à cette frontière empêchait les révisions suivantes de
déclencher le regroupement. Une transaction limitée à un envoi ne couvre ni
le dépassement des 50 opérations ni le quota. Un manifeste de publication
nécessiterait de modifier les deux serveurs et la reprise des groupes abandonnés.

La session prolonge donc sa file interpages dans SQLite. Le curseur et les
entrées `remote_dependency:…` de `sync_meta` sont validés ensemble dans la base
du compte. Une entrée conserve la dernière révision distante et sa charge par
identité. Au retour, la session vérifie le format et le digest et fusionne les
révisions reçues. Le contrôle de l'état serveur utilise la révision en attente
à la place de la base locale correspondante, sans avancer cette base. Une
réconciliation complète reconstruit la file à partir de l'instantané. Ces
données de protocole restent exclues du digest métier.

Seuls un coup manquant ou une cible incompatible peuvent attendre, avec
contrôle de la base locale, des opérations et conflits des entités liées.
En cas de rupture de continuité, la session conserve la politique de conflit.
B garde ses anciennes annotations sur leur ligne. C peut voir la nouvelle
ligne sans afficher de commentaire périmé. Le regroupement vérifie toutes
les cibles remplacées avant de modifier la bibliothèque dans la transaction.
Les suppressions, la validation du préfixe, les acquittements et le consentement
suivent le protocole existant. Le compteur `dependencies` expose l'attente.
Sans nouvelle révision, aucun sondage supplémentaire ni délai de résolution
ne se déclenche. Si l'émetteur ne reprend jamais ou reste à court de quota,
l'attente peut durer. Les conflits déjà enregistrés par les anciennes versions
ne sont pas reclassés automatiquement.

### Tests et limites

Les sept cas supplémentaires couvrent l'interception exacte, la réponse perdue,
la sortie d'un processus enfant avant le deuxième envoi, le quota puis sa levée,
le raccourcissement, le remplacement de 53 annotations et une édition concurrente.
Les vérifications portent sur le contenu, le lecteur, les projections, les
conflits, l'outbox, le nombre de changements serveur et un cycle à vide.
La sonde SQL v2 reproduit la lecture intermédiaire sur trois bibliothèques avec
pages unitaires et réouverture. Aucune modification du contrat SQL.

| Validation locale | Résultat |
| --- | --- |
| 05C | 83/83 |
| 05D.1 | 24/24 et 23/23 |
| PGlite | 59 étapes de parité 05C, 38 cas v2 et scénario à trois installations |

### Découpage ultérieur de la réconciliation

Les lectures par lots et le chargement différé des charges de l'outbox restent
en place. La session garde encore les dépendances non résolues en mémoire et
la finalisation des absences locales peut occuper une grande transaction.
Pour borner cette étape, persister les identités vues par génération et un
point de reprise par phase (instantané, rattrapage, absences, finalisation).
Parcourir les identités par clé stable avec budgets en lignes et en octets.
Valider chaque tranche avec son dernier identifiant, ses décisions idempotentes
et ses dépendances. Relire le propriétaire, l'installation, les époques, le
consentement et les révisions locales à chaque reprise. Invalider le parcours
si la génération change. Garder la bascule métier d'une partie indivisible,
avec préparation sur disque pour les grands groupes. Confirmer le curseur
final au serveur une fois toutes les phases validées. Tester les interruptions
de chaque côté des validations et mesurer mémoire maximale et durée de verrou.
