/**
 * Preview must not autolink the Metro development client.
 * Dev keeps those modules. The shared package.json stays free of a global exclude.
 */
const { DEV_CLIENT_MODULES } = require('./lib/app/androidIdentity.cjs');

const preview = String(process.env.ANYCHESS_VARIANT || '').trim() === 'preview';
const dependencies = {};
if (preview) {
  for (const name of DEV_CLIENT_MODULES) {
    dependencies[name] = { platforms: { android: null, ios: null } };
  }
}

module.exports = { dependencies };
