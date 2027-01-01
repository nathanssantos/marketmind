import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { isInsideViewport, isWhatThePointerHits } from '../../../tests/utils/dialogPointer';
import { addLineForPosition } from '../../utils/positionNotice';
import { toaster } from '../../utils/toaster';
import { DialogShell } from '../ui/dialog-shell';
import { ToastShelf } from './ToastShelf';

const EDGE_OFFSET_PX = 16;
const SHORT_VIEWPORT = { width: 1280, height: 600 };
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const REFUSAL = 'Stop loss was not placed: [-2019] Margin is insufficient.';
const TARGET_REFUSAL = 'Take profit was not placed: Order would immediately trigger.';
const FIRST_SIX = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT'];
const SEVENTH = 'DOGEUSDT';
const ALL_NEWEST_FIRST = [...FIRST_SIX, SEVENTH].reverse();

const TWELVE = Array.from({ length: 12 }, (_, index) => `COIN${index + 1}USDT`);
const NEWEST_OF_TWELVE = 'COIN12USDT';
const LONG_ONE_OF_TWELVE = 'COIN6USDT';
const OLDEST_OF_TWELVE = 'COIN1USDT';
const LONG_REFUSAL = Array.from({ length: 8 }, (_, index) => `${index + 1}. ${REFUSAL}`).join('\n');

const refuseProtectionOf = (symbol: string, description = REFUSAL): void => {
  act(() => {
    addLineForPosition({ kind: 'entry-protection', positionId: symbol, title: `${symbol} without protection`, description, symbol });
  });
};

const noticeOf = async (symbol: string): Promise<HTMLElement> => {
  const title = await screen.findByText(`${symbol} without protection`);
  return title.closest('div:has(button)') as HTMLElement;
};

const columnOf = (notice: HTMLElement): HTMLElement => notice.closest('[role="region"]') as HTMLElement;

const showTwelve = async (): Promise<HTMLElement> => {
  await page.viewport(SHORT_VIEWPORT.width, SHORT_VIEWPORT.height);
  TWELVE.forEach((symbol) => refuseProtectionOf(symbol, symbol === LONG_ONE_OF_TWELVE ? LONG_REFUSAL : REFUSAL));
  return columnOf(await noticeOf(NEWEST_OF_TWELVE));
};

const closeNoticeOf = async (symbol: string): Promise<void> => {
  await userEvent.click(within(await noticeOf(symbol)).getByRole('button', { hidden: true }));
  await waitFor(() => expect(screen.queryByText(`${symbol} without protection`)).not.toBeInTheDocument());
};

const expectReadable = async (symbol: string, text: string): Promise<void> => {
  const notice = await noticeOf(symbol);
  const title = within(notice).getByText(`${symbol} without protection`);
  const description = within(notice).getByText(text, { normalizer: (raw) => raw });
  await waitFor(() => {
    for (const element of [title, description]) {
      expect(isInsideViewport(element)).toBe(true);
      expect(isWhatThePointerHits(element)).toBe(true);
    }
  });
};

