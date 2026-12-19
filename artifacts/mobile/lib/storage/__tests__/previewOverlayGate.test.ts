import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { qualifyPreviewOverlay } from '../../../ci/preview-overlay/qualify-preview-overlay.mjs';

const previewCert = '83cb6863050b87cdbe4c529126f40df2910a2358c9d0ff03f80244221ed7312c';

describe('Preview overlay gate', () => {
  it('rejects identical APKs and identical versionCodes', () => {
    const same = {
      sha256: 'aaa',
      packageName: 'com.anychess.preview',
      versionCode: 31,
      versionName: '0.0.9',
      certSha256: previewCert,
    };
    const report = qualifyPreviewOverlay(same, same, {
      fromVersionCode: 31,
      toVersionCode: 32,
      certSha256: previewCert,
    });
    assert.equal(report.ok, false);
    assert.match(report.errors.join(' '), /identical/);
  });

  it('accepts distinct Preview vc31 → vc32 artifacts with the historical certificate', () => {
    const report = qualifyPreviewOverlay(
      {
        sha256: 'vc31',
        packageName: 'com.anychess.preview',
        versionCode: 31,
        versionName: '0.0.9',
        certSha256: previewCert,
      },
      {
        sha256: 'vc32',
        packageName: 'com.anychess.preview',
        versionCode: 32,
        versionName: '0.0.9',
        certSha256: previewCert,
      },
      { fromVersionCode: 31, toVersionCode: 32, certSha256: previewCert },
    );
    assert.equal(report.ok, true);
  });

  it('rejects a Rehearsal package even if versionCode increases', () => {
    const report = qualifyPreviewOverlay(
      {
        sha256: 'a',
        packageName: 'com.anychess.storage.rehearsal',
        versionCode: 31,
        versionName: '0.0.9',
        certSha256: previewCert,
      },
      {
        sha256: 'b',
        packageName: 'com.anychess.storage.rehearsal',
        versionCode: 32,
        versionName: '0.0.9',
        certSha256: previewCert,
      },
    );
    assert.equal(report.ok, false);
  });
});
