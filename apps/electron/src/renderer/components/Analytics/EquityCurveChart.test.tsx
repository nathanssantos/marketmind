import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { state } = vi.hoisted(() => ({ state: { equityCurve: [] as unknown[], isLoadingEquityCurve: false } }));

vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ wallets: [{ id: 'w1', initialBalance: '1000' }] }) }));
vi.mock('@renderer/hooks/useBackendAnalytics', () => ({ useBackendAnalytics: () => state }));
vi.mock('recharts', () => {
  const Nothing = () => null;
  const Children = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Area: Nothing,
    CartesianGrid: Nothing,
    ReferenceLine: Nothing,
    Tooltip: Nothing,
    XAxis: Nothing,
    YAxis: Nothing,
    Line: ({ dataKey }: { dataKey: string }) => <i data-testid="line">{dataKey}</i>,
    ComposedChart: Children,
    ResponsiveContainer: Children,
  };
});

import { EquityCurveChart } from './EquityCurveChart';

const point = (day: number, balance: number) => ({ timestamp: Date.UTC(2026, 0, day), balance, cumulativeNetTransfers: 0 });

const renderChart = (): void => {
  render(
    <ChakraProvider value={defaultSystem}>
      <EquityCurveChart walletId="w1" currency="USDT" />
    </ChakraProvider>,
  );
};

const drawnLines = (): (string | null)[] => screen.getAllByTestId('line').map(({ textContent }) => textContent);

describe('EquityCurveChart', () => {
  beforeEach(() => {
    state.equityCurve = [point(1, 1000), point(2, 1100)];
    state.isLoadingEquityCurve = false;
  });

  it.each([[[]], [[point(1, 1000)]]])('says that there is no trade yet with %j', (equityCurve) => {
    state.equityCurve = equityCurve;
    renderChart();
    expect(screen.getByText('trading.wallets.noTradesYet')).toBeInTheDocument();
  });

  it('sums up the last point against the money put in', () => {
    renderChart();
    expect(screen.getByText(/\+10\.00%/)).toHaveTextContent('100');
    expect(screen.getByText('trading.wallets.equity').nextElementSibling).toHaveTextContent(/1.?100/);
  });

  it('hides and shows one series from the legend', () => {
    renderChart();
    expect(drawnLines()).toEqual(['breakeven', 'cumulativePnl', 'cumulativeFees', 'cumulativeFunding']);
    fireEvent.click(screen.getByText('analytics.cumulativeFees'));
    expect(drawnLines()).toEqual(['breakeven', 'cumulativePnl', 'cumulativeFunding']);
    fireEvent.click(screen.getByText('analytics.cumulativeFees'));
    expect(drawnLines()).toHaveLength(4);
  });

  it('draws nothing while it loads', () => {
    state.isLoadingEquityCurve = true;
    renderChart();
    expect(screen.queryByText('trading.wallets.equityCurve')).toBeNull();
  });
});
