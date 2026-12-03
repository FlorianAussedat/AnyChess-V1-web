# Checklist recette Pixel 8 Pro — stats pédagogiques (PR #175)

## Prérequis

- Preview 0.0.8 avec la build de cette PR (pas d’APK généré ici).
- Répertoire avec ≥ quelques lignes déjà entraînées (Play + Récite).
- Mode hors ligne après chargement initial.

## Mon répertoire

- [ ] Indicateur principal « X % de lignes acquises — a/b ».
- [ ] Compteurs : total, acquises, en apprentissage, à consolider, non travaillées.
- [ ] Barre empilée à 4 couleurs lisible en portrait.
- [ ] Aucun « score SRS moyen » présenté comme % de maîtrise.

## À travailler aujourd’hui

- [ ] Affiche due SRS, à consolider, non travaillées, erreurs fréquentes.
- [ ] Les effectifs ne sont pas additionnés en un faux total.

## Mes performances

- [ ] Coups 1er essai avec numérateur/dénominateur (ou « Pas encore de données »).
- [ ] Exercices réussis sans erreur = parfaites / terminées évaluables.
- [ ] Ancien libellé « Réussite autonome » absent du résumé.
- [ ] Filtre temporel ne change pas les compteurs d’état du répertoire.

## Avec / sans échiquier

- [ ] Deux blocs séparés (lignes, tentatives, parfaites, 1er essai).
- [ ] Sessions `review` historiques non classées restent hors modalités.

## Erreurs fréquentes

- [ ] Seulement ≥ 3 présentations distinctes.
- [ ] Priorité aux difficultés actuelles.
- [ ] Tap ouvre la fiche ligne.

## Graphiques

- [ ] Progression des acquisitions lisible (~360 dp de large).
- [ ] Activité (sessions) et performances fluides.
- [ ] Jours vides ≠ 0 % d’échec.

## Aide

- [ ] « Comment sont calculées mes statistiques ? » FR/EN.
- [ ] Exemples des 4 états et 18 h.

## Learning / Study / Review

- [ ] Cartes Learning : % = lignes acquises / total (pas badge binaire).
- [ ] Indication « Données historiques limitées » si historique Learning sans ledger.
- [ ] Review intelligent : file SRS inchangée ; pool mastery lit play/récite.

## Non-régression

- [ ] Pas de reset stats au premier lancement.
- [ ] Clé `anychess.openingLineMastery.v1` toujours présente si elle existait.
- [ ] Fonctionnement hors connexion après cache local.
