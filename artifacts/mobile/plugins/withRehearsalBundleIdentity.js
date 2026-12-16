const { withAppBuildGradle, createRunOncePlugin } = require('expo/config-plugins');

const MARKER = 'anychess-rehearsal-js-bundle-sha256';

const GRADLE_SNIPPET = [
  '',
  '// ' + MARKER,
  'afterEvaluate {',
  '    def anychessHashReleaseBundle = {',
  '        def candidates = [',
  '            file("$buildDir/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle"),',
  '            file("$buildDir/generated/assets/react/release/index.android.bundle"),',
  '        ]',
  '        def bundleFile = candidates.find { it.exists() }',
  '        if (bundleFile == null) {',
  '            throw new GradleException("Rehearsal JS bundle missing; cannot bake anychess-js-bundle-sha256.txt")',
  '        }',
  '        def digest = java.security.MessageDigest.getInstance("SHA-256")',
  '        bundleFile.withInputStream { stream ->',
  '            def buf = new byte[8192]',
  '            int n',
  '            while ((n = stream.read(buf)) > 0) {',
  '                digest.update(buf, 0, n)',
  '            }',
  '        }',
  '        def hex = digest.digest().collect { String.format("%02x", it) }.join()',
  '        def assetsDir = file("$projectDir/src/main/assets")',
  '        assetsDir.mkdirs()',
  '        new File(assetsDir, "anychess-js-bundle-sha256.txt").text = hex + "\\n"',
  '        logger.lifecycle("[anychess] rehearsal JS bundle sha256 " + hex)',
  '    }',
  '    tasks.matching { it.name == "createBundleReleaseJsAndAssets" }.configureEach { bundleTask ->',
  '        bundleTask.doLast { anychessHashReleaseBundle() }',
  '    }',
  '    tasks.matching { it.name == "mergeReleaseAssets" }.configureEach { mergeTask ->',
  '        mergeTask.dependsOn("createBundleReleaseJsAndAssets")',
  '        mergeTask.doFirst { anychessHashReleaseBundle() }',
  '    }',
  '}',
  '',
].join('\n');

/**
 * After the release Hermes bundle is produced, hash it into
 * android assets so the Pixel console can show the packed JS identity.
 * mergeReleaseAssets must run after that write.
 */
function withRehearsalBundleIdentity(config) {
  if (process.env.ANYCHESS_VARIANT !== 'rehearsal') return config;
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.contents.includes(MARKER)) return cfg;
    cfg.modResults.contents += GRADLE_SNIPPET;
    return cfg;
  });
}

module.exports = createRunOncePlugin(
  withRehearsalBundleIdentity,
  'anychess-product-rehearsal-bundle-identity',
  '1.0.0',
);
