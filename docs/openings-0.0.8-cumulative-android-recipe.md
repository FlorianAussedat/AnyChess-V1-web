# Checklist cumulative Android — AnyChess 0.0.8 (lots 01–13)

Recette Pixel 8 Pro **différée** jusqu’au lot 13 (stratégie 6 déc. 2026).  
Ne jamais déclarer la recette native réussie sans appareil.  
Ne pas générer d’APK / EAS / bump `versionCode` avant le lot 13 (sauf ordre explicite).

Package Preview : `com.anychess.preview` · Installable par-dessus vc21 (même certificat).

---

## État d’intégration

| Lot | PR | Fusion `major-update/0.0.8` | SHA intégré | APK |
|-----|-----|------------------------------|-------------|-----|
| 01 — Audit, stabilité, perf | #187 | ✅ `788a3ed` | `788a3eda27d6e72c14ef252756956d436f006239` | Différé → lot 13 |
| 02 — Fiches pédagogiques | #188 | ✅ `cb21c9d` | (via #188) | Différé → lot 13 |
| 03 — Apprendre avant de réviser | #189 | ✅ `a828a0c` | `5bcd029` (HEAD PR) → merge `a828a0c` | Différé → lot 13 |
| 04 — Variantes alternatives / indices communs | #190 | ✅ `c509f45` | `b8a6afd` (HEAD PR) → merge `c509f45` | Différé → lot 13 |
| 05 — Mon entraînement intelligent | #191 ✅ | ☐ | `a242095` → merge `ff7411f` | Différé → lot 13 |
| 06 — Connaissances et statistiques | #192 ✅ | ✅ `59a48ac` | `5fb5887` → merge `59a48ac` | Différé → lot 13 |
| 07 — Arbre pédagogique / santé répertoire | #193 ✅ | ✅ `ea11d3f` | `1bf8951` → merge `ea11d3f` | Différé → lot 13 |
| 08 — Mes parties vs répertoire | #194 ✅ | ✅ `990f648` | `a759cf4` → merge `990f648` | Différé → lot 13 |
| 09 — Sauvegarde et restauration | brouillon | ☐ | `cursor/backup-restore-01-c3c4` | Différé → lot 13 |
| 10 — Conception synchronisation | — | ☐ | — | N/A (étude) |
| 11 — Conception bibliothèque communautaire | — | ☐ | — | N/A (étude) |
| 12 — Codex : finitions ciblées | — | ☐ | — | Différé |
| 13 — Intégration, APK, recette | — | ☐ | — | **Preview vc22+** |

---

## Lot 01 — à vérifier sur Pixel (après APK lot 13)

### Conservation

- [ ] SQLite / répertoires / historique / stats intacts après mise à jour
- [ ] Hors ligne : démarrage sans Metro ; Vosk FR/EN

### Retours vc21 / Prompt 01

- [ ] Terminologie « Répertoire d’ouvertures » / révision / progression (FR+EN)
- [ ] Partie classique : horloge humaine seule ; pause pendant Stockfish
- [ ] Commentaire long : Lire la suite / Réduire change la hauteur ; court = pas de bouton
- [ ] Safe areas StatusBar / nav
- [ ] Révéler coup : flèche + commentaire sur position **avant** erreur
- [ ] Continuer vs SF depuis la **déviation**
- [ ] Ligne révélée Jouer : coups cliquables → échiquier
- [ ] Réciter : liste cliquable, board reste aveugle
- [ ] Voir le cours → retour = même tentative
- [ ] Pas de flash blanc openings (stack / modales / tree)
- [ ] Perf ressentie hub / nav / ligne suivante (indicatif)

### Docs lot 01

- `artifacts/mobile/docs/openings-0.0.8-prompt01-pr187-validation.md`
- `artifacts/mobile/docs/openings-0.0.8-prompt01-audit-report.md`
- `docs/openings-0.0.8-prompt01-pixel-checklist.md`

---

