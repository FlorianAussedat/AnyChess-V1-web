#!/usr/bin/env node
import { MOBILE_ROOT, scrubPreviewSecrets } from './previewEasCredentials.mjs';

// Durable local keystores stay in .signing/. CI passes the job workspace explicitly.
const roots = [
  process.env.EAS_LOCAL_BUILD_WORKINGDIR,
  process.env.EAS_LOCAL_BUILD_ARTIFACTS_DIR,
  ...process.argv.slice(2),
];
if (process.env.GITHUB_ACTIONS === 'true') roots.push(MOBILE_ROOT);
const removed = scrubPreviewSecrets(roots);
console.log(`[anychess preview] scrubbed ${removed} temporary signing file(s); contents omitted`);
