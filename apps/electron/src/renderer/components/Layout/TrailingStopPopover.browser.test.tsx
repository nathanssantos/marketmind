import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { ColorModeProvider } from '@renderer/components/ui/color-mode';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';

vi.mock('react-i18next', async () => {
  const { default: english } = await import('@renderer/locales/en/translation.json');
  const textAt = (key: string): string =>
    String(key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], english));
  return { useTranslation: () => ({ t: textAt, i18n: { language: 'en' } }) };
});
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: 'w1' } }) }));
vi.mock('@renderer/hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }) }));
vi.mock('@renderer/components/Chart/TimeframeSelector', () => ({ TimeframeSelector: () => null }));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    useUtils: () => ({}),
    auth: { me: { useQuery: () => ({ data: { id: 'u' }, isLoading: false, error: null }) } },
    preferences: {
      getByCategory: { useQuery: () => ({ data: {}, isLoading: false, isSuccess: true, error: null }) },
      set: { useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) },
    },
    trading: {
      getSymbolTrailingConfig: { useQuery: () => ({ data: { useIndividualConfig: true, trailingStopEnabled: true } }) },
      updateSymbolTrailingConfig: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
    autoTrading: { getConfig: { useQuery: () => ({ data: { trailingStopEnabled: true } }) } },
  },
}));

import { TrailingStopPopover } from './TrailingStopPopover';

const WINDOW = { width: 1440, height: 900 };
const TICKET_ROW = { position: 'fixed', left: 994, top: 404, width: 439 } as const;
const TRIGGER = { display: 'block', width: '100%', height: 24 } as const;
const OPEN_TRAILING_STOP = 'open trailing stop';
const CONTROLS = 'button, [role="slider"], [data-scope="switch"][data-part="control"]';

const scrollToTheEnd = (panel: Element): void => {
  for (const element of [panel, ...panel.querySelectorAll('*')]) {
    if (getComputedStyle(element).overflowY === 'auto') element.scrollTop = element.scrollHeight;
  }
};

describe('the trailing stop panel opened from the ticket', () => {
  it('scrolls until its last control can be clicked', async () => {
    await page.viewport(WINDOW.width, WINDOW.height);
    render(
      <ChakraProvider value={system}>
        <ColorModeProvider>
          <div style={TICKET_ROW}>
            <TrailingStopPopover symbol="BTCUSDT" triggerElement={<button type="button" style={TRIGGER}>{OPEN_TRAILING_STOP}</button>} />
          </div>
        </ColorModeProvider>
      </ChakraProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: OPEN_TRAILING_STOP }));
    const panel = await screen.findByRole('dialog');
    const lastControl = [...panel.querySelectorAll(CONTROLS)].at(-1)!;

    await waitFor(() => {
      scrollToTheEnd(panel);
      const box = lastControl.getBoundingClientRect();
      const painted = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      expect(lastControl.contains(painted)).toBe(true);
    });
  });
});
