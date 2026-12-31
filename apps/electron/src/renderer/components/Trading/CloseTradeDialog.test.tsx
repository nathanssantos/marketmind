import { ChakraProvider, createSystem, defaultBaseConfig } from '@chakra-ui/react';
import { ColorModeContext, type ColorModeContextValue } from '@renderer/components/ui/color-mode-context';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => [key, ...(vars ? Object.values(vars) : [])].join(' '),
  }),
}));

import { CloseTradeDialog } from './CloseTradeDialog';

const SYSTEM_WITHOUT_THEME = createSystem(defaultBaseConfig);
const DARK_MODE: ColorModeContextValue = { colorMode: 'dark', setColorMode: vi.fn(), toggleColorMode: vi.fn() };

const renderDialog = () => {
  const answers = { onConfirm: vi.fn(), onClose: vi.fn() };
  render(
    <ChakraProvider value={SYSTEM_WITHOUT_THEME}>
      <ColorModeContext.Provider value={DARK_MODE}>
        <CloseTradeDialog
          request={{
            trade: { id: 'trade-1', symbol: 'BTCUSDT', side: 'LONG', status: 'open', entryPrice: '50000', quantity: '0.01' },
            currentPrice: 50500,
          }}
          entriesToClose={2}
          {...answers}
        />
      </ColorModeContext.Provider>
    </ChakraProvider>,
  );
  return answers;
};

describe('CloseTradeDialog', () => {
  it('shows the prices, the result and how many entries close together', () => {
    renderDialog();

    expect(screen.getByText('trading.dialogs.chartClose.description LONG 50000.00 50500.00')).toBeInTheDocument();
    expect(screen.getByText('+1.00%')).toBeInTheDocument();
    expect(screen.getByText('trading.dialogs.chartClose.message.allEntries 2 BTCUSDT')).toBeInTheDocument();
  });

  it('confirms with one button and backs out with the other', () => {
    const { onConfirm, onClose } = renderDialog();

    fireEvent.click(screen.getByText('common.cancel'));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('trading.dialogs.chartClose.submit'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
