# Validation · preuves du lot 01 et campagne future

## Exécuté sur Node 24.19.0, Linux, base 9ee178c

Depuis artifacts/mobile avec dépendances du dépôt. Dans cet espace le lien local vers pako 1.0.11 manquait. Il a été rétabli dans node_modules depuis le magasin pnpm déjà présent, sans modification du manifeste ou du verrou. Le chargeur substitue un adaptateur mémoire au module Android.

```bash
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-isolation=none lib/gameLibrary/__tests__/{importPipelineLot13cBis,pgnLightIndexImport}.test.ts lib/gameRepertoireAnalysis/__tests__/{fetchPublicGames,platformUsernamePrefs}Lot13c.test.ts lib/storage/__tests__/storage{CauseAnalysis,Diagnostics}.test.ts lib/personalBackup/__tests__/{personalBackupLot09,scoreAttachment}.test.ts
```

72 tests passés, 13 suites, zéro échec ou saut, 1,22 s sur cette exécution. Portée ciblée, sans réseau réel, sans UI native ni migration d’installation.

### Mesurer le stockage et reproduire les libellés

Les objets minimaux simulés ci-dessous exercent le transport de chaînes uniquement. Ils ne prétendent pas être des parties métier valides. Répétitions très compressibles, ASCII, un passage sans préchauffage contrôlé. Les millisecondes ne prédisent pas la vitesse d’import.

```bash
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --input-type=module <<'JS'
import {MemoryKeyValueStorage} from './lib/storage/KeyValueStorage.ts'
import {AsyncKeyValueStorage} from './lib/storage/AsyncKeyValueStorage.ts'
import {storageReportText} from './lib/storage/storageReportText.ts'
import {translate} from './lib/i18n/messages.ts'
for(const n of [1000,10000,100000]){
 const raw=new MemoryKeyValueStorage(), s=new AsyncKeyValueStorage(raw)
 const v=JSON.stringify({version:1,folders:[],games:Array.from({length:n},(_,id)=>({id:String(id),source:{rawPgn:'1. e4 e5 2. Nf3 Nc6 *'}}))})
 const a=performance.now();await s.setItem('anychess.gameLibrary.v1',v)
 const b=performance.now(),r=await s.diagnoseStorage(),c=performance.now()
 console.log(n,v.length,r.measuredPhysicalValueBytes,Math.round(b-a),Math.round(c-b),storageReportText(r,(k,p)=>translate('fr',k,p)).match(/undefined/g)?.length)
}
JS
```

|Objets|Octets JSON|Somme des valeurs stockées|Écriture ms|Diagnostic ms|Libellés undefined|
|---:|---:|---:|---:|---:|---:|
|1 000|56 926|3 749|15|5|5|
|10 000|578 926|36 330|39|26|5|
|100 000|5 888 926|362 616|185|95|5|

Même défaut avec zéro clé, 24 lignes pour 19 traductions. Pour un test de non-régression utiliser une seule catégorie non vide à la fois, identifiants attendus et vrais dictionnaires FR/EN. Vérifier aussi le libellé de dernière erreur.

### Rupture entre blocs et racine

```bash
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --input-type=module <<'JS'
import {MemoryKeyValueStorage} from './lib/storage/KeyValueStorage.ts'
import {AsyncKeyValueStorage} from './lib/storage/AsyncKeyValueStorage.ts'
const key='anychess.gameLibrary.v1'
for(const limit of [0,1,2,3,4]){
 const raw=new MemoryKeyValueStorage(), s=new AsyncKeyValueStorage(raw)
 await s.setItem(key,'old')
 const write=raw.setItem.bind(raw); let count=0
 raw.setItem=async(k,v)=>{if(count++>=limit)throw Error('SQLITE_FULL');await write(k,v)}
 try{await s.setItem(key,'a'.repeat(65000)+'b'.repeat(65000)+'c'.repeat(65000))}catch{}
 const r=await s.diagnoseStorage()
 console.log(limit,(await s.getItem(key)).length,r.lastFailure?.kind,r.blocks.unreferencedCandidateCount)
}
JS
```

Résultat mesuré pour 0, 1, 2 ou 3 écritures autorisées avant panne simulée, respectivement 0, 1, 2 ou 3 candidats non référencés, longueur relue 3 et local_quota. Avec 4 écritures, longueur 195 000, aucun candidat ni erreur. Ce test injecte une exception déterministe, sans remplir de disque. Ajouter une panne après commit avant accusé dans la campagne future.

## Mesures reprises du [rapport 13D](../openings-0.0.8-lot13d-report.md)

Mesures antérieures sur données synthétiques, Node et HTTP local. Aucune requête rejouée ici. A envoie puis reçoit, B reçoit. RSS du processus Node de synchronisation. La durée privée inclut écriture, récupération, validation et suppression dans le banc historique.

|Événements|A / B en s|Incrément A+B ms|RSS MiB|Journal brut / v2 gzip en octets|Construction v2 / cycle HTTP privé en s|
|---:|---:|---:|---:|---:|---:|
|1 000|0,34 / 0,28|14|163|226 829 / 13 323|0,42 / 0,27|
|10 000|2,05 / 2,72|27|221|2 297 829 / 161 779|1,75 / 1,25|
|100 000|22,25 / 52,90|60|720|23 347 729 / 1 638 179|7,20 / 2,35|

