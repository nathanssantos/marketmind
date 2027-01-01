import { generateNewOrderId, getOrderIdPrefix } from 'binance';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../logging/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { BinanceIpBannedError, BinanceNetworkOutageError } from '../../binance/binance-api-cache';
import {
  SUBMIT_OUTCOME_LOOKUP,
  SubmitOutcomeUnreadError,
  generateFuturesClientOrderId,
  isFuturesClientOrderIdIssuedByTheApp,
  isSubmitOutcomeUnknown,
  submitRecoveringUnknownOutcome,
} from '../submit-outcome-recovery';

const BINANCE_CLIENT_ID_PATTERN = /^[.A-Z:/a-z0-9_-]{1,36}$/;
const CLIENT_ORDER_ID = 'x-15PC4ZJyclientOrderId';
const PLACED_ORDER = { orderId: 9001 };

const answerLost = (): Error => Object.assign(new Error('timeout of 300000ms exceeded'), { code: 'ECONNABORTED', request: {} });
const exchangeRejection = (code: number, msg: string) => ({ code, message: msg, body: { code, msg } });

describe('generateFuturesClientOrderId', () => {
  it('produces an id Binance accepts as a client order id', () => {
    expect(generateFuturesClientOrderId()).toMatch(BINANCE_CLIENT_ID_PATTERN);
  });

  it('produces a different id for every order', () => {
    expect(generateFuturesClientOrderId()).not.toBe(generateFuturesClientOrderId());
  });
});

describe('isFuturesClientOrderIdIssuedByTheApp', () => {
  it.each(['usdm', 'usdmtest'] as const)('recognises the id the SDK writes on a %s order sent without one', (network) => {
    expect(isFuturesClientOrderIdIssuedByTheApp(generateNewOrderId(network))).toBe(true);
  });

  it('recognises the id the app generates for its own orders', () => {
    expect(isFuturesClientOrderIdIssuedByTheApp(generateFuturesClientOrderId())).toBe(true);
  });

  it('recognises an id that carries the second prefix the SDK accepts', () => {
    const firstPrefix = getOrderIdPrefix('usdm', 'v1');
    const secondPrefix = getOrderIdPrefix('usdm', 'v2');
    const clientOrderId = generateNewOrderId('usdm').replace(firstPrefix, secondPrefix);

    expect(secondPrefix).not.toBe(firstPrefix);
    expect(clientOrderId).toContain(secondPrefix);
    expect(isFuturesClientOrderIdIssuedByTheApp(clientOrderId)).toBe(true);
  });

  it.each([
    ['an id Binance assigns on the web', 'web_Hk3nYq8LxT2vB7mZ'],
    ['an id Binance assigns on the iOS app', 'ios_Hk3nYq8LxT2vB7mZ'],
    ['an id Binance assigns on the Android app', 'android_Hk3nYq8LxT2vB7mZ'],
    ['an id the SDK writes on a spot order', generateNewOrderId('spot')],
    ['an empty id', ''],
    ['a missing id', undefined],
    ['a null id', null],
  ])('does not recognise %s', (_label, clientOrderId) => {
    expect(isFuturesClientOrderIdIssuedByTheApp(clientOrderId)).toBe(false);
  });
});

describe('isSubmitOutcomeUnknown', () => {
  it.each([
    ['a request that got no response', answerLost()],
    ['a socket reset', Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })],
    ['an error thrown as plain text', 'socket hang up'],
    ['a gateway error page with no exchange code', { code: undefined, message: undefined, body: '<html>502 Bad Gateway</html>' }],
    ['an HTTP status in place of an exchange code', { code: 503, message: 'Service Unavailable' }],
    ['an unlisted code whose text says the execution status is unknown', exchangeRejection(-1099, 'Send status unknown; execution status unknown.')],
    ['an unlisted code whose text reports an unknown error', exchangeRejection(-1099, 'Unknown error, please check your request or try again later.')],
  ])('treats %s as an unknown outcome', (_label, error) => {
    expect(isSubmitOutcomeUnknown(error)).toBe(true);
  });

  it.each([-1000, -1001, -1006, -1007])('treats exchange code %i as an unknown outcome whatever its text', (code) => {
    expect(isSubmitOutcomeUnknown({ code, message: 'Please try again.' })).toBe(true);
  });

  it.each([
    ['insufficient margin', exchangeRejection(-2019, 'Margin is insufficient.')],
    ['an order that would trigger immediately', exchangeRejection(-2021, 'Order would immediately trigger.')],
    ['a rejection that only carries the code in the body', { body: { code: -1111, msg: 'Precision is over the maximum defined for this asset.' } }],
    ['a rate limit ban', exchangeRejection(-1003, 'Too many requests.')],
    ['a request blocked by the local IP ban guard', new BinanceIpBannedError(30)],
    ['a request blocked by the local network outage guard', new BinanceNetworkOutageError()],
  ])('treats %s as a definite failure', (_label, error) => {
    expect(isSubmitOutcomeUnknown(error)).toBe(false);
  });
});

