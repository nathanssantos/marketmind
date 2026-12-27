import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { AppNotificationPayload, NoticeTranslation, RiskAlertPayload, StreamReconnectedPayload } from '@marketmind/types';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '@marketmind/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { socketHandlers, queryUtils } = vi.hoisted(() => {
  const utilsThatIgnoreCalls: unknown = new Proxy(() => undefined, {
    get: (_target, key) => (key === 'then' ? undefined : utilsThatIgnoreCalls),
  });
  return { socketHandlers: new Map<string, Set<(payload: unknown) => void>>(), queryUtils: utilsThatIgnoreCalls };
});

vi.unmock('react-i18next');

vi.mock('../services/socketBus', () => ({
  socketBus: {
    on: (event: string, handler: (payload: unknown) => void) => {
      const handlers = socketHandlers.get(event) ?? new Set();
      handlers.add(handler);
      socketHandlers.set(event, handlers);
      return () => {
        handlers.delete(handler);
      };
    },
    emit: vi.fn(),
    subscribeRoom: () => () => undefined,
    getSocket: () => null,
  },
}));

vi.mock('../utils/trpc', () => ({
  trpc: {
    useUtils: () => queryUtils,
    trading: {
      getTradeExecutions: { useQuery: () => ({ data: [] }) },
      getOrders: { useQuery: () => ({ data: [] }) },
    },
  },
}));

import { changeLanguageLazy } from '../i18n';
import { toaster } from '../utils/toaster';
import { RealtimeTradingSyncProvider } from './RealtimeTradingSyncContext';

const WALLET_ID = 'wallet-1';
const EXCHANGE_REASON = 'binance -2021: Order would immediately trigger. {{raw}} $t(common.close)';

const STOP_NOT_MOVED: NoticeTranslation = {
  key: 'stopNotMoved',
  params: { symbol: 'BTCUSDT', from: '90000', to: '91000.5', reason: EXCHANGE_REASON },
};
const LEFTOVER_CLOSED: NoticeTranslation = { key: 'leftoverClosed', params: { symbol: 'BTCUSDT', quantity: '0.001' } };
const KEY_FROM_A_NEWER_BACKEND = { key: 'notInThisApp', params: { symbol: 'BTCUSDT' } } as unknown as NoticeTranslation;

const ENGLISH_NOTIFICATION: AppNotificationPayload = { type: 'warning', title: 'English title', message: 'English message' };
const ENGLISH_ALERT: RiskAlertPayload = {
  type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
  level: RISK_ALERT_LEVELS.WARNING,
  symbol: 'BTCUSDT',
  message: 'English message',
  timestamp: 1,
};

const renderRealtimeSync = (): void => {
  render(
    <ChakraProvider value={defaultSystem}>
      <QueryClientProvider client={new QueryClient()}>
        <RealtimeTradingSyncProvider walletId={WALLET_ID} allWalletIds={[WALLET_ID]}>
          <div />
        </RealtimeTradingSyncProvider>
      </QueryClientProvider>
    </ChakraProvider>,
  );
};

const receive = (event: 'notification' | 'risk:alert' | 'stream:reconnected', payload: AppNotificationPayload | RiskAlertPayload | StreamReconnectedPayload): void => {
  act(() => {
    for (const handler of socketHandlers.get(event) ?? []) handler(payload);
  });
};

const switchLanguageTo = async (language: string): Promise<void> => {
  await act(async () => {
    await changeLanguageLazy(language);
  });
};

describe('RealtimeTradingSyncProvider — notices in the app language', () => {
  afterEach(async () => {
    act(() => {
      toaster.remove();
    });
    await switchLanguageTo('en');
    socketHandlers.clear();
  });

  it.each([
    [
      'a connection that dropped',
      { source: 'user', reason: 'reconnected', down: { from: 0, to: 45_000 } },
      'Conexão com a Binance restabelecida',
      'A conexão com a Binance caiu por 45 segundos. Os dados foram atualizados.',
    ],
    [
      'a session that expired',
      { source: 'user', reason: 'listenkey_expired' },
      'Sessão da Binance renovada',
      'A sessão da Binance expirou e foi renovada. Os dados foram atualizados.',
    ],
  ] satisfies Array<[string, StreamReconnectedPayload, string, string]>)('tells in Portuguese of %s', async (_what, payload, title, description) => {
    await switchLanguageTo('pt');
    renderRealtimeSync();

    receive('stream:reconnected', payload);

    expect(toaster.getVisibleToasts()).toEqual([expect.objectContaining({ type: 'info', title, description })]);
  });

  it('shows a risk alert in Portuguese and keeps the reason of the exchange as it came', async () => {
    await switchLanguageTo('pt');
    renderRealtimeSync();

    receive('risk:alert', { ...ENGLISH_ALERT, translation: STOP_NOT_MOVED });

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({
        type: 'error',
        title: 'Stop Loss não movido',
        description: `BTCUSDT: o Stop Loss não foi movido para 91000.5 e continua em 90000. Motivo: ${EXCHANGE_REASON}`,
        meta: { symbol: 'BTCUSDT' },
      }),
    ]);
  });

  it('shows a notification in the language chosen after the app opened', async () => {
    renderRealtimeSync();
    await switchLanguageTo('es');

    receive('notification', { ...ENGLISH_NOTIFICATION, translation: LEFTOVER_CLOSED });

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({
        type: 'warning',
        title: 'Resto de la posición cerrado',
        description: 'BTCUSDT: el resto de 0.001 que quedó tras el cierre se cerró a mercado.',
      }),
    ]);
  });

  it.each([
    ['has no translation', undefined],
    ['has a key this app does not know', KEY_FROM_A_NEWER_BACKEND],
  ])('shows the English text when a notification %s', async (_case, translation) => {
    await switchLanguageTo('pt');
    renderRealtimeSync();

    receive('notification', { ...ENGLISH_NOTIFICATION, translation });

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({ title: 'English title', description: 'English message' }),
    ]);
  });

  it.each([
    ['has no translation', undefined],
    ['has a key this app does not know', KEY_FROM_A_NEWER_BACKEND],
  ])('keeps the usual title and the English message when a risk alert %s', async (_case, translation) => {
    await switchLanguageTo('pt');
    renderRealtimeSync();

    receive('risk:alert', { ...ENGLISH_ALERT, translation });

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({ title: 'Ordem de proteção não enviada', description: 'English message' }),
    ]);
  });
});
