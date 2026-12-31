import { formatChartPrice } from '@renderer/utils/formatters';
import { useCallback, useState } from 'react';
import { isPositive, percentFromEntry, priceFromPercent, type OrderSide } from './ticketOrder';

const PERCENT_DECIMALS = 2;

const percentText = (entry: number, target: number, side: OrderSide): string =>
  percentFromEntry(entry, target, side).toFixed(PERCENT_DECIMALS);

export interface ProtectionLeg {
  isEnabled: boolean;
  price: string;
  percent: string;
  setEnabled: (enabled: boolean) => void;
  changePrice: (price: string) => void;
  changePercent: (percent: string) => void;
  followSide: (side: OrderSide) => void;
  prefill: (price: string, entry: number, side: OrderSide) => void;
  clear: () => void;
}

export const useProtectionLeg = (entry: number | null, side: OrderSide): ProtectionLeg => {
  const [isEnabled, setEnabled] = useState(false);
  const [price, setPrice] = useState('');
  const [percent, setPercent] = useState('');

  const changePrice = (value: string): void => {
    setPrice(value);
    const target = parseFloat(value);
    setPercent(isPositive(target) && entry !== null ? percentText(entry, target, side) : '');
  };

  const changePercent = (value: string): void => {
    setPercent(value);
    const distance = parseFloat(value);
    if (Number.isFinite(distance) && entry !== null) setPrice(formatChartPrice(priceFromPercent(entry, distance, side)));
  };

  const followSide = (nextSide: OrderSide): void => {
    const target = parseFloat(price);
    if (entry !== null && isPositive(target)) setPercent(percentText(entry, target, nextSide));
  };

  const prefill = useCallback((target: string, plannedEntry: number, plannedSide: OrderSide): void => {
    setEnabled(true);
    setPrice(target);
    setPercent(percentText(plannedEntry, parseFloat(target), plannedSide));
  }, []);

  const clear = (): void => {
    setEnabled(false);
    setPrice('');
    setPercent('');
  };

  return { isEnabled, price, percent, setEnabled, changePrice, changePercent, followSide, prefill, clear };
};
