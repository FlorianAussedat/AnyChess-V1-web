/** Dedicated Preview 0.1.0 certificate guard. EAS injects credentials; this file never loads passwords. Historical Preview certificates are refused. */
const { PREVIEW } = require('../lib/app/androidIdentity.cjs');
const { signingGuardSnippet, expectedCertSha256 } = require('./nextVariantSigning.cjs');

function injectPreviewSigningGuard(contents) {
  if (contents.includes("tasks.register('verifyPreviewReleaseSigning')")) return contents;
  return `${contents}\n${signingGuardSnippet(PREVIEW, expectedCertSha256('preview'))}`;
}

module.exports = { injectPreviewSigningGuard };
