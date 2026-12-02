/**
 * PR09 — 0.0.7 client rewriting repertoire.v2 without sortIndex must not wipe
 * manual ranking from a 0.0.8 peer (additive field preservation).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeDocumentPayload } from '../mergeDocuments.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';

function repertoire(input: {
  updatedAt: string;
  folderSort?: number;
  fileSort?: number;
}) {
  return JSON.stringify({
    version: 2,
    folders: [
      {
        id: 'fold_w',
        name: 'Blancs',
        parentId: null,
        side: 'white',
        updatedAt: input.updatedAt,
        ...(typeof input.folderSort === 'number' ? { sortIndex: input.folderSort } : {}),
      },
    ],
    files: [
      {
        id: 'pgn_1',
        folderId: 'fold_w',
        filename: 'a.pgn',
        pgnText: '1. e4 e5 *',
        importedAt: '2024-01-01T00:00:00.000Z',
        updatedAt: input.updatedAt,
        summary: { parseSucceeded: true, positionCount: 1 },
        enabled: true,
        ...(typeof input.fileSort === 'number' ? { sortIndex: input.fileSort } : {}),
      },
    ],
    syncDeletedIds: [],
  });
}

describe('PR09 sortIndex 0.0.7/0.0.8 compatibility', () => {
  it('keeps sortIndex when a newer 0.0.7-shaped document omits it', () => {
    const local08 = repertoire({
      updatedAt: '2024-06-01T10:00:00.000Z',
      folderSort: 3,
      fileSort: 7,
    });
    const remote07 = repertoire({
      updatedAt: '2024-06-01T11:00:00.000Z',
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.repertoires.key, local08, remote07)!,
    );
    assert.equal(merged.folders[0].sortIndex, 3);
    assert.equal(merged.files[0].sortIndex, 7);
    assert.equal(merged.files[0].pgnText, '1. e4 e5 *');
  });

  it('prefers newer explicit sortIndex when both sides have it', () => {
    const older = repertoire({
      updatedAt: '2024-06-01T10:00:00.000Z',
      folderSort: 1,
      fileSort: 1,
    });
    const newer = repertoire({
      updatedAt: '2024-06-01T12:00:00.000Z',
      folderSort: 9,
      fileSort: 9,
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.repertoires.key, older, newer)!,
    );
    assert.equal(merged.folders[0].sortIndex, 9);
    assert.equal(merged.files[0].sortIndex, 9);
  });
});
