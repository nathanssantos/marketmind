import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';
import type { ProfileOverrideActions, ProfileOverrides } from './profileOverrides';
import { ProfileTrailingStopSection } from './ProfileTrailingStopSection';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const renderSection = (overrides: ProfileOverrides) => {
  const setOverride = vi.fn();
  const turnedOn = vi.fn();
  const actions: ProfileOverrideActions = {
    overrides,
    isActive: (key) => key in overrides,
    setOverride,
    clearOverride: vi.fn(),
    toggleOverride: (key, defaultValue) => () => turnedOn(key, defaultValue),
    countActive: () => 0,
  };
  render(
    <ChakraProvider value={defaultSystem}>
      <ProfileTrailingStopSection actions={actions} />
    </ChakraProvider>,
  );
  return { setOverride, turnedOn };
};

const RATIO_FIELDS = [
  'trailingActivationPercentLong',
  'trailingActivationPercentShort',
  'trailingDistancePercentLong',
  'trailingDistancePercentShort',
  'trailingStopOffsetPercent',
] as const;

describe('ProfileTrailingStopSection', () => {
  it('shows the stored ratio as a percentage', () => {
    renderSection({ trailingStopOffsetPercent: 0.003 });
    expect(screen.getByText('0.3%')).toBeDefined();
  });

  it('stores the chosen percentage as a ratio', async () => {
    const { setOverride } = renderSection({ trailingActivationPercentLong: 0.9 });
    screen.getByRole('slider', { hidden: true }).focus();
    await userEvent.keyboard('{End}');
    await waitFor(() => expect(setOverride).toHaveBeenCalledWith('trailingActivationPercentLong', 2));
  });

  it('starts each override from the ratio the robot already uses', async () => {
    const { turnedOn } = renderSection({});
    for (const control of screen.getAllByRole('checkbox')) await userEvent.click(control);
    expect(Object.fromEntries(turnedOn.mock.calls)).toMatchObject(
      Object.fromEntries(RATIO_FIELDS.map((field) => [field, TRAILING_STOP_USER_DEFAULTS[field]])),
    );
  });
});
