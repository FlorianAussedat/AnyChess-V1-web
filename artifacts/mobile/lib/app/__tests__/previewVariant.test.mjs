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
const publicEnv = () => ({ANYCHESS_VARIANT:'preview',EXPO_PUBLIC_APP_CLIENT:'preview',EXPO_PUBLIC_AUTH_CONFIRM_URL:CONFIRM_PAGE_URL,EXPO_PUBLIC_SUPABASE_URL:PUBLIC_PROJECT_URL,EXPO_PUBLIC_SUPABASE_ANON_KEY:jwt()});
/** Snapshot / local configs must not inherit GitHub Actions or EAS provenance env. */
function envWithoutCiGitSha(extra = {}) {
  const env = { ...process.env };
  delete env.EAS_BUILD_GIT_COMMIT_HASH;
  delete env.ANYCHESS_PREVIEW_APP_GIT_SHA;
  delete env.GITHUB_SHA;
  return { ...env, ...extra };
}

it('preserves historical identities and EAS profiles with only the explicit Dev capacity plugin added', () => {
  const snapshots = read('./fixtures/legacyAndroidConfigs.json');
  process.env.ANYCHESS_PREVIEW_EAS_PROJECT_ID = '11111111-1111-4111-8111-111111111111';
  process.env.ANYCHESS_PREVIEW_EAS_OWNER = 'fixture-owner';
  // Reproduce GHA leakage: workflow tip SHA must not break local snapshot equality.
  process.env.GITHUB_SHA = 'c60448a40d3b7ce9df4ed0d18339805e8da34268';
  process.env.EAS_BUILD_GIT_COMMIT_HASH = 'daa0c97cfacd62d0aa819051a493508f6021ffb2';
  const localEnv = envWithoutCiGitSha();
  for (const v of ['development','stable','standalone']) {
    const config = JSON.parse(JSON.stringify(resolveAndroidVariant(v, localEnv)));
    if (v === 'development') {
      assert.ok(config.expo.plugins.includes('./plugins/withAsyncStorageCapacity.js'));
      config.expo.plugins = config.expo.plugins.filter(p => p !== './plugins/withAsyncStorageCapacity.js');
    }
    assert.equal(config.expo.extra.gitSha, 'local');
    assert.deepEqual(config,snapshots[v]);
  }
  const eas = read('../../../eas.json');
  const old = read('./fixtures/legacyEasProfiles.json');
  for (const v of Object.keys(old.build)) assert.deepEqual(eas.build[v],old.build[v]);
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
it('resolves four distinct Android identities and an autonomous Preview without old signing plugin', () => {
  const configs = ['development','stable','standalone','preview'].map(v=>resolveAndroidVariant(v).expo);
  assert.equal(new Set(configs.map(c=>c.android.package)).size,4);
  assert.equal(new Set(configs.map(c=>c.scheme)).size,4);
  const c=configs[3]; assert.equal(c.name,'AnyChess Preview');assert.equal(c.version,'0.0.9');assert.equal(c.android.package,'com.anychess.preview');assert.equal(c.scheme,'anychesspreview');assert.equal(c.android.versionCode,31);
  assert.deepEqual(c.autolinking.exclude,DEV_CLIENT_MODULES);
  assert.ok(c.plugins.includes('./plugins/withPreviewSigning.js'));
  assert.ok(c.plugins.includes('./plugins/withPreviewGitSha.js'));
  assert.ok(c.plugins.includes('./modules/stockfish-uci/app.plugin.js'));
  assert.ok(c.plugins.includes('./plugins/withStandaloneAutolinking.js'));
  assert.ok(c.plugins.includes('./plugins/withStandaloneSchemes.js'));
  assert.ok(!c.plugins.includes('expo-dev-client'));assert.ok(!c.plugins.includes('./plugins/withReleaseSigning.js'));
  process.env.ANYCHESS_VARIANT='preview';assert.deepEqual(require('../../../app.config.js')(),resolveAndroidVariant('preview'));
});
it('adds a Preview EAS APK Release profile with remote credentials and no automatic remote initialization', () => {
  const c=read('../../../eas.json').build.preview;
  assert.equal(c.developmentClient,false);assert.equal(c.distribution,'internal');assert.equal(c.environment,'preview');assert.equal(c.credentialsSource,'remote');assert.equal(Object.hasOwn(c,'channel'),false);assert.equal(c.pnpm,'10.26.0');
  assert.equal(c.android.image,'ubuntu-26.04-jdk-17-ndk-r27b-sdk-57');assert.equal(c.android.buildType,'apk');assert.match(c.android.gradleCommand,/:app:assembleRelease/);assert.match(c.android.gradleCommand,/arm64-v8a/);assert.equal(c.env.EXPO_PUBLIC_APP_CLIENT,'preview');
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
it('accepts only the shared public project and rejects secret/foreign/expired keys without printing values', () => {
  assert.deepEqual(validatePreviewPublicEnv(publicEnv()),{projectMatches:true,anonRole:true});
  for(const bad of [{EXPO_PUBLIC_SUPABASE_URL:'https://other.supabase.co'}, {EXPO_PUBLIC_APP_CLIENT:'app'}, {EXPO_PUBLIC_AUTH_CONFIRM_URL:'https://other.test/auth/confirm'}, {EXPO_PUBLIC_SUPABASE_ANON_KEY:jwt({role:'service_role'})}, {EXPO_PUBLIC_SUPABASE_ANON_KEY:jwt({ref:'other'})}, {EXPO_PUBLIC_SUPABASE_ANON_KEY:jwt({exp:1})}, {EXPO_PUBLIC_SUPABASE_ANON_KEY:'sb_secret_private'}, {EXPO_PUBLIC_DEEPL_API_KEY:'sensitive-fixture'}, {EXPO_PUBLIC_OTHER:jwt({role:'service_role'})}]) {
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
  assert.match(result,/com\.anychess\.preview/);assert.match(result,/getCertificate/);assert.match(result,/androiddebugkey/);assert.match(result,/validateSigningRelease/);
  assert.match(result,/enableV1Signing true/);assert.match(result,/enableV2Signing true/);assert.match(result,/enableV3Signing true/);assert.match(result,/v1\+v2\+v3/);
  for (const variant of ['stable','standalone']) {
    const certificate=read(`../../../signing/${variant}-release-cert.json`);
    assert.ok(result.includes(certificate.certSha256.replaceAll(':','')));
  }
  assert.doesNotMatch(result,/storePassword\s*=|\.signing\/release.env/);
  const {stripDevClientSchemes}=require('../../../plugins/standaloneSchemes.cjs');
  const manifest={application:[{activity:[{'intent-filter':[{data:[{$:{'android:scheme':'exp+mobile'}},{$:{'android:scheme':'anychesspreview'}}]}]}]}]};
  stripDevClientSchemes(manifest);assert.deepEqual(manifest.application[0].activity[0]['intent-filter'][0].data,[{$:{'android:scheme':'anychesspreview'}}]);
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

it('applies the 32 MiB native capacity mod idempotently to Dev and Preview only', async () => {
  const plugin = require('../../../plugins/withAsyncStorageCapacity.js');
  for (const variant of ['development', 'preview']) {
    const config = plugin(resolveAndroidVariant(variant).expo);
    const apply = config.mods.android.gradleProperties;
    const old = [{type:'comment',value:'keep'}, {type:'property',key:'AsyncStorage_db_size_in_MB',value:'6'}, {type:'property',key:'other',value:'unchanged'}, {type:'property',key:'AsyncStorage_db_size_in_MB',value:'8'}];
    const first = await apply({...config,modRequest:{},modResults:old});
    const second = await apply({...config,modRequest:{},modResults:first.modResults});
    assert.deepEqual(second.modResults, first.modResults);
    assert.deepEqual(first.modResults.filter(p=>p.key==='AsyncStorage_db_size_in_MB'),[{type:'property',key:'AsyncStorage_db_size_in_MB',value:'32'}]);
    assert.ok(first.modResults.some(p=>p.key==='other' && p.value==='unchanged'));
  }
  for (const variant of ['stable','standalone']) {
    const expo=resolveAndroidVariant(variant).expo;
    assert.ok(!expo.plugins.includes('./plugins/withAsyncStorageCapacity.js'));
    assert.equal(plugin(expo).mods?.android?.gradleProperties,undefined);
  }
});
