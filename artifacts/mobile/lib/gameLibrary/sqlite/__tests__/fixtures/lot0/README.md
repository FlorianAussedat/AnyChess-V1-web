# Lot 0 persistent fixtures

These files were produced by executing the audited vc10 and vc11 code, not by labeling a database written by the current revision.

- vc10 source: `6e587308e503809bc928bcff43bd73cf51256fbf`
- vc11 source: `c954aa3a604db928238ed7bb62fb4c6f061c5115`

Each directory contains the corpus, KV dump, score database, recorded state, and a manifest of SHA-256 hashes. The generator is `artifacts/mobile/scripts/generate-lot0-revision-fixture.ts`, run with the old revision as the working directory so recovery, backup, and `renameGame` come from that revision. The generator records `git rev-parse HEAD`, a clean source status, the generator hash, and the full command. It refuses an unexpected revision.

vc11 is the Pixel-shaped durable state: generation 7, `restore_intent` present, journal `copying`, cursor 500, 497 generation-8 rows, one score event, source title `Lot0-Drift-Title`, target title `Lot0-Target-Title`.

vc10 published is the durable state left by that revision's published restore entry. The restore call failed with `unsupported WHERE clause: key='fixture.02c'`. Generation 8 had already been published and the target title is present on generation 8. That outcome is recorded as left by vc10.

vc10-sealed is a separate historical cut. The same vc10 code prepared the restore and stopped at `sealed`, cursor 0, generation 7, with the intent still present and no generation-8 rows. It is not the published vc10 database.
