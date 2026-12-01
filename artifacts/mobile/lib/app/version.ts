/**
 * Single source of truth for the user-visible application identity.
 *
 * Keep `APP_VERSION` identical to `package.json` / Expo `app.json` `expo.version`
 * (enforced by stage1Architecture tests). Android versionCode stays separate.
 */
export const APP_NAME = 'AnyChess';
export const APP_STAGE = 'Beta';

/** Display version (Major Update scheme) — must match Expo versionName. */
export const APP_VERSION = '0.0.8';

/** e.g. "AnyChess V0.0.8". The stage stays available for diagnostics. */
export function formatAppVersionLabel(
  name: string = APP_NAME,
  _stage: string = APP_STAGE,
  version: string = APP_VERSION,
): string {
  return `${name} V${version}`.trim();
}
