# 05E — Gestion des conflits, suppressions et reprise

Point de départ : fusion de #274 sur `bcb410ff8d7bcf229382acc4afd8d37fe8d7cdd6`. SHA initial de la PR #275 : `f140767e00a1c5e3dc3412526c9d8748f8f18ba0`. `REMOTE_SYNC_ENABLED` reste faux. Aucun écran de résolution n’est branché. Le schéma SQLite reste `2`.

Voir le [rapport 05E bis](lot05e-bis.md) pour les reproductions et la procédure de contre-audit.

## Architecture

La consultation paginée de Codex est conservée. Les versions originales restent dans `sync_conflicts`. Les décisions vivent dans `sync_meta` sous `conflict_resolution:` et l’ancêtre éventuellement capturé sous `conflict_base:`. Ces clés suivent une restauration avec les autres métadonnées préservées.

Un groupe de versions n’est un conflit ouvert que si aucune décision ne couvre exactement l’ensemble courant. Une troisième version invalide la décision précédente. Les versions restent lisibles après résolution.

Le moteur `sync/conflictResolution.ts` valide, dans la même transaction SQLite : compte, variante, installation, époque de restauration, versions examinées, empreintes et révision distante. Un double appel identique est rejoué sans seconde copie. Une interruption avant validation annule tout.

Choix :

| Choix | Effet |
| --- | --- |
| Conserver ma version | Applique le contenu local. Si l’identité distante est déjà supprimée, le contenu est recopié sous un nouvel identifiant, car dossiers et parties ne sont pas recréables. |
| Conserver la version distante | Applique le contenu distant examiné. |
| Conserver les deux versions | Conserve une identité et crée une copie déterministe de l’autre contenu. Recommandé si aucune fusion n’est démontrable. |
| Fusionner | Uniquement si un ancêtre commun est disponible et que les champs divergents sont indépendants. |
| Reporter | Enregistre l’intention sans modifier la bibliothèque. |

Une décision qui doit encore être publiée reste `pending_publish` jusqu’à l’acquittement des opérations créées. Hors réseau, le choix local demeure et l’envoi reprend plus tard. Le conflit n’est déclaré confirmé qu’après cet acquittement.

Chaque opération requise, y compris une annotation enfant, est liée à son empreinte et à sa preuve. Une décision en attente dont l’installation ou l’époque a changé demande un réexamen. Quand plus de deux versions restent à arbitrer, ou que deux versions proviennent du même côté, seul le report est proposé. Les versions restent consultables.

## Copies

Pour une partie, l’identité source et le contenu copié, annotations comprises, déterminent l’identifiant de la copie. Deux installations qui préservent le même contenu distant peuvent ainsi reconnaître la même copie. Pour un dossier, l’identifiant reste lié à la décision et à la version source. Le nom reçoit le suffixe ` (copie)`. Une annotation incompatible est conservée en copiant la partie entière, afin de ne jamais rattacher un commentaire à une autre ligne. Un dossier copié ne duplique pas toute l’arborescence : les enfants restent sur l’identité d’origine.

## Fusions autorisées

- Dossier : nom, parent et ordre, s’ils n’ont pas divergé tous les deux.
- Partie : nom, dossier et en-têtes indépendants. Les coups et la FEN ne sont jamais fusionnés textuellement.
- Annotation : uniquement si la cible est identique et qu’un seul côté a changé le commentaire.
- Sans ancêtre : conflit explicite.

Les dates locales n’entrent dans aucune de ces règles.

## Suppressions

Une suppression distante ne ressuscite pas l’identité d’origine. Le contenu modifié concurrent reste en conflit ou en copie. L’absence d’une entité après rupture de continuité n’est pas une preuve de suppression. La rétention des tombstones reste 180 jours.

## Situations distinctes

`conflictClassify.ts` sépare conflit métier, publication incomplète, dépendance manquante, erreur réseau, validation permanente, quota, rupture de continuité, opération acquittée, reprise et modification locale en attente. Une panne réseau n’est pas présentée comme un choix définitif.

