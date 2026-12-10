import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatVoskDiagnostic, type VoskNativeDiag } from '../voskDiagnostic.ts';
import { VOSK_REQUIRED_FILES } from '../voskModels.ts';

describe('formatVoskDiagnostic', () => {
  it('includes native load errors and required-file rows for copy/paste', () => {
    const report: VoskNativeDiag = {
      capturedAt: 1_700_000_000_000,
      packageName: 'com.anychess.dev',
      variant: 'development',
      androidSdk: 34,
      device: 'Google Pixel 8 Pro',
      abis: ['arm64-v8a'],
      freeBytes: 12_000_000_000,
      totalMemoryMb: 12_000,
      availMemoryMb: 4_000,
      voskMaven: 'com.alphacephei:vosk-android:0.3.75',
      nativeLibLoaded: true,
      gitSha: 'abc1234deadbeef',
      modelBusy: true,
      modelBusyForMs: 46328,
      engineReady: false,
      modelResident: false,
      recognizerResident: false,
      loadProbeMeaning: 'loadProbeOk=Model.ctor only',
      grammar: { kind: 'free', byteLength: 2, phraseCount: 0, preview: '[]' },
      lastNativeOp: '123|load:Recognizer.ctor:begin',
      languages: [
        {
          language: 'fr',
          status: 'unpacked',
          zipPath: '/data/user/0/com.anychess.dev/files/vosk/fr.download.zip',
          zipBytes: 42_233_323,
          zipShaOk: true,
          rootPath: '/data/user/0/com.anychess.dev/files/vosk/fr',
          modelPath: '/data/user/0/com.anychess.dev/files/vosk/fr/vosk-model-small-fr-0.22',
          readyMarker: null,
          treeOk: false,
          lastLoadError: 'model-ctor:IOException:Failed to create a model',
          loadProbeOk: false,
          loadProbeError: 'IOException:Failed to create a model',
          files: VOSK_REQUIRED_FILES.map((file) => ({
            relativePath: file.relativePath,
            exists: file.relativePath !== 'ivector/final.ie',
            bytes: file.relativePath === 'ivector/final.ie' ? 100 : file.minBytes + 10,
            minBytes: file.minBytes,
            ok: file.relativePath !== 'ivector/final.ie',
          })),
        },
      ],
    };
    const text = formatVoskDiagnostic(report);
    assert.match(text, /gitSha=abc1234deadbeef/);
    assert.match(text, /package=com\.anychess\.dev/);
    assert.match(text, /device=Google Pixel 8 Pro/);
    assert.match(text, /loadProbeError=IOException:Failed to create a model/);
    assert.match(text, /lastLoadError=model-ctor:IOException:Failed to create a model/);
    assert.match(text, /file BAD ivector\/final\.ie/);
    assert.match(text, /requiredFileCount=11/);
    assert.match(text, /modelBusyForMs=46328/);
    assert.match(text, /engineReady=false/);
    assert.match(text, /grammar\.kind=free/);
    assert.match(text, /loadProbeMeaning=loadProbeOk=Model\.ctor only/);
  });
});
