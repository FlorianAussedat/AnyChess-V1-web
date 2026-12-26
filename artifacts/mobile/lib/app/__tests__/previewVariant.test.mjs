import assert from 'node:assert/strict';
import { it, afterEach } from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkPreviewBuild } from '../../../scripts/check-preview-build.mjs';
import { assertPreviewAppGitSha } from '../../../scripts/assert-preview-app-git-sha.mjs';
import { assertEasArchiveGitSha } from '../../../scripts/assert-eas-archive-git-sha.mjs';
const require = createRequire(import.meta.url);
const {
  resolveAndroidVariant,
  resolveGitSha,
  DEV_CLIENT_MODULES,
  PREVIEW_APP_GIT_SHA_FILE,
} = require('../androidVariants.cjs');
const { validatePreviewPublicEnv, assertPreviewWithoutOta, PUBLIC_PROJECT_URL, CONFIRM_PAGE_URL } = require('../previewBuild.cjs');
const { injectPreviewSigningGuard } = require('../../../plugins/previewSigning.cjs');
const read = p => JSON.parse(readFileSync(fileURLToPath(new URL(p, import.meta.url).href), 'utf8'));
const oldEnv = { ...process.env };
const committedShaFile = readFileSync(PREVIEW_APP_GIT_SHA_FILE, 'utf8');
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in oldEnv)) delete process.env[k];
  Object.assign(process.env, oldEnv);
  writeFileSync(PREVIEW_APP_GIT_SHA_FILE, committedShaFile);
});
const jwt = (extra = {}) => ['eyJ0eXAiOiJKV1QifQ', Buffer.from(JSON.stringify({role:'anon',ref:'zqfxnzwtptepulmgpxhb',exp:4102444800,...extra})).toString('base64url'), 'fixture'].join('.');
const publicEnv = () => ({ANYCHESS_VARIANT:'preview',EXPO_PUBLIC_APP_CLIENT:'preview',EXPO_PUBLIC_SUPABASE_URL:PUBLIC_PROJECT_URL,EXPO_PUBLIC_SUPABASE_ANON_KEY:jwt(),EXPO_PUBLIC_AUTH_CONFIRM_URL:CONFIRM_PAGE_URL});
/** Snapshot / local configs must not inherit GitHub Actions or EAS provenance env. */
function envWithoutCiGitSha(extra = {}) {
  const env = { ...process.env };
  delete env.EAS_BUILD_GIT_COMMIT_HASH;
  delete env.ANYCHESS_PREVIEW_APP_GIT_SHA;
  delete env.GITHUB_SHA;
  return { ...env, ...extra };
}

