import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PyramidingSection } from './PyramidingSection';
import type { WatcherConfig } from './types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key.split('.').at(-1) }),
}));

const renderSection = (pyramidFiboLevels: string | null) => {
  const onConfigUpdate = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <PyramidingSection
        config={{ pyramidingEnabled: true, pyramidingMode: 'fibonacci', pyramidFiboLevels } as WatcherConfig}
        walletId="wallet"
        onConfigUpdate={onConfigUpdate}
        onFilterToggle={vi.fn()}
        isPending={false}
      />
    </ChakraProvider>,
  );
  return onConfigUpdate;
};

describe('PyramidingSection Fibonacci levels', () => {
  it.each([
    ['the levels a new wallet is stored with', '["1", "1.272", "1.618"]', 'fiboDefault'],
    ['no stored levels', null, 'fiboDefault'],
    ['the conservative levels', '["1","1.618"]', 'fiboConservative'],
    ['the moderate levels', '["1.272","1.618","2"]', 'fiboModerate'],
  ])('shows the preset of %s', (_, levels, preset) => {
    renderSection(levels);

    expect(screen.getByText(preset)).toBeInTheDocument();
  });

  it('stores the default levels when their preset is chosen', async () => {
    const user = userEvent.setup();
    const onConfigUpdate = renderSection('["1.618"]');

    await user.click(screen.getByText('fiboGolden'));
    await user.click(await screen.findByText('fiboDefault'));

    expect(onConfigUpdate).toHaveBeenCalledWith({ pyramidFiboLevels: '["1","1.272","1.618"]' });
  });
});
