# 02C · Conditions de recette sur Pixel

**Protocole préparé, aucune exécution sur téléphone.** La recette automatisée Android est reportée après 0.0.9. La validation native reste obligatoire avant toute activation réelle. Le code de ce lot exige Node et un KV mémoire. Une future expérimentation native nécessite donc un adaptateur de laboratoire distinct, relu et autorisé. Ne jamais lever les protections dans une Preview distribuée pour réaliser cette recette.

## Préparation indépendante

- [ ] Consigner le SHA, la variante du client de laboratoire, la version Android et la version SQLite. Utiliser un profil isolé sans compte, archive ni répertoire personnel de Florian. Interdire les connexions distantes et substituer les services par des doubles.
- [ ] Vérifier l’emplacement Expo, les droits, la taille du fichier avant ouverture et les annexes SQLite. Relever les modes de journal, synchronisation et clés étrangères. Exiger une vraie fermeture et une réouverture avec un nouveau handle.
- [ ] Préparer hors appareil les manifestes synthétiques invité, A et B. Conserver indépendamment les JSON originaux, empreintes, ordre, IDs, textes, relations, suppressions et champs inconnus. Fournir aussi une sauvegarde dont la restauration a été démontrée sur une autre fixture.
- [ ] Relever l’espace libre avant et pendant le test. Prévoir simultanément la source, la cible, les index, les journaux et une marge mesurée. Ne pas remplir le disque physique. Simuler quota, ENOSPC et verrouillage par injection.

## Séquence manuelle à autoriser ultérieurement

1. Vérifier le comportement par défaut sans migration et sans écriture de préparation. Simuler un démarrage hors ligne sur profils v1, v2, invité et comptes séparés. Confirmer le refus des versions futures et des propriétaires incertains.
2. Dans le laboratoire seulement, tester 0, 100, 1 000, 10 000 puis 50 000 parties si les mesures le permettent. Inclure blocs compressés, fragments historiques, PGN très long, annotations Unicode, doublons distincts, dossier parent placé après l’enfant, analyses et tombstones.
3. Interdire chaque écriture AsyncStorage puis injecter les limites CursorWindow, un bloc manquant, un JSON invalide et une lecture intermittente. Contrôler les codes anonymisés, la préservation des sources et l’absence d’envoi réseau. Distinguer fichier absent et lecture refusée.
4. Interrompre le processus avant et après réservation, dans plusieurs lots, autour du commit, à la fermeture, à la réouverture, durant les contrôles et autour du commit de publication. Effectuer deux reprises à froid par point. Comparer le curseur, les compteurs, les digests par lot et la génération visible.
5. Provoquer une concurrence et une bascule A → B → A, y compris pendant une lecture différée. S’assurer qu’un résultat ancien ne s’affiche pas et qu’aucun ancien dépôt ne peut écrire. Vérifier indépendamment le retour vers l’invité et les comptes stationnés.
6. Examiner les requêtes du lecteur, de la recherche et de l’analyseur. Modifier une partie en SQL, rendre la source historique inaccessible et redémarrer. Vérifier la dernière édition, les analyses, la fidélité des PGN et l’interdiction de tout repli. Tester le refus explicite des consommateurs encore incompatibles.
7. Mesurer durée par phase, temps de reprise et de premier rendu, PSS, mémoire JS, gel du fil JS, E/S, volume maximal du journal et espace résiduel. Comparer les manifestes complets et contrôler integrity_check et foreign_key_check sur une copie indépendante.

## Critères de refus

Écart de contenu même unique, attribution ambiguë, mutation de la source, double écriture, publication incomplète, dépôt obsolète accepté, restauration non démontrée, régression inexpliquée ou budgets non approuvés interdisent l’activation. Geler l’espace concerné et conserver toutes les représentations. Aucune désinstallation, rétrogradation, purge, réinitialisation ou resynchronisation forcée.
