import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CreateWalletDialog, type WalletWithKey } from './CreateWalletDialog';

const SPOT_TESTNET: WalletWithKey = { id: 'w-spot', name: 'Spot one', walletType: 'testnet', marketType: 'SPOT' };

const renderDialog = (overrides: Partial<Parameters<typeof CreateWalletDialog>[0]> = {}) => {
  const callbacks = {
    onClose: vi.fn(),
    onCreate: vi.fn(),
    onCreateReal: vi.fn().mockResolvedValue(undefined),
    onCreateWithKeyOf: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <ChakraProvider value={defaultSystem}>
      <CreateWalletDialog isOpen {...callbacks} {...overrides} />
    </ChakraProvider>,
  );
  return callbacks;
};

const triggerOfField = (label: string): HTMLElement => {
  const field = screen.getByText(label).closest('[data-scope="field"][data-part="root"]');
  return field?.querySelector('button[aria-haspopup="listbox"]') as HTMLElement;
};

const pick = async (fieldLabel: string, option: string): Promise<void> => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(triggerOfField(fieldLabel));
  const options = await screen.findAllByRole('option', { hidden: true });
  await user.click(options.find(({ textContent }) => textContent === option) as HTMLElement);
};

const type = (placeholder: string, value: string): void => {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
};

const submitButton = (): HTMLButtonElement => screen.getByText('trading.wallets.create').closest('button') as HTMLButtonElement;

const fillNewKey = (): void => {
  type('trading.wallets.namePlaceholder', ' Mine ');
  type('trading.wallets.apiKeyPlaceholder', ' key ');
  type('trading.wallets.apiSecretPlaceholder', ' secret ');
};

describe('CreateWalletDialog for real wallets', () => {
  it('asks for the key pair of a testnet wallet and creates it with clean values', async () => {
    const { onCreateReal, onClose } = renderDialog();
    await pick('trading.wallets.walletType', 'trading.wallets.testnet');

    expect(screen.getByText('trading.wallets.testnetInfo')).toBeInTheDocument();
    expect(screen.queryByText('trading.wallets.initialBalance')).toBeNull();
    type('trading.wallets.namePlaceholder', ' Mine ');
    expect(submitButton().disabled).toBe(true);
    fillNewKey();
    fireEvent.click(submitButton());

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onCreateReal).toHaveBeenCalledWith({
      name: 'Mine', apiKey: 'key', apiSecret: 'secret', walletType: 'testnet', marketType: 'FUTURES',
    });
    expect(screen.getByPlaceholderText('trading.wallets.namePlaceholder')).toHaveValue('');
    expect(screen.queryByText('trading.wallets.testnetInfo')).toBeNull();
  });

  it('warns that a live wallet uses real money', async () => {
    renderDialog();
    await pick('trading.wallets.walletType', 'trading.wallets.live');
    expect(screen.getByText('trading.wallets.liveWarning')).toBeInTheDocument();
  });

  it('stays open and says why the wallet was refused', async () => {
    const { onClose } = renderDialog({ onCreateReal: vi.fn().mockRejectedValue(new Error('invalid key')) });
    await pick('trading.wallets.walletType', 'trading.wallets.testnet');
    fillNewKey();
    fireEvent.click(submitButton());

    expect(await screen.findByText('invalid key')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sends one request for two clicks in a row', async () => {
    const onCreateReal = vi.fn(() => new Promise<void>(() => undefined));
    renderDialog({ onCreateReal });
    await pick('trading.wallets.walletType', 'trading.wallets.testnet');
    fillNewKey();
    const submit = submitButton();
    submit.click();
    submit.click();

    await waitFor(() => expect(onCreateReal).toHaveBeenCalledTimes(1));
  });

  it('reuses the key of a wallet of the other market', async () => {
    const { onCreateWithKeyOf, onCreateReal, onClose } = renderDialog({ walletsWithKey: [SPOT_TESTNET] });
    expect(screen.queryByText('trading.wallets.keySource')).toBeNull();
    await pick('trading.wallets.walletType', 'trading.wallets.testnet');
    await pick('trading.wallets.keySource', 'trading.wallets.sameKeyAs');

    expect(screen.queryByPlaceholderText('trading.wallets.apiKeyPlaceholder')).toBeNull();
    type('trading.wallets.namePlaceholder', 'Futures one');
    fireEvent.click(submitButton());

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onCreateWithKeyOf).toHaveBeenCalledWith({ sourceWalletId: 'w-spot', name: 'Futures one', marketType: 'FUTURES' });
    expect(onCreateReal).not.toHaveBeenCalled();
  });

  it('offers no key of a wallet that already trades the chosen market', async () => {
    renderDialog({ walletsWithKey: [SPOT_TESTNET] });
    await pick('trading.wallets.walletType', 'trading.wallets.testnet');
    await pick('trading.wallets.marketType', 'trading.wallets.marketSpot');
    expect(screen.queryByText('trading.wallets.keySource')).toBeNull();
  });

  it('starts empty again after it is cancelled', () => {
    const { onClose } = renderDialog();
    type('trading.wallets.namePlaceholder', 'Draft');
    fireEvent.click(screen.getByText('common.cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByPlaceholderText('trading.wallets.namePlaceholder')).toHaveValue('');
  });
});
