/**
 * Load the on-device Vosk model without treating a short native lock as a
 * finished failure. Speak, grammar restart, and bundled prepare can overlap
 * on the first use after a process start. A persistent failure is rethrown
 * so the caller can show the real error and keep the manual retry.
 */

export type VoskLoadNative = {
  load(path: string): Promise<void>;
  isModelBusy?: () => boolean;
  isModelReady?: () => boolean;
};

export function isVoskBusyError(err: unknown): boolean {
  const message = String(err).toLowerCase();
  return message.includes('e_busy') || message.includes('busy');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function loadVoskModelWhenIdle(
  native: VoskLoadNative,
  modelPath: string,
  options?: { attempts?: number; delayMs?: number },
): Promise<void> {
  const attempts = options?.attempts ?? 12;
  const delayMs = options?.delayMs ?? 50;
  let lastError: unknown = new Error('busy');
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (native.isModelBusy?.()) {
      lastError = new Error('busy');
      await delay(delayMs);
      continue;
    }
    try {
      await native.load(modelPath);
      if (native.isModelReady && !native.isModelReady()) {
        throw new Error('model-not-ready');
      }
      return;
    } catch (err) {
      lastError = err;
      if (!isVoskBusyError(err) || attempt === attempts - 1) throw err;
      await delay(delayMs);
    }
  }
  throw lastError;
}

export async function startVoskWhenIdle(
  native: { start(sessionId: number): Promise<void>; isModelBusy?: () => boolean },
  sessionId: number,
  options?: { attempts?: number; delayMs?: number },
): Promise<void> {
  const attempts = options?.attempts ?? 12;
  const delayMs = options?.delayMs ?? 50;
  let lastError: unknown = new Error('busy');
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (native.isModelBusy?.()) {
      lastError = new Error('busy');
      await delay(delayMs);
      continue;
    }
    try {
      await native.start(sessionId);
      return;
    } catch (err) {
      lastError = err;
      if (!isVoskBusyError(err) || attempt === attempts - 1) throw err;
      await delay(delayMs);
    }
  }
  throw lastError;
}
