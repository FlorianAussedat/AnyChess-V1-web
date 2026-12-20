import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('SQLite preview transitive startup graph', () => {
  it('keeps startup on guest SQLite and remounts historical screens', () => {
    const entry = readFileSync(join(mobileRoot, 'sqlitePreview/entry.js'), 'utf8');
    const layout = readFileSync(join(mobileRoot, 'sqlitePreview/app/_layout.tsx'), 'utf8');
    const metro = readFileSync(join(mobileRoot, 'metro.config.js'), 'utf8');
    const classic = readFileSync(join(mobileRoot, 'sqlitePreview/app/classic.tsx'), 'utf8');
    const home = readFileSync(join(mobileRoot, 'sqlitePreview/app/index.tsx'), 'utf8');
    const parties = readFileSync(join(mobileRoot, 'sqlitePreview/app/parties/index.tsx'), 'utf8');
    const openings = readFileSync(join(mobileRoot, 'sqlitePreview/app/openings/index.tsx'), 'utf8');
    assert.match(entry, /expo-router\/entry/);
    assert.doesNotMatch(entry, /app\/_layout/);
    assert.match(layout, /bindGuestProductStorage/);
    assert.match(layout, /NavigationShell/);
    assert.match(layout, /useReleaseEphemeralOpeningSession/);
    const diagnostic = readFileSync(join(mobileRoot, 'sqlitePreview/app/diagnostic-stockage.tsx'), 'utf8');
    assert.match(diagnostic, /app\/diagnostic-stockage/);
    assert.doesNotMatch(layout, /runStorageMigrations/);
    assert.doesNotMatch(layout, /hydrateCloudSession/);
    const bind = readFileSync(join(mobileRoot, 'lib/sqlitePreview/bindGuestProductStorage.ts'), 'utf8');
    assert.match(bind, /hydrateCloudSession/);
    assert.match(bind, /sqlitepreview_supabase_refused/);
    const learn = readFileSync(join(mobileRoot, 'app/openings/learn.tsx'), 'utf8');
    assert.match(learn, /!access\.ready/);
    assert.match(metro, /guestAsyncStorage/);
    assert.match(metro, /@react-native-async-storage\/async-storage/);
    assert.match(classic, /app\/classic/);
    assert.match(home, /app\/index/);
    assert.match(parties, /app\/parties\/index/);
    assert.match(openings, /app\/openings\/index/);
    const shim = readFileSync(join(mobileRoot, 'lib/sqlitePreview/guestAsyncStorage.ts'), 'utf8');
    assert.match(shim, /guestKeyValueStorage/);
    assert.doesNotMatch(shim, /from ['"]@react-native-async-storage\/async-storage['"]/);
  });
});
