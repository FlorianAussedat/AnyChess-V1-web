// From artifacts/mobile: node scripts/stats-preview/build.mjs /tmp/anychess-preview
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const root = process.cwd();
const output = resolve(process.argv[2] ?? '/tmp/anychess-preview');
const require = createRequire(import.meta.url);
const file = (path) => JSON.stringify(join(root, path));
const fixture = 'globalThis.statsFixture';
const mocks = {
  '@/hooks/useCloudAccount': 'export const useCloudAccount = () => ({ user: { id: "demo" }, sessionReady: true });',
  '@/lib/openingTraining/dueSummary': `export const subscribeOpeningDueSummary = () => () => {};
    export const loadOpeningDueSummary = async () => globalThis.statsFixture.dueSummary;`,
  '@/lib/communityRepertoires': `
    export const getCommunityRemote = () => ({ loadCatalog: async () => ({ kind:'migration-unavailable' }) });
    export const flushPendingDownloadCounts = async () => {};
  `,
  'expo-router': `
    import { useEffect } from 'react';
    export const useFocusEffect = (callback) => useEffect(callback, [callback]);
    export const useLocalSearchParams = () => Object.fromEntries(new URLSearchParams(location.search));
    function navigate(href) {
      const url = new URL(href, location.href);
      const params = new URLSearchParams(location.search);
      for (const key of ['screen', 'fileId', 'pathId', 'sessionId', 'ply']) params.delete(key);
      for (const [key, value] of url.searchParams) params.set(key, value);
      if (url.pathname.endsWith('/training')) params.set('screen', 'training');
      if (url.pathname.endsWith('/review')) params.set('screen', 'review');
      if (url.pathname.endsWith('/community')) params.set('screen', 'community');
      if (url.pathname.endsWith('stats-line')) params.set('screen', 'line');
      if (url.pathname.endsWith('stats-attempt')) params.set('screen', 'attempt');
      location.href = '?' + params;
    }
    const router = { push: navigate, replace: navigate, back: () => history.back(), canGoBack: () => true };
    export const useRouter = () => router;
  `,
  '@/hooks/usePreferences': `export const usePreferences = () => ({
    language: new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr',
    isPreferencesHydrated: true,
  });`,
  '@/hooks/useAppSafeInsets': 'export const useAppSafeInsets = () => ({ contentTop: 14, contentBottom: 0 });',
  '@/hooks/usePersonalPgnAccess': 'export const usePersonalPgnAccess = () => ({ ready: true, locked: false, signedIn: true });',
  '@/hooks/useRepertoireLibrary': `export const useRepertoireLibrary = () => ({ ...${fixture}, ready: true, activationReady: true, activationTick: 0 });`,
  '@/lib/navigation/useSmartBack': 'export const useSmartBack = () => () => history.back();',
  '@/hooks/useHeaderHardwareBack': 'export const useHeaderHardwareBack = () => {};',
  '@/components/SoundToggle': 'export const SoundToggle = () => null;',
  '@/components/openings/GuestLibraryLock': 'export const GuestLibraryLock = () => null;',
  '@/lib/openings/confirmAction': 'export const confirmAction = () => {};',
  '@/lib/preferences': `
    const preferences = { language: new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'fr' };
    export const preferencesStore = { getPreferences: () => preferences, isHydrated: () => true,
      ensureLoaded: async () => preferences, onChange: () => () => {} };
  `,
  '@/lib/repertoire': `
    export * from ${file('lib/repertoire/folderTree.ts')};
    export * from ${file('lib/repertoire/openingBreadcrumb.ts')};
    export * from ${file('lib/repertoire/unfiledFolder.ts')};
    export { buildRepertoire, movesForPosition, chooseRepertoireMove } from ${file('lib/repertoire/repertoireTree.ts')};
    export const sideToPlayerColor = (side) => side === 'white' ? 'w' : 'b';
    export { applyReviewPick, countReviewLines, listReviewPoolEntries } from ${file('lib/repertoire/pickReviewLine.ts')};
    export { pgnFileDisplayName } from ${file('lib/repertoire/storage/types.ts')};
    export { repertoireService } from 'preview-repertoire-service';
    export { openingReviewLineActivationStore } from 'preview-activation';

    export { cachedTrainingPathsForPgn } from ${file('lib/repertoire/trainingPathsCache.ts')};
  `,
  'preview-repertoire-service': `export const repertoireService = {
    getFolders: () => ${fixture}.folders, getAllFiles: () => ${fixture}.files, migrateReviewLineActivation: async () => {},
    getFile: (id) => ${fixture}.files.find(file => file.id === id),
  };`,
  'preview-activation': `export const openingReviewLineActivationStore = {
    isReady: () => true, ensureLoaded: async () => {}, getSnapshot: () => ${fixture}.activation,
  };`,
  '@/lib/chessCulture': `export { boardFromFen } from ${file('lib/chessCulture/quizEngine.ts')};`,
  '@/lib/openingStats': `
    export { openingStatsStore } from 'preview-stats-store';
    export * from ${file('lib/openingStats/identity.ts')};
  `,
  'preview-stats-store': `export const openingStatsStore = {
    loadAll: async () => ({
      sessions: ${fixture}.sessions.map(session => ({
        ...session, feeling: sessionStorage.getItem('fixture-feeling:' + session.id) ?? session.feeling,
      })),
      events: ${fixture}.events,
    }),
    patchSessionMeta: async (id, patch) => {
      if (!${fixture}.sessions.some(session => session.id === id)) return false;
      sessionStorage.setItem('fixture-feeling:' + id, patch.feeling);
      return true;
    },
  };
  export const mergeOpeningStatsMetaPayload = () => { throw Error('Fixture only'); };
  export const mergeOpeningStatsBatchPayload = mergeOpeningStatsMetaPayload;`,
  'preview-enrichment': `export const openingEnrichmentStore = {
    ensureLoaded: async () => {}, getTags: () => [], getLineMeta: () => undefined,
    getFileMeta: () => undefined, getFolderMeta: () => undefined, getSnapshot: () => ({}),
    tagIdsForFile: () => [], contentRevisionFor: () => 1,
  };`,
  'preview-mastery': `export const openingMasteryStore = {
    ensureLoaded: async () => {}, getSnapshot: () => ({ lines: ${fixture}.legacy }),
  };`,
  '@expo/vector-icons': `
    import React from 'react';
    import glyphs from 'preview-ionicons-glyphs';
    export const Ionicons = ({ name, size = 18, color, style }) => React.createElement(
      'span', { 'aria-hidden': true, style: { ...style, fontFamily: 'Ionicons', fontSize: size, color, lineHeight: 1 } },
      String.fromCodePoint(glyphs[name] ?? 0x2022),
    );
  `,
};
const iconFolder = join(dirname(require.resolve('@expo/vector-icons/package.json')), 'build/vendor/react-native-vector-icons');
await mkdir(output, { recursive: true });
await copyFile(join(iconFolder, 'Fonts/Ionicons.ttf'), join(output, 'Ionicons.ttf'));
const fonts = ['400Regular', '500Medium', '600SemiBold', '700Bold'];
const interDir = dirname(require.resolve('@expo-google-fonts/inter/package.json'));
for (const font of fonts) {
  await copyFile(join(interDir, font, `Inter_${font}.ttf`), join(output, `Inter_${font}.ttf`));
}
await build({
  entryPoints: ['scripts/stats-preview/entry.tsx'],
  bundle: true,
  outfile: join(output, 'dashboard.js'),
  platform: 'browser',
  loader: { '.js': 'jsx', '.wasm': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.mp3': 'file' },
  resolveExtensions: ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json'],
  alias: { 'react-native': 'react-native-web' },
  define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false', global: 'globalThis', 'process.env': '{}' },
  plugins: [{
    name: 'stats-preview-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path }) => {
        if (path === 'preview-ionicons-glyphs') return { path: join(iconFolder, 'glyphmaps/Ionicons.json') };
        if (path in mocks) return { path, namespace: 'fixture' };
        for (const [module, mock] of [
          ['RepertoireService', 'preview-repertoire-service'],
          ['OpeningReviewLineActivationStore', 'preview-activation'],
          ['OpeningStatsStore', 'preview-stats-store'],
          ['OpeningEnrichmentStore', 'preview-enrichment'],
          ['OpeningMasteryStore', 'preview-mastery'],
        ]) {
          if (path.endsWith('/' + module) || path.endsWith('/' + module + '.ts')) {
            return { path: mock, namespace: 'fixture' };
          }
        }
      });
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
        contents: mocks[path], resolveDir: root, loader: 'js',
      }));
    },
  }],
});
await writeFile(join(output, 'index.html'), `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AnyChess • statistiques d’ouverture</title><style>
@font-face{font-family:Ionicons;src:url(Ionicons.ttf)}
${fonts.map((font) => `@font-face{font-family:Inter_${font};src:url(Inter_${font}.ttf)}`).join('\n')}
html,body,#root{margin:0;width:100%;height:100%;display:flex;flex-direction:column;background:#0d1828}
</style></head><body><div id="root"></div><script src="dashboard.js"></script></body></html>`);
