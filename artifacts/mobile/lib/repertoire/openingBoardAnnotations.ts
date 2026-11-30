/**
 * Board arrows / colored squares stored as PGN comment directives (%cal / %csl).
 * Compatible with common GUI conventions; import/export of full multi-game PGN
 * remains out of scope for PR03 — we only read/write directives on node comments.
 */
export const OPENING_ANNOTATION_COLORS = {
  G: '#0F8A5F',
  R: '#C62828',
  Y: '#F5A623',
  B: '#2F6FED',
} as const;

export type OpeningAnnotationColorKey = keyof typeof OPENING_ANNOTATION_COLORS;

export type OpeningBoardArrow = {
  from: string;
  to: string;
  colorKey: OpeningAnnotationColorKey;
};

export type OpeningColoredSquare = {
  square: string;
  colorKey: OpeningAnnotationColorKey;
};

export type OpeningBoardAnnotations = {
  arrows: OpeningBoardArrow[];
  squares: OpeningColoredSquare[];
};

const SQ = '[a-h][1-8]';
const CAL_RE = new RegExp(`(%cal\\s+)([^\\]]*)`, 'i');
const CSL_RE = new RegExp(`(%csl\\s+)([^\\]]*)`, 'i');
const DIRECTIVE_BLOCK_RE = /\[%\s*(cal|csl)\s+[^\]]*\]/gi;
const ARROW_TOKEN = new RegExp(`^([GRYB])?(${SQ})(${SQ})$`, 'i');
const SQUARE_TOKEN = new RegExp(`^([GRYB])?(${SQ})$`, 'i');

function colorKeyOf(raw: string | undefined): OpeningAnnotationColorKey {
  const key = (raw ?? 'G').toUpperCase();
  if (key === 'R' || key === 'Y' || key === 'B' || key === 'G') return key;
  return 'G';
}

export function parseOpeningBoardAnnotations(comment: string | undefined | null): OpeningBoardAnnotations {
  const text = comment ?? '';
  const arrows: OpeningBoardArrow[] = [];
  const squares: OpeningColoredSquare[] = [];
  const cal = text.match(CAL_RE);
  if (cal?.[2]) {
    for (const token of cal[2].split(',').map((t) => t.trim()).filter(Boolean)) {
      const m = token.match(ARROW_TOKEN);
      if (!m) continue;
      arrows.push({
        colorKey: colorKeyOf(m[1]),
        from: m[2]!.toLowerCase(),
        to: m[3]!.toLowerCase(),
      });
    }
  }
  const csl = text.match(CSL_RE);
  if (csl?.[2]) {
    for (const token of csl[2].split(',').map((t) => t.trim()).filter(Boolean)) {
      const m = token.match(SQUARE_TOKEN);
      if (!m) continue;
      squares.push({
        colorKey: colorKeyOf(m[1]),
        square: m[2]!.toLowerCase(),
      });
    }
  }
  return { arrows, squares };
}

/** Strip existing %cal/%csl directive blocks from a comment. */
export function stripBoardAnnotationDirectives(comment: string): string {
  return comment.replace(DIRECTIVE_BLOCK_RE, '').replace(/\s{2,}/g, ' ').trim();
}

export function serializeOpeningBoardAnnotations(
  annotations: OpeningBoardAnnotations,
): string {
  const parts: string[] = [];
  if (annotations.arrows.length) {
    const body = annotations.arrows
      .map((a) => `${a.colorKey}${a.from}${a.to}`)
      .join(',');
    parts.push(`[%cal ${body}]`);
  }
  if (annotations.squares.length) {
    const body = annotations.squares
      .map((s) => `${s.colorKey}${s.square}`)
      .join(',');
    parts.push(`[%csl ${body}]`);
  }
  return parts.join(' ');
}

/**
 * Merge human text with board directives. Human text is preserved; directives replaced.
 */
export function mergeCommentWithBoardAnnotations(
  comment: string | undefined | null,
  annotations: OpeningBoardAnnotations,
): string {
  const human = stripBoardAnnotationDirectives(comment ?? '');
  const directives = serializeOpeningBoardAnnotations(annotations);
  if (!human) return directives;
  if (!directives) return human;
  return `${human} ${directives}`.trim();
}

export function annotationsToBoardArrows(
  annotations: OpeningBoardAnnotations,
): { from: string; to: string; color?: string }[] {
  return annotations.arrows.map((a) => ({
    from: a.from,
    to: a.to,
    color: OPENING_ANNOTATION_COLORS[a.colorKey],
  }));
}

export function annotationsToSquareColors(
  annotations: OpeningBoardAnnotations,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const sq of annotations.squares) {
    out[sq.square] = OPENING_ANNOTATION_COLORS[sq.colorKey];
  }
  return out;
}
