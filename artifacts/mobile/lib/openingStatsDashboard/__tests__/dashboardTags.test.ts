import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesDashboardTags, toggleDashboardTag } from '../filters.ts';
for (const count of [0, 8, 20, 100]) {
  test(`dashboard tag selection: ${count}`, () => {
    const tags = Array.from({length: count}, (_, i) => `tag-${i}`);
    let selected: string[] = [];
    assert.equal(matchesDashboardTags(tags, selected), true);
    if (!count) return;
    selected = toggleDashboardTag(selected, tags[count - 1]!);
    selected = toggleDashboardTag(selected, tags[0]!);
    assert.equal(matchesDashboardTags(tags, selected), true);
    assert.equal(matchesDashboardTags([], selected), false);
    assert.deepEqual(toggleDashboardTag(toggleDashboardTag(selected, tags[0]!), tags[0]!), selected);
  });
}