À 100 000, un autre passage sous contention atteint 112,74 / 217,07 s et 509 MiB. La compression ne garantit pas un faible pic mémoire. Le tableau distinct de reconstruction porte sur 1 000, 10 000 et 100 000 **épisodes**, soit 2 000, 20 000 et 200 000 événements, avec 119, 1 419 et 6 182 ms de reconstruction. Ne pas en déduire une capacité d’export de 200 000 événements.

## Protocole à exécuter ultérieurement

Uniquement espaces fictifs isolés A, B et invité, aucune donnée utilisateur. Conserver les témoins avant chaque essai. Ne jamais désinstaller, réinitialiser ou remplir le disque du téléphone. Si l’isolation n’est pas disponible, reporter. Services simulés et réponses enregistrées synthétiquement. Aucun environnement Supabase requis.

Générer des PGN avec Event numéroté, joueurs synthétiques, dates croissantes, partie légale de base « 1. e4 e5 2. Nf3 Nc6 * », variantes et commentaires UTF-8. Varier joueurs et lignes légales pour obtenir les empreintes distinctes attendues, compter celles-ci avant import. Ajouter 10 % de copies exactes et 1 % de coups impossibles dans des lots séparés. Deux profils de commentaires, répétitifs et pseudo-aléatoires à graine 909. Conserver manifeste indépendant par propriétaire avec IDs, tailles UTF-8, SHA-256, ordre, relations et suppressions. Mesurer à froid puis à chaud, 5 passages par taille, publier médiane et maximum, erreurs, pic mémoire, octets, temps avant interaction et temps jusqu’à relecture. Distinguer succès des éléments choisis et couverture de la source.

|Scénario|Injection reproductible|Résultat exigé pour les lots futurs|
|---|---|---|
|Presque plein puis plein|Adaptateur à budget 6 et 32 MiB, précharger à 90, 99 et 100 %, puis refuser chaque setItem. Simuler fenêtre de ligne à 2 MiB ± 1 octet et disque SQL plein séparément.|Identifier moteur et étape. Diagnostic partiel disponible, ancienne donnée lisible. Démarrage de copie possible si seule A est pleine et SQLite disponible.|
|Invalide|Fragment manquant, JSON tronqué, mauvais SHA, index sans corps, parent cyclique, version future, getAllKeys rejeté puis bloqué.|Pas de conversion en vide, aucun succès et aucun nettoyage. Montrer le reste du rapport.|
|Écriture interrompue|Couper avant et après chaque bloc, racine, projection et accusé. Deux mises à jour du même ID en parallèle.|Ancienne ou nouvelle révision complète après reprise, conflit visible, jamais de perte silencieuse.|
|Arrêt brutal|Dans un processus de test isolé, arrêter pendant transaction, après commit et avant affichage. Rouvrir deux fois.|Comparer manifeste et FK, journal récupérable, aucune application double.|
|Gros import|1 000, 10 000, 100 000 entrées synthétiques par paliers, lots de 10 puis 11 fichiers. HTTP 404, 429, 500, HTML 200, mois manquant, annulation, pseudo non enregistrable.|Bilan par source, invalides et doublons exacts, lecture froide de chaque ID validé, navigation seulement vers IDs existants. Arrêter au seuil de sécurité mémoire convenu.|
|Migration interrompue|Simuler marqueur absent, illisible, 1, 2, futur. Panne à chaque frontière de lot puis avant et après bascule, deux reprises.|Source intacte, aucun reset historique, une génération active, zéro duplication et égalité des digests.|
|Archive et restauration|V1 historique, v2 vide ou étrangère, 99 999/100 000/100 001 événements, chaque limite de taille ±1, 1 999/2 000/2 001 documents, fichier tronqué après remise. Couper au staging, journal, application, contrôle et commit score.|Refus avant mutation si invalide, v1 conserve le score, reprise v2 unique, maintien du blocage en cas de doute. Aucun succès sur simple création.|
|Changement de compte|A → B → invité → A pendant téléchargement, collecte, écriture, reprise et diagnostic. IDs identiques, contenus différents.|Aucun octet métier ni résultat tardif présenté au mauvais compte.|
|Hors ligne prolongé|Avancer une horloge fictive de 180 jours, ajouter tentatives et PGN sur deux appareils, restaurer une archive antérieure, reconnecter dans les deux ordres.|Ajouts postérieurs récupérables, conflits présentés, tombstones respectés, aucun double score ni remplacement implicite.|

### Web et Pixel · non exécutés

- Web dans un profil isolé, tester quota navigateur, IndexedDB si retenu, rechargement complet, onglets concurrents, export puis réimport du téléchargement. Vérifier explicitement la perte possible du moteur mémoire actuel. Mesurer mémoire et blocage du thread UI séparément.
- Pixel sur espace de test isolé, relever Android, variante, code réellement installé et configuration native. Mesurer taille DB/WAL, espace libre, PSS et temps de reprise. Vérifier fenêtre de lecture, FK transactionnelles, concurrence, arrêt du processus et mise à jour en place depuis vc30 uniquement lors d’une livraison autorisée.
- Priorité au bouton diagnostic, FR/EN et mode avion. Tracer sans contenu le clic, début/fin des deux énumérations, nombre de racines, durée d’inflation, formatage, montage du dialogue et changement d’utilisateur. Refaire pendant écriture et avec erreur d’énumération. Distinguer attente, rejet, libellé erroné et fermeture.
- Vérifier hors ligne une archive Android SAF rouverte depuis sa destination, partage annulé et transfert sans droit de relecture. Contrôler PGN annotés, score et comptes après redémarrage. Garder les traces anonymisées et le SHA testé. Aucune preuve physique fournie par les tests Node.
