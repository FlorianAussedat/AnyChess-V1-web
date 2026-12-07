import { trainingPaths } from '../continueLine/RepertoireBranchSelector';
import { uniformLineIndex } from '../repertoire/pickReviewLine';
import type { ContinueLinePath } from '../continueLine/types';
/**
 * Move-source providers used by Opening Game Mode.
 *
 * Kept separate from UI / GameContext so repertoire selection and Stockfish
 * can be composed, tested, and later swapped (e.g. native Stockfish) without
 * touching screens.
 */
import type { Chess, Move } from 'chess.js';
import type { ChessEngine } from '@/lib/engine';
import {
  chooseRepertoireMove,
  movesForPosition,
  positionKey,
  type ParsedRepertoire,
  type RepertoireMoveChoice,
  type RepertoireSelectionSettings,
} from '@/lib/repertoire';

export interface MoveProvider {
  pickMove(game: Chess): Promise<Move | null>;
  cancel?(): void;
  newGame?(): void;
  init?(): Promise<void>;
  destroy?(): void;
}

function fenKey(fen: string): string {
  return positionKey(fen);
}

/** Ply on a path whose before-FEN matches `fen`, or -1. */
export function plyOnPathForFen(path: ContinueLinePath, fen: string): number {
  const key = fenKey(fen);
  for (let i = 0; i < path.fensBefore.length; i += 1) {
    if (fenKey(path.fensBefore[i]!) === key) return i;
  }
  return -1;
}

/** Paths that reach `fen` as a to-move position (transposition-safe). */
export function pathsMatchingFen(
  paths: readonly ContinueLinePath[],
  fen: string,
): Array<{ path: ContinueLinePath; ply: number }> {
  const out: Array<{ path: ContinueLinePath; ply: number }> = [];
  for (const path of paths) {
    const ply = plyOnPathForFen(path, fen);
    if (ply >= 0 && ply < path.sans.length) out.push({ path, ply });
  }
  return out;
}

/** Selects opponent moves from a merged repertoire tree. */
export class OpeningMoveProvider implements MoveProvider {
  private selectedPath: ContinueLinePath | null = null;
  /** Preferred training path id (Lot 04 — stick until a repertoire bifurcation). */
  private preferredPathId: string | null = null;
  /**
   * When set, opponent replies only from this synthetic / sticky path using
   * FEN matching — even if SAN history diverges (transpositions).
   */
  private stickyOnly = false;
  /** Optional filter: refuse auto-picking paths failing this predicate. */
  private pathAllowed: ((pathId: string) => boolean) | null = null;

  newGame(): void {
    this.selectedPath = null;
    this.stickyOnly = false;
  }

  constructor(
    private repertoire: ParsedRepertoire,
    private settings: RepertoireSelectionSettings = { mode: 'uniform-random' },
  ) {}

  setRepertoire(repertoire: ParsedRepertoire): void {
    this.repertoire = repertoire;
    this.selectedPath = null;
    this.stickyOnly = false;
  }

  setPathAllowed(fn: ((pathId: string) => boolean) | null): void {
    this.pathAllowed = fn;
  }

  /**
   * Seed / rebind the sticky book path (e.g. after an alternate-variant switch).
   * `path` may be synthetic (cross-file) and need not live in `repertoire.trainingPaths`.
   */
  setPreferredPath(
    pathId: string | null,
    path?: ContinueLinePath | null,
    opts?: { stickyOnly?: boolean },
  ): void {
    this.preferredPathId = pathId;
    this.stickyOnly = opts?.stickyOnly === true;
    if (path) this.selectedPath = path;
    else if (pathId) {
      this.selectedPath =
        trainingPaths(this.repertoire).find((p) => p.id === pathId) ?? this.selectedPath;
    } else {
      this.selectedPath = null;
      this.stickyOnly = false;
    }
  }

  getSelectedPath(): ContinueLinePath | null {
    return this.selectedPath;
  }

