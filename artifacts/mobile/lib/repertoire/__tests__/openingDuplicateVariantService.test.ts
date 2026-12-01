/**
 * Service-level duplicate + variant independence (PR03).
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { AsyncStorageRepertoireStorage } from '../storage/AsyncStorageRepertoireStorage.ts';
import { RepertoireService } from '../RepertoireService.ts';

const PGN = `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 {note} Bc5 *\n`;

describe('RepertoireService duplicateOpening / createVariantFromPly', () => {
  let service: RepertoireService;
  let fileId: string;

  beforeEach(async () => {
    const kv = new MemoryKeyValueStorage();
    service = new RepertoireService(new AsyncStorageRepertoireStorage(kv));
    await service.ensureLoaded();
    const white = await service.createFolder('Blancs', 'white');
    const file = await service.importPgn(white.id, 'italian.pgn', PGN, 'Italienne');
    fileId = file.id;
  });

  it('duplicateOpening creates a new independent id without copying favorite', async () => {
    const original = service.getFile(fileId)!;
    original.priority = true;
    const dup = await service.duplicateOpening(fileId, {
      displayName: 'Italienne (copie)',
      copyTags: false,
    });
    assert.notEqual(dup.id, fileId);
    assert.equal(dup.priority, false);
    assert.equal(dup.displayName, 'Italienne (copie)');
    assert.match(dup.pgnText, /Bc4/);
    assert.match(dup.pgnText, /note/);
    // Mutating the duplicate must not change the original
    await service.replacePgn(dup.id, `[Event "?"]\n\n1. d4 *\n`);
    assert.match(service.getFile(fileId)!.pgnText, /e4 e5/);
    assert.match(service.getFile(dup.id)!.pgnText, /d4/);
  });

  it('createVariantFromPly keeps prefix annotations and leaves original intact', async () => {
    const variant = await service.createVariantFromPly(fileId, 2, {
      displayName: 'Après 1…e5',
    });
    assert.notEqual(variant.id, fileId);
    assert.equal(variant.priority, false);
    assert.match(variant.pgnText, /e4/);
    assert.doesNotMatch(variant.pgnText, /Bc4/);
    const original = service.getFile(fileId)!;
    assert.match(original.pgnText, /Bc4/);
    assert.match(original.pgnText, /note/);
  });

  it('createVariantFromPly allows start and end positions', async () => {
    const start = await service.createVariantFromPly(fileId, 0, { displayName: 'Départ' });
    assert.doesNotMatch(start.pgnText, /e4/);
    const end = await service.createVariantFromPly(fileId, 99, { displayName: 'Fin' });
    assert.match(end.pgnText, /Bc5/);
  });
});
