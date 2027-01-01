export const NO_OPTION_INDEX = -1;
const FIRST_OPTION_INDEX = 0;
const SPACE_KEY = ' ';
const TEXT_CARET_KEYS = ['Home', 'End'];

type NextIndexResolver = (currentIndex: number, lastIndex: number) => number;

const NEXT_ACTIVE_INDEX_BY_KEY: Partial<Record<string, NextIndexResolver>> = {
  ArrowDown: (currentIndex, lastIndex) => Math.min(currentIndex + 1, lastIndex),
  ArrowUp: (currentIndex, lastIndex) =>
    currentIndex === NO_OPTION_INDEX ? lastIndex : Math.max(currentIndex - 1, FIRST_OPTION_INDEX),
  Home: () => FIRST_OPTION_INDEX,
  End: (_currentIndex, lastIndex) => lastIndex,
};

const UNSELECTED_OPENING_INDEX_BY_KEY: Partial<Record<string, (lastIndex: number) => number>> = {
  ArrowDown: () => FIRST_OPTION_INDEX,
  ArrowUp: (lastIndex) => lastIndex,
  Enter: () => NO_OPTION_INDEX,
  [SPACE_KEY]: () => NO_OPTION_INDEX,
};

export const findNextIndexResolver = (key: string): NextIndexResolver | undefined => NEXT_ACTIVE_INDEX_BY_KEY[key];

export const findOpeningIndexResolver = (key: string): ((lastIndex: number) => number) | undefined =>
  UNSELECTED_OPENING_INDEX_BY_KEY[key];

export const movesTextCaret = (key: string): boolean => TEXT_CARET_KEYS.includes(key);

export const commitsActiveOption = (key: string, isTypingInSearch: boolean): boolean =>
  key === 'Enter' || (key === SPACE_KEY && !isTypingInSearch);
