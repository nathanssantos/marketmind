import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DirectionBadge } from './DirectionBadge';
import type { BtcTrendStatus } from './DirectionBadge';

const renderBadge = (props: Parameters<typeof DirectionBadge>[0]) =>
  render(
    <ChakraProvider value={defaultSystem}>
      <DirectionBadge {...props} />
    </ChakraProvider>
  );

describe('DirectionBadge', () => {
  it('renders LONG ONLY label when directionMode=long_only', () => {
    renderBadge({ directionMode: 'long_only', showBtcTrend: false });
    expect(screen.getByText('tradingProfiles.directionBadge.longOnly')).toBeDefined();
  });

  it('renders SHORT ONLY label when directionMode=short_only', () => {
    renderBadge({ directionMode: 'short_only', showBtcTrend: false });
    expect(screen.getByText('tradingProfiles.directionBadge.shortOnly')).toBeDefined();
  });

  it('returns null when showBtcTrend=false (auto mode)', () => {
    const { container } = renderBadge({ directionMode: 'auto', showBtcTrend: false });
    expect(container.textContent).toBe('');
  });

  it('returns null when no btcTrendStatus provided', () => {
    const { container } = renderBadge({ directionMode: 'auto', showBtcTrend: true });
    expect(container.textContent).toBe('');
  });

  it('renders BTC: BULLISH badge when trend is bullish', () => {
    const trend: BtcTrendStatus = { trend: 'BULLISH', canLong: true, canShort: true };
    renderBadge({ directionMode: 'auto', showBtcTrend: true, btcTrendStatus: trend });
    expect(screen.getByText(/BTC: tradingProfiles.directionBadge.trends.BULLISH/)).toBeDefined();
  });

  it('renders BTC: BEARISH badge when trend is bearish', () => {
    const trend: BtcTrendStatus = { trend: 'BEARISH', canLong: true, canShort: true };
    renderBadge({ directionMode: 'auto', showBtcTrend: true, btcTrendStatus: trend });
    expect(screen.getByText(/BTC: tradingProfiles.directionBadge.trends.BEARISH/)).toBeDefined();
  });

  it('appends LONG blocked when canLong is false', () => {
    const trend: BtcTrendStatus = { trend: 'BEARISH', canLong: false, canShort: true };
    renderBadge({ directionMode: 'auto', showBtcTrend: true, btcTrendStatus: trend });
    expect(screen.getByText(/directionBadge.longBlocked/)).toBeDefined();
  });

  it('appends SHORT blocked when canShort is false', () => {
    const trend: BtcTrendStatus = { trend: 'BULLISH', canLong: true, canShort: false };
    renderBadge({ directionMode: 'auto', showBtcTrend: true, btcTrendStatus: trend });
    expect(screen.getByText(/directionBadge.shortBlocked/)).toBeDefined();
  });
});
