/**
 * Business JSON must never treat corruption as absence.
 */
export type JsonRead<T> =
  | { status: 'ok'; value: T }
  | { status: 'missing' }
  | { status: 'invalid'; cause?: unknown };

export function readJson<T>(raw: string | null | undefined): JsonRead<T> {
  if (raw == null || raw === '') return { status: 'missing' };
  try {
    return { status: 'ok', value: JSON.parse(raw) as T };
  } catch (cause) {
    return { status: 'invalid', cause };
  }
}

export function requireJson<T>(
  raw: string | null | undefined,
  label: string,
): T {
  const parsed = readJson<T>(raw);
  if (parsed.status === 'missing') throw new Error(`json_missing:${label}`);
  if (parsed.status === 'invalid') throw new Error(`json_invalid:${label}`);
  return parsed.value;
}

export function optionalJson<T>(
  raw: string | null | undefined,
  label: string,
): T | undefined {
  const parsed = readJson<T>(raw);
  if (parsed.status === 'missing') return undefined;
  if (parsed.status === 'invalid') throw new Error(`json_invalid:${label}`);
  return parsed.value;
}
