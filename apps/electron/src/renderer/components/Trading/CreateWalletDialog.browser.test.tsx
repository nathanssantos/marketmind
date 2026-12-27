import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { render, screen, waitFor } from '@testing-library/react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { findSettledDialog, isInsideViewport, isWhatThePointerHits, listOpenedBy } from '../../../tests/utils/dialogPointer';
import { CreateWalletDialog } from './CreateWalletDialog';

const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const SHORT_VIEWPORT = { width: 1280, height: 600 };
const initialViewport = { width: window.innerWidth, height: window.innerHeight };

const renderDialog = async () => {
  const onClose = vi.fn();
  const { container } = render(
    <ChakraProvider value={system}>
      <CreateWalletDialog isOpen onClose={onClose} onCreate={vi.fn()} onCreateReal={vi.fn()} />
    </ChakraProvider>,
  );
  const dialog = await findSettledDialog(container);
  return { dialog, onClose };
};

const triggerOfField = (label: string) => {
  const field = screen.getByText(label).closest('[data-scope="field"][data-part="root"]');
  const trigger = field?.querySelector('button[aria-haspopup="listbox"]');
  if (!(trigger instanceof HTMLElement)) throw new Error(`No select under the "${label}" field`);
  return trigger;
};

describe('CreateWalletDialog selects', () => {
  afterAll(async () => {
    await page.viewport(initialViewport.width, initialViewport.height);
  });

  it('shows the whole currency list inside a short window and picks from it', async () => {
    await page.viewport(SHORT_VIEWPORT.width, SHORT_VIEWPORT.height);
    await renderDialog();
    const trigger = triggerOfField('trading.wallets.currency');

    await userEvent.click(trigger);

    const options = await screen.findAllByRole('option');
    for (const option of options) {
      await waitFor(() => expect(isWhatThePointerHits(option), `"${option.textContent}" is not what the pointer hits`).toBe(true));
    }
    expect(isInsideViewport(listOpenedBy(trigger))).toBe(true);

    const unselected = options.find((option) => option.getAttribute('aria-selected') === 'false') as HTMLElement;
    const pickedLabel = unselected.textContent ?? '';
    await userEvent.click(unselected);

    expect(trigger).toHaveTextContent(pickedLabel);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('keeps its footer inside the dialog box at the minimum window height', async () => {
    await page.viewport(SHORT_VIEWPORT.width, SHORT_VIEWPORT.height);
    const { dialog } = await renderDialog();
    const footer = screen.getByRole('button', { name: 'common.cancel' }).parentElement as HTMLElement;

    expect(Math.round(footer.getBoundingClientRect().bottom)).toBeLessThanOrEqual(Math.round(dialog.getBoundingClientRect().bottom));
  });

  it('reaches the wallet type change with a pointer click and keeps the dialog open', async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
    const { dialog, onClose } = await renderDialog();

    await userEvent.click(triggerOfField('trading.wallets.walletType'));
    await userEvent.click(screen.getByRole('option', { name: 'trading.wallets.testnet' }));

    expect(screen.getByText('trading.wallets.testnetInfo')).toBeVisible();
    expect(dialog).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes only the list on a click elsewhere in the dialog, then lets the footer close the dialog', async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
    const { dialog, onClose } = await renderDialog();
    const trigger = triggerOfField('trading.wallets.exchange');

    await userEvent.click(trigger);
    await screen.findByRole('listbox');
    await userEvent.click(screen.getByText('trading.wallets.createTitle'));

    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(dialog).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'common.cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