## Lots suivants

Les contrats `unionTrainingAttempts` et `mergePreferenceFields` préparent 05G et 05H. Ils ne synchronisent pas ces domaines. Les ouvertures 05F restent hors périmètre. `syncOnWifiOnly` reste local.

## Serveur

Le contrat actuel refuse un second écrasement par révision. Aucune RPC de résolution n’est ajoutée. La résolution est locale, puis une nouvelle opération porte la révision distante examinée. Une résolution concurrente sur un autre appareil redevient un conflit si la révision a bougé. Aucune migration distante n’a été appliquée.

## Consultation et libellés

`reviewOpenEntities` et `reviewConflict` préparent l’interface. Les libellés n’emploient pas tombstone, payload, outbox, digest, RPC ni op_id.

## Limites

Pas de qualification Pixel, pas d’essai staging nouveau, pas d’activation produit. Les volumes 5 000 et 10 000 parties, les sauvegardes segmentées distantes au-delà de 32 Mio et la révocation d’installation restent ouverts comme en 05D.2B.

## Qualification fonctionnelle 05E et suivi des réserves

### P1-1 — Suppression interrompue puis renommage sur un autre appareil

Le moteur conserve dans la base du compte le texte qui précède une suppression distante de commentaire, y compris si la partie ne fait encore l’objet d’aucune modification locale. Dans ce dernier cas, la suppression peut être indépendante. La capture reste hors de la partie et ne doit jamais être réinsérée automatiquement. Une capture peut rester dans les métadonnées après un effacement isolé, jusqu’au remplacement de l’annotation ou au traitement de la partie. Cette protection ne reconstitue pas les textes déjà perdus avant la mise à jour.

Si la partie est ensuite supprimée à distance alors que la version locale a changé, consulter la partie via `reviewConflict` ou `LibrarySyncClient.inspect`. Afficher les textes de `recoverableComments` avec leurs demi-coups. Laisser le choix de reporter. Pour conserver les deux versions, soumettre à `LibrarySyncClient.resolve` le jeton de cette revue et les demi-coups explicitement choisis dans `recoverCommentPlies`. L’absence de sélection explicite bloque la confirmation. Une liste vide signifie que la personne a choisi de ne reprendre aucun texte. Ne jamais l’envoyer par défaut. Un texte incompatible avec la ligne retenue ne doit pas être ajouté. La reprise est exercée par les tests du moteur local. La sélection sur écran reste à vérifier avant activation.

### Limites acceptées pour la poursuite du développement

| Suivi | Situation et conséquence | Conduite provisoire |
|---|---|---|
| P1-2 | Après restauration, décider sur un commentaire avant la partie peut laisser une obligation sans opération. | Réexaminer la partie en premier. Une obligation déjà orpheline n’est pas réparée par cette précaution. |
| P1-3 | Une copie retouchée pendant la reprise peut rester bloquée. Le contenu local peut ne plus être visible dans la bibliothèque courante. | Si possible terminer la reprise avant de retoucher la copie. Conserver la base locale. |
| P1-4 | Si les reçus restent introuvables après un envoi incertain et une restauration, la publication peut rester incomplète. | Reconnecter puis réexaminer si les preuves reviennent. Ne pas forcer le renvoi. |
| P1-5 | Plusieurs versions concurrentes peuvent ne pas converger, notamment avec trois appareils. | Reporter les choix ambigus et préserver les versions. |

### Passage à 05F

Périmètre prévu pour la suite du développement : répertoires d’ouvertures, fichiers PGN, ordre et enrichissements. Partir de l’état intégrant les correctifs locaux 05E ter et P1-1. Prévoir comme témoins le renommage et le déplacement concurrents, ainsi que la conservation des contenus PGN. La synchronisation produit reste désactivée. Qualification distante et recette physique téléphone/tablette à réaliser avant activation générale.
