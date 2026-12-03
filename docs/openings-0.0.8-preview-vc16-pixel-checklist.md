# Pixel 8 Pro — checklist Preview 0.0.8 vc16 (`01974ef`)

Recette consolidée après intégration #171 / #173 / #174 / #175 / #177 sur `major-update/0.0.8`.

APK : [AnyChess-Preview-0.0.8-vc16-01974ef.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-01974ef/AnyChess-Preview-0.0.8-vc16-01974ef.apk)

## Installation & identité

- [ ] Installer **par-dessus** Preview vc15 (sans désinstaller) — package `com.anychess.preview`
- [ ] Settings / À propos : VersionName `0.0.8`, VersionCode `16`
- [ ] Ouvertures, stats, paramètres et compte conservés après update
- [ ] Lancement **sans Metro** / sans réseau de build (avion OK pour le shell)

## #171 — Arbre : indicateurs permanents

- [ ] Arbre : pastilles / états de maîtrise visibles **sans** toggle Afficher/Masquer
- [ ] Sheet nœud : infos maîtrise + pédagogie présentes
- [ ] Changement de vue graphique / liste conserve les indicateurs

## #174 — Dossiers & import PGN / soft-shards

- [ ] Créer un dossier (nom valide / quota)
- [ ] Import PGN multi-fichiers : bilans honnêtes (succès / skip / erreur)
- [ ] Rechargement app : repertoire intact (shards OK)
- [ ] Export PGN d’une ligne / dossier

## #173 — Fiabilité stats

- [ ] Dashboard stats charge sans crash sur grand repertoire
- [ ] Filtres dossier / côté / période cohérents
- [ ] Compteurs alignés avec le ledger (pas de double-comptage évident)

## #175 — Pédagogie

- [ ] États : Non travaillé / En cours / Acquis / À consolider
- [ ] Learning binaire n’est plus la SoT écrite
- [ ] Aujourd’hui : buckets travail + CTA
- [ ] Erreurs fréquentes / agrégats cohérents
- [ ] Tree + stats partagent les mêmes états pédagogiques

## #177 — Historique visuel & calendrier

- [ ] Dual hero : % acquis + % découvert
- [ ] Barre 4 états lisible
- [ ] Bandeau historique : ✓ verts / ✕ rouges, tap → détail
- [ ] Graphique « parfait » = succès d’exercice (pas autonomous ply)
- [ ] Comparaison de période : masquée ou expliquée si insuffisant
- [ ] Calendrier mois : prev/next, aujourd’hui, détail jour
- [ ] Calendrier année : scroll, jours futurs distincts
- [ ] Empty states progressifs (vide → import ; importé jamais entraîné → pédagogie)

## SRS / révision (non-régression)

- [ ] Due SRS orthogonal à la pédagogie
- [ ] Stratégies de révision inchangées fonctionnellement
- [ ] Fin de session : stats / mastery mises à jour

## Hors ligne

- [ ] Mode avion : ouvrir hub, arbre, stats, historique, calendrier (données locales)
- [ ] Vosk FR/EN : dictée offline si micro autorisé
- [ ] Stockfish embarqué : analyse / force jouable offline

## i18n

- [ ] FR et EN : nouveaux libellés pédagogie / calendrier / historique / aide
- [ ] Pas de clés brutes visibles dans l’UI

## Smoke final

- [ ] Jouer / Réciter / Réviser une ligne connue
- [ ] Retour stats : nouvelle tentative visible dans l’historique
- [ ] Pas de freeze au cold start (~Pixel 8 Pro)
