import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  AVATAR_MASCOT_DISPLAY_SCALE,
  isMascotId,
  isSelectableAvatarMascotId,
  listMascotIds,
  listSelectableAvatarMascotIds,
  SELECTABLE_AVATAR_MASCOTS,
} from '../mascotCatalog.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../..');

describe('mascot catalog', () => {
  it('lists every bundled mascot file and no invented id', () => {
    const source = readFileSync(join(root, 'components/profile/mascotImages.ts'), 'utf8');
    const required = [...source.matchAll(/require\('(@\/assets\/brand\/mascots\/[^']+)'\)/g)].map((match) =>
      match[1].replace('@/assets/brand/mascots/', ''),
    );
    const onDisk = [
      ...readdirSync(join(root, 'assets/brand/mascots'))
        .filter((name) => name.endsWith('.png'))
        .map((name) => name),
      ...readdirSync(join(root, 'assets/brand/mascots/difficulty'))
        .filter((name) => name.endsWith('.png'))
        .map((name) => `difficulty/${name}`),
    ];
    assert.deepEqual(required.sort(), onDisk.sort());
    assert.equal(required.length, listMascotIds().length);
    for (const id of listMascotIds()) {
      assert.match(source, new RegExp(`'${id}'`));
    }
    for (const file of required) {
      assert.equal(existsSync(join(root, 'assets/brand/mascots', file)), true);
    }
  });

  it('offers only the seven mode mascots in the avatar picker', () => {
    const selectable = listSelectableAvatarMascotIds();
    assert.equal(selectable.length, 7);
    assert.equal(SELECTABLE_AVATAR_MASCOTS.length, 7);
    for (const id of selectable) {
      assert.equal(id.startsWith('difficulty-'), false);
      assert.equal(isSelectableAvatarMascotId(id), true);
      assert.equal(typeof AVATAR_MASCOT_DISPLAY_SCALE[id], 'number');
      assert.ok(AVATAR_MASCOT_DISPLAY_SCALE[id] > 0);
    }
    assert.equal(isSelectableAvatarMascotId('difficulty-debutant'), false);
    assert.equal(isMascotId('difficulty-debutant'), true);
    assert.equal(isMascotId('difficulty-gm'), true);
  });
});
