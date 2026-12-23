# AnyChess — bilan de santé technique et trajectoire d’architecture

**23 décembre 2026 · Audit en lecture seule · Décisions proposées, aucune mise en production**

**Le risque principal est de livrer ensemble des composants qui n’ont jamais été validés ensemble.** La branche principale, la branche nommée 0.0.9, le candidat Preview, la branche SQLite Essai et le serveur décrivent cinq états différents. Le dépôt contient des solutions sérieuses pour protéger les données, mais toutes les variantes n’en bénéficient pas. La priorité pour les prochaines années est de rendre explicites les frontières entre sauvegarde locale, reprise, changement de compte et publication distante.

Je recommande de **conserver les moteurs métier et de simplifier progressivement leur accès aux données**. Une réécriture globale cumulerait migration des formats, risque de régression pédagogique et changement d’interface. La refonte graphique peut avancer sur des vues en lecture seule pendant que la persistance est stabilisée.

|Lecture|Contenu|
|---|---|
|[Historique et références](historique.md)|SHA complets, ascendance, état des 33 PR ouvertes et branches parallèles|
|[Architecture des données et cloud](donnees.md)|Schémas, transactions, migration, sauvegardes, capacités Supabase et coût|
|[Domaines métier](metier.md)|Bibliothèque, analyse, ouvertures, pédagogie, entraînements, natif, comptes et réglages|
|[Mesures et preuves](mesures.md)|Comptages par module, graphe de dépendances, tests, sondes, performances et limites|

## 1. Décisions de direction

1. **Poursuivre SQLite en environnement isolé.** Les gains potentiels sont crédibles pour les éditions ciblées. La migration du parc existant exige encore une qualification sur copies représentatives avec retour arrière. Ce bilan ne donne aucun GO sur #258 et ne remplace pas sa contre-validation.
2. **Préparer une 0.0.9 au périmètre explicite.** Choisir un SHA produit, annoncer les services réellement disponibles et ne jamais promettre à l’utilisateur un score ou une sauvegarde cloud si le serveur ne les prend pas en charge. Il est possible de dissocier une livraison locale d’une activation cloud.
3. **Investir d’abord dans les preuves de conservation.** Une nouvelle option métier ne doit pas inventer un autre protocole de stockage, un autre verrou global ou un autre sens du mot « enregistré ». Prendre comme référence une partie et un exercice ayant une identité stable, du premier import jusqu’à la réinstallation.
4. **Conserver des voies courtes pour Dev.** Distinguer validation de l’interface, contrôles du stockage et recette d’un paquet signé. Réserver les bascules réelles de moteur aux parcours qualifiés.

### Ce qui fonctionne déjà

- Les branches d’intégration ont un socle métier étendu et des tests ciblés utiles. Sur la pointe de 0.0.9, **310 cas passent dans 17 fichiers** sélectionnés. Un autre fichier bloque sur un scénario précis. Il n’existe ici aucune mesure de couverture exhaustive.
- Les lots 02A et 02B ont respectivement amélioré la protection au démarrage et créé un dépôt SQL testable avant la bascule des données. Les versions du schéma et le choix du backend sont séparés.
- Les profils Android, les contrôles d’identité des paquets, les preuves de provenance, les procédures de retour arrière et la séparation du laboratoire témoignent d’une volonté de réduire les conséquences d’une erreur.
- L’historique conserve les résultats défavorables. Les tests de défaillance, les comptes fictifs et les rapports Pixel sont exploitables à condition d’indiquer leur SHA, le dispositif et leur statut.

## 2. De quelle application parle-t-on ?

Tous les chemins sans préfixe des annexes pointent vers un repère explicite. Les liens suivants ouvrent les sources figées et restent indépendants de la PR documentaire.

