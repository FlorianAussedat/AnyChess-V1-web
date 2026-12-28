/** Deterministic games shared by the sync volume benchmarks. */
import { Chess } from 'chess.js';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import type { ImportedChessGame } from '../../gameLibrary/types.ts';

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

function template(i: number): ImportedChessGame {
  const chess = new Chess();
  const plies = 50 + Math.floor(rand() * 60);
  for (let p = 0; p < plies && !chess.isGameOver(); p++) {
    const moves = chess.moves();
    chess.move(moves[Math.floor(rand() * moves.length)]);
  }
  chess.setHeader('Event', `Tournoi ${i}`);
  chess.setHeader('White', `Blanc ${i}`);
  chess.setHeader('Black', `Noir ${i}`);
  chess.setHeader('Date', '2026.12.01');
  let pgn = chess.pgn();
  if (i % 4 === 0) pgn = pgn.replace(/^1\. (\S+)/m, '1. $1 { Ouverture }');
  return importPgnGames(pgn, { fileName: 'mesure.pgn', importedAt: 1_800_000_000_000 + i }).imported[0]!;
}

const templates = Array.from({ length: 40 }, (_, i) => template(i));

export function game(i: number, folderId: string): ImportedChessGame {
  const t = templates[i % templates.length]!;
  const white = `Joueur ${i}`;
  const headers = { ...t.headers, white };
  return {
    ...t,
    id: `game_bench_${i}`,
    headers,
    fingerprint: [white, headers.black ?? '', headers.result ?? '', headers.date ?? '', headers.event ?? '', t.initialFen, t.moves.map((m) => m.san).join(' ')].join('|'),
    folderId,
    displayName: `Partie ${i}`,
    source: { ...t.source, importedAt: 1_800_000_000_000 + i, rawPgn: t.source.rawPgn!.replace(/\[White "[^"]*"\]/, `[White "${white}"]`) },
  };
}
