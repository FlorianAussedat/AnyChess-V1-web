/** Dedicated Preview 0.1.0 signing guard. Historical Preview credentials are refused. */
const { PREVIEW } = require('../lib/app/androidIdentity.cjs');
const { signingGuardSnippet, expectedCertSha256 } = require('./nextVariantSigning.cjs');

function injectPreviewSigningGuard(contents) {
  if (contents.includes("tasks.register('verifyPreviewReleaseSigning')")) return contents;
  return `${contents}\n${signingGuardSnippet(PREVIEW, expectedCertSha256('preview'))}`;
}

module.exports = { injectPreviewSigningGuard };
