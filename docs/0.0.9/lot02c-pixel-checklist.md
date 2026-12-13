# 02C · Conditions de recette sur Pixel

**Protocole préparé, aucune exécution sur téléphone dans le lot 02C métier.** La validation native reste obligatoire avant toute activation réelle. Le laboratoire Android dédié **AnyChess Storage Lab** (`com.anychess.storagelab`) est préparé séparément — voir [lot02c-storage-lab.md](lot02c-storage-lab.md) et [lot02c-storage-lab-checklist.md](lot02c-storage-lab-checklist.md). Ne jamais lever les protections dans une Preview distribuée pour réaliser cette recette.

## Préparation indépendante

- [ ] Consigner le SHA 02C, le merge #229 `6761a35ee01140b7fbeb7cde0c82b44c88d7fa91`, la variante du client de laboratoire, la version Android et la version SQLite. Utiliser un profil isolé sans compte, archive ni répertoire personnel de Florian. Interdire les connexions distantes et substituer les services par des doubles.
- [ ] Vérifier l’emplacement Expo, les droits, la taille du fichier avant ouverture et les annexes SQLite. Relever les modes de journal, synchronisation et clés étrangères. Exiger une vraie fermeture et une réouverture avec un nouveau handle.
- [ ] Préparer hors appareil les manifestes synthétiques invité, A et B. Conserver indépendamment les JSON originaux, empreintes, ordre, IDs, textes, relations, suppressions et champs inconnus. Fournir aussi une sauvegarde dont la restauration a été démontrée sur une autre fixture.
- [ ] Relever l’espace libre avant et pendant le test. Appliquer l’estimation `recommendedFreeBytes` du labo comme plancher documenté (pas comme seuil produit). Prévoir source + cible + index + journaux + marge. Ne pas remplir le disque physique. Simuler quota, ENOSPC et verrouillage par injection.
- [ ] Mesurer le pic mémoire du décodage JSON monolithique (PSS / heap JS) sur la plus grosse fixture acceptée. Si le pic menace le process Android, documenter l’échec et ne pas activer ; évaluer parse incrémental hors 02C.

## Séquence manuelle à autoriser ultérieurement

1. Vérifier le comportement par défaut sans migration et sans écriture de préparation. Simuler un démarrage hors ligne sur profils v1, v2, invité et comptes séparés. Confirmer le refus des versions futures et des propriétaires incertains.
2. Dans le laboratoire seulement, tester 0, 100, 1 000, 10 000 puis 50 000 parties si les mesures le permettent. Inclure blocs compressés, fragments historiques, PGN très long, annotations Unicode, doublons distincts, dossier parent placé après l’enfant, analyses et tombstones.
3. Interdire chaque écriture AsyncStorage puis injecter les limites CursorWindow, un bloc manquant, un JSON invalide et une lecture intermittente. Contrôler les codes anonymisés, la préservation des sources et l’absence d’envoi réseau. Distinguer fichier absent et lecture refusée.
4. Interrompre le processus avant et après réservation, dans plusieurs lots, autour du commit, à la fermeture, à la réouverture, durant les contrôles et autour du commit de publication. Enchaîner plusieurs interruptions sur la **même** migration. Effectuer deux reprises à froid par point. Comparer le curseur, les compteurs, les digests par lot et la génération visible. Confirmer l’absence de duplication.
5. Provoquer une concurrence et une bascule A → B → A, y compris pendant une lecture différée. S’assurer qu’un résultat ancien ne s’affiche pas et qu’aucun ancien dépôt ne peut écrire. Vérifier indépendamment le retour vers l’invité et les comptes stationnés.
6. Pendant `migration_lock`, tenter lecture et écriture de la clé bibliothèque via le chemin KV legacy → refus. Après publication, même contrôle. Reprendre les consommateurs autorisés uniquement via `bindLibrary` / dépôt génération. Modifier une partie en SQL, rendre la source historique inaccessible et redémarrer.
7. Mesurer durée par phase, temps de reprise et de premier rendu, PSS, mémoire JS (surtout decode JSON), gel du fil JS, E/S, volume maximal du journal et espace résiduel. Comparer les manifestes complets et contrôler integrity_check et foreign_key_check sur une copie indépendante. Conserver les sources historiques en cas d’échec.

## Critères de refus

Écart de contenu même unique, attribution ambiguë, mutation de la source, double écriture, publication incomplète, dépôt obsolète accepté, restauration non démontrée, régression inexpliquée ou budgets non approuvés interdisent l’activation. Geler l’espace concerné et conserver toutes les représentations. Aucune désinstallation, rétrogradation, purge, réinitialisation ou resynchronisation forcée.
