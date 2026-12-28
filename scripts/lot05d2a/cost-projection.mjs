// Capacity and cost projection for lot 05D.2A bis.
// node scripts/lot05d2a/cost-projection.mjs > docs/0.1.0/lot05d2a-bis-mesures/couts.csv
// Measured inputs come from docs/0.1.0/lot05d2a-bis-mesures. Prices: supabase.com/pricing on 2026-12-27.

const measured = {
  entityBytesPerGame: 4044, // anychess_sync.entities with indexes at 10 000 games
  indexShare: 0.112,
  receiptBytes: 348,
  wireBytesPerGame: 8926,
  backupBytesPerGame: 13141, // compacted snapshot after publication
  // Measured 2 035 on synthetic games; a conservative ratio of one third is used.
  compressedBackupBytesPerGame: 4380,
  segmentThreshold: 32 * 1024 * 1024,
};

const price = { pro: 25, diskIncluded: 8, disk: 0.125, egressIncluded: 250, egress: 0.09, storageIncluded: 100, storage: 0.0213, credit: 10 };
const compute = [['Micro', 10, 2], ['Small', 15, 8], ['Medium', 60, 30], ['Large', 110, 100], ['XL', 210, 300], ['2XL', 410, Infinity]];

// Hypotheses.
const registered = 2; // per active account
const resident = 1.25; // accounts holding a library per active account
const profiles = [
  { name: 'leger', games: 100, content: 1, devices: 2, writes: 35, refetch: 0.1, conflicts: 0.01 },
  { name: 'reference', games: 1040, content: 1, devices: 2, writes: 82, refetch: 0.1, conflicts: 0.01 },
  { name: 'intensif', games: 5000, content: 1.7, devices: 3, writes: 280, refetch: 0.2, conflicts: 0.03 },
  { name: 'grand', games: 10000, content: 1, devices: 2, writes: 530, refetch: 0.1, conflicts: 0.01 },
];
const backupsKept = 2;
const GB = 1e9;
const r = (x, d = 3) => Number(x.toFixed(d));

const out = ['profil,actifs,inscrits,residents,dormants,parties,appareils,ecritures_mois,base_Go,index_Go,recus_Go,conflits_Go,egress_Go_mois,sauvegardes_Go,compute,USD_mois,USD_plancher'];
for (const p of profiles) {
  for (const active of [100, 500, 1000, 10000]) {
    const held = active * resident;
    const entities = held * p.games * measured.entityBytesPerGame * p.content * 1.25;
    const receipts = held * 6 * p.writes * measured.receiptBytes;
    const conflicts = held * 6 * p.writes * p.conflicts * (measured.entityBytesPerGame * p.content + 200);
    const db = (12e6 + entities + receipts + conflicts) / GB;
    const wire = measured.wireBytesPerGame * p.content;
    const egress = (active * (wire * (p.games * p.refetch + p.writes * (p.devices - 1)) + 60 * p.devices * 312 + 350 * p.writes + p.writes * p.conflicts * wire * 1.34)) / GB;
    const snapshot = p.games * measured.backupBytesPerGame * p.content;
    const stored = snapshot > measured.segmentThreshold ? p.games * measured.compressedBackupBytesPerGame * p.content : snapshot;
    const backups = (held * backupsKept * stored) / GB;
    const usage = Math.max(0, db - price.diskIncluded) * price.disk + Math.max(0, egress - price.egressIncluded) * price.egress + Math.max(0, backups - price.storageIncluded) * price.storage;
    const [tier, cost] = compute.find(([, , max]) => db <= max);
    out.push([p.name, active, active * registered, held, held - active, p.games, p.devices, p.writes, r(db), r((db * measured.indexShare)), r(receipts / GB), r(conflicts / GB), r(egress), r(backups), tier, r(price.pro + cost - price.credit + usage, 2), r(price.pro + usage, 2)].join(','));
  }
}
console.log(out.join('\n'));
