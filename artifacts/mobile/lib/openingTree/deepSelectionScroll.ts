export const OPENING_TREE_ROW_HEIGHT = 68;

type ListScroll = {
  scrollToIndex: (options: {
    index: number;
    animated: boolean;
    viewPosition: number;
  }) => void;
  scrollToOffset: (options: { offset: number; animated: boolean }) => void;
};

/** Each instance belongs to one committed selection and its visible rows. */
export function deepSelectionScroll(
  index: number,
  getList: () => ListScroll | null,
) {
  let remaining = 2;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scroll = () => {
    if (!cancelled && index >= 0) {
      getList()?.scrollToIndex({ index, animated: false, viewPosition: 0.35 });
    }
  };
  return {
    scroll,
    failed(failedIndex: number) {
      if (cancelled || index < 0 || index !== failedIndex || remaining === 0)
        return;
      remaining -= 1;
      clearTimeout(timer);
      getList()?.scrollToOffset({
        offset: index * OPENING_TREE_ROW_HEIGHT,
        animated: false,
      });
      timer = setTimeout(scroll, 80);
    },
    cancel() {
      cancelled = true;
      clearTimeout(timer);
    },
  };
}
