/**
 * Overlay content comparator.
 * Empty identifier lists are not evidence that installed content was preserved.
 */
export function compareOverlayContent(input) {
  const beforeIds = Array.isArray(input.contentIdsBefore) ? input.contentIdsBefore : null;
  const afterIds = Array.isArray(input.contentIdsAfter) ? input.contentIdsAfter : null;
  const versionBefore = String(input.versionBefore ?? '').trim();
  const versionAfter = String(input.versionAfter ?? '').trim();
  const reasons = [];
  if (!/^\d+$/.test(versionBefore) || !/^\d+$/.test(versionAfter)) {
    reasons.push('version_unreadable');
  } else if (Number(versionAfter) <= Number(versionBefore)) {
    reasons.push('version_not_increased');
  }
  const validId = (id) => typeof id === 'string' && id.trim().length > 0;
  if (!beforeIds || !afterIds) reasons.push('content_ids_missing');
  else if (beforeIds.length === 0 || afterIds.length === 0) reasons.push('content_ids_empty');
  else if (!beforeIds.every(validId) || !afterIds.every(validId)) reasons.push('content_ids_invalid');
  else {
    const before = [...beforeIds].sort();
    const after = [...afterIds].sort();
    if (before.length !== after.length || before.some((id, index) => id !== after[index])) {
      reasons.push('content_ids_differ');
    }
  }
  const contentMatch = reasons.length === 0;
  return {
    ok: contentMatch,
    contentMatch,
    reasons,
    versionBefore,
    versionAfter,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = compareOverlayContent({
    versionBefore: process.env.VERSION_BEFORE,
    versionAfter: process.env.VERSION_AFTER,
    contentIdsBefore: JSON.parse(process.env.CONTENT_IDS_BEFORE ?? 'null'),
    contentIdsAfter: JSON.parse(process.env.CONTENT_IDS_AFTER ?? 'null'),
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(result.ok ? 0 : 1);
}
