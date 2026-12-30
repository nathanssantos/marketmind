import { fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ScalpingDashboard } from './ScalpingDashboard';

const start = vi.fn();
const stop = vi.fn();
const toastError = vi.fn();
const session = { isRunning: false };

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ error: toastError }) }));
vi.mock('@renderer/hooks/useScalpingSignals', () => ({ useScalpingSignals: () => ({ signals: [] }) }));
vi.mock('../OrderFlow/OrderFlowMetrics', () => ({ OrderFlowMetrics: () => null }));
vi.mock('@renderer/hooks/useBackendScalping', () => ({
  useBackendScalping: () => ({
    config: { data: null },
    status: { data: session },
    start: { mutate: start },
    stop: { mutate: stop },
    resetCircuitBreaker: { mutate: vi.fn() },
    upsertConfig: { mutate: vi.fn(), isPending: false },
  }),
}));

const press = (label: string, isLiveWallet: boolean) => {
  render(
    <ChakraProvider value={defaultSystem}>
      <ScalpingDashboard walletId="wallet-1" symbol="BTCUSDT" isLiveWallet={isLiveWallet} onConfigClick={vi.fn()} />
    </ChakraProvider>
  );
  fireEvent.click(screen.getByText(label));
};

describe('ScalpingDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.isRunning = false;
  });

  it('starts on a wallet that is not live', () => {
    press('common.start', false);

    expect(start).toHaveBeenCalledWith({ walletId: 'wallet-1' });
  });

  it('does not start on a live wallet and says why', () => {
    press('common.start', true);

    expect(start).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith('scalping.startFailed', 'scalping.liveOff');
  });

  it('still stops on a live wallet', () => {
    session.isRunning = true;
    press('common.stop', true);

    expect(stop).toHaveBeenCalledWith({ walletId: 'wallet-1' });
  });
});
