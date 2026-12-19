# Exigences futures du chantier SQLite

Ces exigences s’ajoutent avant tout branchement produit. Elles n’ouvrent pas S2. Elles restent hors de l’ancienne Preview.

Source retenue : les risques résiduels consignés par la PR #244 (`docs/0.0.9/vc33-stabilisation-report.md`, SHA `4376e2ab6aa4bc52074e504e8f6751b6a4551f54`). Aucun commentaire ni revue GitHub n’était attaché à #244 au moment de cette livraison. Aucun document Codex distinct n’était publié sur cette PR. Les défauts ci-dessous sont ceux que ce rapport laisse encore ouverts après ses correctifs Node.

## Isolation des sessions

- Un changement de compte A→B, puis A→B→A, ne doit jamais livrer le partage, le cache ou la bibliothèque du compte précédent. Le dernier contrôle de session doit précéder toute lecture métier.
- La lecture de session a une échéance. En cas de doute ou de délai dépassé, la session est refusée. Elle ne continue pas sur l’identité précédente.
- Une transition écrit d’abord une intention durable, puis le propriétaire, puis l’époque. Si le retour arrière échoue, la session reste refusée jusqu’à intervention. Aucune reprise silencieuse.
- Une écriture de métadonnées ne doit pas retenir la file native après un transfert déjà effectué. Le transfert et la publication des métadonnées restent deux étapes observables.
- Le chantier SQLite n’introduit pas de compte en S0/S1. Dès qu’un propriétaire autre que `guest` apparaît, ces règles s’appliquent avant toute ouverture de base.

## Durabilité des sauvegardes

- Le dossier propriétaire existe avant l’écriture de staging.
- Absence, présence et inaccessibilité sont trois états distincts. Une lecture inaccessible refuse la réécriture. La copie précédente reste récupérable.
- Un digest de portée absent est refusé hors restauration explicite. Une sauvegarde historique sans ce digest n’est pas authentifiée. Le champ propriétaire d’un fichier historique n’est pas lié cryptographiquement.
- Le transfert des octets précède l’écriture des métadonnées.
- Une sauvegarde ne doit jamais devenir la seule copie lisible avant d’avoir été validée. La copie précédente reste disponible si la nouvelle écriture est tronquée.
- La collecte automatique de blocs reste coupée tant qu’une preuve Android n’a pas montré qu’une suppression ne peut pas retirer la dernière copie valide.

## Isolation du bundle, constatée à la compilation P0

- L’entrée `sqlitePreview/entry.js` est bien celle du bundle, mais Metro a inclus 1331 modules.
- `ExpoOpeningsSqlDatabase.open` conserve un import dynamique vers `productRehearsalRuntime`. Même si l’ouverture P0 passe `sqlitepreview-guest.db` et n’exécute pas ce détour, le bundle embarque ensuite AsyncStorage, `cloudStore` et `bindPreviewPublishedLibrary`.
- Avant S2, l’ouverture de `sqlitepreview-guest.db` ne doit plus pouvoir charger le runtime Rehearsal, le stockage AsyncStorage, ni le client cloud. La présence du module natif AsyncStorage dans l’APK ne doit pas devenir un repli métier.
- `supabaseConfig` coupe déjà le distant quand `extra.supabaseDisabled` est vrai. Le client `sqlitepreview` doit rester dans cette coupure même si Constants est indisponible.

## Ce que P0 ne prouve pas

La sonde P0 crée et rouvre un espace invité vide. Elle ne qualifie ni le changement de compte, ni la sauvegarde, ni la restauration. Ces exigences restent ouvertes pour les lots suivants, après validation physique de P0.
