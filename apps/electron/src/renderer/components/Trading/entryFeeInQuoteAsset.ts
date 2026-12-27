interface PaidEntryFee {
  symbol: string;
  commissionAsset?: string | null;
}

const DELIVERY_DATE_SEPARATOR = '_';

export const isEntryFeeInQuoteAsset = ({ symbol, commissionAsset }: PaidEntryFee): boolean => {
  if (!commissionAsset) return true;
  const [pair = symbol] = symbol.split(DELIVERY_DATE_SEPARATOR);
  return pair.endsWith(commissionAsset);
};
