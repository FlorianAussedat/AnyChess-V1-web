import { DEFAULT_FEN } from '../repertoire/repertoireTree.ts';
import { parsePgn, type PgnMoveNode } from '../repertoire/pgnParser.ts';
import type {
  RepertoireFolder,
  StoredPgnFile,
} from '../repertoire/storage/types.ts';

function commentParts(raw = '') {
  const annotations = raw.match(/\[%[^\]]+\]/g) ?? [];
  return [raw.replace(/\[%[^\]]+\]/g, '').trim(), annotations] as const;
}

export function describeComparablePgn(text: string) {
  const games = parsePgn(text);
  const positions: string[] = [];
  const mainLines: string[][] = [];
  const variations: string[] = [];
  const comments: string[] = [];
  const annotations: string[] = [];
  const visit = (root: PgnMoveNode | null, prefix: string) => {
    let ply = 0;
    for (let node = root; node; node = node.next) {
      const anchor = `${prefix}/${ply++}:${node.san}`;
      for (const [slot, raw] of [
        ['before', node.commentBefore],
        ['after', node.comment],
      ] as const) {
        const [prose, marks] = commentParts(raw);
        if (prose) comments.push(JSON.stringify([anchor, slot, prose]));
        if (marks.length)
          annotations.push(JSON.stringify([anchor, slot, marks]));
      }
      if (node.nags.length)
        annotations.push(JSON.stringify([anchor, node.nags]));
      node.variations.forEach((variation, index) => {
        const moves: string[] = [];
        for (let move: PgnMoveNode | null = variation; move; move = move.next)
          moves.push(move.san);
        variations.push(JSON.stringify([anchor, moves]));
        visit(variation, `${anchor}(${index})`);
      });
    }
  };
  games.forEach((game, index) => {
    positions.push(game.headers.FEN?.trim() || DEFAULT_FEN);
    const line: string[] = [];
    for (let move = game.root; move; move = move.next) line.push(move.san);
    mainLines.push(line);
    visit(game.root, String(index));
  });
  return { positions, mainLines, variations, comments, annotations };
}

export function groupRepertoireDuplicates(
  files: readonly StoredPgnFile[],
  folders: readonly RepertoireFolder[],
) {
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const groups = new Map<
    string,
    { file: StoredPgnFile; side: string | undefined; exact: string }[]
  >();
  for (const file of files) {
    try {
      if (file.summary?.parseSucceeded === false) continue;
      const { positions, mainLines } = describeComparablePgn(file.pgnText);
      if (!mainLines.some((line) => line.length > 0)) continue;
      const side = folderById.get(file.folderId)?.side;
      const key = JSON.stringify([positions, mainLines]);
      const group = groups.get(key) ?? [];
      group.push({
        file,
        side,
        exact: file.pgnText.replace(/\r\n/g, '\n').trim(),
      });
      groups.set(key, group);
    } catch {
      // Parse failures remain visible in the separate health diagnostics.
    }
  }
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      id: group[0]!.file.id,
      kind: group.every(
        (entry) =>
          entry.exact === group[0]!.exact && entry.side === group[0]!.side,
      )
        ? ('exact' as const)
        : ('similar' as const),
      files: group.map(({ file }) => file),
    }));
}
