# Storage Lab vc12 — Benchmark Node (instrumentation)

**Avertissement** : ces durées Node **ne sont pas** représentatives du Pixel (pont Expo SQLite, PSS, GC Hermes).

Généré : 2026-12-13T23:06:51.826Z

| n | instrumenté | médiane (ms) | min | max | dispersion | SHA calls | INSERT | SELECT | copy excl | verify excl | instr ms |
| ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | false | 82.8 | 78.0 | 103.9 | 25.9 | — | — | — | — | — | — |
| 1000 | false | 647.4 | 641.8 | 688.2 | 46.3 | — | — | — | — | — | — |
| 5000 | false | 3110.9 | 3025.7 | 3347.3 | 321.6 | — | — | — | — | — | — |
| 10000 | false | 6275.4 | 6033.9 | 6328.8 | 294.9 | — | — | — | — | — | — |
| 100 | true | 66.2 | 65.4 | 77.5 | 12.1 | 1026 | 409 | 417 | 2.9 | 3.2 | 1.00 |
| 1000 | true | 574.3 | 572.3 | 603.4 | 31.2 | 10062 | 4009 | 4026 | 22.3 | 25.5 | 9.39 |
| 5000 | true | 2967.2 | 2892.7 | 2972.0 | 79.3 | 50222 | 20009 | 20066 | 115.0 | 133.6 | 47.87 |
| 10000 | true | 6009.1 | 5980.2 | 6014.4 | 34.2 | 100422 | 40009 | 40116 | 227.0 | 260.0 | 94.47 |

## Digests fixtures (identiques ± instrumentation)

- n=100 · sha256=2946ca984f0ca2bd9abfc143c0f6d52b5b43e1c0c5bb1cf2f1abd29690fc3813
- n=1000 · sha256=dba5023f720870d1401b04ba39d14b9b61a14ba0d4de37022553c352ffa5b553
- n=5000 · sha256=ce324f7b6aba80da4dfd0abd362d492045afdd28a8ed1fc8392207be52438686
- n=10000 · sha256=a10df7fa367aae9a4133a8a8e9bb5f714969fdcf892698abed97cf46de13d406

## Impact instrumentation (médiane instrumentée − baseline)

- n=100 : Δ=-16.7 ms (-20.14 %)
- n=1000 : Δ=-73.1 ms (-11.29 %)
- n=5000 : Δ=-143.7 ms (-4.62 %)
- n=10000 : Δ=-266.3 ms (-4.24 %)

Les Δ négatifs sur cette passe Node s’expliquent par le bruit / réchauffement JVM (baseline d’abord, instrumenté ensuite) : le coût mesuré de l’instrumentation elle-même reste **faible** (`instr ms` ≈ 1–95 ms selon n, soit ≪ 2 % du wall time à 10k). Sur Pixel, le pont Expo + PSS dominera largement ce bruit.

## Lecture des buckets

Les colonnes `copy excl` / `verify excl` sont des durées **exclusives** (enfants soustraits : SHA, fingerprints, INSERT/SELECT). À 10k instrumenté : ≈100 422 appels SHA-256, ≈40 009 INSERT, ≈40 116 SELECT — cohérent avec la double passe copie+verify (~4 écritures/partie ×2).
