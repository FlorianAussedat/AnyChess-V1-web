# AnyChess 0.1.0 — Lot 05A : conflits, suppressions et restaurations

## Règle générale

Aucun domaine n’utilise le dernier arrivé comme règle unique. L’heure du téléphone n’arbitre pas. La révision de base, l’identifiant d’entité et l’empreinte décident si les deux côtés ont divergé. En cas de divergence réelle, les deux contenus restent disponibles.

```mermaid
flowchart TD
  A[Événement distant] --> B{Outbox locale pour cette entité ?}
  B -->|Non et base compatible| C[Appliquer]
  B -->|Oui ou révision divergente| D{Même empreinte ?}
  D -->|Oui| E[Convergé, rien à écraser]
  D -->|Non| F[Conserver les deux versions]
  F --> G{Fusion de domaine possible ?}
  G -->|Oui| H[Fusion puis nouvelle révision]
  G -->|Non| I[Copie de conflit visible]
```

## Scénarios obligatoires

### 1. Deux appareils ajoutent chacun une partie hors ligne

Les identifiants diffèrent. Les deux parties sont conservées. Si les empreintes de contenu sont identiques, l’interface peut signaler un doublon. Aucune des deux n’est supprimée automatiquement.

### 2. Deux appareils modifient la même annotation

Même `entity_id`, même révision de base, empreintes différentes. Le serveur refuse le second écrasement. Les deux textes restent. L’utilisateur peut garder l’une, l’autre, ou les deux dans une copie. Tant que ce choix n’est pas fait, aucune version n’est perdue.

Si le produit n’écrit pas encore l’annotation dans une entité durable, ce scénario attend cette écriture. Le commentaire déjà stocké dans `moves_json` suit la règle de la partie.

### 3. Un appareil supprime une partie, l’autre la modifie

La suppression et la modification sont toutes deux des opérations. Le résultat visible conserve la partie modifiée dans un emplacement de conflit, ou conserve la suppression et une copie de la partie modifiée. La partie modifiée ne disparaît pas en silence. La suppression ne réapparaît pas comme si de rien n’était.

### 4. Deux appareils modifient le même répertoire

Si les champs touchés diffèrent, par exemple un nom et un ordre, la fusion automatique est possible. Si les deux changent le même PGN, les deux textes sont conservés.

### 5. Dossier renommé sur A et déplacé sur B

Le nom et le parent sont deux champs. La fusion garde le nouveau nom et le nouveau parent. Si le déplacement crée un cycle, le déplacement est refusé et signalé. Le nom reste.

### 6. Deux entraînements hors ligne

Chaque tentative a un identifiant. La fusion est l’union. La maîtrise et les statistiques sont recalculées. Aucun compteur n’est remplacé par le maximum, et aucune tentative n’est comptée deux fois.

### 7. Deux modifications de préférences

Fusion par champ. Un champ modifié d’un seul côté est pris. Un champ modifié des deux côtés conserve les deux valeurs jusqu’au choix, ou applique une règle de champ documentée. `syncOnWifiOnly` reste local à l’appareil.

### 8. Suppression d’un dossier contenant des éléments modifiés

La suppression du dossier ne doit pas effacer en silence une partie modifiée ailleurs. Les éléments modifiés sont déplacés vers À classer ou conservés en conflit. Le tombstone du dossier n’emporte que les éléments dont la révision n’a pas divergé, et seulement après cette conservation.

### 9. Deux imports du même PGN

Deux identifiants, même empreinte de contenu. Les deux lignes peuvent coexister. Un rapprochement peut proposer de n’en garder qu’une. La suppression automatique d’un import est interdite.

### 10. Appareil absent plusieurs semaines

Au retour, pull depuis le curseur si les tombstones couvrent encore son absence. Sinon, récupération de l’état courant, puis réconciliation de l’outbox locale. Les modifications locales non publiées restent. Elles ne sont pas écrasées par l’état courant.

### 11. Horloges désynchronisées

Les révisions serveur et les identifiants d’opération décident. `updated_at` local peut être affiché. Il ne gagne pas un conflit.

## Stratégies par domaine

| Domaine | Fusion | Copie | Choix utilisateur | Recalcul |
| --- | --- | --- | --- | --- |
| Parties ajoutées | Deux identifiants conservés | Doublon signalé | Éventuel | Non |
| Annotation ou PGN | Si un seul côté a changé | Oui si les deux ont changé | Oui | Non |
| Dossier, nom et parent | Oui si champs distincts | Si cycle ou même champ | Si besoin | Non |
| Préférences | Par champ | Si le même champ diverge | Si besoin | Non |
| Maîtrise, stats, puzzles | Union d’événements identifiés | Non | Non | Oui |
| Records | Meilleur résultat, historique uni | Non | Non | Oui |
| Suppressions | Tombstone sauf modification concurrente | Oui si modification | Oui | Non |
| Session de lecteur | Non synchronisée | Non | Non | Non |

## Suppressions et convergence

Comment éviter la réapparition d’une partie supprimée : le tombstone distant reste jusqu’à ce que les appareils connus aient dépassé sa position, et au moins pendant la rétention. Un pull ancien ne réinsère pas une entité tombstonée.

