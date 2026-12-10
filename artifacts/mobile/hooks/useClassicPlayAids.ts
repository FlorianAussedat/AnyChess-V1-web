/**
 * Pedagogical analysis for Classic: live eval + best-move arrow.
 * Uses the analysis engine service, never the opponent engine.
 */
import { useEffect, useRef, useState } from 'react';
import { createChessEngineService } from '@/lib/engines/analysis/createChessEngineService';
import type { ChessEngineService } from '@/lib/engines/analysis/ChessEngineService';
import type { WhiteEval } from '@/lib/analysis/formatEval';
import { ANALYSIS_PROFILES } from '@/lib/analysis/profiles';
import type { EngineAnalysis } from '@/lib/engines/analysis/types';

export type ClassicAidArrow = { from: string; to: string; color: string };

function analysisToWhiteEval(fen: string, analysis: EngineAnalysis): WhiteEval {
  const stmIsWhite = fen.includes(' w ');
  const sign = stmIsWhite ? 1 : -1;
  if (analysis.mateIn != null) {
    return { cp: null, mate: analysis.mateIn * sign };
  }
  return { cp: analysis.scoreCp * sign, mate: null };
}

export function useClassicPlayAids(input: {
  enabledEval: boolean;
  enabledArrow: boolean;
  fen: string;
  waitingForUser: boolean;
  isGameOver: boolean;
}): {
  evalValue: WhiteEval | null;
  evalDepth: number | null;
  evalLoading: boolean;
  arrow: ClassicAidArrow | null;
} {
  const [evalValue, setEvalValue] = useState<WhiteEval | null>(null);
  const [evalDepth, setEvalDepth] = useState<number | null>(null);
  const [evalLoading, setEvalLoading] = useState(false);
  const [arrow, setArrow] = useState<ClassicAidArrow | null>(null);
  const serviceRef = useRef<ChessEngineService | null>(null);
  const requestRef = useRef(0);
  const needAids = input.enabledEval || input.enabledArrow;

  useEffect(() => {
    if (!needAids) {
      serviceRef.current?.destroy();
      serviceRef.current = null;
      return;
    }
    if (!serviceRef.current) {
      serviceRef.current = createChessEngineService({
        moveTimeMs: ANALYSIS_PROFILES.fast.movetimeMs,
      });
    }
    return () => {
      serviceRef.current?.destroy();
      serviceRef.current = null;
    };
  }, [needAids]);

  useEffect(() => {
    if (!needAids || input.isGameOver) {
      setEvalValue(null);
      setEvalDepth(null);
      setEvalLoading(false);
      setArrow(null);
      return;
    }
    const service = serviceRef.current;
    if (!service) return;
    const requestId = ++requestRef.current;
    const fen = input.fen;
    setEvalLoading(true);
    setArrow(null);

    let cancelled = false;
    void (async () => {
      try {
        await service.init();
        if (cancelled || requestRef.current !== requestId) return;
        const result = await service.analyzePosition({
          fen,
          depth: ANALYSIS_PROFILES.fast.depth,
          movetimeMs: ANALYSIS_PROFILES.fast.movetimeMs,
          multiPv: 1,
        });
        if (cancelled || requestRef.current !== requestId) return;
        if (result.cancelled) {
          setEvalValue(null);
          setArrow(null);
          return;
        }
        if (input.enabledEval) {
          setEvalValue(analysisToWhiteEval(fen, result));
          setEvalDepth(result.depth ?? null);
        } else {
          setEvalValue(null);
          setEvalDepth(null);
        }
        if (
          input.enabledArrow &&
          input.waitingForUser &&
          result.bestMove?.from &&
          result.bestMove?.to
        ) {
          setArrow({
            from: result.bestMove.from,
            to: result.bestMove.to,
            color: '#F5A623',
          });
        } else {
          setArrow(null);
        }
      } catch {
        if (cancelled || requestRef.current !== requestId) return;
        setEvalValue(null);
        setArrow(null);
      } finally {
        if (!cancelled && requestRef.current === requestId) setEvalLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      void service.stop();
    };
  }, [
    needAids,
    input.enabledEval,
    input.enabledArrow,
    input.fen,
    input.waitingForUser,
    input.isGameOver,
  ]);

  return { evalValue, evalDepth, evalLoading, arrow };
}
