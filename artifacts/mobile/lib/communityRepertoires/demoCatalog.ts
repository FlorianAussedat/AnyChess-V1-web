import { MemoryCommunityRemote } from './MemoryCommunityRemote.ts';
import type { CommunityPublication } from './types.ts';

function demoPub(partial: Partial<CommunityPublication> & Pick<
  CommunityPublication,
  'id' | 'title' | 'publicAuthorName' | 'side' | 'description' | 'lineCount' | 'downloadCount'
>): CommunityPublication {
  const now = '2026-12-01T12:00:00.000Z';
  const rootId = `folder_${partial.id}`;
  return {
    authorId: 'demo-author',
    createdAtIso: now,
    updatedAtIso: now,
    publishedAtIso: now,
    withdrawnAtIso: null,
    language: 'fr',
    version: 1,
    fileCount: 1,
    sheetCount: partial.hasFolderSheets ? 1 : 0,
    hasPgnComments: partial.hasPgnComments ?? true,
    hasFolderSheets: partial.hasFolderSheets ?? true,
    contentSha256: `sha-${partial.id}`,
    byteSize: 1200,
    rightsAttestedAtIso: now,
    content: {
      version: 1,
      rootFolderId: rootId,
      folders: [
        {
          id: rootId,
          name: partial.title,
          parentId: null,
          side: partial.side,
        },
      ],
      files: [
        {
          id: `pgn_${partial.id}`,
          folderId: rootId,
          filename: `${partial.id}.pgn`,
          displayName: partial.title,
          pgnText:
            partial.side === 'white'
              ? '[Event "Demo"]\n\n1. d4 d5 2. Nf3 Nf6 3. Bf4 {Commentaire} *'
              : '[Event "Demo"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 {Commentaire} *',
        },
      ],
      sheets: partial.hasFolderSheets === false
        ? []
        : [
            {
              folderId: rootId,
              sheet: {
                folderId: rootId,
                sections: [
                  { id: 'sec1', kind: 'custom', title: 'Idées', blockIds: ['b1'] },
                ],
                blocks: {
                  b1: {
                    id: 'b1',
                    text: 'Fiche pédagogique démo pour consultation publique.',
                    fingerprint: 'demo',
                    source: 'manual',
                    createdAt: now,
                    updatedAt: now,
                  },
                },
                createdAt: now,
                updatedAt: now,
              },
            },
          ],
    },
    ...partial,
  } as CommunityPublication;
}

/** Seed three illustrative publications matching the Lot 11 mockup. */
export function seedDemoCommunityCatalog(
  remote: MemoryCommunityRemote,
): void {
  remote.seed(
    demoPub({
      id: 'demo-najdorf',
      title: 'Sicilienne Najdorf',
      publicAuthorName: 'Alex',
      side: 'black',
      description: 'Répertoire complet avec les principales réponses des Blancs.',
      lineCount: 126,
      downloadCount: 348,
      hasPgnComments: true,
      hasFolderSheets: true,
    }),
  );
  remote.seed(
    demoPub({
      id: 'demo-london',
      title: 'Le système de Londres',
      publicAuthorName: 'Thomas',
      side: 'white',
      description: 'Plan solide et facile à jouer contre toutes les défenses.',
      lineCount: 48,
      downloadCount: 215,
      hasPgnComments: true,
      hasFolderSheets: true,
    }),
  );
  remote.seed(
    demoPub({
      id: 'demo-caro',
      title: 'Défense Caro-Kann',
      publicAuthorName: 'Julien',
      side: 'black',
      description: 'Structure solide avec les variantes principales commentées.',
      lineCount: 82,
      downloadCount: 156,
      hasPgnComments: true,
      hasFolderSheets: true,
    }),
  );
}
