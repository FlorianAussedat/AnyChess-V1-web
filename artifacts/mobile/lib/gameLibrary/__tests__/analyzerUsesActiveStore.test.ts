/**
 * Rehearsal publishes a SQLite-backed store via setActiveGameLibraryStore.
 * Analyzer / repertoire-analysis must not call the historical singleton.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('analyzer / repertoire screens use getActiveGameLibraryStore', () => {
  it('analyzer.tsx loads games from the active store', () => {
    const src = read('app/parties/analyzer.tsx');
    assert.match(src, /getActiveGameLibraryStore\s*\(/);
    assert.doesNotMatch(src, /\bgameLibraryStore\.(getGame|capturePresentation)\b/);
  });

  it('repertoire-analysis.tsx loads games from the active store', () => {
    const src = read('app/parties/repertoire-analysis.tsx');
    assert.match(src, /getActiveGameLibraryStore\s*\(/);
    assert.doesNotMatch(src, /\bgameLibraryStore\.(getGame|capturePresentation)\b/);
  });
});
