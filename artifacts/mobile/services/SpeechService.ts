import { Audio } from 'expo-av';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import { audioSettings } from './AudioSettings';
import { preferencesStore } from '@/lib/preferences';
import { speechLocaleForLanguage } from '@/lib/i18n';
import { DEFAULT_TTS_RATE } from '@/lib/preferences/dictationPace';
import { getVoskModule } from '@/lib/speech/androidDictation';
import {
  markTtsInitialized,
  recordTtsEvent,
  setTtsVoicesCache,
  type TtsVoiceInfo,
} from '@/lib/speech/ttsDiagnostic';

/**
 * Centralised text-to-speech service.
 *
 * Responsibilities:
 *  - Queue utterances so they play strictly one after another
 *  - Expose a single `isSpeaking` signal for the mic layer
 *  - Honour voice-mute (TTS only) via AudioSettings — SFX are independent
 *  - Cancel obsolete multi-step sequences when the user acts or navigates away
 *  - Use a fixed comfortable TTS rate (rhythm is preferences.dictationPace)
 *  - speakAndWait resolves on onDone; rejects on onError / cancel
 *
 * Rule: live user action always has priority over queued speech.
 *
 * Important: intentional flush before a new utterance must NOT notify
 * onCancel listeners. Blind dictation wires onCancel → clearDictationTimer,
 * which would abort a brand-new speakSequence if flush notified.
 */

export interface SpeakOptions {
  /** Clear the queue and stop current speech before speaking this text. */
  flush?: boolean;
  /** Language override (defaults to app language preference). */
  language?: string;
  /**
   * Rate override for THIS utterance only.
   * When omitted, uses DEFAULT_TTS_RATE (not a second user-facing control).
   */
  rate?: number;
  /**
   * Optional owner id. When a newer cancel() targets another owner or a global
   * cancel runs, stale callbacks for this utterance are ignored.
   */
  ownerId?: string;
  /**
   * When true, reject instead of silently resolving if voice is muted or no
   * matching offline voice is available. Used by « Écouter puis reconstruire ».
   */
  requireAudible?: boolean;
}

type QueueItem = {
  text: string;
  ownerId?: string;
  language: string;
  rate: number;
  /** Resolve when this utterance finishes (speakAndWait). */
  onSettled?: (result: 'done' | 'error' | 'cancelled') => void;
};

type SpeakingListener = (speaking: boolean) => void;
type CancelListener = () => void;

const FALLBACK_LANGUAGE = 'fr-FR';

class SpeechService {
  private queue: QueueItem[] = [];
  private speaking = false;
  private listeners = new Set<SpeakingListener>();
  private cancelListeners = new Set<CancelListener>();

  /**
   * Generation token. Bumped on every stop()/flush/cancel so that stale
   * onDone / onError callbacks from a cancelled utterance are ignored and
   * cannot advance a queue that has since been replaced.
   */
  private token = 0;

  private activeOwnerId: string | undefined;

  /**
   * Re-entrancy latch. Native Android TTS callbacks and onCancel listeners
   * (e.g. clearDictationTimer → cancel) must not re-enter stop/hardStop/cancel
   * on the same stack.
   */
  private inHardStop = false;

  /** Settler for the utterance currently being spoken (speakAndWait). */
  private activeSettler: ((result: 'done' | 'error' | 'cancelled') => void) | null =
    null;

  private voicesPromise: Promise<TtsVoiceInfo[]> | null = null;
  private audioModeReady = false;