it('keeps Dev and Preview on the SQLite 0.1.0 lineage', () => {
  const localEnv = envWithoutCiGitSha();
  const dev = resolveAndroidVariant('development', localEnv);
  const preview = resolveAndroidVariant('preview', localEnv);
  assert.equal(dev.expo.extra.sqlitePreview, true);
  assert.equal(preview.expo.extra.sqlitePreview, true);
  assert.equal(dev.expo.version, '0.1.0');
  assert.equal(preview.expo.android.versionCode, 3);
  assert.equal(dev.expo.extra.gitSha, 'local');
  const eas = read('../../../eas.json');
  assert.deepEqual(Object.keys(eas.build).sort(), ['development', 'preview']);
});
it('prefers archive file and ANYCHESS_PREVIEW_APP_GIT_SHA over GITHUB_SHA for provenance', () => {
  const appSha = 'daa0c97cfacd62d0aa819051a493508f6021ffb2';
  const workflowSha = 'c60448a40d3b7ce9df4ed0d18339805e8da34268';
  const otherSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  // Placeholder "local" in tracked file must not override real env SHAs.
  assert.equal(readFileSync(PREVIEW_APP_GIT_SHA_FILE, 'utf8').trim(), 'local');
  assert.equal(
    resolveAndroidVariant('preview', envWithoutCiGitSha({
      ANYCHESS_PREVIEW_APP_GIT_SHA: appSha,
      EAS_BUILD_GIT_COMMIT_HASH: otherSha,
      GITHUB_SHA: workflowSha,
    })).expo.extra.gitSha,
    appSha,
  );
  assert.equal(
    resolveAndroidVariant('preview', envWithoutCiGitSha({
      EAS_BUILD_GIT_COMMIT_HASH: appSha,
      GITHUB_SHA: workflowSha,
    })).expo.extra.gitSha,
    appSha,
  );
  writeFileSync(PREVIEW_APP_GIT_SHA_FILE, `${appSha}\n`);
  assert.equal(
    resolveGitSha(envWithoutCiGitSha({
      ANYCHESS_PREVIEW_APP_GIT_SHA: otherSha,
      EAS_BUILD_GIT_COMMIT_HASH: otherSha,
      GITHUB_SHA: workflowSha,
    })),
    appSha,
  );
  writeFileSync(PREVIEW_APP_GIT_SHA_FILE, 'local\n');
  assert.equal(
    resolveAndroidVariant('preview', envWithoutCiGitSha({ GITHUB_SHA: workflowSha })).expo.extra.gitSha,
    workflowSha,
  );
  assert.equal(resolveAndroidVariant('preview', envWithoutCiGitSha()).expo.extra.gitSha, 'local');
});
it('assertPreviewAppGitSha rejects workflow tip when expected app SHA differs', () => {
  const appSha = 'daa0c97cfacd62d0aa819051a493508f6021ffb2';
  const workflowSha = 'c60448a40d3b7ce9df4ed0d18339805e8da34268';
  writeFileSync(PREVIEW_APP_GIT_SHA_FILE, `${appSha}\n`);
  assert.equal(
    assertPreviewAppGitSha({
      env: envWithoutCiGitSha({ ANYCHESS_PREVIEW_APP_GIT_SHA: appSha, GITHUB_SHA: workflowSha }),
    }).resolved,
    appSha,
  );
  writeFileSync(PREVIEW_APP_GIT_SHA_FILE, `${workflowSha}\n`);
  assert.throws(
    () => assertPreviewAppGitSha({
      env: envWithoutCiGitSha({ ANYCHESS_PREVIEW_APP_GIT_SHA: appSha, GITHUB_SHA: workflowSha }),
    }),
    /!= expected app commit/,
  );
});
it('EAS archive preflight requires non-gitignored SHA file and matching eas.json env', () => {
  const appSha = 'daa0c97cfacd62d0aa819051a493508f6021ffb2';
  writeFileSync(PREVIEW_APP_GIT_SHA_FILE, `${appSha}\n`);
  const easPath = new URL('../../../eas.json', import.meta.url);
  const original = readFileSync(easPath, 'utf8');
  try {
    const eas = JSON.parse(original);
    delete eas.build.preview.env.ANYCHESS_PREVIEW_APP_GIT_SHA;
    writeFileSync(easPath, `${JSON.stringify(eas, null, 2)}\n`);
    assert.throws(() => assertEasArchiveGitSha({ expected: appSha }), /ANYCHESS_PREVIEW_APP_GIT_SHA missing/);
    eas.build.preview.env.ANYCHESS_PREVIEW_APP_GIT_SHA = appSha;
    eas.build.preview.env.EAS_BUILD_GIT_COMMIT_HASH = appSha;
    writeFileSync(easPath, `${JSON.stringify(eas, null, 2)}\n`);
    const ok = assertEasArchiveGitSha({
      expected: appSha,
      env: envWithoutCiGitSha({ ANYCHESS_PREVIEW_APP_GIT_SHA: appSha }),
    });
    assert.equal(ok.content, appSha);
    assert.equal(ok.resolved, appSha);
    // Legacy gitignored path must not be the chosen carrier.
    const mobileRoot = dirname(fileURLToPath(easPath));
    const ignored = spawnSync('git', ['-C', mobileRoot, 'check-ignore', '-v', '--', 'lib/app/ci-git-sha.txt'], { encoding: 'utf8' });
    assert.equal(ignored.status, 0);
    const tracked = spawnSync('git', ['-C', mobileRoot, 'check-ignore', '-v', '--', 'ci/preview-app-git-sha.txt'], { encoding: 'utf8' });
    assert.notEqual(tracked.status, 0);
  } finally {
    writeFileSync(easPath, original);
  }
});
it('resolves Preview and Dev as the only Android identities', () => {
  const configs = ['development','preview'].map(v=>resolveAndroidVariant(v).expo);
  assert.equal(new Set(configs.map(c=>c.android.package)).size,2);
  assert.equal(new Set(configs.map(c=>c.scheme)).size,2);
  const c=configs[1]; assert.equal(c.name,'AnyChess Preview');assert.equal(c.version,'0.1.0');assert.equal(c.android.package,'com.anychess.next.preview');assert.equal(c.scheme,'anychessnextpreview');assert.equal(c.android.versionCode,3);
  assert.deepEqual(c.autolinking.exclude,DEV_CLIENT_MODULES);
  assert.ok(c.plugins.includes('./plugins/withPreviewSigning.js'));
  assert.ok(c.plugins.includes('./plugins/withSqlitePreviewGitSha.js'));
  assert.ok(c.plugins.includes('./modules/stockfish-uci/app.plugin.js'));
  assert.ok(c.plugins.includes('./plugins/withStandaloneAutolinking.js'));
  assert.ok(c.plugins.includes('./plugins/withStandaloneSchemes.js'));
  assert.ok(!c.plugins.includes('expo-dev-client'));assert.ok(!c.plugins.includes('./plugins/withReleaseSigning.js'));
  process.env.ANYCHESS_VARIANT='preview';process.env.EXPO_PUBLIC_APP_CLIENT='preview';assert.deepEqual(require('../../../app.config.js')(),resolveAndroidVariant('preview'));
});
it('adds a Preview EAS APK Release profile with dedicated local credentials and no automatic remote initialization', () => {
  const c=read('../../../eas.json').build.preview;
  assert.equal(c.developmentClient,false);assert.equal(c.distribution,'internal');assert.equal(c.environment,'preview');assert.equal(c.credentialsSource,'local');assert.equal(Object.hasOwn(c,'channel'),false);assert.equal(c.pnpm,'10.26.0');
  assert.equal(c.android.image,'ubuntu-26.04-jdk-17-ndk-r27b-sdk-57');assert.equal(c.android.buildType,'apk');assert.match(c.android.gradleCommand,/:app:assembleRelease/);assert.match(c.android.gradleCommand,/arm64-v8a/);assert.equal(c.env.EXPO_PUBLIC_APP_CLIENT,'preview');
  assert.equal(c.env.EXPO_PUBLIC_SUPABASE_URL,PUBLIC_PROJECT_URL);assert.equal(c.env.EXPO_PUBLIC_AUTH_CONFIRM_URL,CONFIRM_PAGE_URL);
  delete process.env.ANYCHESS_PREVIEW_EAS_PROJECT_ID;delete process.env.ANYCHESS_PREVIEW_EAS_OWNER;
  const linked = resolveAndroidVariant('preview').expo;
  assert.equal(linked.owner,'anychess');
  assert.equal(linked.slug,'anychess');
  assert.equal(linked.extra.eas.projectId,'f42b44f4-73ce-4752-82d9-38d12f094d55');
  assert.equal(c.env.ANYCHESS_PREVIEW_EAS_OWNER,linked.owner);
  assert.equal(c.env.ANYCHESS_PREVIEW_EAS_PROJECT_ID,linked.extra.eas.projectId);
  process.env.ANYCHESS_PREVIEW_EAS_PROJECT_ID='11111111-1111-4111-8111-111111111111';process.env.ANYCHESS_PREVIEW_EAS_OWNER='fixture-owner';
  const expo=resolveAndroidVariant('preview').expo;
  assert.equal(expo.extra.eas.projectId,process.env.ANYCHESS_PREVIEW_EAS_PROJECT_ID);assert.equal(expo.owner,'fixture-owner');
  process.env.ANYCHESS_PREVIEW_EAS_PROJECT_ID='invalid';assert.throws(()=>resolveAndroidVariant('preview'),/Invalid/);
});
it('accepts the Preview auth identity and rejects foreign or privileged credentials', () => {
  assert.deepEqual(validatePreviewPublicEnv(publicEnv()),{projectMatches:true,anonRole:true,sqliteOffline:false,authEnabled:true});
  for(const bad of [{EXPO_PUBLIC_SUPABASE_URL:'https://other.supabase.co'}, {EXPO_PUBLIC_APP_CLIENT:'app'}, {EXPO_PUBLIC_AUTH_CONFIRM_URL:'https://other.test/auth/confirm'}, {EXPO_PUBLIC_SUPABASE_ANON_KEY:jwt({role:'service_role'})}, {EXPO_PUBLIC_DEEPL_API_KEY:'sensitive-fixture'}]) {
    assert.throws(()=>validatePreviewPublicEnv({...publicEnv(),...bad}),error=>{assert.doesNotMatch(error.message,/sensitive-fixture|sb_secret_private|eyJ/);return true;});
  }
});
it('the EAS hook validates Preview association and ignores historical profiles without touching their signing', () => {
  const base={...publicEnv(),ANYCHESS_PREVIEW_EAS_OWNER:'fixture-owner',ANYCHESS_PREVIEW_EAS_PROJECT_ID:'11111111-1111-4111-8111-111111111111',EAS_BUILD_PROFILE:'preview'};
  assert.deepEqual(checkPreviewBuild({env:base,hook:true}),{skipped:false,associated:true});
  assert.deepEqual(checkPreviewBuild({env:{...publicEnv(),EAS_BUILD_PROFILE:'preview'},hook:true}),{skipped:false,associated:true});
  assert.throws(()=>checkPreviewBuild({env:{...base,ANYCHESS_PREVIEW_EAS_PROJECT_ID:'invalid'},hook:true}),/Invalid ANYCHESS_PREVIEW/);
  for(const v of ['development','stable','standalone']) assert.deepEqual(checkPreviewBuild({env:{EAS_BUILD_PROFILE:v},hook:true}),{skipped:true});
});
it('inserts an idempotent task-time release signing guard without loading private existing credentials', () => {
  const result=injectPreviewSigningGuard('android {}');assert.equal(injectPreviewSigningGuard(result),result);
  assert.match(result,/com\.anychess\.next\.preview/);assert.match(result,/getCertificate/);assert.match(result,/androiddebugkey/);assert.match(result,/validateSigningRelease/);
  assert.match(result,/enableV1Signing true/);assert.match(result,/enableV2Signing true/);assert.match(result,/enableV3Signing true/);
  for (const variant of ['stable','standalone']) {
    const certificate=read(`../../../signing/${variant}-release-cert.json`);
    assert.ok(result.includes(certificate.certSha256.replaceAll(':','')));
  }
  const historical=read('../../../signing/preview-release-cert.json');
  assert.ok(result.includes(historical.certSha256.replaceAll(':','')));
  const dedicated=read('../../../signing/next-preview-release-cert.json');
  assert.ok(result.includes(dedicated.certSha256.replaceAll(':','')));
  assert.doesNotMatch(result,/storePassword\s*=|\.signing\/release.env/);
  const {stripDevClientSchemes}=require('../../../plugins/standaloneSchemes.cjs');
  const manifest={application:[{activity:[{'intent-filter':[{data:[{$:{'android:scheme':'exp+mobile'}},{$:{'android:scheme':'anychessnextpreview'}}]}]}]}]};
  stripDevClientSchemes(manifest);assert.deepEqual(manifest.application[0].activity[0]['intent-filter'][0].data,[{$:{'android:scheme':'anychessnextpreview'}}]);
});