|Repère immuable|Ce qu’il permet d’affirmer|
|---|---|
|[M · main](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/9ce652c06fbcf8b5a3e5abf4c3b7068540330c6e)|Référence du dépôt principal et support de la présente documentation. La pointe est #226. Elle ne prouve pas la version installée sur un téléphone.|
|[8 · intégration 0.0.8](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/9ee178cb2eef3069c3692650988bf7215ace9035)|#223. Ouvertures, pédagogie, journal de score et clients cloud plus récents que M. Le chemin de migration ancien exige de la prudence.|
|[9 · intégration 0.0.9](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/6761a35ee01140b7fbeb7cde0c82b44c88d7fa91)|#229. Socle principal de cet audit. Inclut la cible SQL de bibliothèque. Le nom de branche n’implique ni version binaire 0.0.9 ni activation.|
|[P · #239](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/9fb9928d1aa03c5bf4a0380d578c849bf832c1bb)|Préparation Preview vc32. Le SHA autorisé à compiler et la révision qui l’autorise sont distincts.|
|[D · #242](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/72df70e193a62a04421c2a9d03d69aff38d48b02)|Protection des données D2 à D7. Deux prolongements différents, stabilisation Preview #244 et essais SQLite à partir de #245.|
|[E · instantané SQLite Essai](https://github.com/FlorianAussedat/AnyChess-V1-web/tree/4ea54c1ba0fb908cb5dc3703ac9e888f183a4d54)|Branche expérimentale. L’écart avec 9 est de 983 fichiers modifiés au sens Git, avec tests et documentation. Sa revue globale ne vaut pas qualification d’un binaire.|

### Matrice Android résolue

Valeurs obtenues par appel de `resolveAndroidVariant` dans `artifacts/mobile/lib/app/androidVariants.cjs` sur les instantanés, hors CI et sans compilation. Chaque cellule donne version déclarée et versionCode. Le tiret signifie que la variante n’a pas été résolue sur cette pointe.

|Usage et identité Android|M|8 et 9|P|E|
|---|---|---|---|---|
|Stable · com.anychess.app|0.0.6 / 8|0.0.8 / 8|0.0.8 / 8|0.0.8 / 8|
|Preview · com.anychess.preview|0.0.6 / 28|0.0.8 / 30|0.0.9 / 32|0.0.9 / 32|
|Dev · com.anychess.dev|0.0.6 / 1|0.0.8 / 1|0.0.8 / 1|0.0.8 / 1|
|Storage Lab · com.anychess.storagelab|—|—|0.0.8 / 13|0.0.8 / 13|
|Rehearsal · com.anychess.storage.rehearsal|—|—|0.0.9 / 11|0.0.9 / 11|
|SQLite Essai · com.anychess.sqlitepreview|—|—|—|0.0.9 / 8|

**Conséquences.** Ne jamais déduire d’un numéro vc8 seul le paquet ou le certificat. Le code Stable 8 reste identique malgré le changement du nom de version. Avant une publication, établir le dernier code distribué par canal, fixer un numéro compatible et vérifier les signatures. Une mise à niveau sur un autre nom de paquet ne migre pas spontanément le stockage Android. Aucun certificat ni binaire installé n’a été lu ici.

- **Dev** sert les itérations avec client de développement et outils `app/dev`. Un changement de module natif demande un nouveau client compatible. **Preview** sert les mises à niveau candidates avec identité stable. Sur P, les drapeaux de migration et de synchronisation sont à false mais l’état d’armement local existe. Sur E, `previewLibrarySqliteActivation.ts:64–104` refuse aussi un enregistrement d’armement quand les deux options de compilation sont désactivées. Les procédures ne sont donc pas interchangeables.
- **Storage Lab** isole les essais sur corpus de laboratoire. **Rehearsal** éprouve l’intégration et la reprise de parcours historiques. Le dossier `docs/0.0.9/lot02c-product-rehearsal-vc11-session-stall-rca.md` rapporte sur un build précis un blocage à la lecture de source. Ce n’est pas un temps de démarrage mesuré sur Stable.
- **SQLite Essai** dispose de son point d’entrée et de son propre espace. Sa réussite éventuelle ne garantit ni l’import des installations existantes ni le comportement multi-appareils. Le rapport vc7 conservé dans E et les tests de la branche courante ont des références différentes.

## 3. Carte de l’architecture et responsabilités

|Zone|Responsabilité constatée|Frontière souhaitable|
|---|---|---|
|Monorepo pnpm, `artifacts/mobile`|Expo Router, écrans React Native, routes de développement et variantes|Les écrans envoient des intentions et lisent un état observable. Ils ne devraient pas décider de la durabilité.|
|`app/_layout.tsx`, hooks, services|Démarrage, navigation, compte, thème, parole, reprise et ancien état global|Un orchestrateur de session publie l’espace prêt. Les effets sont annulables et bornés par propriétaire.|
|`lib/gameLibrary`, gameReader, analysis, repertoire, opening*|Identité des parties, PGN, analyse, apprentissage, statistiques et projections|Commandes de domaine testables sans interface. L’identité et le résultat d’une tentative doivent être partagés entre projections.|
|`lib/storage`, openingsSqlite, personalBackup, cloud|Façade clé-valeur, SQL, sauvegarde et réplication|Une seule autorité d’écriture par agrégat. La copie cloud est une opération distincte, observable et reprenable.|
|`modules/stockfish-uci`, `modules/vosk-asr`, services vocaux|Ressources natives, processus et modèles|Adaptateurs de plateforme avec capacités explicites, annulation et libération vérifiables.|
|`artifacts/api-server`, `lib/api-spec`, api-zod, api-client-react, db|API Express, contrat et génération de clients, couche PostgreSQL Drizzle|Clarifier les consommateurs réellement déployés. La présence du dossier db ne prouve pas que le mobile passe par lui.|
|`supabase`, `site`, Netlify|Fonctions Edge, scripts SQL, confirmation de compte|Versionner le contrat de service indépendamment des APK. `netlify.toml:1–6` publie le site de confirmation uniquement.|
|`artifacts/mockup-sandbox`, releases, docs, scripts|Maquettes, points historiques, outils et preuves|Recenser le statut des outils. Les fichiers de preuve n’appartiennent pas automatiquement au produit.|

**Trajet de référence** : l’utilisateur importe un PGN, la bibliothèque attribue une identité, le lecteur conserve une position, l’analyse consomme l’arbre, les exercices créent des événements et les tableaux de bord les projettent. La sauvegarde capture les données nécessaires à la reprise. Le cloud doit pouvoir échouer sans faire perdre l’état local. Ces opérations ne forment pas une transaction unique. Les contrats qui manquent le plus souvent sont la propriété des données, la version acquittée et le comportement après interruption.

## 4. Registre des décisions

P0 signifie incident critique nécessitant une mise en sécurité immédiate. P1 bloque le périmètre indiqué. P2 désigne un risque important, P3 une dette localisée, P4 une optimisation facultative. S correspond à une modification locale avec tests, M à un sous-système, L à plusieurs domaines, XL à un programme de migration ou de plateforme. Ces estimations sont relatives et ne valent pas calendrier.

**Aucun P0 actif établi.** Les contrôles n’ont pas porté sur les données individuelles ni sur tous les appareils. Une perte avérée de corpus, une contamination de compte ou une restauration destructive appellerait un arrêt de diffusion et une conservation des copies avant toute tentative de réparation.

|ID|Niveau, portée, effort|Fait ou risque, conséquence|Décision recommandée|
|---|---|---|---|
|01|P1 · mise à niveau depuis 8 · M|Chemin de reset confirmé dans le code de 8 si le marqueur devient ambigu. Perte utilisateur non observée. Protection ultérieure présente sur 9.|Exclure le chemin destructif et prouver la reprise sur installations anciennes. [Démarrage](donnees.md)|
|02|P1 · activation SQLite produit · XL|Dépôt 02B intégré mais bascule générale et reprise physique non établies. Deux moteurs pourraient donner des bibliothèques différentes.|Sélectionner une seule génération active et démontrer migration, retour arrière et redémarrage.|
|03|P1 · services annoncés · L|Le catalogue distant ne présente pas les objets préparés pour les sauvegardes privées, la communauté, le score et la bibliothèque. Les parcours qui en dépendent peuvent échouer.|Limiter l’interface aux services attestés ou qualifier séparément chaque contrat avant activation. [Cloud](donnees.md)|
|04|P1 · preuve de synchronisation · M|Blocage reproduit sur 9 lorsque deux clients simulés doivent lire le même état. Le même test passe sur E.|Qualifier le correctif par stockage sur la branche produit, puis sur deux appareils.|
|05|P1 · promesse de reprise · M|Une activité de 9 reste visible même après un échec d’écriture injecté. Le lecteur historique absorbe aussi des rejets différés.|Rendre l’état non enregistré explicite. Avant fermeture volontaire, attendre la confirmation ou proposer une récupération.|
|06|P2 · historique des puzzles · S/M|Deux ajouts concomitants peuvent se remplacer. Cas reproduit sur adaptateur mémoire avec la classe de 9.|Sérialiser la totalité de la mutation et rejouer simultanéité et rétention.|
|07|P2 · synchronisation et coût · L|Lecture des charges complètes et pagination par offset. Risque d’egress et de lecture instable pendant les modifications.|Mesurer octets et reprise. Mettre à l’épreuve un curseur de révision stable.|
|08|P2 · volume local · L|Écriture globale de bibliothèque et restauration multi-support. La place pour le fichier final ne garantit pas celle des temporaires.|Budgéter pic, sauvegarde et journal avant publication. Refuser proprement sans perdre l’ancienne génération.|
|09|P2 · pédagogie · M/L|Coexistence des anciens stores, des événements, du score et des projections. Risque de résultats contradictoires, non constaté sur tous les écrans.|Adopter un corpus de traces métier communes. [Domaines](metier.md)|
|10|P2 · maintenabilité · L|Cycles statiques stockage/cloud/communauté et écrans à responsabilités multiples. Risque d’effets de bord à l’import et de tests dépendant de l’ordre.|Extraire d’abord les dépendances de domaine sans état, puis les coordinateurs par parcours.|
|11|P2 · sortie Android · M|Branches, listes de confiance, numéros et historique de livraison divergent. Le statut Git seul ne garantit pas l’installabilité.|Registre de provenance, contrôles obligatoires par variante et comparaison de l’artefact signé.|
|12|P2 · ressources natives · M|Secours moteur, caches à durée de session et pauses voix. Risques de dégradation invisible et de consommation croissante.|Mesurer sessions longues et exposer les capacités indisponibles.|
|13|P2 · transfert de métadonnées · S|Le rejet de restauration de favoris et tags peut être ignoré dans manage.tsx.|Rapport de résultat par fichier et reprise ciblée.|
|14|P3 · contrats · M|OpenAPI ne décrit pas les routes PGN Express. Portée de leur déploiement inconnue.|Désigner l’API supportée et aligner contrat, clients et documentation.|
|15|P3 · outillage · S/M|Anciennes consignes de branche et rapports de brouillon encore présents. Certaines suites dépendent du contexte Git ou de l’environnement.|Registre consolidé, conventions de tests et provenance des documents.|
|16|P4 · optimisation · M|Plusieurs fichiers candidats sans import et banques de données volumineuses. Gain d’effacement inconnu.|Mesurer leur inclusion réelle et conserver les chemins de récupération historiques tant qu’ils restent nécessaires.|

Aucun de ces constats ne demande une fusion automatique. Les éléments à confirmer, leurs références de code, leur incidence et les scénarios d’acceptation sont détaillés dans les quatre annexes.

## 5. Pourquoi les contre-audits ont demandé autant de cycles

L’historique ne permet pas d’attribuer un défaut à un outil ou à une personne. Il montre en revanche que les critères de validation évoluaient après chaque correction. « Attendre une promesse », « avoir appelé le stockage », « retrouver le dernier état confirmé » et « ne pas bloquer l’interface » sont des propriétés différentes.

|Étape du lecteur|Ce que la correction précédente ne démontrait pas|
|---|---|
|[e5b1390](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258#issuecomment-7972781716)|Isoler les instances ne garantit ni la fin du travail en vol ni le traitement des retours obsolètes.|
|[89b6f8b](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258#issuecomment-7974206942)|Vider les files avant de fermer l’admission laisse une fenêtre aux événements tardifs.|
|[3e38391](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258#issuecomment-7976320491)|Retenter une ancienne erreur peut écraser une nouvelle intention déjà confirmée.|
|[9d706a7](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258#issuecomment-7977476904)|Ignorer une révision dépassée peut produire une réussite apparente pour une commande jamais exécutée.|
|[89735f5](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258#issuecomment-7977760960)|Les traces courtes sans vraie horloge passent. Une lecture d’un autre identifiant pendant le délai peut empêcher le minuteur de progresser.|
|E, lecture du code uniquement|À `sharedReaderPosition.ts:149,174–241,313–389,482–521`, le lecteur sépare état logique, état durable, intention, génération et commandes. La lecture distingue une valeur connue du travail réellement en file. Ces changements traitent la cause identifiée. Tester coût et disponibilité de structuredClone sur le runtime embarqué avant de conclure. Aucun verdict sur cette PR dans ce bilan.|

Trois décisions de méthode éviteraient de répéter ce cycle ailleurs.

- **Définir le contrat avant la modification.** Pour chaque commande, spécifier sa portée, le moment où elle devient irrévocable, les cas de remplacement et le résultat visible. Un enregistrement différé peut être remplacé avant admission. Une commande immédiate doit être confirmée, rejetée ou déclarée remplacée. Un avantage de ce vocabulaire commun est de pouvoir comparer activités, statistiques, compte et lecteur.
- **Tester le comportement contre un modèle indépendant.** Combiner sauvegarder, effacer, lire une autre clé, déclencher le minuteur, vider, échouer, réessayer, changer de compte et restaurer. À chaque étape, comparer les confirmations, la trace d’E/S, l’état visible et la relecture à froid. Interrompre depuis un autre processus pour détecter les blocages. Réduire la trace fautive et la conserver au niveau du contrat commun. L’essai historique de 3 125 séquences excluait la lecture asynchrone. Il ne couvrait donc pas le cas où la lecture empêchait le progrès.
- **Séparer les preuves par niveau.** Un test de fichier source détecte un câblage manquant. Un double mémoire vérifie des règles. SQLite Node vérifie une partie des transactions. Un émulateur ou un Pixel confirme la chaîne native. Aucune de ces preuves ne peut être substituée silencieusement à une autre.

### CI, Expo et reproductibilité

- M contient un workflow Preview et un workflow de staging à déclenchement manuel. Sur 9, le workflow visible dans `.github/workflows` est Preview. `preview-apk.yml:6–12,31–32,63–74,143–152,470` distingue construction et republication, rend optionnels certains contrôles et limite les sources de confiance à main et major-update/0.0.8. Une branche nommée 0.0.9 n’est donc pas automatiquement admissible. Sur P/E, `TRUSTED_SHAS` ajoute `fc27c5164753a7a400afc77c6fd062385726efd5`. Ne pas élargir l’autorisation par commodité.
- E contient aussi des workflows d’émulation Rehearsal, de mise à niveau Preview SQLite et de test Supabase isolé, avec déclencheurs propres. L’interrogation des exécutions pour les SHA M, 9 et fc27c516 n’a renvoyé aucune exécution attachée à ces SHA. Cela ne démontre pas qu’aucune compilation n’a eu lieu, car le workflow peut être exécuté depuis une autre référence. Aucun workflow déclenché dans cet audit.
- Sur 9, la CI Preview indique Node 22 et pnpm 10.26.0. Le catalogue fixe React 19.1.0, le mobile React Native 0.81.5 et une plage Expo SDK 54. Le verrouillage conserve des versions de correctif. Les sondes locales Node 24 ne sont pas une preuve de reproduction de l’environnement de livraison. Les outils Android réellement installés sur l’hôte comptent pour le build EAS local.
- Dettes documentées sur les candidats SQLite antérieurs : TS2339 sur le type local de `sqlitePreviewS0.test.ts:137`, divergence entre app.json et app.config.js, propriété autolinking dans la configuration résolue et versions Expo/Constants. [Référence antérieure avec limites réseau](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258#issuecomment-7974206942). Ne pas les attribuer à M ou 9 sans reproduction. Aucun nouveau typecheck global, Expo Doctor ou audit exhaustif de versions lancé ici. Qualifier séparément les types de l’application et ceux des tests. Tester les mises à jour de la famille Expo comme un lot compatible.
- E utilise `plugins/withSqlitePreviewEntry.js:4–30` et le profil dédié. Le refus historique d’un export générique depuis index.js doit être comparé à l’embed de la véritable entrée. Conserver les gardes de variantes. Aucun export ni APK relancé.
- Pour chaque diffusion, joindre une fiche avec SHA de l’application, SHA du workflow et des outils superposés, verrouillage, versions Node/pnpm/JDK/SDK/NDK, profil et flags, paquet, ABI, version, empreinte du certificat et de l’artefact, tests et appareil. Ne pas inclure de secret. Sur 9, `ci/preview-app-git-sha.txt` contient « local » hors injection. La preuve doit être contrôlée dans le paquet final.

## 6. Feuille de route proposée

Les lettres indiquent l’ordre des décisions. Les travaux indépendants de conception et de mesure peuvent se chevaucher. Les efforts sont relatifs. Les critères sont proposés pour de futures livraisons, sans changer les autorisations de branches ou de services.

|Étape|Travail, dépendances et effort|Preuve de sortie|
|---|---|---|
|**A · avant validation SQLite**|Choisir le SHA candidat et la matrice des opérations de données. Rejouer 01, 02, 05 et 08 sur bases temporaires. Qualifier le coût des nouvelles copies du lecteur et la durée d’arrêt des files. Comparer les corrections de #244 à E. L à XL.|Ancien ou nouvel ensemble complet après chaque coupure. Aucune confirmation fictive ni fuite entre espaces. Dernière intention et dernier état confirmé distingués. Reprise sur stockage plein, verrouillé puis rétabli. Pas de blocage du minuteur.|
|**A · recette physique séparée**|Après preuves logicielles et autorisation de compilation distincte, vérifier l’identité du paquet avant installation. Données fictives, installation vierge et mise à niveau, démarrage hors ligne, arrêt forcé, changement de compte, sauvegarde, retour arrière. M.|Procès-verbal avec appareils, fichiers de référence, chronologie, mesures et résultat à froid. Un test de SQLite Essai valide ce paquet uniquement.|
|**B · avant AnyChess 0.0.9**|Composer une ligne d’intégration explicitement retenue. Résoudre 03 et 04 pour les services promis, ou les laisser désactivés avec un statut fidèle. Fermer 06, 11 et 13. Sélectionner la stratégie de migration pour les utilisateurs existants. L.|Aucune fonction annoncée sans contrat distant. Rejeu à deux clients indépendants et deux appareils. Manifestes de provenance et de retour arrière. Sauvegarde restaurée et contrôlée sur un corpus historique.|
|**C · après stabilisation**|Découpler clés, diagnostics, communauté et cloud. Extraire commandes et projections. Mettre sous budget synchronisation, stockage, moteur et caches. Clarifier les anciens chemins PGN et la maîtrise historique. L.|Tests de contrat par backend et profil. Réduction mesurée des cycles, coûts et réécritures. Pas de retrait d’ancien format sans test de récupération.|
|**D · refonte graphique**|Commencer par thèmes, traduction, plateau et fiche, puis éditeur et analyse. Installer un catalogue de données fictives indépendant du cloud. M puis L.|Parité des commandes, événements, résultats et reprises avant/après. Mesures de rendu, contraste, grande police et lecture d’écran.|
|**E · long terme**|Piloter une cible iOS avec moteur et reconnaissance adaptés. Ajouter de nouveaux entraînements via un contrat commun. Décider d’une évolution serveur sur trafic observé. XL pour iOS, variable pour le reste.|Parité définie par capacité, prototype natif mesuré, coût par joueur actif et corpus de non-régression versionné.|

### Cadre durable pour les évolutions

**Dev.** Un seul point d’entrée pour les scénarios de développement, avec choix explicite de l’état initial, compte fictif, corpus et erreurs simulées. Distinguer les changements JS rechargeables de ceux qui nécessitent un nouveau client natif. Garder les outils de diagnostic séparés de l’interface livrée.

**Nouveaux entraînements.** Un parcours déclare sa source, son identifiant stable, ses commandes, sa règle de fin, son résultat, ses données de reprise et ses capacités audio/moteur. Les projections de score, historique et maîtrise consomment l’événement une seule fois. Valider le modèle sur deux exercices différents avant de le généraliser.

**Maintenance pluriannuelle.** Tenir un registre par branche et par format, nommer un responsable fonctionnel du contrat, documenter les exceptions et leur condition de retrait. À chaque livraison, conserver une base antérieure anonymisée ou synthétique, un scénario de reprise et les décisions de compatibilité. `AGENTS.md` de 9 décrit encore le cycle 0.0.8. Le compléter à l’ouverture officielle du cycle suivant éviterait de confondre branche historique et cible active.

## 7. Périmètre et réserves finales

Cet audit combine graphe Git, analyse statique large, lecture ciblée des points critiques, tests de domaines, injections d’erreurs et inventaire distant limité aux métadonnées. Ce n’est pas une certification ligne par ligne, un audit de sécurité offensif, une mesure des utilisateurs actifs ni un test de toutes les versions installées. Les branches non retenues pour l’analyse source détaillée sont cartographiées par leur historique. Les tests ne rendent pas compte du comportement de tous les appareils, des langues, des moteurs natifs et des états réseau.

Aucune modification du code applicatif, aucun changement de configuration distante ou de données de production, aucune suppression de branche, aucune fusion et aucune compilation APK. Les seuls ajouts publiés sont les documents de cette branche indépendante. Les recommandations constituent un plan de travail à arbitrer.
