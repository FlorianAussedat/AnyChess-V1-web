/**
 * Offline dictation models. Apache-2.0 Vosk models, pinned by archive hash.
 * Preview APKs embed both zips under assets/vosk/ (fetched at Gradle preBuild).
 * Older Dev clients without assets may still download once over the network.
 */

/** Combined FR+EN zip payload embedded in the APK (exact bytes). */
export const VOSK_BUNDLED_APK_BYTES =
  42_233_323 + 41_205_931; /* ~83.4 MB; zips do not recompress meaningfully */

/** Peak filesDir for one language: brief zip copy + unpacked tree, then zip deleted. */
export const VOSK_PEAK_PREPARE_BYTES = 42_233_323 + 70_898_967 + 8_000_000; /* ~121 MB */

/** Steady filesDir after prepare for one language (unpacked only). */
export const VOSK_STEADY_ONE_LANG_BYTES = 70_898_967; /* EN is the larger tree */
export type DictationLanguage = 'fr' | 'en';

export type VoskModelSpec = {
  id: 'fr' | 'en';
  version: string;
  url: string;
  sha256: string;
  /** Top-level directory inside the zip. */
  directory: string;
  /** Exact zip size in bytes. */
  downloadBytes: number;
  /** Exact unpacked size in bytes. */
  installedBytes: number;
};

/**
 * Files Kaldi/Vosk actually mmap when constructing Model().
 * Checking only conf/model.conf + am/final.mdl is not enough: a partial unzip
 * can leave those two present while graph/ or ivector/ is incomplete, and
 * Model() then fails after install() already returned success.
 */
export type VoskModelRequiredFile = {
  relativePath: string;
  /** Minimum accepted size in bytes (empty marker files may be 0). */
  minBytes: number;
};

export const VOSK_REQUIRED_FILES: readonly VoskModelRequiredFile[] = [
  { relativePath: 'am/final.mdl', minBytes: 1_000_000 },
  { relativePath: 'conf/model.conf', minBytes: 40 },
  { relativePath: 'conf/mfcc.conf', minBytes: 20 },
  { relativePath: 'graph/HCLr.fst', minBytes: 1_000_000 },
  { relativePath: 'graph/Gr.fst', minBytes: 1_000_000 },
  { relativePath: 'graph/phones/word_boundary.int', minBytes: 10 },
  { relativePath: 'ivector/final.ie', minBytes: 1_000_000 },
  { relativePath: 'ivector/final.dubm', minBytes: 1_000 },
  { relativePath: 'ivector/final.mat', minBytes: 1_000 },
  { relativePath: 'ivector/global_cmvn.stats', minBytes: 10 },
  { relativePath: 'ivector/splice.conf', minBytes: 1 },
];

export const VOSK_ENGINE = {
  androidMaven: 'com.alphacephei:vosk-android:0.3.75',
  license: 'Apache-2.0',
} as const;

export const VOSK_MODELS: Record<DictationLanguage, VoskModelSpec> = {
  fr: {
    id: 'fr',
    version: 'vosk-model-small-fr-0.22',
    url: 'https://alphacephei.com/vosk/models/vosk-model-small-fr-0.22.zip',
    sha256: 'cabf6180e177eb9b3a9a9d43a437bd5e549f3a7d09525e5d69a3fed787be12ad',
    directory: 'vosk-model-small-fr-0.22',
    downloadBytes: 42_233_323,
    installedBytes: 68_483_807,
  },
  en: {
    id: 'en',
    version: 'vosk-model-small-en-us-0.15',
    url: 'https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip',
    sha256: '30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498',
    directory: 'vosk-model-small-en-us-0.15',
    downloadBytes: 41_205_931,
    installedBytes: 70_898_967,
  },
};

/**
 * The English small model ships with lattice-beam 2, which drops a confusable
 * file (e versus d) before the app ever sees it. A wider lattice keeps that
 * alternative so the move is refused instead of played. The French model is
 * already wider and is left unchanged.
 */
export function tuneVoskModelConf(text: string): string {
  const lattice = text.match(/^--lattice-beam=(\S+)/m);
  const value = lattice ? Number(lattice[1]) : 0;
  if (Number.isFinite(value) && value >= 4) return text;
  return text
    .replace(/^--beam=.*$/m, '--beam=15.0')
    .replace(/^--lattice-beam=.*$/m, '--lattice-beam=8.0')
    .replace(/^--max-active=.*$/m, '--max-active=7000');
}

export function dictationLanguage(language: string | null | undefined): DictationLanguage {
  return language === 'en' ? 'en' : 'fr';
}

/** A single app language controls recognition, dictation and display notation. */
export function activeDictationLanguage(prefs: {
  language?: string | null;
  dictationLanguage?: string | null;
}): DictationLanguage {
  return dictationLanguage(prefs.language);
}

function groupDigits(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
}

/** Real archive size, grouped, plus the decimal megabyte figure from those bytes. */
export function formatDownloadSize(bytes: number, language: DictationLanguage): string {
  const mb = (bytes / 1_000_000).toFixed(1);
  const mega = language === 'fr' ? `${mb.replace('.', ',')} Mo` : `${mb} MB`;
  const unit = language === 'fr' ? 'octets' : 'bytes';
  return `${groupDigits(bytes)} ${unit} (${mega})`;
}
