export interface FibonacciLevelData {
  level: number;
  price: number;
  label: string;
}


export interface SwingPointWithIndex {
  price: number;
  index: number;
  timestamp: number;
}

export interface FibonacciProjectionResult {
  levels: FibonacciLevelData[];
  swingLow: SwingPointWithIndex;
  swingHigh: SwingPointWithIndex;
  direction: 'up' | 'down';
  range: number;
}




