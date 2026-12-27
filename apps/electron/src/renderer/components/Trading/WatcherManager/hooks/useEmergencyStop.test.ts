import type { EmergencyStopProblem } from '@marketmind/types';
import { renderHook } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { createInstance } from 'i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@renderer/locales/en/translation.json';
import es from '@renderer/locales/es/translation.json';
import fr from '@renderer/locales/fr/translation.json';
import pt from '@renderer/locales/pt/translation.json';
import { useEmergencyStop } from './useEmergencyStop';

const LOCALES = { en, es, fr, pt };
const WALLET_ID = 'wallet-1';
const NOTICE_ID = `emergency-stop:${WALLET_ID}`;

const toaster = vi.hoisted(() => ({ create: vi.fn(), dismiss: vi.fn(), remove: vi.fn(), isVisible: vi.fn() }));
const translation = vi.hoisted(() => ({ t: ((key: string) => key) as (key: string, options?: Record<string, unknown>) => string }));

vi.mock('@renderer/utils/toaster', () => ({ toaster }));
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

const translateWith = async (language: keyof typeof LOCALES): Promise<void> => {
  const i18n = createInstance();
  await i18n.init({ lng: language, resources: { [language]: { translation: LOCALES[language] } }, interpolation: { escapeValue: false } });
  translation.t = i18n.t as typeof translation.t;
};

const EVERY_PROBLEM: EmergencyStopProblem[] = [
  { code: 'automationNotStopped', params: { reason: 'REASON' } },
  { code: 'positionNotClosed', params: { symbol: 'BTCUSDT', reason: 'REASON' } },
  { code: 'positionPartlyClosed', params: { symbol: 'BTCUSDT', executed: '0.004', quantity: '0.01' } },
  { code: 'closeNotConfirmed', params: { symbol: 'BTCUSDT' } },
  { code: 'orderNotCancelled', params: { symbol: 'BTCUSDT', reason: 'REASON' } },
  { code: 'ordersNotReadable', params: { reason: 'REASON' } },
  { code: 'positionsNotReadable', params: { reason: 'REASON' } },
  { code: 'exitPriceNotFound', params: { symbol: 'BTCUSDT' } },
  { code: 'entryStillInProgress', params: { symbol: 'BTCUSDT' } },
  { code: 'entryOutcomeUnknown', params: { symbol: 'BTCUSDT' } },
  { code: 'spotPositionsNotClosed', params: {} },
];

const unfinished = (problems: EmergencyStopProblem[], errors: string[]) => ({ success: false, watchersStopped: 1, positionsClosed: 0, errors, problems });

const run = async (emergencyStop: () => Promise<unknown>) => {
  const onFinished = vi.fn();
  const { result } = renderHook(() => useEmergencyStop({ walletId: WALLET_ID, emergencyStop: emergencyStop as Parameters<typeof useEmergencyStop>[0]['emergencyStop'], onFinished }));
  await result.current();
  return { onFinished };
};

describe('useEmergencyStop', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    toaster.isVisible.mockReturnValue(false);
    await translateWith('en');
  });

  it('closes the confirmation and shows nothing when everything was stopped', async () => {
    const { onFinished } = await run(async () => ({ success: true, watchersStopped: 1, positionsClosed: 1, errors: [], problems: [] }));

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(toaster.create).not.toHaveBeenCalled();
  });

  it('removes the notice of an earlier run once everything was stopped', async () => {
    toaster.isVisible.mockReturnValue(true);

    await run(async () => ({ success: true, watchersStopped: 0, positionsClosed: 1, errors: [], problems: [] }));

    expect(toaster.dismiss).toHaveBeenCalledWith(NOTICE_ID);
  });

  it('keeps the confirmation open and one notice until closed when something is unfinished', async () => {
    const { onFinished } = await run(async () => unfinished(EVERY_PROBLEM.slice(1, 4), ['a', 'b', 'c']));

    expect(onFinished).not.toHaveBeenCalled();
    expect(toaster.create).toHaveBeenCalledTimes(1);
    expect(toaster.create).toHaveBeenCalledWith({
      id: NOTICE_ID,
      type: 'error',
      title: 'Emergency stop did not finish',
      description: 'BTCUSDT was not closed: REASON\nOnly 0.004 of 0.01 BTCUSDT was closed. The rest is still open on the exchange.\nThe close of BTCUSDT could not be confirmed. Check it on the exchange.',
      duration: Infinity,
      meta: { symbol: undefined },
    });
  });

  const refusedByTheServer = (code: string, message: string) => TRPCClientError.from({ error: { message, code: -32000, data: { code, httpStatus: 400 } } });

  it.each([
    ['without an answer', new TRPCClientError('Positions not readable')],
    ['with an error of the server', refusedByTheServer('INTERNAL_SERVER_ERROR', 'Positions not readable')],
  ])('says that positions may still be open when the call fails %s, and keeps the confirmation open', async (_kind, error) => {
    const { onFinished } = await run(async () => { throw error; });

    expect(onFinished).not.toHaveBeenCalled();
    expect(toaster.create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Emergency stop did not finish',
      description: 'The emergency stop did not run to the end. Positions and orders may still be open. Check them on the exchange. Reason: Positions not readable',
      duration: Infinity,
    }));
  });

  it('gives only the refusal when an emergency stop is already in progress', async () => {
    await run(async () => { throw refusedByTheServer('CONFLICT', 'An emergency stop for this wallet is already in progress'); });

    expect(toaster.create).toHaveBeenCalledWith(expect.objectContaining({ description: 'An emergency stop for this wallet is already in progress' }));
  });

  it.each(Object.keys(LOCALES) as Array<keyof typeof LOCALES>)('says it in %s when the call fails', async (language) => {
    await translateWith(language);

    await run(async () => { throw new Error('REASON'); });

    expect(toaster.create).toHaveBeenCalledWith(expect.objectContaining({
      description: LOCALES[language].tradingProfiles.emergencyStop.didNotRunToTheEnd.replace('{{reason}}', 'REASON'),
    }));
  });

  it('shows the text of the backend for an unknown code', async () => {
    const unknown = { code: 'somethingNew', params: {} } as unknown as EmergencyStopProblem;

    await run(async () => unfinished([unknown], ['Something new happened']));

    expect(toaster.create).toHaveBeenCalledWith(expect.objectContaining({ description: 'Something new happened' }));
  });

  it.each(Object.keys(LOCALES) as Array<keyof typeof LOCALES>)('has every text in %s, with its values', async (language) => {
    await translateWith(language);

    await run(async () => unfinished(EVERY_PROBLEM, EVERY_PROBLEM.map(() => 'UNTRANSLATED')));

    const [{ title, description }] = toaster.create.mock.calls[0] as [{ title: string; description: string }];
    const lines = description.split('\n');
    expect(title).toBe(LOCALES[language].tradingProfiles.emergencyStop.unfinishedTitle);
    expect(lines).toHaveLength(EVERY_PROBLEM.length);
    EVERY_PROBLEM.forEach(({ params }, index) => {
      for (const value of Object.values(params)) expect(lines[index]).toContain(value);
      expect(lines[index]).not.toMatch(/UNTRANSLATED|\{\{/);
    });
  });
});