  /** Subscribe to speaking-state changes. Returns an unsubscribe function. */
  onSpeakingChange(listener: SpeakingListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Notify when any speech sequence is hard-cancelled (navigation, user move,
   * new exercise, etc.). Useful for clearing dictation timers outside TTS.
   * Does NOT fire for intentional flush before a new utterance.
   */
  onCancel(listener: CancelListener): () => void {
    this.cancelListeners.add(listener);
    return () => {
      this.cancelListeners.delete(listener);
    };
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  get generation(): number {
    return this.token;
  }

  private setSpeaking(value: boolean): void {
    if (value === this.speaking) return;
    this.speaking = value;
    this.listeners.forEach((l) => l(value));
  }

  private resolveLanguage(override?: string): string {
    if (override) return override;
    try {
      return speechLocaleForLanguage(preferencesStore.getPreferences().language);
    } catch {
      return FALLBACK_LANGUAGE;
    }
  }

  private resolveRate(override?: number): number {
    if (override != null && Number.isFinite(override)) return override;
    return DEFAULT_TTS_RATE;
  }

  /** Refresh and cache system TTS voices (Android offline packs included). */
  async refreshVoices(): Promise<TtsVoiceInfo[]> {
    if (this.voicesPromise) return this.voicesPromise;
    this.voicesPromise = (async () => {
      try {
        const raw = await Speech.getAvailableVoicesAsync();
        const mapped: TtsVoiceInfo[] = (raw ?? []).map((v) => ({
          identifier: String(v.identifier ?? ''),
          name: String(v.name ?? v.identifier ?? ''),
          language: String(v.language ?? ''),
          quality: typeof v.quality === 'number' ? v.quality : undefined,
        }));
        setTtsVoicesCache(mapped);
        markTtsInitialized();
        return mapped;
      } catch (err) {
        recordTtsEvent('onError', {
          detail: `getAvailableVoicesAsync:${err instanceof Error ? err.message : String(err)}`,
          error: err instanceof Error ? err.message : String(err),
        });
        setTtsVoicesCache([]);
        return [];
      } finally {
        this.voicesPromise = null;
      }
    })();
    return this.voicesPromise;
  }

  /**
   * True when at least one installed voice matches the speech locale prefix
   * (e.g. fr* for fr-FR). Empty list → unknown (do not block; Android may
   * still speak with a network voice).
   */
  async hasMatchingVoice(locale?: string): Promise<'yes' | 'no' | 'unknown'> {
    const lang = (locale ?? this.resolveLanguage()).slice(0, 2).toLowerCase();
    const voices = await this.refreshVoices();
    if (voices.length === 0) return 'unknown';
    return voices.some((v) => v.language.toLowerCase().startsWith(lang)) ? 'yes' : 'no';
  }

  private async ensureAndroidPlaybackMode(): Promise<void> {
    if (Platform.OS !== 'android') return;
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
        shouldDuckAndroid: true,
        playThroughEarpieceAndroid: false,
      });
      this.audioModeReady = true;
      recordTtsEvent('audio-mode', { detail: 'speaker+duck' });
    } catch (err) {
      recordTtsEvent('audio-mode', {
        detail: `fail:${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  /**
   * Enqueue text to be spoken. Utterances play sequentially. Pass
   * `{ flush: true }` to interrupt whatever is playing and speak now.
   * When voice mute is on, this is a silent no-op (SFX unaffected).
   */
  speak(text: string, options: SpeakOptions = {}): void {
    if (!text) return;

    if (!audioSettings.isVoiceEnabled()) {
      if (options.flush) this.hardStop({ notify: false });
      recordTtsEvent('voice-muted', { text, ownerId: options.ownerId });
      return;
    }

    if (options.flush) {
      // Intentional replace — do not notify onCancel (would abort blind dictation).
      this.hardStop({ notify: false });
    }

    if (options.ownerId) this.activeOwnerId = options.ownerId;

    this.queue.push({
      text,
      ownerId: options.ownerId ?? this.activeOwnerId,
      language: this.resolveLanguage(options.language),
      rate: this.resolveRate(options.rate),
    });
    if (!this.speaking) {
      this.startLoop();
    }
  }

  /**
   * Speak text and resolve when the utterance truly finishes (onDone).
   * Resolves immediately when voice is muted or text is empty (unless
   * requireAudible). Rejects with Error('cancelled') if stop/cancel runs
   * before completion. Rejects with Error('tts-error') on native onError.
   * Rejects with Error('voice-muted') / Error('no-voice') when requireAudible.
   */
  async speakAndWait(text: string, options: SpeakOptions = {}): Promise<void> {
    if (!text) {
      if (options.requireAudible) throw new Error('tts-error');
      return;
    }

    if (!audioSettings.isVoiceEnabled()) {
      if (options.flush) this.hardStop({ notify: false });
      recordTtsEvent('voice-muted', { text, ownerId: options.ownerId });
      if (options.requireAudible) throw new Error('voice-muted');
      return;
    }

    if (options.requireAudible) {
      const match = await this.hasMatchingVoice(options.language);
      if (match === 'no') {
        recordTtsEvent('no-voice', {
          text,
          language: this.resolveLanguage(options.language),
          ownerId: options.ownerId,
          detail: 'no-matching-installed-voice',
        });
        throw new Error('no-voice');
      }
    }

    return new Promise<void>((resolve, reject) => {
      if (options.flush) {
        this.hardStop({ notify: false });
      }

      if (options.ownerId) this.activeOwnerId = options.ownerId;

      this.queue.push({
        text,
        ownerId: options.ownerId ?? this.activeOwnerId,
        language: this.resolveLanguage(options.language),
        rate: this.resolveRate(options.rate),
        onSettled: (result) => {
          if (result === 'cancelled') {
            reject(new Error('cancelled'));
            return;
          }
          if (result === 'error') {
            reject(new Error('tts-error'));
            return;
          }
          resolve();
        },
      });
      if (!this.speaking) {
        this.startLoop();
      }
    });
  }

  /**
   * Short diagnostic utterance for Settings → « Tester la voix ».
   * Same engine/params as blind dictation (requireAudible).
   */
  testVoice(phrase: string, options: SpeakOptions = {}): Promise<void> {
    return this.speakAndWait(phrase, {
      ...options,
      flush: true,
      ownerId: 'voice-test',
      requireAudible: true,
    });
  }

  /**
   * Speak a multi-step sequence with an optional delay between items.
   * Returns a generation token; callers can compare against `generation`
   * or rely on cancel() to abort.
   */
  speakSequence(
    texts: string[],
    options: SpeakOptions & { gapMs?: number } = {},
  ): number {
    const { gapMs = 0, ...speakOpts } = options;
    this.hardStop({ notify: false });
    if (!texts.length) return this.token;

    if (gapMs <= 0) {
      for (const t of texts) this.speak(t, { ...speakOpts, flush: false });
      return this.token;
    }

    const myToken = this.token;
    const ownerId = speakOpts.ownerId;
    texts.forEach((text, i) => {
      const delay = i * gapMs;
      setTimeout(() => {
        if (myToken !== this.token) return;
        this.speak(text, {
          ...speakOpts,
          ownerId,
          flush: i === 0,
        });
      }, delay);
    });
    return myToken;
  }

  /** Stop all speech and clear the queue. Notifies cancel listeners. */
  stop(): void {
    this.hardStop({ notify: true });
  }

  /**
   * Alias emphasising user-priority cancellation (navigation, move, restart).
   */
  cancel(reason?: string): void {
    void reason;
    this.hardStop({ notify: true });
  }

  /**
   * Clear queue / stop engine without notifying onCancel listeners.
   * Used when starting a new dictation flush so BlindSequenceContext does
   * not treat the flush as an external cancel.
   */
  flushQueue(): void {
    this.hardStop({ notify: false });
  }

  private hardStop(opts: { notify: boolean }): void {
    if (this.inHardStop) return;
    this.inHardStop = true;
    try {
      this.token += 1;
      const pending = this.queue.splice(0, this.queue.length);
      const activeSettler = this.activeSettler;
      this.activeSettler = null;
      this.activeOwnerId = undefined;
      try {
        void Promise.resolve(Speech.stop()).catch(() => {});
      } catch {
        /* ignore */
      }
      this.setSpeaking(false);
      if (activeSettler) {
        try {
          activeSettler('cancelled');
        } catch {
          /* ignore */
        }
      }
      for (const item of pending) {
        try {
          item.onSettled?.('cancelled');
        } catch {
          /* ignore */
        }
      }
      if (opts.notify) {
        recordTtsEvent('cancelled', { detail: 'hardStop-notify' });
        this.cancelListeners.forEach((l) => {
          try {
            l();
          } catch {
            /* ignore */
          }
        });
      }
    } finally {
      this.inHardStop = false;
    }
  }

  private startLoop(): void {
    const myToken = this.token;
    this.setSpeaking(true);
    void this.step(myToken);
  }

  private async step(myToken: number): Promise<void> {
    if (myToken !== this.token) return;

    const next = this.queue.shift();
    if (next == null) {
      this.setSpeaking(false);
      return;
    }

    this.activeSettler = next.onSettled ?? null;

    const settle = (result: 'done' | 'error' | 'cancelled') => {
      if (this.activeSettler === (next.onSettled ?? null)) {
        this.activeSettler = null;
      }
      try {
        next.onSettled?.(result);
      } catch {
        /* ignore */
      }
    };

    const advance = (result: 'done' | 'error') => {
      if (myToken !== this.token) {
        settle('cancelled');
        return;
      }
      settle(result);
      if (result === 'error') {
        const pending = this.queue.splice(0, this.queue.length);
        for (const item of pending) {
          try {
            item.onSettled?.('error');
          } catch {
            /* ignore */
          }
        }
        this.setSpeaking(false);
        return;
      }
      void this.step(myToken);
    };

    try {
      if (!this.audioModeReady) {
        await this.ensureAndroidPlaybackMode();
      }
      if (myToken !== this.token) {
        settle('cancelled');
        return;
      }
      try {
        getVoskModule()?.stop();
        recordTtsEvent('vosk-stop', { ownerId: next.ownerId });
      } catch {
        /* native module absent */
      }
      recordTtsEvent('speak-begin', {
        text: next.text,
        language: next.language,
        ownerId: next.ownerId,
      });
      Speech.speak(next.text, {
        language: next.language,
        rate: next.rate,
        onStart: () => {
          recordTtsEvent('onStart', {
            text: next.text,
            language: next.language,
            ownerId: next.ownerId,
          });
          markTtsInitialized();
        },
        onDone: () => {
          recordTtsEvent('onDone', {
            text: next.text,
            language: next.language,
            ownerId: next.ownerId,
          });
          advance('done');
        },
        onStopped: () => {
          recordTtsEvent('onStopped', {
            text: next.text,
            ownerId: next.ownerId,
          });
          /* Stops are driven by hardStop(), which settles activeSettler. */
        },
        onError: () => {
          recordTtsEvent('onError', {
            text: next.text,
            language: next.language,
            ownerId: next.ownerId,
            error: 'native-onError',
          });
          advance('error');
        },
      });
    } catch (err) {
      recordTtsEvent('onError', {
        text: next.text,
        error: err instanceof Error ? err.message : String(err),
      });
      advance('error');
    }
  }
}

/** Shared singleton used across all game modes. */
export const speechService = new SpeechService();
