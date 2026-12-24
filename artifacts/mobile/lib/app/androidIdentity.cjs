/**
 * Single source of truth for AnyChess 0.1.0 Android identities.
 * Historical packages stay named here only so builds cannot retarget them.
 */
const APP_VERSION = '0.1.0';

const HISTORICAL = {
  previewPackage: 'com.anychess.preview',
  previewScheme: 'anychesspreview',
  devPackage: 'com.anychess.dev',
  devScheme: 'anychessdev',
  stablePackage: 'com.anychess.app',
  standalonePackage: 'com.anychess.standalone',
  storageLabPackage: 'com.anychess.storagelab',
  rehearsalPackage: 'com.anychess.storage.rehearsal',
  sqlitePreviewPackage: 'com.anychess.sqlitepreview',
};

const DEV_CLIENT_MODULES = [
  'expo-dev-client',
  'expo-dev-launcher',
  'expo-dev-menu',
  'expo-dev-menu-interface',
];

const PREVIEW = {
  variant: 'preview',
  client: 'preview',
  name: 'AnyChess Preview',
  package: 'com.anychess.next.preview',
  scheme: 'anychessnextpreview',
  slug: 'anychessnextpreview',
  version: APP_VERSION,
  versionCode: 1,
  dataSpace: 'preview',
  developmentClient: false,
  signing: {
    alias: 'anychess-next-preview',
    storeBasename: 'anychess-next-preview-release.jks',
    envFile: '.signing/next-preview-release.env',
    certFile: 'signing/next-preview-release-cert.json',
    storeFileVar: 'ANYCHESS_NEXT_PREVIEW_STORE_FILE',
    storePasswordVar: 'ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD',
    keyAliasVar: 'ANYCHESS_NEXT_PREVIEW_KEY_ALIAS',
    keyPasswordVar: 'ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD',
  },
};

const DEV = {
  variant: 'development',
  client: 'dev',
  name: 'AnyChess Dev',
  package: 'com.anychess.next.dev',
  scheme: 'anychessnextdev',
  slug: 'anychessnextdev',
  version: APP_VERSION,
  versionCode: 1,
  dataSpace: 'dev',
  developmentClient: true,
  metroScheme: 'exp+anychessnextdev',
  signing: {
    alias: 'anychess-next-dev',
    storeBasename: 'anychess-next-dev-release.jks',
    envFile: '.signing/next-dev-release.env',
    certFile: 'signing/next-dev-release-cert.json',
    storeFileVar: 'ANYCHESS_NEXT_DEV_STORE_FILE',
    storePasswordVar: 'ANYCHESS_NEXT_DEV_STORE_PASSWORD',
    keyAliasVar: 'ANYCHESS_NEXT_DEV_KEY_ALIAS',
    keyPasswordVar: 'ANYCHESS_NEXT_DEV_KEY_PASSWORD',
  },
};

const SQLITE = {
  openingsDbName: 'sqlitepreview-guest.db',
  sessionDbName: 'sqlitepreview-session.db',
  accountDbPrefix: 'sqlitepreview-account-',
  directory: 'anychess-sqlitepreview',
  routerRoot: 'sqlitePreview/app',
};

function identityForVariant(variant) {
  if (variant === 'preview') return PREVIEW;
  if (variant === 'development') return DEV;
  throw new Error(`Unknown Android variant: ${variant}`);
}

module.exports = {
  APP_VERSION,
  HISTORICAL,
  DEV_CLIENT_MODULES,
  PREVIEW,
  DEV,
  SQLITE,
  identityForVariant,
};
