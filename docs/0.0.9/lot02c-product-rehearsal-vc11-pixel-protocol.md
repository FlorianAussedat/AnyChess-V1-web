# Protocole Pixel 8 Pro — Storage Rehearsal vc11

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc11/AnyChess-Storage-Rehearsal-0.0.9-vc11.apk)  
**SHA-256 :** `6686f0b6c62c21c1f8a08117bddca2b7313d71f238cf0debfb2ca3779aa8ced2`  
**SHA embarqué :** `c954aa3a604db928238ed7bb62fb4c6f061c5115`  
**SHA-256 bundle Hermes :** `63efa3bccccc07ac384445d7abb79188b2b84c8f22ef91eeea40f66c768c55a6`  
**Package :** `com.anychess.storage.rehearsal` · **versionCode 11** · arm64-v8a  
**Certificat :** identique vc1–vc10 (`20:18:EA:7F:…:85:7F`)

Objectif : **récupérer l’installation vc10 bloquée**, puis distinguer restauration normale et récupération après interruption. Aucun message ne doit affirmer que les données sont conservées ou restaurées sans preuve.

## Installation

1. Conserver l’app vc10 — **ne pas désinstaller**, **ne pas effacer les données**.
2. Installer vc11 **par-dessus**.
3. Ouvrir l’app. Même si l’écran « Stockage protégé » ou « Démarrage rehearsal » apparaît, recopier le bloc **Identité** :
   - versionCode natif — attendu **11**
   - SHA build natif — attendu `c954aa3a604db928238ed7bb62fb4c6f061c5115`
   - SHA JS config — même valeur
   - SHA bundle JS — attendu `63efa3bccccc07ac384445d7abb79188b2b84c8f22ef91eeea40f66c768c55a6`
   - Origine bundle — attendu `apk-embedded…`
   - Cohérence — attendu `natif = JS`
4. Si versionCode natif ≠ 11 **ou** SHA natif = `6e587308…` / `6b91eb45…` / `3fdb770…` / `78fd1dfd…` : l’APK vc11 n’est pas celle qui tourne. Arrêter. Joindre ces lignes.

L’identité ne dépend pas de l’état du stockage. Si ces lignes manquent, l’APK n’est pas prouvée.

## A. Récupération initiale de l’installation vc10

À faire **avant** toute nouvelle sauvegarde ou restauration.

1. Laisser le démarrage vc11 se terminer. Ne pas toucher aux boutons fixture.
2. Noter l’écran obtenu :
   - console recette, **ou**
   - « Stockage protégé » avec identité + ligne Récupération, **ou**
   - « Démarrage rehearsal » avec identité + récupération.
3. Sur la console, recopier **exactement** :
   - Barrière durable
   - Détail barrière
   - Barrière (libellé)
   - Barrière récupérable
   - Récupération
   - Détail récupération
   - Phase restauration
   - Curseur restauration
   - Restore pending
   - Erreur de session
   - Intégrité
   - Handle SQLite
   - Parties / dossiers
   - Backend / Génération
4. Résultats attendus, **un seul** des trois :
   - **Récupérée :** Récupération = `resumed`, Restore pending = `non`, Barrière durable = `none`, Intégrité = `ok`, bibliothèque ouvrable. Détail = `reprise validée…`.
   - **Abandonnée après preuve :** Récupération = `aborted`, Restore pending = `non`, Intégrité = `ok`. Le message d’échec éventuel ne peut parler de génération précédente **que** si « la génération précédente a été vérifiée et reste active ».
   - **Toujours bloquée :** Récupération = `blocked` **ou** Restore pending = `oui`. Phase et curseur doivent être lisibles, ou le détail doit dire pourquoi ils ne le sont pas. Aucun texte du type « données conservées » / « restaurées ».
5. Si encore bloquée : copier le diagnostic recette et le rapport anonymisé. **Ne pas** réessayer une fixture, **ne pas** désinstaller, **ne pas** effacer.
6. Si récupérée : ouvrir **Bibliothèque / dossiers** et noter le nombre de parties. Attendu : les 1001 parties du fichier Pixel, pas un jeu synthétique de 100. Un reset à 100 serait un échec.

## B. Restauration normale

Seulement si A a donné **Récupérée** ou **Abandonnée après preuve**, identité vc11 confirmée, Intégrité `ok`, Restore pending `non`.

1. Console → **Sauvegardes personnelles** → créer une sauvegarde. Conserver les acquis vc10 : `create:ok`, puis `export:saved` ou `share:file`.
2. Renommer une partie (drift).
3. Restaurer le `.anychess` **relu depuis le dossier SAF ou Drive/Fichiers**, pas depuis un texte partagé.
4. Attendu si la restauration aboutit :
   - dialogue « Restauration terminée. »
   - console : Restore pending `non`, Barrière durable `none`, Intégrité `ok`, Récupération `none` ou `resumed`
   - le drift est annulé ; le résumé de bibliothèque n’a pas à égaler l’aperçu (catégories différentes : dossiers/lignes de bibliothèque vs répertoire/lignes d’ouverture)
5. Si la restauration échoue :
   - message **uniquement** « Restauration impossible. La génération précédente a été vérifiée et reste active. » **ou** « Restauration interrompue. L’état des données précédentes n’a pas pu être confirmé. »
   - aucun autre texte ne doit dire que les données sont conservées ou restaurées
   - recopier les lignes de barrière et de récupération comme en A.3

## C. Récupération après interruption

Seulement si A est sorti de `restore_pending`. Ne pas désinstaller.

1. Console → **Points d’interruption physiques** → armer `after_prepare` (état scellé, proche du blocage vc10).
2. Lancer une restauration du même `.anychess`.
3. Quand l’app s’arrête sur la frontière : **Forcer l’arrêt** Android (Paramètres → Applications → Storage Rehearsal → Forcer l’arrêt).
4. Relancer. Recopier identité, barrière, récupération, phase, curseur, comme en A.3.
5. Attendu :
   - reprise automatique si le plan se vérifie encore : Récupération `resumed`, Restore pending `non`, Intégrité `ok`, drift annulé
   - **ou** abandon seulement après preuve : Récupération `aborted`, génération précédente vérifiée
   - **ou** toujours en attente : Restore pending `oui`, phase/curseur affichés, message d’échec non confirmé
6. Si Restore pending reste `oui` : utiliser une fois **Reprendre ou abandonner la restauration**. Recopier à nouveau A.3. Ne pas armer une seconde frontière avant ce constat.

## Interdits

- Ne pas désinstaller, ne pas effacer les données, ne pas réinitialiser l’application.
- Ne pas installer Stable / Preview / Storage Lab sur les mêmes données.
- Ne pas activer SQLite produit, ne pas fusionner #233.
- Ne pas charger une fixture 100 / 1001 / 5000 pendant A.
- Ne pas traiter `share:file` comme un enregistrement Drive.
- Ne pas déclarer les données conservées ou restaurées sans les lignes de preuve ci-dessus.
