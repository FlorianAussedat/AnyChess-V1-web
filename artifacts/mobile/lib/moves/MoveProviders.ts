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

/** Selects opponent moves from a merged repertoire tree. */
export class OpeningMoveProvider implements MoveProvider {
  private selectedPath: ContinueLinePath | null = null;
  /** Preferred training path id (Lot 04 — stick until a repertoire bifurcation). */
  private preferredPathId: string | null = null;

  newGame(): void {
    this.selectedPath = null;
    // Keep preferredPathId across newGame so remounts can re-seed from host.
  }

  constructor(
    private repertoire: ParsedRepertoire,
    private settings: RepertoireSelectionSettings = { mode: 'uniform-random' },
  ) {}

  setRepertoire(repertoire: ParsedRepertoire): void {
    this.repertoire = repertoire;
    this.selectedPath = null;
  }

  /**
   * Seed / rebind the sticky book path (e.g. after an alternate-variant switch).
   * When `pathId` is null, clears preference so the next pick samples freely.
   */
  setPreferredPath(pathId: string | null, path?: ContinueLinePath | null): void {
    this.preferredPathId = pathId;
    if (path) this.selectedPath = path;
    else if (pathId) {
      this.selectedPath =
        trainingPaths(this.repertoire).find((p) => p.id === pathId) ?? this.selectedPath;
    } else {
      this.selectedPath = null;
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

  async pickMove(game: Chess): Promise<Move | null> {
    const fen = game.fen();
    const history = game.history();
    const candidates = trainingPaths(this.repertoire).filter(path =>
      path.sans.length > history.length && history.every((san, index) => path.sans[index] === san) &&
      path.fensBefore[history.length]?.split(' ').slice(0, 4).join(' ') === fen.split(' ').slice(0, 4).join(' '));
    // Prefer the seeded training path when it still matches history (Lot 04).
    if (
      this.preferredPathId &&
      candidates.some((p) => p.id === this.preferredPathId) &&
      this.selectedPath?.id !== this.preferredPathId
    ) {
      this.selectedPath =
        candidates.find((p) => p.id === this.preferredPathId) ?? this.selectedPath;
    }
    if (this.settings.mode === 'uniform-random' && !candidates.some(p => p.id === this.selectedPath?.id)) {
      const preferred = this.preferredPathId
        ? candidates.find((p) => p.id === this.preferredPathId)
        : null;
      if (preferred) {
        this.selectedPath = preferred;
      } else {
        const index = uniformLineIndex(candidates.length, this.settings.rng ?? Math.random);
        this.selectedPath = candidates[index] ?? null;
      }
    }
    // Player bifurcation: sticky path no longer matches — adopt the unique candidate
    // or sample among remaining compatible paths (never ask the user).
    if (
      this.selectedPath &&
      !candidates.some((p) => p.id === this.selectedPath!.id) &&
      candidates.length > 0
    ) {
      const preferred = this.preferredPathId
        ? candidates.find((p) => p.id === this.preferredPathId)
        : null;
      this.selectedPath =
        preferred ??
        candidates[uniformLineIndex(candidates.length, this.settings.rng ?? Math.random)] ??
        null;
      if (this.selectedPath) this.preferredPathId = this.selectedPath.id;
    }
    const choice = this.settings.mode === 'uniform-random' && this.selectedPath && candidates.some(p => p.id === this.selectedPath!.id)
      ? this.selectedPath.choices[history.length]
      : chooseRepertoireMove(this.repertoire, fen, this.settings);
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