Appareil hors ligne plusieurs mois : récupération d’état courant, pas rejeu aveugle d’un curseur trop ancien.

Nettoyage : on peut retirer un tombstone lorsque sa rétention est dépassée et qu’aucun appareil enregistré n’a un curseur antérieur. Un appareil inconnu qui revient après ce nettoyage récupère l’état courant. Il ne republie pas ses anciennes lignes comme créations, sauf celles encore présentes dans son outbox et absentes de l’état courant, qui deviennent alors un conflit visible.

## Base vide, réinstallation, restauration

| Situation | Comportement |
| --- | --- |
| SQLite vide au démarrage, compte avec données | Récupération de l’état courant. Aucune publication de suppression. |
| Réinstallation | Même chose. Le nouvel espace local n’est pas une demande d’effacement. |
| Nouveau compte vide | Rien à récupérer. Les créations locales suivantes se publient. |
| Restauration d’une ancienne sauvegarde | Protocole ci-dessous. |
| Base vierge | Distincte d’une suppression explicite. L’absence de fichier n’écrit aucun tombstone distant. |

### Protocole de restauration historique

1. Suspendre le nouveau flux de synchronisation.
2. Terminer ou figer l’outbox. Ne pas l’effacer.
3. Créer une sauvegarde locale de l’état actuel, comme le lot 04.
4. Restaurer le fichier choisi, après contrôle d’intégrité.
5. Marquer l’espace comme restauré depuis un historique. Le curseur de synchronisation de cet appareil est invalidé.
6. Tirer l’état courant du compte.
7. Réconcilier : les entités de la sauvegarde qui sont plus anciennes que l’état courant ne sont pas republiées comme vérité. Les modifications locales qui étaient dans l’outbox avant la restauration sont réappliquées ou placées en conflit.
8. Publier seulement après cette réconciliation, et seulement les opérations encore légitimes.
9. Reprendre la synchronisation.

Une restauration ne doit pas écraser en silence les données déjà présentes sur les autres appareils. Les autres appareils gardent l’état courant. L’appareil restauré revient vers cet état, sauf choix explicite de remplacement, qui est une autre opération, confirmée, et qui crée d’abord une sauvegarde.

## Quatre opérations distinctes

| Opération | Sens | Effet sur les autres appareils |
| --- | --- | --- |
| Récupérer l’état actuel | Installation ou curseur perdu | Aucun |
| Restaurer un état historique | Choix volontaire d’une sauvegarde | Aucun écrasement automatique |
| Importer des données supplémentaires | Ajout, par exemple un PGN ou le travail invité | Les nouvelles entités se publient |
| Remplacer volontairement | Action destructive confirmée | Seulement après sauvegarde et confirmation. Hors parcours normal |

## Première connexion et changement de téléphone

| Cas | Comportement |
| --- | --- |
| Nouveau compte vide | Base locale du compte vide, ou contenu explicitement importé. Rien n’est inventé. |
| Compte existant, nouvelle installation | Connexion, récupération progressive, reprise. Aucune restauration manuelle. |
| Compte existant, données locales déjà présentes | Réconciliation par entité. Aucun remplacement global. |
| Invité qui crée un compte | Le travail invité n’entre dans le compte que par un import explicite. Décision produit à confirmer. |
| Invité qui rejoint un compte existant | Même règle. Aucune fusion implicite. |
| Changement de compte | Barrière déjà existante. L’outbox de A ne part pas vers B. |
| Déconnexion avec opérations en attente | Les opérations restent dans le fichier du compte. Elles repartent à la prochaine connexion du même compte. L’interface le dit. |
| Téléphone perdu | Les données déjà synchronisées restent sur le compte. Les données jamais publiées sont perdues avec l’appareil. Une sauvegarde lot 04 déjà créée reste récupérable. |
| Désinstallation avant synchronisation | Même perte locale. Le compte conserve seulement ce qui a été transmis ou sauvegardé. |
| Session expirée en déplacement | Le travail local continue. La publication attend le renouvellement ou la reconnexion. |
| Suppression définitive du compte | Arrêt des échanges, suppression distante selon le contrat du lot 03, conservation ou effacement local selon la confirmation déjà prévue. Aucune republication ensuite. |

Aucune fusion implicite entre deux propriétaires.

## Décisions validées

Les modifications compatibles se fusionnent. Un conflit non fiable conserve les deux versions : commentaires différents sur un même coup, variante modifiée des deux côtés, suppression contre modification, répertoire modifié simultanément. L’heure locale n’arbitre pas.

Les données invité ne sont jamais importées automatiquement. Un appareil absent plus de 180 jours réconcilie l’état courant et conserve ses opérations locales non transmises. Il ne recrée pas un élément supprimé.

## Lot 04 et lot 05

La sauvegarde historique reste le moyen de revenir à un état choisi. La synchronisation reste le moyen de retrouver l’état courant. Les deux écrans doivent le dire avec des mots différents. Une sauvegarde automatique, si elle est ajoutée plus tard, ne doit pas être présentée comme la preuve que le compte est à jour.
