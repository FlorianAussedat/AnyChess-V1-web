# Protocole Pixel — AnyChess Storage Rehearsal vc1

Recette produit isolée. **Aucun ADB requis.** Ne pas toucher Stable, Preview, Dev ni Storage Lab.

| Champ | Valeur |
| --- | --- |
| Application | AnyChess Storage Rehearsal |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` · versionCode `2` (installer **par-dessus** vc1, même signature) |
| Fichier | `AnyChess-Storage-Rehearsal-0.0.9-vc2.apk` |
| Tag | `v0.0.9-storage-rehearsal-vc2` |
| Données | synthétiques uniquement |
| Réseau | services distants désactivés dans le binaire ; mode avion recommandé en plus |

## Avant de commencer

1. Télécharger l’APK depuis la prérelease GitHub (lien direct dans [lot02c-product-rehearsal-vc1.md](lot02c-product-rehearsal-vc1.md)).
2. Garder Stable / Preview / Dev / Storage Lab installés tels quels.
3. Installer **à côté** (package différent → sandbox Android séparée).
4. Activer le mode avion pour la première session (protection supplémentaire).

## Étapes

### 1. Installation parallèle et identité

| Action | Attendu |
| --- | --- |
| Installer l’APK | Nouvelle icône / libellé **AnyChess Storage Rehearsal** |
| Ouvrir l’app | Bandeau rouge **Recette — données synthétiques** |
| Ouvrir la console (bandeau) | Package `com.anychess.storage.rehearsal`, variante `rehearsal`, SHA Git affiché |

### 2. Premier démarrage hors ligne

| Action | Attendu |
| --- | --- |
| Laisser le boot terminer | Bibliothèque synthétique attachée (défaut 100 parties) |
| Console → Parties / Dossiers | Compteurs cohérents ; backend `sqlite_v1` |
| Aucune invite de compte réel | Pas de synchro Supabase |

### 3. Navigation dans les écrans AnyChess

Depuis la console ou la navigation produit : Bibliothèque, Analyseur, Ouvertures/score, Préférences, Sauvegardes.

| Disponible | Partiel | Non disponible (vc1) |
| --- | --- | --- |
| Bibliothèque, dossiers, recherche, lecteur, analyseur | Compte synthétique invité (pas de multi-comptes cloud) | Reprise workspace depuis l’écran de démarrage produit |
| Score, préférences, sauvegarde/restauration personnelles | Interruptions aux frontiers listées | Migration réelle / sync cloud |
| Fixtures 100 / 1 000 / 5 000 | — | Activation Stable/Preview/Dev |

### 4. Bibliothèque synthétique

Console → **Jeux synthétiques** → `100` / `1000` / `5000`. Noter la durée affichée. Vérifier le nombre de parties après chargement.

### 5. Modifications individuelles

Dans la bibliothèque : ouvrir une partie, annoter, renommer, déplacer, supprimer explicitement. Retour console → vérifier compteurs.

### 6. Fermeture forcée et réouverture

Paramètres Android → Applications → Storage Rehearsal → **Forcer l’arrêt** → rouvrir. Persistance attendue. Console → **Vérifier après réouverture** (intégrité ok).

### 7. Sauvegarde et restauration

Écran **Sauvegardes personnelles** et/ou console (**Sauvegarde personnelle (méta)** / **Restauration (même fixture)**). Aucun reset silencieux si restauration incomplète — la barrière doit rester visible.

### 8. Interruptions physiques

Console → armer une frontière (`before_prepare` … `after_finalize`) → lancer une restauration / reload fixture → forcer l’arrêt au moment opportun → rouvrir → vérifier barrière / pas de purge.

### 9. Vérification indépendante

Console → **Vérifier après réouverture** puis **Copier le rapport anonymisé**.

### 10. Comptes synthétiques

Uniquement l’espace invité / rehearsal. **Ne pas** se connecter à un compte réel (les services distants sont coupés).

### 11. Performance et croissance

Mesurer 100 → 1 000 → 5 000 : durée de chargement fixture, fluidité liste, espace disque libre (console).

### 12. Export du rapport

Copier le rapport JSON anonymisé depuis la console (presse-papiers).

## Scénarios impossibles en vc1

- Reprise d’une restauration incomplète depuis l’**écran de démarrage** produit (UI absente). Exercer la reprise via console + frontiers, sans reset/purge.
- Toute validation qui toucherait Stable / Preview / Dev / Lab.
- Déclarer la validation physique « faite » sans exécution Pixel par Florian.

## Interdictions

Pas de désinstallation des autres apps AnyChess. Pas de merge. Pas d’activation réelle. Pas de données personnelles de Florian.
