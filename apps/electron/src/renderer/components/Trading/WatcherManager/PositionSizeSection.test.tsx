import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getAutoTradeSizeLimit } from '@renderer/utils/autoTradeSizeLimit';
import { PositionSizeSection } from './PositionSizeSection';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key) }),
}));

const AUTO_TRADE = 1;
const MANUAL = 2;

const renderSection = (positionSizePercent: number, maxPositionSize: string) => {
  render(
    <ChakraProvider value={defaultSystem}>
      <PositionSizeSection
        positionSizePercent={positionSizePercent}
        onPositionSizeChange={vi.fn()}
        maxPositionSizePercent={getAutoTradeSizeLimit(maxPositionSize)}
        manualPositionSizePercent={40}
        onManualPositionSizeChange={vi.fn()}
        maxGlobalExposurePercent={100}
        onMaxGlobalExposureChange={vi.fn()}
        isPending={false}
      />
    </ChakraProvider>,
  );
  return screen.getAllByRole('slider', { hidden: true });
};

describe('PositionSizeSection', () => {
  it('ends the auto-trade size at the limit of the wallet and says it', () => {
    const sliders = renderSection(50, '15.00');

    expect(sliders[AUTO_TRADE]).toHaveAttribute('aria-valuemax', '15');
    expect(sliders[AUTO_TRADE]).toHaveAttribute('aria-valuenow', '15');
    expect(screen.getByText('watcherManager.positionSize.sizePercentDescription {"max":15}')).toBeInTheDocument();
    expect(screen.queryByText('50%')).not.toBeInTheDocument();
  });

  it('shows a size below the limit as it is, and does not limit the manual size', () => {
    const sliders = renderSection(8, '15.00');

    expect(sliders[AUTO_TRADE]).toHaveAttribute('aria-valuenow', '8');
    expect(sliders[MANUAL]).toHaveAttribute('aria-valuenow', '40');
    expect(sliders[MANUAL]).toHaveAttribute('aria-valuemax', '100');
  });
});

describe('getAutoTradeSizeLimit', () => {
  it.each([
    ['15.00', 15],
    ['250', 100],
    [undefined, 100],
    [null, 100],
  ])('reads %s as %i percent', (maxPositionSize, limit) => {
    expect(getAutoTradeSizeLimit(maxPositionSize)).toBe(limit);
  });
});
