export const cancelsNotConfirmed = (count: number): string =>
  `Not every cancel was confirmed. Orders that may still be open on Binance: ${count}.`;
