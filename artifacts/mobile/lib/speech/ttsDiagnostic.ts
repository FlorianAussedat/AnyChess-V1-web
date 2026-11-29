/**
 * Copyable TTS diagnostic for Settings (Dev/Preview).
 * Tracks SpeechService events without secrets.
 */

export type TtsEventKind =
  | 'speak-begin'
  | 'onStart'
  | 'onDone'
  | 'onError'
  | 'onStopped'
  | 'cancelled'
  | 'voice-muted'
  | 'no-voice'
  | 'audio-mode'
  | 'vosk-stop';

export type TtsDiagEvent = {
  at: number;
  kind: TtsEventKind;
  text?: string;
  language?: string;
  ownerId?: string;
  msSincePrev?: number;
  detail?: string;
};

export type TtsVoiceInfo = {
  identifier: string;
  name: string;
  language: string;
  quality?: number;
};

export type TtsSnapshot = {
  capturedAt: number;
  engine: string;
  initialized: boolean;
  voiceEnabled: boolean;
  appLanguage: string;
  speechLocale: string;
  selectedVoice: string | null;
  availableVoices: TtsVoiceInfo[];
  offlineVoiceCount: number;
  lastText: string | null;
  lastError: string | null;
  lastOwnerId: string | null;
  voskListeningHint: string;
  events: TtsDiagEvent[];
};

const MAX_EVENTS = 40;

let lastText: string | null = null;
let lastError: string | null = null;
let lastOwnerId: string | null = null;
let lastEventAt = 0;
const events: TtsDiagEvent[] = [];
let availableVoices: TtsVoiceInfo[] = [];
let initialized = false;

export function recordTtsEvent(
  kind: TtsEventKind,
  opts: {
    text?: string;
    language?: string;
    ownerId?: string;
    detail?: string;
    error?: string;
  } = {},
): void {
  const at = Date.now();
  const msSincePrev = lastEventAt > 0 ? at - lastEventAt : undefined;
  lastEventAt = at;
  if (opts.text != null) lastText = opts.text;
  if (opts.ownerId != null) lastOwnerId = opts.ownerId;
  if (opts.error != null) lastError = opts.error;
  if (kind === 'onError' && opts.detail) lastError = opts.detail;
  events.push({
    at,
    kind,
    text: opts.text,
    language: opts.language,
    ownerId: opts.ownerId,
    msSincePrev,
    detail: opts.detail ?? opts.error,
  });
  while (events.length > MAX_EVENTS) events.shift();
}

export function setTtsVoicesCache(voices: TtsVoiceInfo[]): void {
  availableVoices = voices;
  initialized = true;
}

export function markTtsInitialized(): void {
  initialized = true;
}

export function getTtsEventLog(): readonly TtsDiagEvent[] {
  return events;
}

export function buildTtsSnapshot(input: {
  voiceEnabled: boolean;
  appLanguage: string;
  speechLocale: string;
  voskListeningHint: string;
}): TtsSnapshot {
  const offlineVoiceCount = availableVoices.filter((v) =>
    v.language.toLowerCase().startsWith(input.speechLocale.slice(0, 2).toLowerCase()),
  ).length;
  return {
    capturedAt: Date.now(),
    engine: 'expo-speech → android.speech.tts.TextToSpeech',
    initialized,
    voiceEnabled: input.voiceEnabled,
    appLanguage: input.appLanguage,
    speechLocale: input.speechLocale,
    selectedVoice: null,
    availableVoices: [...availableVoices],
    offlineVoiceCount,
    lastText,
    lastError,
    lastOwnerId,
    voskListeningHint: input.voskListeningHint,
    events: [...events],
  };
}

export function formatTtsDiagnostic(snapshot: TtsSnapshot): string {
  const lines: string[] = [
    'AnyChess TTS diagnostic',
    `capturedAt=${new Date(snapshot.capturedAt).toISOString()}`,
    `engine=${snapshot.engine}`,
    `initialized=${snapshot.initialized}`,
    `voiceEnabled=${snapshot.voiceEnabled}`,
    `appLanguage=${snapshot.appLanguage}`,
    `speechLocale=${snapshot.speechLocale}`,
    `selectedVoice=${snapshot.selectedVoice ?? 'system-default'}`,
    `availableVoices=${snapshot.availableVoices.length}`,
    `offlineVoiceCountMatchingLocale=${snapshot.offlineVoiceCount}`,
    `lastText=${snapshot.lastText ?? 'n/a'}`,
    `lastError=${snapshot.lastError ?? 'none'}`,
    `lastOwnerId=${snapshot.lastOwnerId ?? 'n/a'}`,
    `vosk=${snapshot.voskListeningHint}`,
    '',
    '## voices',
  ];
  if (snapshot.availableVoices.length === 0) {
    lines.push('(none reported — install offline TTS voice in Android settings)');
  } else {
    for (const v of snapshot.availableVoices.slice(0, 40)) {
      lines.push(
        `voice id=${v.identifier} lang=${v.language} name=${v.name} quality=${v.quality ?? 'n/a'}`,
      );
    }
  }
  lines.push('', '## events (oldest→newest)');
  for (const e of snapshot.events) {
    const t = new Date(e.at).toISOString();
    const gap = e.msSincePrev != null ? ` +${e.msSincePrev}ms` : '';
    const text = e.text ? ` text="${e.text.slice(0, 80)}"` : '';
    const lang = e.language ? ` lang=${e.language}` : '';
    const owner = e.ownerId ? ` owner=${e.ownerId}` : '';
    const detail = e.detail ? ` detail=${e.detail}` : '';
    lines.push(`${t}${gap} ${e.kind}${owner}${lang}${text}${detail}`);
  }
  return lines.join('\n');
}
