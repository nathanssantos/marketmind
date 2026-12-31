import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import type { TradingProfile } from '@marketmind/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { findSettledDialog, isInsideViewport, isWhatThePointerHits, listOpenedBy } from '../../../tests/utils/dialogPointer';

vi.mock('@renderer/utils/trpc', () => {
  const procedure: Record<string, unknown> = {
    useQuery: () => ({ data: undefined, isLoading: false, isSuccess: true, error: null }),
    useMutation: () => ({ mutate: () => undefined, mutateAsync: () => Promise.resolve(undefined), isPending: false }),
    invalidate: () => Promise.resolve(),
  };
  const hooks: unknown = new Proxy(() => undefined, {
    get: (_target, key) => {
      if (typeof key !== 'string' || key === 'then') return undefined;
      if (key === 'useUtils') return () => hooks;
      return key in procedure ? procedure[key] : hooks;
    },
  });
  return { trpc: hooks };
});

vi.mock('@renderer/services/trpc', () => {
  const client: unknown = new Proxy(() => undefined, {
    get: (_target, key) => {
      if (typeof key !== 'string' || key === 'then') return undefined;
      return key === 'query' || key === 'mutate' ? () => Promise.resolve([]) : client;
    },
  });
  return { trpc: client };
});

import { ProfileEditorDialog } from './ProfileEditorDialog';

const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const initialViewport = { width: window.innerWidth, height: window.innerHeight };
const GAP_BELOW_TRIGGER_PX = 12;
const BODY_SCROLL_STEP_PX = 40;

const SHORT_LIST_OVERRIDE = 'watcherManager.trailingStop.activationModeShort';
const LONG_LIST_OVERRIDE = 'tradingProfiles.overrides.fibTargetLevelLong';
const LAST_FIB_LEVEL = '423.6% (4.236)';

const PROFILE_WITH_BOTH_OVERRIDES: TradingProfile = {
  id: 'profile-1',
  userId: 'user-1',
  name: 'Swing',
  enabledSetupTypes: [],
  confluenceConditions: [],
  isDefault: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  fibonacciTargetLevelLong: 'auto',
  trailingActivationModeShort: 'auto',
};

const renderDialog = async () => {
  const onClose = vi.fn();
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ChakraProvider value={system}>
        <ProfileEditorDialog isOpen onClose={onClose} profile={PROFILE_WITH_BOTH_OVERRIDES} />
      </ChakraProvider>
    </QueryClientProvider>,
  );
  const dialog = await findSettledDialog(container);
  return { dialog, onClose };
};

const scrollingAncestorOf = (element: HTMLElement): HTMLElement => {
  let ancestor = element.parentElement;
  while (ancestor && ancestor.scrollHeight <= ancestor.clientHeight) ancestor = ancestor.parentElement;
  if (!ancestor) throw new Error('The element has no scrolling ancestor');
  return ancestor;
};

const selectAtBottomEdgeOfBody = async (overrideLabel: string) => {
  const row = screen.getByText(overrideLabel).parentElement?.parentElement as HTMLElement;
  const trigger = await waitFor(() => {
    const found = row.parentElement?.querySelector('button[aria-haspopup="listbox"]');
    expect(found).toBeInstanceOf(HTMLElement);
    return found as HTMLElement;
  });
  const body = scrollingAncestorOf(trigger);
  body.scrollTop += trigger.getBoundingClientRect().bottom - (body.getBoundingClientRect().bottom - GAP_BELOW_TRIGGER_PX);
  await waitFor(() =>
    expect(Math.round(body.getBoundingClientRect().bottom - trigger.getBoundingClientRect().bottom)).toBe(GAP_BELOW_TRIGGER_PX),
  );
  return { trigger, body };
};

describe('ProfileEditorDialog selects', () => {
  beforeAll(async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
  });

  afterAll(async () => {
    await page.viewport(initialViewport.width, initialViewport.height);
  });

  it('shows the whole list of a select that sits at the bottom edge of the scrolling body', async () => {
    await renderDialog();
    const { trigger, body } = await selectAtBottomEdgeOfBody(SHORT_LIST_OVERRIDE);
    const scrollTopBeforeOpening = body.scrollTop;

    await userEvent.click(trigger);

    const options = await screen.findAllByRole('option');
    for (const option of options) {
      await waitFor(() => expect(isWhatThePointerHits(option), `"${option.textContent}" is not what the pointer hits`).toBe(true));
    }
    expect(isInsideViewport(listOpenedBy(trigger))).toBe(true);
    expect(body.scrollTop).toBe(scrollTopBeforeOpening);
  });

  it('keeps a long list inside the window and reaches its last option without scrolling the dialog', async () => {
    await renderDialog();
    const { trigger, body } = await selectAtBottomEdgeOfBody(LONG_LIST_OVERRIDE);
    const scrollTopBeforeOpening = body.scrollTop;

    await userEvent.click(trigger);

    const firstOption = await screen.findByRole('option', { name: 'settings.algorithmicAutoTrading.directionMode.auto' });
    await waitFor(() => expect(isWhatThePointerHits(firstOption)).toBe(true));
    expect(isInsideViewport(listOpenedBy(trigger))).toBe(true);

    await userEvent.click(screen.getByRole('option', { name: LAST_FIB_LEVEL }));

    expect(trigger).toHaveTextContent(LAST_FIB_LEVEL);
    expect(body.scrollTop).toBe(scrollTopBeforeOpening);
  });

  it('closes only the list when the dialog body scrolls', async () => {
    const { dialog, onClose } = await renderDialog();
    const { trigger, body } = await selectAtBottomEdgeOfBody(SHORT_LIST_OVERRIDE);

    await userEvent.click(trigger);
    await screen.findByRole('listbox');

    body.scrollTop -= BODY_SCROLL_STEP_PX;

    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(dialog).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });
});
