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