describe('submitRecoveringUnknownOutcome', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the answer of the submit and does not look the order up', async () => {
    const findSubmitted = vi.fn();

    const placed = await submitRecoveringUnknownOutcome({ clientOrderId: CLIENT_ORDER_ID, submit: async () => PLACED_ORDER, findSubmitted });

    expect(placed).toBe(PLACED_ORDER);
    expect(findSubmitted).not.toHaveBeenCalled();
  });

  it('rethrows a definite rejection at once, without a lookup', async () => {
    const rejection = exchangeRejection(-2019, 'Margin is insufficient.');
    const findSubmitted = vi.fn();

    const failure = await submitRecoveringUnknownOutcome({
      clientOrderId: CLIENT_ORDER_ID,
      submit: async () => { throw rejection; },
      findSubmitted,
    }).catch((error: unknown) => error);

    expect(failure).toBe(rejection);
    expect(findSubmitted).not.toHaveBeenCalled();
  });

  it('returns the order found by client id when the answer was lost', async () => {
    const placed = await submitRecoveringUnknownOutcome({
      clientOrderId: CLIENT_ORDER_ID,
      submit: async () => { throw answerLost(); },
      findSubmitted: async () => PLACED_ORDER,
    });

    expect(placed).toBe(PLACED_ORDER);
  });

  it('keeps looking for an order that reaches the exchange late', async () => {
    const findSubmitted = vi.fn<() => Promise<typeof PLACED_ORDER | null>>()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(answerLost())
      .mockResolvedValueOnce(PLACED_ORDER);

    const pending = submitRecoveringUnknownOutcome({
      clientOrderId: CLIENT_ORDER_ID,
      submit: async () => { throw answerLost(); },
      findSubmitted,
    });
    await vi.advanceTimersByTimeAsync(SUBMIT_OUTCOME_LOOKUP.RETRY_DELAY_MS * (SUBMIT_OUTCOME_LOOKUP.MAX_ATTEMPTS - 1));

    expect(await pending).toBe(PLACED_ORDER);
    expect(findSubmitted).toHaveBeenCalledTimes(SUBMIT_OUTCOME_LOOKUP.MAX_ATTEMPTS);
  });

  it('rethrows the submit error when the order is never found', async () => {
    const submitError = answerLost();
    const findSubmitted = vi.fn<() => Promise<typeof PLACED_ORDER | null>>().mockResolvedValue(null);

    const settled = submitRecoveringUnknownOutcome({
      clientOrderId: CLIENT_ORDER_ID,
      submit: async () => { throw submitError; },
      findSubmitted,
    }).catch((error: unknown) => error);
    await vi.runAllTimersAsync();

    expect(await settled).toBe(submitError);
    expect(findSubmitted).toHaveBeenCalledTimes(SUBMIT_OUTCOME_LOOKUP.MAX_ATTEMPTS);
  });

  it('says that the order may have been placed when every lookup fails', async () => {
    const submitError = answerLost();
    const lookupError = new Error('lookup failed');

    const settled = submitRecoveringUnknownOutcome({
      clientOrderId: CLIENT_ORDER_ID,
      submit: async () => { throw submitError; },
      findSubmitted: async () => { throw lookupError; },
    }).catch((error: unknown) => error);
    await vi.runAllTimersAsync();

    expect(await settled).toBeInstanceOf(SubmitOutcomeUnreadError);
    expect(await settled).toMatchObject({ clientOrderId: CLIENT_ORDER_ID, cause: submitError });
  });
});
