interface AnsweredPrices {
  avgPrice?: string;
  price?: string;
}

export const filledPriceOf = ({ avgPrice, price }: AnsweredPrices): number =>
  parseFloat([avgPrice, price].find((text) => text) ?? '0');
