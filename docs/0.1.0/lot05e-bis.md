# 05E bis — Corrections locales et passation pour contre-audit

La PR #275 reste en brouillon. Le code part de 218637477eae162cf03d8ae00829e3e54f7b1768 sur la base bcb410ff8d7bcf229382acc4afd8d37fe8d7cdd6. Le commit applicatif est dd78caf29093897594161fc22297f36c0b96d6e1.

## Ce que les sondes ont montré

Les six sondes du premier contre-audit ont été rejouées sur la version de départ avec de vraies bases SQLite, les stores locaux et le simulateur. Les tests permanents se trouvent dans sqlitePreviewLot05eResolution.test.ts et sqlitePreviewLot05eReview.test.ts.

| Cas | Avant | Après et contrôle à refaire |
| --- | --- | --- |
| E01 | Une copie créée après deux renommages perdait ses deux commentaires. Le second commentaire commun manquait aussi après un conflit de texte. | Les annotations courantes sont lues avant remplacement et filtrées par cible. Si une suppression enfant précède celle du parent modifié localement, le texte est conservé avec l’empreinte du parent dans sync_meta. Vérifier les deux copies et la relecture du PGN après suppression. |
| E02 | Le parent acquitté suffisait malgré des commentaires en retry. | Chaque opération requise figure avec son identifiant et son empreinte dans la décision. Les opérations liées ne sont pas regroupées ni purgées avant confirmation. Un quota de 1 octet appliqué aux enfants laisse la décision en attente. Lever la limite, perdre la première réponse et redémarrer deux fois. Vérifier les preuves et l’unicité de la copie. |
| E03 | Une installation conservait Nf3 deux fois et une dépendance en attente. Dans l’ordre inverse garder la version distante pouvait échouer. | Les commentaires incompatibles sont retirés avant écriture de la ligne. Les annotations distantes sans contrepartie liées à l’ancienne cible sont traitées dans la décision. Rejouer les deux ordres et les trois choix, huit cycles, un redémarrage puis comparer les trois bibliothèques, y compris les identifiants et la file. |
| E04 | Une page de 50 décisions masquait le conflit suivant. | La lecture avance jusqu’à la taille demandée ou l’épuisement des groupes. Vérifier le 51e avec une page visible d’un élément. |
| E05 | Une décision au-delà des 500 premières ne se confirmait jamais. | Parcours par pages de 50, relecture transactionnelle avant confirmation. Le test place 501 décisions synthétiques en tête de liste. |
| E06 | Trois versions pouvaient être déclarées traitées après conservation de deux seulement. Deux décisions indépendantes produisaient deux copies identiques. | Report obligatoire des choix ambigus. L’identité des copies de parties tient compte du contenu et de la partie source. Deux imports indépendants restent distincts. Une divergence réelle sur la partie d’origine reste ouverte. |
| E07 | Le test de fusion de dossier acceptait une duplication si la base manquait. | Avant renommage ou déplacement, conserver l’état synchronisé seulement si son empreinte et ses révisions concordent et que la file est libre. Le test exige le nom et le parent attendus. Une révision d’ancêtre obsolète invalide la fusion. |
| E08 | La consultation chargeait toutes les charges avant de les écarter. | Lecture des en-têtes, puis du contenu sélectionné avec vérification. La mémoire des en-têtes dépend encore du nombre de versions. |
| E09 | Le processus enfant quittait sans résoudre. | lot05eCrash.ts ouvre la base réelle et reçoit SIGKILL dans la transaction juste avant validation ou juste après son retour. Après deux ouvertures, vérifier une ou deux parties selon la phase, puis une seule copie après rejeu. Tests complémentaires de session expirée et de restauration antérieure à une décision non envoyée. |

## Mesure reproductible

Sous Node 24.24.0 avec un plafond V8 de 128 Mio, une base de test et environ 960 000 octets de texte Unicode par version synthétique. Une observation par palier, incluant l’inspection des en-têtes et une page de 20 au maximum, puis l’ouverture de la première version.

| Versions | Inspection et page | Ouverture | Fichier SQLite |
| --- | ---: | ---: | ---: |
| 1 | 1,12 ms | 5,04 ms | 1,19 Mo |
| 10 | 4,13 ms | 5,03 ms | 9,85 Mo |
| 50 | 11,39 ms | 4,14 ms | 48,36 Mo |
| 100 | 20,79 ms | 3,85 ms | 96,50 Mo |

À 100 versions, le tas utilisé augmente de 946 176 octets entre les relevés. Le maximum RSS du processus, génération comprise, atteint environ 203 Mio. La variation du tas entre deux relevés ne mesure pas son pic. Ces résultats ne qualifient ni Android ni le réseau.

## Rejeu local

Depuis artifacts/mobile avec les dépendances du dépôt installées, lancer les commandes suivantes sans clé ni accès à un projet Supabase.

```bash
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test lib/sqlitePreview/__tests__/*05e*.test.ts
node --max-old-space-size=128 --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs lib/sqlitePreview/__tests__/measure05e.probe.ts
pnpm run typecheck
pnpm run test:sqlite-preview
pnpm run test:game-library-sqlite
```

## Limites à conserver dans le verdict

- La sélection individuelle parmi trois versions ou plus reste à concevoir. Le moteur bloque les choix ambigus et permet de reporter.
- Les textes capturés avant les suppressions enfants servent à reconstruire la copie. Leur visibilité avant décision et le nettoyage de ces données techniques restent à examiner.
- Une décision ancienne sans manifeste complet ou provenant d’une autre époque ne peut pas être confirmée automatiquement. Examiner le traitement des obligations devenues orphelines, les conflits successifs et les restaurations répétées.
- Tester indépendamment les variantes PGN, les parents supprimés, les conflits d’annotation comportant une suppression, les interruptions supplémentaires et les volumes sur appareil. La fusion automatique de dossier est couverte sur le chemin renommage et déplacement. Les autres domaines restent conditionnés à un ancêtre vérifiable.
- Aucun changement SQL, aucune activation produit, aucun accès Supabase hébergé, aucune APK. La qualification distante et physique reste à mener après revue et autorisation.

## Validation locale

Sur le code final, SQLite Preview passe 661 tests sur 661, dont les 28 tests 05E, et Metro 8 sur 8. Les deux vérifications TypeScript, le pipeline Android statique et l’autolinking passent.

Pendant la passe, la bibliothèque SQLite a réussi 287 tests sur 287, dont la reprise de 1 001 parties en 5,8 secondes. Les 281 tests complémentaires ont réussi après restitution des fixtures du dépôt. La parité SQL embarquée a couvert 59 étapes et la validation des charges 38 cas. Ces contrôles complémentaires ont été exécutés au cours du développement, sans nouvelle exécution intégrale après les derniers ajustements.

Le banc utilise Node 24.24.0, une extraction du dépôt avec dépendances installées via npm et PostgreSQL embarqué pour les contrôles SQL. Le contrôle Android est statique. Docker, Supabase hébergé et le Pixel ne font pas partie de cette validation.
