import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const infoMock = vi.fn();
const successMock = vi.fn();
const warningMock = vi.fn();
const errorMock = vi.fn();

let socketHandler: ((payload: unknown) => void) | null = null;

let setupToastsEnabled = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: { defaultValue?: string; symbol?: string; setupType?: string; direction?: string }) => {
      if (opts?.symbol) return `${opts.symbol} ${opts.setupType ?? ''}${opts.direction ?? ''}`.trim();
      return opts?.defaultValue ?? _key;
    },
  }),
}));

vi.mock('./useToast', () => ({
  useToast: () => ({
    info: infoMock,
    success: successMock,
    warning: warningMock,
    error: errorMock,
  }),
}));

vi.mock('./useBackendAuth', () => ({
  useBackendAuth: () => ({ currentUser: { id: 'u1' } }),
}));

vi.mock('../store/preferencesStore', () => ({
  useUIPref: <T,>(_key: string, _defaultValue: T): [T, (v: T) => void] => [
    setupToastsEnabled as unknown as T,
    () => undefined,
  ],
}));

vi.mock('./socket', () => ({
  useUserChannelSubscription: () => undefined,
  useSocketEvent: (event: string, handler: (payload: unknown) => void, enabled?: boolean) => {
    if (event === 'setup-detected' && enabled !== false) {
      socketHandler = handler;
    }
  },
}));

vi.mock('./useStrategyName', () => ({
  useStrategyName: () => (strategyId: string) => `name of ${strategyId}`,
}));

import type { SetupDetectedPayload } from '@marketmind/types';
import { useSetupToasts } from './useSetupToasts';

const detectedSetup = (direction: 'LONG' | 'SHORT'): SetupDetectedPayload => ({
  symbol: 'BTCUSDT',
  interval: '4h',
  setup: {
    id: 'signal-1',
    setupType: 'strong-candle-breakout',
    direction,
    entryPrice: 100,
    stopLoss: 95,
    takeProfit: null,
    detectedAt: new Date(0),
  },
});

describe('useSetupToasts', () => {
  beforeEach(() => {
    socketHandler = null;
    infoMock.mockClear();
    setupToastsEnabled = true;
  });
  afterEach(() => {
    socketHandler = null;
  });

  it('subscribes to setup-detected socket events', () => {
    renderHook(() => useSetupToasts());
    expect(socketHandler).not.toBeNull();
  });

  it('names the strategy and the direction of the payload the server sends', () => {
    renderHook(() => useSetupToasts());
    socketHandler?.(detectedSetup('LONG'));
    socketHandler?.(detectedSetup('SHORT'));
    expect(infoMock.mock.calls.map(([, body]) => body)).toEqual([
      'BTCUSDT name of strong-candle-breakout ↑',
      'BTCUSDT name of strong-candle-breakout ↓',
    ]);
  });

  it('does NOT fire toast when setupToastsEnabled=false', () => {
    setupToastsEnabled = false;
    renderHook(() => useSetupToasts());
    socketHandler?.(detectedSetup('LONG'));
    expect(infoMock).not.toHaveBeenCalled();
  });
});
