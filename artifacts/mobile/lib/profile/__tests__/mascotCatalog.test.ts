import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MASCOT_AVATAR_BOUNDS,
  mascotAvatarLayout,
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
    }
    for (const id of listMascotIds()) {
      assert.ok(MASCOT_AVATAR_BOUNDS[id].contentWidth > 0);
      for (const size of [72, 88]) {
        const layout = mascotAvatarLayout(id, size);
        assert.ok(layout);
        const canvas = MASCOT_AVATAR_BOUNDS[id];
        const scale = layout!.width / canvas.width;
        const contentLeft = layout!.left + canvas.x * scale;
        const contentTop = layout!.top + canvas.y * scale;
        const contentRight = contentLeft + canvas.contentWidth * scale;
        const contentBottom = contentTop + canvas.contentHeight * scale;
        assert.ok(contentLeft >= -0.01 && contentTop >= -0.01);
        assert.ok(contentRight <= size + 0.01 && contentBottom <= size + 0.01);
        assert.ok(Math.abs((contentLeft + contentRight) / 2 - size / 2) < 0.05);
        assert.ok(Math.abs((contentTop + contentBottom) / 2 - size / 2) < 0.05);
        assert.ok(Math.max(canvas.contentWidth, canvas.contentHeight) * scale <= size * 0.9 + 0.05);
      }
    }
    assert.equal(isSelectableAvatarMascotId('difficulty-debutant'), false);
    assert.equal(isMascotId('difficulty-debutant'), true);
    assert.equal(isMascotId('difficulty-gm'), true);
  });
});