## Lot 02 — à vérifier sur Pixel (après APK lot 13)

PR [#188](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/188) (brouillon) · branche `cursor/openings-folder-sheets-01-c3c4` · **pas** d’EAS / APK / versionCode pour ce lot.

### Conservation

- [ ] SQLite / répertoires / historique / stats intacts après mise à jour
- [ ] Hors ligne : fiche créable / consultable sans Metro
- [ ] Isolation comptes : discard cache fiche au switch

### Fiches pédagogiques

- [ ] Accès compact en tête de dossier ; CTA « Créer une fiche pédagogique » si vide
- [ ] Parent ≠ enfant (fiches distinctes)
- [ ] Rename / move : association `folderId` stable
- [ ] Delete récursif / PGN source : tombstone / soft-break ; FEN conservée
- [ ] Duplication : sous-dossiers + remap liens PGN sur la fiche clonée
- [ ] Lecture sans sections vides ; rename / reorder sections & blocs
- [ ] Import texte / fichier / extraction PGN (FEN initiale, before/after, original intact)
- [ ] Study via `nodeId`/`ply` ; multi-partie gérée
- [ ] Position depuis study sans commentaire ; orientation répertoire + flip
- [ ] Partie modèle (bibliothèque) + refs URL/citation
- [ ] Export fiche
- [ ] FR / EN ; safe areas ; clavier ; pas de flash blanc

### Docs lot 02

- `artifacts/mobile/docs/openings-0.0.8-lot02-folder-sheets.md`
- `docs/openings-0.0.8-lot02-pixel-checklist.md`
- `docs/openings-folder-sheets-captures/`
- Verdict fiabilisation critère par critère : description PR #188

---

## Lot 02 — statut

- [x] Fusionné (#188 → `major-update/0.0.8`, tip `cb21c9d`)
- [ ] Recette Pixel différée (points ci-dessus § Lot 02)

---

## Lot 03 — à vérifier sur Pixel (après APK lot 13)

PR brouillon **#189** · branche `cursor/openings-learning-activation-01-c3c4` · **pas** d’EAS / APK / versionCode.  
Recette Pixel **non déclarée**. Passe de fiabilisation : activation individuelle → pool sans activer les sœurs ; migration avant CTA ; pool vide si non prêt.

### Conservation / migration

- [ ] Lignes déjà sélectionnées en révision avant lot 03 restent activées
- [ ] Nouvel import / création : pas d’activation automatique
- [ ] Activation d’une seule variante d’un PGN multi-lignes → pool = 1
- [ ] Stats / SRS / fiches pédagogiques non régressés
- [ ] Isolation comptes ; cold start sans pool legacy silencieux

### Apprentissage & activation

- [ ] Séparation découverte / apprentissage / connaissances / activation / révision
- [ ] Play & Réciter manuels hors activation (PGN `enabled: false` jouable)
- [ ] « Ajouter aux révisions » / toggle study → même service ; jamais auto
- [ ] Stratégies intelligent / aléatoire / erreurs / ciblée respectent l’activation
- [ ] Empty-state sans ligne activée
- [ ] Cases 3 états + progression dossier ; refresh immédiat après toggle
- [ ] FR / EN ; safe areas

### Docs lot 03

- `artifacts/mobile/docs/openings-0.0.8-lot03-learning-activation.md`
- `docs/openings-0.0.8-lot03-pixel-checklist.md`
- `docs/openings-lot03-learning-activation-mock.png`
- `docs/openings-lot03-learning-path.png`

---

## Lot 04 — à vérifier sur Pixel (après APK lot 13)

PR brouillon · branche `cursor/openings-alt-variants-assist-01-c3c4` · **pas** d’EAS / APK / versionCode.  
Recette Pixel **non déclarée**.

### Variantes & assistance

- [ ] Bifurcation Dragon → Najdorf (même PGN) sans erreur ; label variante à jour
- [ ] Alternative autre PGN / autre dossier même camp
- [ ] Transposition réelle vs coup hors répertoire
- [ ] Ligne désactivée : hors programme, pas d’activation auto, pas de crédit révision départ
- [ ] Un attemptId ; pas de double tentative ; aides non reset
- [ ] L1 / L2 / L3 Jouer et Réciter ; reveal ligne distinct ; board Réciter à la demande
- [ ] Commentaires PGN ; Voir le cours → reprise même tentative après changement de variante
- [ ] Non-régression lots 01–03 ; perf ressentie OK

### Docs lot 04

- `artifacts/mobile/docs/openings-0.0.8-lot04-alt-variants-assist.md` (passe fiabilisation)
- `docs/openings-0.0.8-lot04-pixel-checklist.md`
- `docs/openings-lot04-alt-variants-assist.png`
- `artifacts/mobile/docs/openings-0.0.8-lot04-alternate-index-perf-bench.json` (généré par tests)

---

## Lot 05 — à vérifier sur Pixel (après APK lot 13)

PR brouillon #191 · branche `cursor/openings-intelligent-training-01-c3c4` · HEAD `bdd148d` · **pas** d’EAS / APK / versionCode.  
Recette Pixel **non déclarée**. Détail : `docs/openings-0.0.8-lot05-pixel-checklist.md`.

### Mon entraînement

- [ ] Programme du jour + CTA **Jouer** / **Réciter** (mode libre)
- [ ] Périmètre camp + dossier/famille conservé jusqu’à la ligne suivante
- [ ] Raisons alignées sur le moteur ; échéances 7 jours (retards inclus)
- [ ] Apprentissage séparé sans activation auto ; navigation variante / dossier
- [ ] FE : lignes ≠ positions ; hors périmètre exclues
- [ ] Erreur de chargement distincte d’un répertoire vide
- [ ] Non-régression lots 01–04

### Docs lot 05

- `artifacts/mobile/docs/openings-0.0.8-lot05-intelligent-training.md`
- `artifacts/mobile/docs/openings-0.0.8-lot05-algorithm.md`
- `docs/openings-0.0.8-lot05-pixel-checklist.md`
- `docs/openings-lot05-mon-entrainement-mock.png`

---

## Lot 06 — à vérifier sur Pixel (après APK lot 13)

PR brouillon · branche `cursor/openings-knowledge-stats-01-c3c4` · **pas** d’EAS / APK / versionCode.  
Recette Pixel **non déclarée**. Détail : `docs/openings-0.0.8-lot06-pixel-checklist.md`.

### Connaissances & performances

- [ ] Donut exclusif + activation **effective** (SoT Mon entraînement ; pas de faux compte si store non migré)
- [ ] Par ouverture : arbre complet (pas slice 8) + % acquises + activées
- [ ] KPIs avec dénominateurs ; temps / lignes / exercices / dernière activité ; Jouer ≠ Récite
- [ ] Tentatives : noms lisibles + crédit FR/EN (pas d’enums bruts) ; FE ≥3
- [ ] Terminologie « connaissances » ; lien Mon entraînement ; tokens couleurs Lot 07
- [ ] Non-régression lots 01–05

### Docs lot 06

- `artifacts/mobile/docs/openings-0.0.8-lot06-knowledge-stats.md`
- `docs/openings-0.0.8-lot06-pixel-checklist.md`
- `docs/openings-lot06-connaissances-performances-mock.png`

---

## Lot 07 — à vérifier sur Pixel (après APK lot 13)

PR brouillon · branche `cursor/openings-interactive-tree-01-c3c4` · **pas** d’EAS / APK / versionCode.  
Recette Pixel **non déclarée**. Détail : `docs/openings-0.0.8-lot07-pixel-checklist.md`.

### Arbre interactif (fiabilisation #193)

- [ ] Liste / Graphique + 3 modes de lecture + légendes
- [ ] Branches mixtes : barre segmentée (pas de vert dominant abusif)
- [ ] Difficultés SoT Lot 06 ; assist ≠ solid ; ≥3 présentations distinctes
- [ ] Recherche SAN/FEN/commentaire → bon nœud ; FR/EN
- [ ] Commentaires consultables + before/after + lien PGN
- [ ] Entraînement ciblé : sélections + Jouer/Réciter ; comptes learn≠review ; `lineKeys`
- [ ] Milieu de branche : exercice depuis le début (message honnête)
- [ ] Santé répertoire accessible, sans suggestion de variantes manquantes
- [ ] Non-régression lots 01–06

### Docs lot 07

- `artifacts/mobile/docs/openings-0.0.8-lot07-interactive-tree.md` (mesures perf fiabilisation)
- `artifacts/mobile/docs/openings-0.0.8-lot07-audit.md`
- `docs/openings-0.0.8-lot07-pixel-checklist.md`
- `docs/openings-lot07-arbre-connaissances-mock.png`

---

## Lot 08 — à vérifier sur Pixel (après APK lot 13)

PR brouillon · branche `cursor/games-repertoire-analysis-01-c3c4` · **pas** d’EAS / APK / versionCode.  
Recette Pixel **non déclarée**. Détail : `docs/openings-0.0.8-lot08-pixel-checklist.md`.

### Parties vs répertoire

- [ ] Import PGN bibliothèque (fichier / collage / multi) ≠ import ouvertures
- [ ] Liens Chess.com / Lichess + fetch Lichess public ponctuel ; pas de sync auto
- [ ] Camp utilisateur explicite / pseudo / prompt ; jamais camp adverse silencieux
- [ ] Classification : conforme / alt / sortie perso / adverse / fin prépa / transposition
- [ ] Rapport + actions pédagogiques ; pas d’activation ni d’ajout auto
- [ ] Isolation SRS / stats exercices / FE / records
- [ ] Hors ligne après import ; FR/EN ; non-régression 01–07

### Docs lot 08

- `artifacts/mobile/docs/openings-0.0.8-lot08-games-repertoire.md`
- `artifacts/mobile/docs/openings-0.0.8-lot08-audit.md`
- `artifacts/mobile/docs/openings-0.0.8-lot08-platform-feasibility.md`
- `artifacts/mobile/docs/openings-0.0.8-lot08-codex-handoff.md`
- `docs/openings-0.0.8-lot08-pixel-checklist.md`
- `docs/openings-lot08-import-classification-mock.png`
- `docs/openings-lot08-analyse-repertoire-mock.png`
- `docs/openings-lot08-analyse-repertoire-mock-v2.png` (fiabilisation)
- Fiabilisation #194 : conformité sans pénalité fin prépa / adverse ; navigation réelle ; cache fingerprint

---

## Lot 09 — à vérifier sur Pixel (après APK lot 13)

PR brouillon · branche `cursor/backup-restore-01-c3c4` · **pas** d’EAS / APK / versionCode.  
Recette Pixel **non déclarée**. Détail : `docs/openings-0.0.8-lot09-pixel-checklist.md`.

### Sauvegarde / restauration

- [ ] Créer `.anychess` via SAF / partage ; nom daté ; meta seulement après succès fichier
- [ ] Inventaire dossiers / lignes / fiches / tentatives / parties / préférences
- [ ] Restaurer : aperçu → confirmation → remplacement ; annulation sans écriture
- [ ] Rollback si échec ; pas d’état partiel
- [ ] Mismatch compte → confirmation explicite
- [ ] Sync cloud en pause après restore ; reprise manuelle
- [ ] Gros répertoire (1k–5k) sans ANR ; taille fichier raisonnable
- [ ] Avertissement non-chiffrement ; FR/EN ; non-régression 01–08

### Docs lot 09

- `artifacts/mobile/docs/openings-0.0.8-lot09-personal-backup.md`
- `artifacts/mobile/docs/openings-0.0.8-lot09-audit.md`
- `artifacts/mobile/docs/openings-0.0.8-lot09-codex-handoff.md`
- `docs/openings-0.0.8-lot09-pixel-checklist.md`
- `docs/openings-lot09-mes-sauvegardes-mock.png`

---

## Lots 10–12

*(Sections à compléter à chaque lot — points natifs seulement.)*

---

## Lot 12D — à vérifier sur Pixel 8 Pro

- [ ] Mise à jour depuis la Preview vc22 en conservant bibliothèque, tentatives, identifiants, acquisitions et activations.
- [ ] Réviser une ligne parfaitement en Jouer, relever l’échéance puis consulter et lancer l’entraînement depuis Réciter. Refaire en sens inverse et vérifier l’absence d’échéance distincte.
- [ ] Refaire après interruption, indice, coup révélé et ligne révélée. Contrôler l’historique et les catégories de résultat. Restaurer une sauvegarde de données mixtes, relancer deux fois et comparer échéances et compteurs.
- [ ] Synchroniser entre deux comptes de test successifs puis entre deux appareils du même compte. Vérifier l’isolation du catalogue, du compteur, des données de révision et la convergence sans doublon (completed doit gagner face à un interrupted plus tardif).
- [ ] Valider le chargement immédiat du hub et le compteur différé. Utiliser les jeux de données 1 000 et 5 000 lignes, avec et sans connexion.
- [ ] Vérifier en portrait, clavier ouvert, FR/EN, texte agrandi et navigation gestuelle. Contrôler les cartes de lancement, les quatre onglets, le panneau de filtres, les modales et l’absence d’étirement vertical.
- [ ] Comparer le remplissage, les proportions et la bordure de sélection dans les vues graphique et liste. Tester zoom, cadrage (alternatives latérales visibles), transposition et retravail d’une branche.
- [ ] Comparer des PGN identiques puis des PGN divergents par une variante, un commentaire, une annotation ou le camp. Renommer un exemplaire, annuler puis confirmer la suppression du seul fichier choisi, puis redémarrer et synchroniser.
- [ ] Depuis « Analyser mes parties », importer un PGN par fichier et par collage, récupérer des parties publiques Lichess, puis importer un PGN exporté manuellement depuis Chess.com. Vérifier la première divergence et le retravail, ainsi que la séparation avec les PGN du répertoire.
- [ ] Tester le catalogue connecté dans un environnement Supabase configuré, puis avec catalogue vide, session expirée, autorisation refusée et réseau coupé. Vérifier la relance, l’absence de deuxième connexion et l’absence de contenu d’un compte précédent.
- [ ] Vérifier le lecteur, la dictée, Stockfish, les annotations et la reprise d’un exercice après consultation du cours.
- [ ] **Fiabilisation** — Apprentissage : le chip « À découvrir » et la légende de la carte affichent la même unité (lignes pédagogiques) et la même règle d’activation.
- [ ] **Fiabilisation** — Mes PGN : le compteur « N lignes » = chemins pédagogiques ; le détail « Branches » reste distinct (`branchCount`).
- [ ] **Fiabilisation** — Session multiligne parfaite avec plies par ligne : crédit SRS / échéance cohérents (plus de reclassement systématique en incomplete).
- [ ] **Fiabilisation** — Communauté : chrome filtres compact ; titres/CTA hub non tronqués abusivement.

La recette Pixel 8 Pro reste à effectuer. Voir le [rapport du lot 12D](openings-0.0.8-lot12d.md) et le [rapport de fiabilisation](openings-0.0.8-lot12d-fiabilisation.md).

---

## Lot 13 — publication & recette globale

- [ ] Merge de tous les lots validés
- [ ] Typecheck + tests agrégés
- [ ] EAS Preview · versionCode **22+** (succède vc21)
- [ ] Même package / certificat que vc21
- [ ] Lien durable GitHub Release + SHA-256 APK / certificat
- [ ] Assets : JS, Stockfish, Vosk FR/EN, `libexpo-sqlite.so`
- [ ] Exécuter cette checklist cumulative sur Pixel 8 Pro
