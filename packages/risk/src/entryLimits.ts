export interface PositionCount {
  openPositions: number;
  maxConcurrentPositions: number;
}

export const hasReachedMaxPositions = ({ openPositions, maxConcurrentPositions }: PositionCount): boolean =>
  openPositions >= maxConcurrentPositions;
