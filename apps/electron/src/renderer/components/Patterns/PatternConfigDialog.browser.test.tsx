import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { findSettledDialog, isInsideViewport, isWhatThePointerHits, listOpenedBy } from '../../../tests/utils/dialogPointer';
import { PatternConfigDialog } from './PatternConfigDialog';

const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const initialViewport = { width: window.innerWidth, height: window.innerHeight };

const CATEGORY = 'chart.patterns.categories';
const SENTIMENT = 'chart.patterns.sentiments';
const BAR_COUNT = 'chart.patterns.barCount';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: { count?: number }) => (values?.count ? `${key} ${values.count}` : key) }),
}));

const SELECTS = [
  {
    field: 'category',
    initial: `${CATEGORY}.reversal-single`,
    options: ['reversal-single', 'reversal-multi', 'continuation', 'indecision'].map((category) => `${CATEGORY}.${category}`),
    pick: `${CATEGORY}.continuation`,
  },
  {
    field: 'sentiment',
    initial: `${SENTIMENT}.bullish`,
    options: ['bullish', 'bearish', 'neutral'].map((sentiment) => `${SENTIMENT}.${sentiment}`),
    pick: `${SENTIMENT}.bearish`,
  },
  {
    field: 'bars',
    initial: `${BAR_COUNT} 1`,
    options: [1, 2, 3, 4, 5].map((count) => `${BAR_COUNT} ${count}`),
    pick: `${BAR_COUNT} 3`,
  },
];

const renderDialog = async () => {
  const onClose = vi.fn();
  const { container } = render(
    <ChakraProvider value={system}>
      <PatternConfigDialog isOpen onClose={onClose} mode="create" onSubmit={vi.fn()} />
    </ChakraProvider>,
  );
  await findSettledDialog(container);
  return { onClose };
};

const triggerShowing = (label: string) =>
  screen.getByRole('button', { name: (name) => name.startsWith(label) });

describe('PatternConfigDialog selects', () => {
  beforeAll(async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
  });

  afterAll(async () => {
    await page.viewport(initialViewport.width, initialViewport.height);
  });

  it.each(SELECTS)('shows every $field option under the pointer, inside the window, and picks one with a click', async ({ initial, options, pick }) => {
    await renderDialog();
    const trigger = triggerShowing(initial);

    await userEvent.click(trigger);

    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(options.length));
    for (const label of options) {
      const option = screen.getByRole('option', { name: label });
      await waitFor(() => expect(isWhatThePointerHits(option), `"${label}" is not what the pointer hits`).toBe(true));
    }
    expect(isInsideViewport(listOpenedBy(trigger))).toBe(true);

    await userEvent.click(screen.getByRole('option', { name: pick }));

    expect(trigger).toHaveTextContent(pick);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('leaves the footer buttons working after a list was used', async () => {
    const { onClose } = await renderDialog();

    await userEvent.click(triggerShowing(`${SENTIMENT}.bullish`));
    await userEvent.click(screen.getByRole('option', { name: `${SENTIMENT}.neutral` }));
    await userEvent.click(screen.getByRole('button', { name: 'common.cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
