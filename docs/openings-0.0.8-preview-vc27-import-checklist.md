# Checklist Pixel — Preview vc27 / importations seules

**Ne cocher que les 4 parcours d’importation. Ne pas retester les 9 items déjà validés en vc26.**

## Prérequis

- [ ] Mettre à jour vc26 → vc27 sans désinstaller (`com.anychess.preview`)
- [ ] Données locales conservées

## 1. Chess.com (pseudo Ozzda)

- [ ] Récupérer 10 parties publiques
- [ ] Importer une partie → ouverture directe analyse + Stockfish
- [ ] Importer plusieurs → visibles dans **À classer**, ouverture d’une partie
- [ ] Réimporter un doublon → message + ouvrir l’existante
- [ ] En cas d’échec → message visible (pas caché derrière la liste) + diagnostic Preview copiable

## 2. Lichess

- [ ] Même scénario qu’en 1 (une / plusieurs / doublon / échec visible)

## 3. Fichier PGN / TXT

- [ ] Un seul libellé long « Importer un fichier PGN » (onglet = « Fichier »)
- [ ] Premier appui ouvre le sélecteur Android
- [ ] Après import : partie ouverte ou listée dans À classer — pas rester bloqué sur l’écran d’import sans erreur

## 4. Collage PGN

- [ ] Coller un PGN valide → enregistrement vérifié → accès analyse
- [ ] Multipartie / doublon / échec : mêmes règles que ci-dessus

## Diagnostic Preview

Si un parcours échoue encore : ouvrir le bloc **Diagnostic d’importation**, copier le rapport (sans secret), l’envoyer.