  getPreferredPathId(): string | null {
    return this.preferredPathId;
  }

  /** All book moves for a FEN, or empty when out of book. */
  choices(fen: string): RepertoireMoveChoice[] {
    return movesForPosition(this.repertoire, fen);
  }

  /** Whether `uci` is a repertoire continuation from `fen`. */
  includesMove(fen: string, uci: string): boolean {
    return this.choices(fen).some((m) => m.uci === uci);
  }

  private choiceAt(path: ContinueLinePath, ply: number): RepertoireMoveChoice | null {
    return path.choices[ply] ?? null;
  }

  async pickMove(game: Chess): Promise<Move | null> {
    const fen = game.fen();

    // 1) Sticky preferred path via FEN (handles transpositions / cross-file synth).
    if (this.selectedPath) {
      const ply = plyOnPathForFen(this.selectedPath, fen);
      if (ply >= 0) {
        const choice = this.choiceAt(this.selectedPath, ply);
        if (choice) {
          const legal = game.moves({ verbose: true }) as Move[];
          const found = legal.find(
            (m) =>
              m.from === choice.from &&
              m.to === choice.to &&
              (m.promotion ?? undefined) === (choice.promotion ?? undefined),
          );
          if (found) return found;
        }
      } else if (this.stickyOnly) {
        // End of sticky theory at this node.
        return null;
      }
    }

    // 2) FEN-matching candidates from the live book (never SAN-prefix-only).
    let matches = pathsMatchingFen(trainingPaths(this.repertoire), fen);
    if (this.pathAllowed) {
      const allowed = matches.filter((m) => this.pathAllowed!(m.path.id));
      // Do not silently fall into a disabled line for an opponent reply.
      if (allowed.length) matches = allowed;
      else if (matches.length && this.preferredPathId) {
        matches = matches.filter((m) => m.path.id === this.preferredPathId);
      }
    }

    if (!matches.length) {
      return null;
    }

    if (
      this.preferredPathId &&
      matches.some((m) => m.path.id === this.preferredPathId)
    ) {
      this.selectedPath =
        matches.find((m) => m.path.id === this.preferredPathId)!.path;
    } else if (
      this.settings.mode === 'uniform-random' &&
      !matches.some((m) => m.path.id === this.selectedPath?.id)
    ) {
      const index = uniformLineIndex(matches.length, this.settings.rng ?? Math.random);
      this.selectedPath = matches[index]!.path;
      this.preferredPathId = this.selectedPath.id;
    } else if (!this.selectedPath || !matches.some((m) => m.path.id === this.selectedPath!.id)) {
      this.selectedPath = matches[0]!.path;
    }

    const match = matches.find((m) => m.path.id === this.selectedPath!.id) ?? matches[0]!;
    const choice =
      this.choiceAt(match.path, match.ply) ??
      chooseRepertoireMove(this.repertoire, fen, this.settings);
    if (!choice) return null;

    const legal = game.moves({ verbose: true }) as Move[];
    return (
      legal.find(
        (m) =>
          m.from === choice.from &&
          m.to === choice.to &&
          (m.promotion ?? undefined) === (choice.promotion ?? undefined),
      ) ?? null
    );
  }
}

/** Thin adapter: ChessEngine → MoveProvider. */
export class StockfishMoveProvider implements MoveProvider {
  constructor(private engine: ChessEngine) {}

  async init(): Promise<void> {
    await this.engine.init?.();
  }

  async pickMove(game: Chess): Promise<Move | null> {
    return (await this.engine.pickMove(game)) ?? null;
  }

  cancel(): void {
    this.engine.cancel?.();
  }

  newGame(): void {
    void this.engine.newGame?.();
  }

  applyStrength(options: Parameters<NonNullable<ChessEngine['applyStrength']>>[0]): void {
    void this.engine.applyStrength?.(options);
  }

  destroy(): void {
    this.engine.destroy?.();
  }
}
