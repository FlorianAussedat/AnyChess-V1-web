# Lot 08 — Checklist Pixel (différée → lot 13)

Ne **pas** cocher comme exécutée avant APK lot 13.  
PR brouillon lot 08 · branche `cursor/games-repertoire-analysis-01-c3c4` · pas d’EAS / APK / versionCode.  
Cumulative avec lots 01–07.

## À vérifier sur Pixel 8 Pro (après APK lot 13)

- [ ] Import fichier PGN / collage / multi-parties / prévisualisation / sélection
- [ ] Doublons refusés ; métadonnées conservées
- [ ] PGN Chess.com et Lichess importables manuellement
- [ ] Liens « Ouvrir » Chess.com / Lichess ; fetch Lichess public optionnel
- [ ] Import parties ≠ import répertoire d’ouvertures
- [ ] Choix du camp ; prompt si ambigu ; jamais analyser l’adversaire par erreur
- [ ] Rapport : conforme / alt / sortie perso / sortie adverse / fin prépa / transposition
- [ ] Coups hors répertoire **sans** rouge « faute » Stockfish
- [ ] Taux de conformité avec dénominateur explicite ; pas de pénalité sortie adverse
- [ ] Actions : PGN, analyseur, arbre, cours, retravailler (début de ligne)
- [ ] Enrichissement manuel volontaire uniquement ; nouvelles lignes désactivées (lot 03)
- [ ] Aucun impact SRS / stats exercices / records / FE
- [ ] Fonctionnement hors ligne de l’analyse locale (après import)
- [ ] Isolation comptes
- [ ] Thème Éclipse ; safe areas ; pas de fond blanc parasite
- [ ] FR / EN
- [ ] Non-régression lots 01–07

### Docs lot 08

- `artifacts/mobile/docs/openings-0.0.8-lot08-games-repertoire.md`
- `artifacts/mobile/docs/openings-0.0.8-lot08-audit.md`
- `artifacts/mobile/docs/openings-0.0.8-lot08-platform-feasibility.md`
- `artifacts/mobile/docs/openings-0.0.8-lot08-codex-handoff.md`
- `docs/openings-0.0.8-lot08-pixel-checklist.md`
- `docs/openings-lot08-import-classification-mock.png`
- `docs/openings-lot08-analyse-repertoire-mock.png`
- `docs/openings-lot08-analyse-repertoire-mock-v2.png`
- `docs/openings-lot08-reliability-issues.png`

### Fiabilisation (après #194 reliability)

- [ ] Fin de prépa = 100 % si tout conforme
- [ ] Sortie adverse = 100 % si coups perso conformes
- [ ] Uncovered / empty / FEN invalide sans faux %
- [ ] Toutes les continuations préparées + choix de variante
- [ ] Chronologie complète ; coups consultables
- [ ] Navigation : PGN `n{ply}`, analyseur avant divergence, arbre, cours, fiche lot 02
- [ ] Retravailler annonce « depuis le début » ; pas d’activation auto

### Validation finale (passe #194)

- [ ] Transposition réelle : sortie → **un** retour → coups conformes ; compteurs OK
- [ ] Chronologie : n° de coup / camp au trait issus de la FEN initiale (départ custom)
- [ ] Cours ancré sur `divergencePlyIndex` de la variante sélectionnée (y compris sans divergence)
- [ ] Changement compte / partie : pas de mélange de rapports ; invalidation cache
- [ ] Retravailler : éligibilité live recalculée (pas le flag stale du rapport)
- [ ] **Perf** : `setTimeout(0)` ne rend pas l’index/analyse non bloquants — mesurer jank / ANR sur gros répertoire (ne pas déclarer OK sans cet essai)
