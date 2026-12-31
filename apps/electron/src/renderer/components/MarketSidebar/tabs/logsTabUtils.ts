const SMALLEST_FONT_SIZE = 6;
const LARGEST_FONT_SIZE = 14;

export const LOGS_TAB_FONT_SIZE_STEPS: readonly number[] = Array.from(
  { length: LARGEST_FONT_SIZE - SMALLEST_FONT_SIZE + 1 },
  (_step, index) => SMALLEST_FONT_SIZE + index,
);

export const LOGS_TAB_DEFAULT_FONT_SIZE_INDEX = 6;

export const clampFontSizeIndex = (index: number): number => {
  if (index < 0) return 0;
  if (index >= LOGS_TAB_FONT_SIZE_STEPS.length) return LOGS_TAB_FONT_SIZE_STEPS.length - 1;
  return index;
};

export const fontSizeForIndex = (index: number, fallback = 12): number =>
  LOGS_TAB_FONT_SIZE_STEPS[clampFontSizeIndex(index)] ?? fallback;

export const isScrolledToBottom = (
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  threshold = 50,
): boolean => scrollHeight - scrollTop - clientHeight < threshold;
