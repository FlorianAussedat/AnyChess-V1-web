/**
 * One-shot handoff so « Voir dans l'arbre » can focus camp / folder / FEN.
 */
export type ParkedTreeFocus = {
  side: 'white' | 'black';
  folderId?: string | null;
  fileId?: string | null;
  pathId?: string | null;
  fen?: string | null;
};

let parked: ParkedTreeFocus | null = null;

export function setParkedTreeFocus(focus: ParkedTreeFocus | null): void {
  parked = focus;
}

export function peekParkedTreeFocus(): ParkedTreeFocus | null {
  return parked;
}

export function takeParkedTreeFocus(): ParkedTreeFocus | null {
  const current = parked;
  parked = null;
  return current;
}

export function __resetParkedTreeFocusForTests(): void {
  parked = null;
}
