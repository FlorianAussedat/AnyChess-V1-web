# Checklist Pixel — Preview vc25 / Lot 13C

**Ne pas cocher « validé » sans essai appareil réel.**

## Install

- [ ] Installer vc24 (si absent) depuis la release `v0.0.8-preview-4a0fe44`
- [ ] Créer données de test (répertoire + parties bibliothèque)
- [ ] Mettre à jour vc24 → vc25 (sans désinstaller)
- [ ] Vérifier conservation des données locales
- [ ] Confirmer `versionCode=25`, package `com.anychess.preview`

## Arbre

- [ ] Ouverture sur vue graphique ; exploration Par branche / Vue globale
- [ ] Grand répertoire : chargement non bloquant (`tree-layout-loading`) puis pan/zoom sans zones vides prolongées
- [ ] Dézoom maximal : branches lisibles (LOD) ; agrandissement redonne toutes les branches
- [ ] Couleurs pédagogiques / branches mixtes conservées ; sélection = bordure
- [ ] Pas de reconstruction complète au pan / à la sélection

## Import

- [ ] Lichess compte existant avec parties publiques
- [ ] Chess.com archives multi-mois ; message partiel si archive en erreur
- [ ] Annulation puis nouvelle récupération ; changement de plateforme / pseudo
- [ ] Fermeture écran pendant fetch ; pas d’import en double
- [ ] Pseudos mémorisés indépendamment ; PGN manuel direct préservé

## Hors scope

Lots 13D / 13E, pédagogie, migration Supabase prod.
