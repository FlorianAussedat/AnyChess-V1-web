# AnyChess 0.0.8 · Lot 13C quater

Base vérifiée sur la branche distante `major-update/0.0.8`
`cc0499cb07dcf9455e4405119a007a18b4144c07` (Preview vc28)

Branche : `cursor/lot13c-quater-revision-score-252d` · PR #220 (brouillon)

## Vocabulaire

| Terme | Définition |
|-------|------------|
| Tentative | Une présentation (`attemptId`) : start → actions → complete/interrupt |
| Épisode | Regroupement de tentatives immédiates (réessai, fenêtre 5 min, reprise parked) |
| Ligne | Identité `fileId` + `pathId` (+ `contentRevision` pour l’éligibilité) |
| Résultat net | Un solde `delta` par couple épisode×ligne (pénalités cumulées, un bonus max) |
| Indicateurs par mode | Compteurs dérivés des événements de chaque mode, sans doubler le `delta` |

## Barème validé

- +10 ligne non acquise, terminée à crédit plein et éligible
- +1 ligne acquise, terminée à crédit plein, due/en retard SRS à la présentation
- −3 par erreur légale de théorie
- −2 par indice effectivement délivré
- −10 en cas de révélation
- Plancher −10 par ligne et épisode
- Aucun plancher du score global

## Éligibilité au bonus (règles définitives)

Le SRS **n’est pas modifié**. Le score lit uniquement la projection pédagogique et la maîtrise adaptive reconstruites à l’instant de présentation.

1. **Crédit plein** : parcours intégral prouvé, `credit === 'full'`, `contentRevision` concordante. `partial-from-join` et `withheld` : pénalités conservées, bonus nul (`ineligible-completion`).
2. **État de départ** : événement `knowledge` (+ `srsDue`) au démarrage ; sur bifurcation, nouvel instantané pour la ligne active, sans inventer d’état.
3. **Acquise** : +1 seulement si `srsDue === true`. Révision anticipée libre : pénalités OK, bonus `not-due`.
4. **Non acquise** (`learning` / `unworked` / `consolidate`) : +10 au plus une fois par ligne toutes les `OPENING_SRS_INDEPENDENT_GAP_MS` (18 h, constante SRS existante). Les réussites à 6 minutes d’intervalle ou vingt répétitions faciles ne farmment pas le bonus (`recent-bonus`).
5. **Réessais / 5 minutes** : même épisode, un seul résultat net, premier knowledge, pénalités cumulées.
6. **Bilan** : chaque `bonusReason` est affiché (awarded, not-due, recent-bonus, knowledge-unavailable, ineligible-completion).

Conséquences pour les révisions manuelles : l’utilisateur peut rejouer hors échéance autant qu’il veut ; le calendrier SRS reste celui de la pédagogie ; seul le bonus de score est filtré.

## Attribution, complétude, qualité

- Jouer propage `bifurcation.creditMode` via `scoreCredit` ; Réciter déjà branché.
- `scoreQuality` : les quatre catégories exclusives exigent un **crédit plein** ; partial/withheld/sans preuve → interruption.
- Qualité globale : une fois par épisode (priorité révélation → aide → correction → parfait).
- Qualité par mode : événements du mode concerné (pas le premier mode de l’épisode).
- Périodes : `accountedAt` = premier événement scorant ; un réessai le lendemain ne déplace pas le seau de période.

## Stockage

SQLite natif par compte (`anychess-opening-score-<owner>.db`), journal append-only, `INSERT OR IGNORE`, file mémoire si écriture échoue, UI « non confirmé ».

Projection `score_results` maintenue après flush ; reconstruction complète si `event_count` diverge. Le journal d’événements reste canonique.

Risque assumé : crash pendant panne totale d’écriture → événements seulement en mémoire perdus.

## Sauvegardes personnelles

**Non intégrées dans le format actuel (docs syncables only).** Intégrer le journal exigerait une pièce jointe / `formatVersion` 2 hors `docs`, sans gros document AsyncStorage.

Contrat proposé pour 13D / 0.0.9 :

```ts
attachments?: {
  'opening-score-journal.v1'?: {
    ownerId: string;
    encoding: 'sqlite-gzip-base64' | 'events-json-gzip-base64';
    digest: string;
    payload: string;
  };
};
```

L’écran Sauvegardes indique explicitement que le score local n’est pas dans le fichier. Sync Supabase : 13D.

## Performances

- Hub : lecture ordonnée de `score_results` (index `accounted_at`)
- `scorePresentation` : ledger filtré à la ligne avant pédagogie + SRS
- Benchmarks Node : `lib/openingScore/__tests__/revisionScoreBench.test.ts` (100 / 1k / 5k lignes, 10k / 100k événements). Mesures Android natives = Pixel / vc29.

## Vérifications automatisées

- TypeScript mobile
- Suites score (barème, éligibilité, modes, périodes, SQLite FULL + AsyncStorage bloqué)
- Régressions revue : Stockfish garde-fou focus, activityDefaults strip-only, Lot 06 / layout Score
- Benchmarks Node

## Pixel / vc29 (non validé ici)

- [ ] SQLite natif Expo + mode avion
- [ ] Refus réel d’écriture AsyncStorage hors corpus
- [ ] Jouer / Réciter : crédit, bonus due/not-due, réessais, bilan
- [ ] Analyse puis retour Jouer : moteur adversaire intact
- [ ] Captures vs huit maquettes 13C quater
- [ ] Build Preview vc29 (certificat historique, v2+v3) — **hors de ce lot**
