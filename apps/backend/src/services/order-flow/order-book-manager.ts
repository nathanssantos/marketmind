import { ORDER_FLOW_DEFAULTS, type DepthLevel, type DepthUpdate } from '@marketmind/types';

type QuantityByPrice = Map<number, number>;

interface BookSides {
  bids: QuantityByPrice;
  asks: QuantityByPrice;
}

interface ImbalanceResult {
  ratio: number;
  bidVolume: number;
  askVolume: number;
}

interface AbsorptionEvent {
  price: number;
  volume: number;
  side: 'bid' | 'ask';
  priceHeld: boolean;
  score: number;
}

const HELD_QUANTITY_SHARE = 0.8;

const quantitiesOf = (levels: DepthLevel[]): QuantityByPrice => new Map(levels.map(({ price, quantity }) => [price, quantity]));

const bestLevel = (levels: QuantityByPrice, isBetter: (price: number, best: number) => boolean): DepthLevel | null => {
  let best: DepthLevel | null = null;
  for (const [price, quantity] of levels) {
    if (!best || isBetter(price, best.price)) best = { price, quantity };
  }
  return best;
};

const bestLevelsOf = (book: BookSides | undefined): { bid: DepthLevel; ask: DepthLevel } | null => {
  if (!book) return null;
  const bid = bestLevel(book.bids, (price, best) => price > best);
  const ask = bestLevel(book.asks, (price, best) => price < best);
  return bid && ask && { bid, ask };
};

const sumOf = (quantities: Iterable<number>): number => {
  let sum = 0;
  for (const quantity of quantities) sum += quantity;
  return sum;
};

const nearestVolume = (levels: QuantityByPrice, nearestFirst: (a: number, b: number) => number, count: number): number =>
  sumOf(Array.from(levels).sort(([a], [b]) => nearestFirst(a, b)).slice(0, count).map(([, quantity]) => quantity));

const absorptionAt = (
  side: AbsorptionEvent['side'],
  best: DepthLevel,
  { previous, current }: { previous: QuantityByPrice; current: QuantityByPrice },
): AbsorptionEvent | null => {
  const volume = previous.get(best.price) ?? 0;
  if (volume <= 0 || best.quantity < volume * HELD_QUANTITY_SHARE) return null;

  const averageQuantity = sumOf(current.values()) / current.size;
  const score = averageQuantity > 0 ? volume / averageQuantity : 0;
  if (score < ORDER_FLOW_DEFAULTS.ABSORPTION_VOLUME_THRESHOLD) return null;
  return { price: best.price, volume, side, priceHeld: true, score };
};

export class OrderBookManager {
  private readonly books = new Map<string, { current: BookSides; previous: BookSides }>();

  processDepthUpdate({ symbol, bids, asks }: DepthUpdate): void {
    const previous = this.books.get(symbol)?.current ?? { bids: new Map(), asks: new Map() };
    this.books.set(symbol, { current: { bids: quantitiesOf(bids), asks: quantitiesOf(asks) }, previous });
  }

  getImbalance(symbol: string, levels: number = ORDER_FLOW_DEFAULTS.DEPTH_LEVELS): ImbalanceResult {
    const book = this.books.get(symbol)?.current;
    if (!book) return { ratio: 0, bidVolume: 0, askVolume: 0 };

    const bidVolume = nearestVolume(book.bids, (a, b) => b - a, levels);
    const askVolume = nearestVolume(book.asks, (a, b) => a - b, levels);
    const total = bidVolume + askVolume;
    return { ratio: total > 0 ? (bidVolume - askVolume) / total : 0, bidVolume, askVolume };
  }

  getMicroprice(symbol: string): number {
    const best = bestLevelsOf(this.books.get(symbol)?.current);
    if (!best) return 0;

    const { bid, ask } = best;
    const totalQuantity = bid.quantity + ask.quantity;
    if (totalQuantity === 0) return (bid.price + ask.price) / 2;
    return (bid.price * ask.quantity + ask.price * bid.quantity) / totalQuantity;
  }

  getSpread(symbol: string): { spread: number; spreadPercent: number } {
    const best = bestLevelsOf(this.books.get(symbol)?.current);
    if (!best) return { spread: 0, spreadPercent: 0 };

    const spread = best.ask.price - best.bid.price;
    return { spread, spreadPercent: best.ask.price > 0 ? (spread / best.ask.price) * 100 : 0 };
  }

  detectAbsorption(symbol: string): AbsorptionEvent | null {
    const book = this.books.get(symbol);
    const best = bestLevelsOf(book?.current);
    if (!book || !best) return null;

    return absorptionAt('bid', best.bid, { previous: book.previous.bids, current: book.current.bids })
      ?? absorptionAt('ask', best.ask, { previous: book.previous.asks, current: book.current.asks });
  }

  clear(): void {
    this.books.clear();
  }
}
