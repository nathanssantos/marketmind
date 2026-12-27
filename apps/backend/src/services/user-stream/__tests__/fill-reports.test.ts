import { describe, expect, it } from 'vitest';
import { rememberPositionReports, trackFill } from '../fill-reports';
import type { FuturesAccountUpdate, FuturesOrderUpdate } from '../types';

const SYMBOL = 'BTCUSDT';
const T = 1_782_000_000_000;

let wallets = 0;
const newWallet = (): string => {
  wallets += 1;
  return `wallet-${wallets}`;
};

const report = (walletId: string, positionAmt: string, at: number): void =>
  rememberPositionReports(walletId, { e: 'ACCOUNT_UPDATE', E: at, T: at, a: { m: 'ORDER', B: [], P: [{ s: SYMBOL, pa: positionAmt, ep: '100' }] } } as unknown as FuturesAccountUpdate);

const fill = (walletId: string, quantity: string, at: number, side: 'BUY' | 'SELL' = 'SELL') =>
  trackFill(walletId, { e: 'ORDER_TRADE_UPDATE', E: at, T: at, o: { s: SYMBOL, S: side, l: quantity } } as unknown as FuturesOrderUpdate);

describe('reports matched to fills', () => {
  it.each([0, 1])('takes the report that carries its change %i ms later', (delay) => {
    const wallet = newWallet();
    report(wallet, '0.003', T - 5000);
    report(wallet, '0.002', T + delay);

    expect(fill(wallet, '0.001', T).report?.positionAmt).toBe(0.002);
  });

  it('never takes a report earlier than the fill', () => {
    const wallet = newWallet();
    report(wallet, '0.003', T - 5000);
    report(wallet, '0.002', T - 1);

    expect(fill(wallet, '0.001', T).report).toBeNull();
  });

  it('never takes a report an earlier fill took', () => {
    const wallet = newWallet();
    report(wallet, '0.005', T - 5000);
    report(wallet, '0.004', T);
    const first = fill(wallet, '0.001', T - 1);
    const second = fill(wallet, '0.001', T);

    expect(first.report?.positionAmt).toBe(0.004);
    expect(second.report).toBeNull();

    report(wallet, '0.003', T + 1);
    expect(second.report?.positionAmt).toBe(0.003);
  });

  it('refuses a report whose change is not the fill', () => {
    const wallet = newWallet();
    report(wallet, '0.005', T - 5000);
    report(wallet, '0.001', T);

    expect(fill(wallet, '0.001', T).report).toBeNull();
  });

  it('takes one report for the fills it covers together', () => {
    const wallet = newWallet();
    report(wallet, '0.005', T - 5000);
    report(wallet, '0.002', T);
    const first = fill(wallet, '0.001', T);
    const second = fill(wallet, '0.002', T);

    expect(first.report).toBeNull();
    expect(second.report?.positionAmt).toBe(0.002);
  });

  it('follows a flip and an add by their signed change', () => {
    const wallet = newWallet();
    report(wallet, '0.003', T - 5000);
    report(wallet, '-0.002', T);
    expect(fill(wallet, '0.005', T).report?.positionAmt).toBe(-0.002);

    report(wallet, '0.001', T + 10);
    expect(fill(wallet, '0.003', T + 10, 'BUY').report?.positionAmt).toBe(0.001);
  });
});