describe('notices that stay until closed', () => {
  beforeEach(async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
    render(
      <ChakraProvider value={system}>
        <ToastShelf />
      </ChakraProvider>,
    );
  });

  afterEach(() => {
    act(() => {
      toaster.remove();
    });
  });

  it('shows the seventh in front, and a click closes each one', async () => {
    FIRST_SIX.forEach((symbol) => refuseProtectionOf(symbol));
    refuseProtectionOf(SEVENTH);

    for (const symbol of ALL_NEWEST_FIRST) {
      await expectReadable(symbol, REFUSAL);
      await userEvent.click(within(await noticeOf(symbol)).getByRole('button', { hidden: true }));
      await waitFor(() => expect(screen.queryByText(`${symbol} without protection`)).not.toBeInTheDocument());
    }
    expect(toaster.getVisibleToasts()).toEqual([]);
  });

  it('brings a notice behind the others to the front when it gets a new line', async () => {
    FIRST_SIX.forEach((symbol) => refuseProtectionOf(symbol));

    refuseProtectionOf('BTCUSDT', TARGET_REFUSAL);

    const bothRefusals = `${REFUSAL}\n${TARGET_REFUSAL}`;
    await expectReadable('BTCUSDT', bothRefusals);
    expect(await noticeOf('BTCUSDT')).toHaveTextContent(bothRefusals, { normalizeWhitespace: false });
  });

  it('keeps a single notice at the bottom right corner', async () => {
    refuseProtectionOf('BTCUSDT');

    const { right, bottom } = (await noticeOf('BTCUSDT')).getBoundingClientRect();

    expect(right).toBe(DESKTOP_VIEWPORT.width - EDGE_OFFSET_PX);
    expect(bottom).toBe(DESKTOP_VIEWPORT.height - EDGE_OFFSET_PX);
  });

  it('shows the newest of twelve in a short window and scrolls to the oldest, and a click closes the oldest, the long one and the newest', async () => {
    const column = await showTwelve();
    await expectReadable(NEWEST_OF_TWELVE, REFUSAL);

    await userEvent.wheel(await noticeOf(NEWEST_OF_TWELVE), { delta: { y: 5000 } });
    await waitFor(() => expect(column.scrollTop).toBeGreaterThan(0));
    await expectReadable(OLDEST_OF_TWELVE, REFUSAL);

    for (const symbol of [OLDEST_OF_TWELVE, LONG_ONE_OF_TWELVE, NEWEST_OF_TWELVE]) await closeNoticeOf(symbol);
    expect(toaster.getVisibleToasts()).toHaveLength(TWELVE.length - 3);
  });

  it('goes back to the newest when a notice arrives while the column is scrolled down', async () => {
    const column = await showTwelve();
    await userEvent.hover(document.body, { position: { x: 5, y: 5 } });
    column.scrollTop = column.scrollHeight;
    expect(column.scrollTop).toBeGreaterThan(0);

    refuseProtectionOf(SEVENTH);

    await expectReadable(SEVENTH, REFUSAL);
    expect(column.scrollTop).toBe(0);
  });

  it('stays where the pointer is reading and goes to the newest when it leaves', async () => {
    const column = await showTwelve();
    await userEvent.wheel(await noticeOf(NEWEST_OF_TWELVE), { delta: { y: 5000 } });
    await waitFor(() => expect(isInsideViewport(screen.getByText(`${OLDEST_OF_TWELVE} without protection`))).toBe(true));
    const reading = await noticeOf(OLDEST_OF_TWELVE);
    await userEvent.hover(reading);
    const topBefore = reading.getBoundingClientRect().top;

    refuseProtectionOf(SEVENTH);
    await noticeOf(SEVENTH);

    expect(column.scrollTop).toBeGreaterThan(0);
    expect(reading.getBoundingClientRect().top).toBeCloseTo(topBefore, 0);

    await userEvent.hover(document.body, { position: { x: 5, y: 5 } });
    await expectReadable(SEVENTH, REFUSAL);
  });
});

describe('what is under and around the notices', () => {
  const clicksUnder = vi.fn();
  const closeDialog = vi.fn();

  const renderApp = ({ isDialogOpen }: { isDialogOpen: boolean }): void => {
    render(
      <ChakraProvider value={system}>
        <div data-testid="app" style={{ position: 'fixed', inset: 0 }} onClick={clicksUnder} />
        <DialogShell isOpen={isDialogOpen} onClose={closeDialog} title="Open dialog">
          <input aria-label="Quantity" />
        </DialogShell>
        <ToastShelf />
      </ChakraProvider>,
    );
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
  });

  afterEach(() => {
    act(() => {
      toaster.remove();
    });
  });

  const clickAppAt = async (x: number, y: number): Promise<void> => {
    const app = screen.getByTestId('app');
    expect(document.elementFromPoint(x, y)).toBe(app);
    await userEvent.click(app, { position: { x, y } });
  };

  it('lets a click on the empty corner through before any notice and after the last one is closed', async () => {
    renderApp({ isDialogOpen: false });
    const corner = [DESKTOP_VIEWPORT.width - 5, DESKTOP_VIEWPORT.height - 5] as const;

    await clickAppAt(...corner);
    refuseProtectionOf('BTCUSDT');
    await closeNoticeOf('BTCUSDT');
    await clickAppAt(...corner);

    expect(clicksUnder).toHaveBeenCalledTimes(2);
  });

  it('lets a click beside a narrow notice through', async () => {
    renderApp({ isDialogOpen: false });
    refuseProtectionOf('BTCUSDT', LONG_REFUSAL);
    refuseProtectionOf('ETHUSDT', 'Refused.');
    const wide = (await noticeOf('BTCUSDT')).getBoundingClientRect();
    const narrow = (await noticeOf('ETHUSDT')).getBoundingClientRect();
    expect(narrow.left - wide.left).toBeGreaterThan(20);

    await clickAppAt(Math.round(wide.left + 5), Math.round(narrow.top + narrow.height / 2));

    expect(clicksUnder).toHaveBeenCalledTimes(1);
  });

  it('closes a notice over an open dialog without closing the dialog, also after the column was empty', async () => {
    renderApp({ isDialogOpen: true });
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(document.body.style.pointerEvents).toBe('none'));

    for (const symbol of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']) {
      refuseProtectionOf(symbol);
      await expectReadable(symbol, REFUSAL);
      await closeNoticeOf(symbol);
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      expect(closeDialog, `after closing ${symbol}`).not.toHaveBeenCalled();
    }
  });
});
