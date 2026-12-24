#!/usr/bin/env node
import { assertPreviewEasCredentials } from './previewEasCredentials.mjs';

try {
  const result = await assertPreviewEasCredentials();
  console.log(
    `[anychess preview] EAS CLI ${result.easCliVersion} resolved local credentials ` +
      `alias=${result.alias} cert=${result.certSha256}`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Preview EAS credentials check failed');
  process.exitCode = 1;
}
