import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTtsSnapshot,
  formatTtsDiagnostic,
  recordTtsEvent,
  setTtsVoicesCache,
} from '../ttsDiagnostic.ts';

describe('formatTtsDiagnostic', () => {
  it('includes engine, voices, and timed events for copy/paste', () => {
    setTtsVoicesCache([
      { identifier: 'fr-fr-x-xxx', name: 'French', language: 'fr-FR', quality: 400 },
    ]);
    recordTtsEvent('speak-begin', {
      text: 'Cavalier E 4',
      language: 'fr-FR',
      ownerId: 'blind-dictation',
    });
    recordTtsEvent('onStart', { text: 'Cavalier E 4', ownerId: 'blind-dictation' });
    recordTtsEvent('onDone', { text: 'Cavalier E 4', ownerId: 'blind-dictation' });
    const snap = buildTtsSnapshot({
      voiceEnabled: true,
      appLanguage: 'fr',
      speechLocale: 'fr-FR',
      voskListeningHint: 'engineReady=true',
    });
    const text = formatTtsDiagnostic(snap);
    assert.match(text, /engine=expo-speech/);
    assert.match(text, /voiceEnabled=true/);
    assert.match(text, /speechLocale=fr-FR/);
    assert.match(text, /offlineVoiceCountMatchingLocale=1/);
    assert.match(text, /speak-begin/);
    assert.match(text, /onDone/);
    assert.match(text, /Cavalier E 4/);
    assert.match(text, /vosk=engineReady=true/);
  });
});
