import React from 'react';
import { createRoot } from 'react-dom/client';
import { Chess } from 'chess.js';
import { collectDashboardLines } from '../../lib/openingStatsDashboard/scope';
import type { RepertoireFolder, StoredPgnFile } from '../../lib/repertoire/storage/types';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../../lib/openingStats/types';
import Stats from '../../app/openings/stats';
import Line from '../../app/openings/stats-line';
import Attempt from '../../app/openings/stats-attempt';

const params = new URLSearchParams(location.search);
const regular = params.get('profile') === 'regular';
const now = new Date();
const date = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 10);
const importedAt = date(65).toISOString();
const folders: RepertoireFolder[] = [
  { id: 'dragon', name: 'Dragon accéléré', side: 'black', createdAt: importedAt, updatedAt: importedAt },
  { id: 'italian', name: 'Italienne', side: 'white', createdAt: importedAt, updatedAt: importedAt },
];
const games = [
  '1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 g6 5. Nc3 Bg7 6. Be3 Nf6 7. Bc4 O-O 8. Bb3 d6',
  '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 5. O-O O-O 6. Nc3 d6 7. Bg5 h6 8. Bh4 Be6',
];
const files: StoredPgnFile[] = folders.flatMap((folder, group) =>
  Array.from({ length: group === 0 ? 71 : 37 }, (_, i) => ({
    id: `${folder.id}-${i}`, folderId: folder.id, filename: `${folder.name}.pgn`,
    displayName: `${folder.name} · ${i + 1}`, importedAt,
    pgnText: `${games[group]} *`,
    summary: { gameCount: 1, positionCount: 16, branchCount: 1, parseSucceeded: true, errors: [], warnings: [] },
  })),
);
const lines = collectDashboardLines({ folders, files, scope: { kind: 'all' }, side: 'all' });
const dragon = lines.filter((line) => line.folderId === 'dragon');
const italian = lines.filter((line) => line.folderId === 'italian');
const trained = [...dragon.slice(0, 6), ...italian.slice(0, 3)];
const sessions: OpeningTrainingSession[] = [];
const events: OpeningMoveAttemptEvent[] = [];

function addSession(index: number, line: typeof lines[number], days: number, count: number,
  misses: number, status: OpeningTrainingSession['status'], mode: OpeningTrainingSession['exerciseMode'],
  help: 'none' | 'hint' | 'reveal' = 'none') {
  const id = `session-${index}`;
  const started = date(days).getTime() + index * 60_000;
  const startIso = new Date(started).toISOString();
  const board = new Chess();
  const positions = line.pathSans.map((san) => {
    const fen = board.fen();
    const alternative = board.moves().find((move) => move !== san);
    board.move(san);
    return { san, fen, alternative };
  });
  const attemptEvents = Array.from({ length: count }, (_, n): OpeningMoveAttemptEvent => {
    const plyIndex = n * 2 + (line.side === 'black' ? 1 : 0);
    const position = positions[plyIndex];
    const wrong = n < misses;
    const assisted = !wrong && n === misses && help === 'hint';
    const revealed = !wrong && n === misses && help === 'reveal';
    const atMs = started + n * 1000;
    return {
      id: `${id}-${n}`, sessionId: id, exerciseMode: mode, trainingSide: line.side!,
      line: { fileId: line.fileId, pathId: line.pathId, contentRevision: line.contentRevision,
        chessFingerprint: null, side: line.side! },
      plyIndex, fenBefore: position.fen, expectedSan: position.san,
      proposedSan: wrong ? position.alternative ?? null : position.san, attemptsOnPly: wrong ? 2 : 1,
      wrongCountOnPly: wrong ? 1 : 0, firstTrySuccess: !wrong && !assisted && !revealed,
      autonomousSuccess: !assisted && !revealed, assisted, hintUsed: assisted, revealed,
      outcome: wrong ? 'correct-after-error' : revealed ? 'revealed' : assisted ? 'correct-assisted' : 'correct-first-try',
      responseTimeMs: 600, atMs, atIso: new Date(atMs).toISOString(),
    };
  });
  const recorded = attemptEvents.flatMap((event) => event.outcome === 'correct-after-error'
    ? [
        { ...event, id: event.id + '-miss', outcome: 'wrong-legal' as const, autonomousSuccess: false },
        { ...event, proposedSan: event.expectedSan, atMs: event.atMs + 1,
          atIso: new Date(event.atMs + 1).toISOString() },
      ]
    : [event]);
  events.push(...recorded);
  sessions.push({
    id, exerciseMode: mode, trainingSide: line.side!, status,
    startedAtIso: startIso, endedAtIso: new Date(started + 40_000).toISOString(), activeDurationMs: 40_000,
    lineIds: [line.pathId], fileIds: [line.fileId], expectedUserMoves: count,
    presentedUserMoves: count, resolvedUserMoves: count, firstTryCorrect: count - misses - Number(help !== 'none'),
    autonomousCorrect: count - Number(help !== 'none'), assistedCorrect: Number(help === 'hint'),
    wrongLegal: misses, technicalErrors: 0, hintsUsed: Number(help === 'hint'), revealedCount: Number(help === 'reveal'),
    eventIds: recorded.map((event) => event.id),
  });
}

if (params.get('profile') === 'single') {
  addSession(0, trained[0], 1, 8, 1, 'completed', 'play');
} else if (regular) {
  for (let i = 0; i < 44; i += 1) {
    const recurring = i % 7 === 0;
    addSession(i, recurring ? dragon[0] : trained[(i % 8) + 1], 46 - i, 8,
      recurring ? 2 : i % 4 === 0 ? 1 : 0, i % 11 === 2 ? 'interrupted' : 'completed',
      i % 3 === 0 ? 'recite-line' : 'play', i % 9 === 3 ? 'reveal' : i % 9 === 5 ? 'hint' : 'none');
  }
} else {
  const sizes = [8, 8, 7, 7, 7, 7, 7, 6, 6];
  const errors = [2, 1, 1, 1, 1, 1, 1, 0, 1];
  sizes.forEach((count, i) => addSession(i, trained[i % 8], 3 - Math.floor(i / 3), count,
    errors[i], i === 8 ? 'completed' : 'interrupted', i < 4 ? 'play' : 'review'));
  // Untimed legacy mastery establishes a ninth discovery without a dated attempt.
}

const fixture = { folders, files, sessions, events, legacy: regular ? {} : {
  [`${trained[8].fileId}:${trained[8].pathId}`]: { recent: ['success'] },
}, getAllFiles: () => files };
Object.assign(globalThis, { statsFixture: fixture });

if (params.get('screen') === 'line' && !params.has('fileId')) {
  params.set('fileId', dragon[0].fileId);
  params.set('pathId', dragon[0].pathId);
  history.replaceState(null, '', `?${params}`);
}
createRoot(document.getElementById('root')!).render(
  params.get('screen') === 'line' ? <Line /> : params.get('screen') === 'attempt' ? <Attempt /> : <Stats />,
);
