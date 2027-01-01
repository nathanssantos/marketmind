const STORED_AMOUNT_DECIMALS = 8;
const STORED_PRICE_DECIMALS = 6;

export const toStoredAmount = (amount: number): string => amount.toFixed(STORED_AMOUNT_DECIMALS);

export const toStoredPrice = (price: number): string => price.toFixed(STORED_PRICE_DECIMALS);
