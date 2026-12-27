import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RiskManagementSection } from './RiskManagementSection';

const RISK = 'watcherManager.riskManagement';

describe('RiskManagementSection', () => {
  it('offers only settings the app acts on, without the automatic margin top-up', () => {
    render(
      <ChakraProvider value={defaultSystem}>
        <RiskManagementSection
          maxDrawdownEnabled={false}
          onMaxDrawdownEnabledChange={vi.fn()}
          maxDrawdownPercent={15}
          onMaxDrawdownChange={vi.fn()}
          maxRiskPerStopEnabled={false}
          onMaxRiskPerStopEnabledChange={vi.fn()}
          maxRiskPerStopPercent={2}
          onMaxRiskPerStopChange={vi.fn()}
          autoCancelOrphans={false}
          onAutoCancelOrphansChange={vi.fn()}
          isPending={false}
        />
      </ChakraProvider>,
    );

    expect(screen.getByText(`${RISK}.maxDrawdown.title`)).toBeInTheDocument();
    expect(screen.getByText(`${RISK}.autoCancelOrphans.title`)).toBeInTheDocument();
    expect(screen.queryByText(`${RISK}.marginTopUp.title`)).not.toBeInTheDocument();
  });
});
