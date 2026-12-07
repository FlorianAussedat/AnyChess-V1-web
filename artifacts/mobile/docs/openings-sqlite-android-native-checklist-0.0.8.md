# Android native — SQLite openings corpus (0.0.8)

À exécuter sur Pixel / émulateur **après** build Preview validé (pas avant).

## Préparation

1. Installer une Preview **antérieure** (ex. vc16) avec éventuellement un répertoire rempli.
2. Installer **par-dessus** l’APK SQLite (même `com.anychess.preview` / même certificat).
3. Cold start.

## Attendu au premier lancement

- [ ] Ouvertures locales vides (reset schema v2 accepté).
- [ ] Vosk FR/EN toujours disponibles offline.
- [ ] Préférences appareil conservées.
- [ ] Session cloud non effacée ; **aucune** suppression distante automatique.

## Fonctionnel

- [ ] Créer dossier Blancs « Italian »
- [ ] Importer un PGN multi-lignes vers « À classer » → bilan visible
- [ ] Déplacer / renommer / supprimer dossier
- [ ] Export PGN d’une étude
- [ ] Redémarrage froid → données SQLite présentes
- [ ] Mode avion → créer + importer + lire stats
- [ ] Synchroniser (si compte) → pas de perte distante ; push local OK

## Volume (si possible)

- [ ] Import ~1000 lignes sans `local_quota`
- [ ] Sessions stats après plusieurs exercices

## Lot 09 — Sauvegarde / restauration `.anychess` (cumulatif)

Recette Pixel **non déclarée** ici ; cases à cocher après Preview validé (lot 13).

- [ ] Paramètres → Mes sauvegardes : inventaire live cohérent (dossiers, lignes, fiches, tentatives, parties, prefs)
- [ ] Créer → SAF : fichier réel `*.anychess` (pas texte gzip dans le message)
- [ ] Annulation SAF : **pas** de statut « sauvegarde réussie » / meta inchangée
- [ ] Partage : pièce jointe fichier `.anychess` (pas corps compressé en clair)
- [ ] Meta dernière sauvegarde isolée par compte (taille + date exactes)
- [ ] Avertissement non-chiffrement visible
- [ ] Restaurer → aperçu → confirmation → données remplacées ; stats / arbre / Mon entraînement à jour immédiatement
- [ ] Restaurer avec safety impossible (espace) → **aucune** mutation
- [ ] Kill app pendant restore → cold start : **barrière recovery** avant écrans métier ; état cohérent (safety) + sync cloud toujours en pause
- [ ] Échec recovery au boot → écran « Récupération de sauvegarde » + retry (pas de démarrage normal)
- [ ] Message « Synchronisation suspendue après restauration » ; reprise impossible si journal/recovery non résolu
- [ ] Logout / login / switch compte : hold **non** contourné
- [ ] Hold cloud post-restore : aucun push/pull jusqu’à reprise explicite autorisée
- [ ] Changement de compte pendant export / restore / rollback → abort propre
- [ ] Préférences **appareil** (`device.preferences`) inchangées après restore
- [ ] Compte neuf / répertoire vide / shards PGN / batches `.pN` : export → restore OK
- [ ] Web (si testé) : download ≠ enregistrement disque vérifié

## Lot 10 — Sync multi-appareils & sauvegardes cloud (cumulatif)

Recette Pixel **non déclarée** ; cases après Preview (lot 13). Migration `user_private_backups` : **préparée, non appliquée** jusqu’à validation.

- [ ] Paramètres → Mes données : statut sync cohérent (jamais « tout synchronisé » si pending/erreur/hold)
- [ ] Hors ligne : répertoire utilisable ; changements locaux conservés
- [ ] Retour réseau / sync manuel : push/pull sans retransfert complet du répertoire
- [ ] Option Wi‑Fi only : auto sync différé sur mobile ; sync manuel propose le transfert cellular
- [ ] Deux appareils même compte : edits indépendants conservés
- [ ] Conflit même PGN / même fiche : les deux versions accessibles (pas de perte silencieuse)
- [ ] Stats / SRS : pas de doublon de tentatives après sync croisé
- [ ] Après restore lot 09 : hold actif + écran A/B/C ; pas de sync auto avant décision
- [ ] A keep-local = replace distant vérifié + génération workspace ; B = safety courante + pull ; C = hold conservé
- [ ] Sauvegardes fichier : **pas** de raccourci « relâcher hold » (redirige vers Mes données)
- [ ] Conflits non résolus listés sur Mes données ; choix + confirmation explicite
- [ ] Sync auto (appareil) + Wi‑Fi only (appareil) : pas de réécriture permanente distante de la préférence Wi‑Fi
- [ ] Créer sauvegarde cloud manuelle / auto (après migration) : entrée datée indépendante de `user_documents`
- [ ] Liste complète des backups (pas plafonnée à 8 sans « afficher tout »)
- [ ] Suppression accidentelle locale **n’efface pas** les snapshots cloud
- [ ] Restauration cloud → safety locale + hold
- [ ] Isolation RLS : compte B ne voit pas les backups de A
- [ ] Changement de compte pendant sync / backup : pas d’écriture croisée
- [ ] Ancien appareil après choix A : ne republie pas l’ancien corpus (génération)
