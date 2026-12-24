const {
  withAndroidManifest,
  withDangerousMod,
  createRunOncePlugin,
} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const EXTRACTION_XML = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup disableIfNoEncryptionCapabilities="true">
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </device-transfer>
</data-extraction-rules>
`;

/**
 * Keep the experimental SQLite probe out of Android auto-backup and device transfer.
 * Final merged-manifest proof belongs to a later authorized build step.
 */
function withSqlitePreviewBackup(config) {
  const { isSqliteProductVariant } = require('./sqliteProductVariant.cjs');
  if (!isSqliteProductVariant(process.env.ANYCHESS_VARIANT, config?.extra?.anychessVariant)) {
    return config;
  }
  config = withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (!application) return cfg;
    application.$ = application.$ || {};
    application.$['android:allowBackup'] = 'false';
    application.$['android:fullBackupContent'] = 'false';
    application.$['android:dataExtractionRules'] = '@xml/anychess_sqlitepreview_data_extraction';
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const xmlDir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, 'anychess_sqlitepreview_data_extraction.xml'),
        EXTRACTION_XML,
        'utf8',
      );
      return cfg;
    },
  ]);
}

module.exports = createRunOncePlugin(
  withSqlitePreviewBackup,
  'anychess-sqlite-preview-backup',
  '1.0.0',
);
