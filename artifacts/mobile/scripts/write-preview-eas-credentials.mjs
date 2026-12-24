#!/usr/bin/env node
import { writePreviewCredentials } from './previewEasCredentials.mjs';

try {
  writePreviewCredentials({
    keystoreBase64: process.env.ANYCHESS_NEXT_PREVIEW_KEYSTORE_BASE64,
    storePassword: process.env.ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD,
    keyAlias: process.env.ANYCHESS_NEXT_PREVIEW_KEY_ALIAS || 'anychess-next-preview',
    keyPassword: process.env.ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD,
  });
  console.log('[anychess preview] credentials.json ready for EAS CLI (contents omitted)');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Preview credentials were not written');
  process.exitCode = 1;
}