it('rejects OTA channels, inherited profiles, plugins and dependencies for Preview', () => {
  const profile = read('../../../eas.json').build.preview;
  const config = resolveAndroidVariant('preview').expo;
  const manifest = read('../../../package.json');
  assert.doesNotThrow(() => assertPreviewWithoutOta(profile, config, manifest));
  for (const bad of [
    () => assertPreviewWithoutOta({ ...profile, channel: 'preview' }, config, manifest),
    () => assertPreviewWithoutOta({ ...profile, extends: 'stable' }, config, manifest),
    () => assertPreviewWithoutOta(profile, { ...config, updates: { enabled: true } }, manifest),
    () => assertPreviewWithoutOta(profile, { ...config, updates: { enabled: false, url: 'https://u.expo.dev/fixture' } }, manifest),
    () => assertPreviewWithoutOta(profile, { ...config, runtimeVersion: '0.0.8' }, manifest),
    () => assertPreviewWithoutOta(profile, { ...config, extra: { ...config.extra, easUpdateChannel: 'preview' } }, manifest),
    () => assertPreviewWithoutOta(profile, { ...config, plugins: [...config.plugins, ['expo-updates', {}]] }, manifest),
    ...['dependencies', 'devDependencies', 'optionalDependencies'].map(section =>
      () => assertPreviewWithoutOta(profile, config, { ...manifest, [section]: { ...manifest[section], 'expo-updates': '~29.0.20' } })),
  ]) assert.throws(bad, /Preview/);
});
it('keeps the shared pnpm build approvals and the SDK 54 lockfile without installing OTA', () => {
  const workspace = readFileSync(fileURLToPath(new URL('../../../../../pnpm-workspace.yaml', import.meta.url).href), 'utf8');
  assert.match(workspace, /^allowBuilds:/m);
  assert.doesNotMatch(workspace, /^onlyBuiltDependencies:/m);
  for (const name of ['esbuild', 'stockfish', 'msw', 'unrs-resolver']) assert.match(workspace, new RegExp('^  ' + name + ': true$', 'm'));
  assert.match(workspace, /^  '@swc\/core': true$/m);
  const manifest = read('../../../package.json');
  assert.equal(manifest.devDependencies.expo, '~54.0.27');
  assert.equal(manifest.devDependencies['react-native'], '0.81.5');
  const lock = readFileSync(fileURLToPath(new URL('../../../../../pnpm-lock.yaml', import.meta.url).href), 'utf8');
  assert.match(lock, /^lockfileVersion: '9.0'$/m);
  assert.doesNotMatch(lock, /^  expo-updates@/m);
  // expo-updates-interface belongs to the existing Dev Client; it is not expo-updates.
  assert.match(lock, /^  expo-updates-interface@2\.0\.0:/m);
  assert.match(lock, /^  expo@54\.0\.35:/m);
});

it('does not attach the historical AsyncStorage capacity plugin to Preview or Dev', () => {
  for (const variant of ['development', 'preview']) {
    const expo = resolveAndroidVariant(variant).expo;
    assert.equal(expo.plugins.includes('./plugins/withAsyncStorageCapacity.js'), false);
    assert.equal(expo.extra.asyncStorageDisabled, true);
  }
});
