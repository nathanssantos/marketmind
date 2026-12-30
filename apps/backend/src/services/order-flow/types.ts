export interface ImbalanceResult {
  ratio: number;
  bidVolume: number;
  askVolume: number;
}

export interface AbsorptionEvent {
  price: number;
  volume: number;
  side: 'bid' | 'ask';
  priceHeld: boolean;
  score: number;
}
