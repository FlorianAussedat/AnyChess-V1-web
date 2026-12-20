/**
 * Application JS entry.
 *
 * Storage Lab builds are switched at Metro transform time via
 * EXPO_PUBLIC_APP_CLIENT / ANYCHESS_VARIANT (see metro.config.js).
 * The lab branch must not load expo-router/entry or app/_layout.tsx.
 *
 * Product / Preview / Dev keep expo-router/entry unchanged in behavior.
 */
const client = String(process.env.EXPO_PUBLIC_APP_CLIENT || '')
  .trim()
  .toLowerCase();
// Prefer EXPO_PUBLIC_* (Metro-inlined). ANYCHESS_VARIANT is not inlined by Expo.
const variant = String(
  process.env.EXPO_PUBLIC_ANYCHESS_VARIANT || process.env.ANYCHESS_VARIANT || '',
)
  .trim()
  .toLowerCase();

if (client === 'storagelab' || variant === 'storagelab') {
  require('./storageLab/entry.js');
} else if (client === 'sqlitepreview' || variant === 'sqlitepreview') {
  if (client !== 'sqlitepreview' || variant !== 'sqlitepreview') {
    throw new Error('sqlitepreview_variant_mismatch');
  }
  require('./sqlitePreview/entry.js');
} else {
  require('expo-router/entry');
}
