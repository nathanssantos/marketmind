import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));

import { Select, SelectOption } from '@marketmind/ui';
import { DialogShell } from './dialog-shell';

const mockOptions: SelectOption[] = [
  { value: '1', label: 'Option 1' },
  { value: '2', label: 'Option 2', description: 'Description 2' },
  { value: '3', label: 'Option 3' },
];

const renderWithChakra = (ui: ReactElement) => render(
  <ChakraProvider value={defaultSystem}>
    {ui}
  </ChakraProvider>
);

const renderInsideOpenDialog = async (ui: ReactElement) => {
  const { container } = renderWithChakra(ui);
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => {
    expect(container).toHaveAttribute('aria-hidden', 'true');
    expect(document.body.style.pointerEvents).toBe('none');
  });
  return dialog;
};

describe('Select', () => {
  describe('Basic Rendering', () => {
    it('should render with placeholder when no value selected', () => {
      renderWithChakra(
        <Select
          value=""
          options={mockOptions}
          onChange={vi.fn()}
          placeholder="Choose one"
        />
      );

      expect(screen.getByText('Choose one')).toBeInTheDocument();
    });

    it('should render selected option label', () => {
      renderWithChakra(
        <Select value="2" options={mockOptions} onChange={vi.fn()} />
      );

      expect(screen.getByText('Option 2')).toBeInTheDocument();
    });

    it('should render with label', () => {
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          label="Select Label"
        />
      );

      expect(screen.getByText('Select Label')).toBeInTheDocument();
    });

    it('should render with description', () => {
      renderWithChakra(
        <Select
          value="2"
          options={mockOptions}
          onChange={vi.fn()}
          description="Some description"
        />
      );

      expect(screen.getByText('Some description')).toBeInTheDocument();
    });

    it('should render option description when selected', () => {
      renderWithChakra(
        <Select value="2" options={mockOptions} onChange={vi.fn()} />
      );

      expect(screen.queryByText('Description 2')).not.toBeInTheDocument();
    });
  });

  describe('Dropdown Interaction', () => {
    it('should open dropdown when clicked', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          placeholder="Select"
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      mockOptions.forEach((option) => {
        expect(screen.getAllByText(option.label).length).toBeGreaterThan(0);
      });
    });

    it('should call onChange when option is selected', async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={onChange} />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      const options = screen.getAllByText('Option 2');
      const option2 = options[options.length - 1];
      await user.click(option2);

      expect(onChange).toHaveBeenCalledWith('2');
    });

    it('should close dropdown after selection', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Option 3')).toBeInTheDocument();

      const options = screen.getAllByText('Option 2');
      const option2 = options[options.length - 1];
      await user.click(option2);

      expect(screen.queryByText('Option 3')).not.toBeInTheDocument();
    });

    it('should close dropdown when clicking outside', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <div>
          <div data-testid="outside">Outside</div>
          <Select value="1" options={mockOptions} onChange={vi.fn()} />
        </div>
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Option 3')).toBeInTheDocument();

      const outside = screen.getByTestId('outside');
      await user.click(outside);

      expect(screen.queryByText('Option 3')).not.toBeInTheDocument();
    });
  });

  describe('Search Functionality', () => {
    it('should render search input when enableSearch is true', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          enableSearch
          searchPlaceholder="Type to search"
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByPlaceholderText('Type to search')).toBeInTheDocument();
    });

    it('should filter options based on search query (label)', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="" options={mockOptions} onChange={vi.fn()} enableSearch />
      );

      const trigger = screen.getByText('Select an option');
      await user.click(trigger);

      const searchInput = screen.getByPlaceholderText('Search...');
      await user.type(searchInput, 'Option 2');

      expect(screen.queryByText('Option 1')).not.toBeInTheDocument();
      expect(screen.getAllByText('Option 2').length).toBeGreaterThan(0);
      expect(screen.queryByText('Option 3')).not.toBeInTheDocument();
    });

    it('should filter options based on search query (value)', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="" options={mockOptions} onChange={vi.fn()} enableSearch />
      );

      const trigger = screen.getByText('Select an option');
      await user.click(trigger);

      const searchInput = screen.getByPlaceholderText('Search...');
      await user.type(searchInput, '2');

      expect(screen.queryByText('Option 1')).not.toBeInTheDocument();
      expect(screen.getAllByText('Option 2').length).toBeGreaterThan(0);
    });

    it('should call onSearchChange when provided', async () => {
      const onSearchChange = vi.fn();
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value=""
          options={mockOptions}
          onChange={vi.fn()}
          enableSearch
          onSearchChange={onSearchChange}
        />
      );

      const trigger = screen.getByText('Select an option');
      await user.click(trigger);

      const searchInput = screen.getByPlaceholderText('Search...');
      await user.type(searchInput, 'test');

      expect(onSearchChange).toHaveBeenCalledWith('test');
    });
  });

  describe('Loading and Empty States', () => {
    it('should show loading spinner when isLoading is true', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value=""
          options={mockOptions}
          onChange={vi.fn()}
          isLoading
        />
      );

      const trigger = screen.getByText('Select an option');
      await user.click(trigger);

      const spinner = document.querySelector('.chakra-spinner');
      expect(spinner).toBeInTheDocument();
    });

    it('should show empty message when no options match search', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value=""
          options={mockOptions}
          onChange={vi.fn()}
          enableSearch
          emptyMessage="Nothing found"
        />
      );

      const trigger = screen.getByText('Select an option');
      await user.click(trigger);

      const searchInput = screen.getByPlaceholderText('Search...');
      await user.type(searchInput, 'nonexistent');

      expect(screen.getByText('Nothing found')).toBeInTheDocument();
    });

    it('should show empty message when options array is empty', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="" options={[]} onChange={vi.fn()} emptyMessage="No data" />
      );

      const trigger = screen.getByText('Select an option');
      await user.click(trigger);

      expect(screen.getByText('No data')).toBeInTheDocument();
    });
  });

  describe('Size and Variant Props', () => {
    it('should apply xs size styles', () => {
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} size="xs" />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });

    it('should apply sm size styles', () => {
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} size="sm" />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });

    it('should apply md size styles (default)', () => {
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} size="md" />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });

    it('should apply lg size styles', () => {
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} size="lg" />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });

    it('should render with borderless variant', () => {
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          variant="borderless"
        />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });

    it('should render with bordered variant (default)', () => {
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          variant="bordered"
        />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });
  });

  describe('Additional Props', () => {
    it('should render section label when provided', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          sectionLabel="Available Options"
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Available Options')).toBeInTheDocument();
    });

    it('should apply minWidth when provided', () => {
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          minWidth="300px"
        />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });

    it('should render option descriptions in dropdown', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Description 2')).toBeInTheDocument();
    });

    it('should toggle dropdown on repeated clicks', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} />
      );

      const trigger = screen.getByText('Option 1');

      await user.click(trigger);
      expect(screen.getByText('Option 3')).toBeInTheDocument();

      await user.click(trigger);
      expect(screen.queryByText('Option 3')).not.toBeInTheDocument();
    });

    it('should render with openUpwards prop', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          openUpwards
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Option 3')).toBeInTheDocument();
    });

    it('should render without portal when usePortal is false', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          usePortal={false}
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Option 3')).toBeInTheDocument();
    });

    it('should render with noWrap prop', () => {
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          noWrap
        />
      );

      expect(screen.getByText('Option 1')).toBeInTheDocument();
    });
  });

  describe('Dropdown Positioning', () => {
    it('should update dropdown position when opened with portal', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          usePortal
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Option 3')).toBeInTheDocument();
    });

    it('should update dropdown position when opened with portal and openUpwards', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          usePortal
          openUpwards
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Option 3')).toBeInTheDocument();
    });

    it('should render dropdown without portal and openUpwards', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value="1"
          options={mockOptions}
          onChange={vi.fn()}
          usePortal={false}
          openUpwards
        />
      );

      const trigger = screen.getByText('Option 1');
      await user.click(trigger);

      expect(screen.getByText('Option 3')).toBeInTheDocument();
    });
  });

  describe('Search with External Handler', () => {
    it('should not filter options locally when onSearchChange is provided', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select
          value=""
          options={mockOptions}
          onChange={vi.fn()}
          enableSearch
          onSearchChange={vi.fn()}
        />
      );

      const trigger = screen.getByText('Select an option');
      await user.click(trigger);

      const searchInput = screen.getByPlaceholderText('Search...');
      await user.type(searchInput, 'xyz');

      mockOptions.forEach((option) => {
        expect(screen.getAllByText(option.label).length).toBeGreaterThan(0);
      });
    });
  });

  const dropdownPlacements = [
    { placement: 'in a portal', usePortal: true },
    { placement: 'inline', usePortal: false },
  ];

  describe.each(dropdownPlacements)('Listbox semantics with the list rendered $placement', ({ usePortal }) => {
    it('marks the trigger as a listbox popup button that reports whether it is expanded', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} usePortal={usePortal} />
      );

      const trigger = screen.getByRole('button', { name: /Option 1/ });
      expect(trigger).toHaveAttribute('aria-haspopup', 'listbox');
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).not.toHaveAttribute('aria-controls');

      await user.click(trigger);

      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(trigger).toHaveAttribute('aria-controls', screen.getByRole('listbox').id);
    });

    it('exposes every option under a listbox named after the trigger, with only the selected one marked', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="2" options={mockOptions} onChange={vi.fn()} usePortal={usePortal} />
      );

      await user.click(screen.getByRole('button', { name: /Option 2/ }));

      expect(screen.getByRole('listbox', { name: /Option 2/ })).toBeInTheDocument();
      expect(screen.getAllByRole('option')).toHaveLength(mockOptions.length);
      expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Option 2');
      expect(screen.getAllByRole('option', { selected: false })).toHaveLength(mockOptions.length - 1);
    });

    it('selects an option clicked through its option role', async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={onChange} usePortal={usePortal} />
      );

      await user.click(screen.getByRole('button', { name: /Option 1/ }));
      await user.click(screen.getByRole('option', { name: /Option 3/ }));

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('3');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('leaves every option out of the focus order when the list is opened with the mouse', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={vi.fn()} usePortal={usePortal} />
      );

      const trigger = screen.getByRole('button', { name: /Option 1/ });
      await user.click(trigger);

      expect(trigger).toHaveFocus();
      const options = screen.getAllByRole('option');
      expect(options).toHaveLength(mockOptions.length);
      options.forEach((option) => {
        expect(option).not.toHaveAttribute('tabindex');
      });
    });
  });

  describe.each(dropdownPlacements)('Keyboard interaction with the list rendered $placement', ({ usePortal }) => {
    const renderBetweenFields = ({ value = '1', onChange = vi.fn() }: { value?: string; onChange?: (value: string) => void } = {}) => {
      renderWithChakra(
        <div>
          <input aria-label="Previous field" />
          <Select value={value} options={mockOptions} onChange={onChange} usePortal={usePortal} />
          <input aria-label="Next field" />
        </div>
      );
      const trigger = screen.getByRole('button', { name: value === '' ? /Select an option/ : /Option/ });
      return { trigger, onChange };
    };

    const focusTrigger = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByLabelText('Previous field'));
      await user.tab();
    };

    it('opens on ArrowDown and focuses the selected option', async () => {
      const user = userEvent.setup();
      const { trigger } = renderBetweenFields({ value: '2' });
      await focusTrigger(user);
      expect(trigger).toHaveFocus();

      await user.keyboard('{ArrowDown}');

      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();
    });

    it('opens on ArrowUp and focuses the selected option', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '2' });
      await focusTrigger(user);

      await user.keyboard('{ArrowUp}');

      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();
    });

    it('opens on ArrowDown at the first option when nothing is selected', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}');

      expect(screen.getByRole('option', { name: /Option 1/ })).toHaveFocus();
    });

    it('opens on ArrowUp at the last option when nothing is selected', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '' });
      await focusTrigger(user);

      await user.keyboard('{ArrowUp}');

      expect(screen.getByRole('option', { name: /Option 3/ })).toHaveFocus();
    });

    it('opens on Enter, stays open and focuses the selected option', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '3' });
      await focusTrigger(user);

      await user.keyboard('{Enter}');

      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /Option 3/ })).toHaveFocus();
    });

    it('opens on Space, stays open and focuses the selected option', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '3' });
      await focusTrigger(user);

      await user.keyboard(' ');

      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /Option 3/ })).toHaveFocus();
    });

    it('opens on Enter and keeps focus on the trigger when nothing is selected', async () => {
      const user = userEvent.setup();
      const { trigger } = renderBetweenFields({ value: '' });
      await focusTrigger(user);

      await user.keyboard('{Enter}');

      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('opens on Space and keeps focus on the trigger when nothing is selected', async () => {
      const user = userEvent.setup();
      const { trigger } = renderBetweenFields({ value: '' });
      await focusTrigger(user);

      await user.keyboard(' ');

      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('moves the active option with ArrowDown and ArrowUp and stops at both ends', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();

      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 3/ })).toHaveFocus();

      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 3/ })).toHaveFocus();

      await user.keyboard('{ArrowUp}{ArrowUp}');
      expect(screen.getByRole('option', { name: /Option 1/ })).toHaveFocus();

      await user.keyboard('{ArrowUp}');
      expect(screen.getByRole('option', { name: /Option 1/ })).toHaveFocus();
    });

    it('jumps to the last option on End and to the first on Home', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '2' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{End}');
      expect(screen.getByRole('option', { name: /Option 3/ })).toHaveFocus();

      await user.keyboard('{Home}');
      expect(screen.getByRole('option', { name: /Option 1/ })).toHaveFocus();
    });

    it('cancels the default action of the arrows so the page does not scroll with them', async () => {
      const user = userEvent.setup();
      const { trigger } = renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      const closedArrowWasLeftToTheBrowser = fireEvent.keyDown(trigger, { key: 'ArrowDown' });
      expect(closedArrowWasLeftToTheBrowser).toBe(false);

      const activeOption = screen.getByRole('option', { name: /Option 1/ });
      expect(activeOption).toHaveFocus();
      const openArrowWasLeftToTheBrowser = fireEvent.keyDown(activeOption, { key: 'ArrowDown' });
      expect(openArrowWasLeftToTheBrowser).toBe(false);
    });

    it('keeps only the active option in the focus order', async () => {
      const user = userEvent.setup();
      renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}');

      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveAttribute('tabindex', '-1');
      expect(screen.getByRole('option', { name: /Option 1/ })).not.toHaveAttribute('tabindex');
      expect(screen.getByRole('option', { name: /Option 3/ })).not.toHaveAttribute('tabindex');
    });

    it('selects the active option on Enter, closes the list and returns focus to the trigger', async () => {
      const user = userEvent.setup();
      const { trigger, onChange } = renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('3');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('selects the active option on Space and leaves the list closed', async () => {
      const user = userEvent.setup();
      const { trigger, onChange } = renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}');
      await user.keyboard(' ');

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('2');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('closes on Escape without changing the value and returns focus to the trigger', async () => {
      const user = userEvent.setup();
      const { trigger, onChange } = renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();

      await user.keyboard('{Escape}');

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('keeps the Escape that closes the list away from the rest of the page', async () => {
      const onPageKeyDown = vi.fn();
      const user = userEvent.setup();
      renderWithChakra(
        <div onKeyDown={(event) => onPageKeyDown(event.key)}>
          <Select value="1" options={mockOptions} onChange={vi.fn()} usePortal={usePortal} />
        </div>
      );

      await user.click(screen.getByRole('button', { name: /Option 1/ }));
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onPageKeyDown).not.toHaveBeenCalled();

      await user.keyboard('{Escape}');

      expect(onPageKeyDown).toHaveBeenCalledTimes(1);
      expect(onPageKeyDown).toHaveBeenCalledWith('Escape');
    });

    it('closes on Tab without selecting and moves focus to the next field', async () => {
      const user = userEvent.setup();
      const { onChange } = renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();

      await user.tab();

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Next field')).toHaveFocus();
    });

    it('closes on Shift+Tab without selecting and moves focus to the previous field', async () => {
      const user = userEvent.setup();
      const { onChange } = renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();

      await user.tab({ shift: true });

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Previous field')).toHaveFocus();
    });

    it('navigates from the selected option after the list was opened with the mouse', async () => {
      const user = userEvent.setup();
      const { trigger, onChange } = renderBetweenFields({ value: '1' });

      await user.click(trigger);
      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('3');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('closes on Enter without selecting when no option is active', async () => {
      const user = userEvent.setup();
      const { trigger, onChange } = renderBetweenFields({ value: '' });

      await user.click(trigger);
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      await user.keyboard('{Enter}');

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('closes on Space without selecting when no option is active', async () => {
      const user = userEvent.setup();
      const { trigger, onChange } = renderBetweenFields({ value: '' });

      await user.click(trigger);
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      await user.keyboard(' ');

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('starts at the first option on ArrowDown after a mouse open with nothing selected', async () => {
      const user = userEvent.setup();
      const { trigger } = renderBetweenFields({ value: '' });

      await user.click(trigger);
      await user.keyboard('{ArrowDown}');

      expect(screen.getByRole('option', { name: /Option 1/ })).toHaveFocus();
    });

    it('starts at the last option on ArrowUp after a mouse open with nothing selected', async () => {
      const user = userEvent.setup();
      const { trigger } = renderBetweenFields({ value: '' });

      await user.click(trigger);
      await user.keyboard('{ArrowUp}');

      expect(screen.getByRole('option', { name: /Option 3/ })).toHaveFocus();
    });

    it('leaves the focus where the mouse put it after selecting with the mouse', async () => {
      const user = userEvent.setup();
      const { trigger, onChange } = renderBetweenFields({ value: '1' });

      await user.click(trigger);
      await user.click(screen.getByRole('option', { name: /Option 2/ }));

      expect(onChange).toHaveBeenCalledWith('2');
      expect(trigger).not.toHaveFocus();
      expect(document.body).toHaveFocus();
    });

    it('forgets the active option when the list is reopened with the mouse', async () => {
      const user = userEvent.setup();
      const { trigger } = renderBetweenFields({ value: '1' });
      await focusTrigger(user);

      await user.keyboard('{ArrowDown}{ArrowDown}{Escape}');
      await user.click(trigger);

      screen.getAllByRole('option').forEach((option) => {
        expect(option).not.toHaveAttribute('tabindex');
      });
      expect(trigger).toHaveFocus();
    });

    it('ignores the arrows while the options are loading', async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      renderWithChakra(
        <Select value="1" options={mockOptions} onChange={onChange} usePortal={usePortal} isLoading />
      );

      const trigger = screen.getByRole('button', { name: /Option 1/ });
      await user.click(trigger);
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(trigger).not.toHaveAttribute('aria-controls');
      expect(screen.queryByRole('option')).not.toBeInTheDocument();

      await user.keyboard('{ArrowDown}{Enter}');

      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe.each(dropdownPlacements)('Keyboard interaction from the search input with the list rendered $placement', ({ usePortal }) => {
    const scrollIntoView = vi.fn();

    beforeAll(() => {
      Element.prototype.scrollIntoView = scrollIntoView;
    });

    beforeEach(() => {
      scrollIntoView.mockClear();
    });

    afterAll(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    const openSearchableSelect = async ({ value = '', onChange = vi.fn() }: { value?: string; onChange?: (value: string) => void } = {}) => {
      const user = userEvent.setup();
      renderWithChakra(
        <div>
          <input aria-label="Previous field" />
          <Select value={value} options={mockOptions} onChange={onChange} usePortal={usePortal} enableSearch />
          <input aria-label="Next field" />
        </div>
      );
      const trigger = screen.getByRole('button', { name: value === '' ? /Select an option/ : /Option/ });
      await user.click(trigger);
      const searchInput = screen.getByPlaceholderText('Search...');
      return { user, trigger, searchInput, onChange };
    };

    it('points the search input at the listbox it filters', async () => {
      const { searchInput } = await openSearchableSelect();

      expect(searchInput).toHaveFocus();
      expect(searchInput).toHaveAttribute('aria-controls', screen.getByRole('listbox').id);
      expect(searchInput).not.toHaveAttribute('aria-activedescendant');
    });

    it('moves the active option with the arrows while the search input keeps the focus', async () => {
      const { user, searchInput } = await openSearchableSelect();

      await user.keyboard('{ArrowDown}');
      expect(searchInput).toHaveFocus();
      expect(searchInput).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: /Option 1/ }).id);

      await user.keyboard('{ArrowDown}');
      expect(searchInput).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: /Option 2/ }).id);

      await user.keyboard('{ArrowUp}');
      expect(searchInput).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: /Option 1/ }).id);
      expect(searchInput).toHaveFocus();
    });

    it('scrolls the active option into view', async () => {
      const { user } = await openSearchableSelect();

      await user.keyboard('{ArrowDown}{ArrowDown}');

      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      expect(scrollIntoView.mock.contexts).toEqual([
        screen.getByRole('option', { name: /Option 1/ }),
        screen.getByRole('option', { name: /Option 2/ }),
      ]);
    });

    it('cancels the default action of the arrows so the text caret stays where it is', async () => {
      const { searchInput } = await openSearchableSelect();

      const arrowWasLeftToTheBrowser = fireEvent.keyDown(searchInput, { key: 'ArrowDown' });

      expect(arrowWasLeftToTheBrowser).toBe(false);
    });

    it('keeps typing in the search input after navigating', async () => {
      const { user, searchInput } = await openSearchableSelect();

      await user.keyboard('{ArrowDown}');
      expect(searchInput).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: /Option 1/ }).id);

      await user.keyboard('Opt');

      expect(searchInput).toHaveValue('Opt');
      expect(searchInput).toHaveFocus();
    });

    it('selects the active filtered option on Enter, closes the list and returns focus to the trigger', async () => {
      const { user, trigger, onChange } = await openSearchableSelect();

      await user.keyboard('Option 2');
      expect(screen.getAllByRole('option')).toHaveLength(1);

      await user.keyboard('{ArrowDown}{Enter}');

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('2');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('types a space instead of selecting the active option', async () => {
      const { user, searchInput, onChange } = await openSearchableSelect();

      await user.keyboard('{ArrowDown}');
      await user.keyboard('Option ');

      expect(onChange).not.toHaveBeenCalled();
      expect(searchInput).toHaveValue('Option ');
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('leaves Home and End to the text caret', async () => {
      const { user, searchInput } = await openSearchableSelect();

      await user.keyboard('{ArrowDown}{ArrowDown}');
      const activeOptionId = screen.getByRole('option', { name: /Option 2/ }).id;
      expect(searchInput).toHaveAttribute('aria-activedescendant', activeOptionId);

      await user.keyboard('{Home}');
      expect(searchInput).toHaveAttribute('aria-activedescendant', activeOptionId);

      await user.keyboard('{End}');
      expect(searchInput).toHaveAttribute('aria-activedescendant', activeOptionId);

      const homeWasLeftToTheBrowser = fireEvent.keyDown(searchInput, { key: 'Home' });
      expect(homeWasLeftToTheBrowser).toBe(true);
    });

    it('drops the active option once the search filters it out', async () => {
      const { user, searchInput, onChange } = await openSearchableSelect();

      await user.keyboard('{ArrowDown}');
      expect(searchInput).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: /Option 1/ }).id);

      await user.keyboard('3');
      expect(screen.getAllByRole('option')).toHaveLength(1);
      expect(searchInput).not.toHaveAttribute('aria-activedescendant');

      await user.keyboard('{Enter}');
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('never puts an option in the focus order', async () => {
      const { user } = await openSearchableSelect({ value: '1' });

      await user.keyboard('{ArrowDown}');

      screen.getAllByRole('option').forEach((option) => {
        expect(option).not.toHaveAttribute('tabindex');
      });
    });

    it('closes on Escape without changing the value and returns focus to the trigger', async () => {
      const { user, trigger, onChange } = await openSearchableSelect({ value: '1' });

      await user.keyboard('{ArrowDown}{Escape}');

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('stops pointing at the listbox when the search matches nothing', async () => {
      const { user, searchInput } = await openSearchableSelect();
      expect(searchInput).toHaveAttribute('aria-controls', screen.getByRole('listbox').id);

      await user.keyboard('nonexistent');

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(searchInput).not.toHaveAttribute('aria-controls');
    });

    it('closes on Tab from the search input and moves focus to the next field', async () => {
      const { user, searchInput, onChange } = await openSearchableSelect();

      await user.keyboard('{ArrowDown}');
      expect(searchInput).toHaveFocus();
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      await user.tab();

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Next field')).toHaveFocus();
    });

    it('still selects a filtered option with the mouse', async () => {
      const { user, onChange } = await openSearchableSelect();

      await user.keyboard('Option 3');
      await user.click(screen.getByRole('option', { name: /Option 3/ }));

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('3');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
  });

  describe('Inside a dialog', () => {
    const renderInDialog = async () => {
      const onChange = vi.fn();
      const onClose = vi.fn();
      const user = userEvent.setup();
      const dialog = await renderInsideOpenDialog(
        <DialogShell isOpen onClose={onClose} title="Create wallet">
          <Select
            value="1"
            options={mockOptions}
            onChange={onChange}
            usePortal={false}
            sectionLabel="Wallet types"
          />
        </DialogShell>
      );
      const trigger = screen.getByRole('button', { name: /Option 1/ });
      return { user, dialog, trigger, onChange, onClose };
    };

    it('closes only the list on Escape and leaves the next Escape to the dialog', async () => {
      const { user, dialog, trigger, onChange, onClose } = await renderInDialog();

      await user.click(trigger);
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
      expect(dialog).toBeInTheDocument();
      expect(trigger).toHaveFocus();

      await user.keyboard('{Escape}');

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes only the list on Escape after a click inside the list took the focus off the trigger', async () => {
      const { user, dialog, trigger, onClose } = await renderInDialog();

      await user.click(trigger);
      await user.click(screen.getByText('Wallet types'));
      expect(trigger).not.toHaveFocus();
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(dialog).toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('selects with the keyboard and keeps the focus on the trigger inside the dialog', async () => {
      const { user, dialog, trigger, onChange, onClose } = await renderInDialog();

      await user.click(trigger);
      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('3');
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
      expect(dialog).toContainElement(trigger);
    });

    it('selects with the mouse', async () => {
      const { user, trigger, onChange, onClose } = await renderInDialog();

      await user.click(trigger);
      await user.click(screen.getByRole('option', { name: /Option 2/ }));

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('2');
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
  });

  describe.each(dropdownPlacements)('List layer inside a dialog when the consumer asks for the list $placement', ({ usePortal }) => {
    const renderInScrollingDialog = async () => {
      const onChange = vi.fn();
      const onClose = vi.fn();
      const user = userEvent.setup();
      const dialog = await renderInsideOpenDialog(
        <DialogShell isOpen onClose={onClose} title="Edit profile">
          <div data-testid="scrolling-section">
            <input aria-label="Previous field" />
            <Select value="1" options={mockOptions} onChange={onChange} usePortal={usePortal} />
            <input aria-label="Next field" />
          </div>
          <div data-testid="unrelated-section" />
        </DialogShell>
      );
      const trigger = screen.getByRole('button', { name: /Option 1/ });
      return { user, dialog, trigger, onChange, onClose };
    };

    it('renders the list outside the dialog, where the dialog cannot clip it', async () => {
      const { user, dialog, trigger } = await renderInScrollingDialog();

      await user.click(trigger);

      expect(dialog).not.toContainElement(screen.getByRole('listbox'));
    });

    it('selects with the mouse while the dialog blocks the pointer outside itself', async () => {
      const { user, trigger, onChange, onClose } = await renderInScrollingDialog();

      await user.click(trigger);
      await user.click(screen.getByRole('option', { name: /Option 3/ }));

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith('3');
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('closes only the list when something that holds the trigger scrolls', async () => {
      const { user, dialog, trigger, onClose } = await renderInScrollingDialog();

      await user.click(trigger);
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      const scrolledAway = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -40, 200, 40));
      fireEvent.scroll(screen.getByTestId('scrolling-section'));
      scrolledAway.mockRestore();

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(dialog).toBeInTheDocument();
    });

    it('keeps the list open when the scroll event is of a scroll that ended before the list opened', async () => {
      const { user, trigger } = await renderInScrollingDialog();

      await user.click(trigger);
      fireEvent.scroll(screen.getByTestId('scrolling-section'));

      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('keeps the list open when the list itself or an unrelated area scrolls', async () => {
      const { user, trigger } = await renderInScrollingDialog();

      await user.click(trigger);
      const listbox = screen.getByRole('listbox');

      fireEvent.scroll(screen.getByTestId('unrelated-section'));
      fireEvent.scroll(listbox.parentElement as HTMLElement);

      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('closes the list when the window is resized', async () => {
      const { user, trigger, onClose } = await renderInScrollingDialog();

      await user.click(trigger);
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      fireEvent(window, new Event('resize'));

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('closes on Tab from the active option and moves focus to the next field', async () => {
      const { user, trigger, onChange } = await renderInScrollingDialog();

      await user.click(trigger);
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();

      await user.tab();

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Next field')).toHaveFocus();
    });

    it('closes on Shift+Tab from the active option and moves focus to the previous field', async () => {
      const { user, trigger, onChange } = await renderInScrollingDialog();

      await user.click(trigger);
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('option', { name: /Option 2/ })).toHaveFocus();

      await user.tab({ shift: true });

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Previous field')).toHaveFocus();
    });
  });

  describe('Searchable list inside a dialog', () => {
    beforeAll(() => {
      Element.prototype.scrollIntoView = vi.fn();
    });

    afterAll(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('stays inside the dialog when the consumer asks for it inline, so the search box takes the focus', async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      const dialog = await renderInsideOpenDialog(
        <DialogShell isOpen onClose={vi.fn()} title="Edit profile">
          <Select value="1" options={mockOptions} onChange={onChange} usePortal={false} enableSearch />
        </DialogShell>
      );

      await user.click(screen.getByRole('button', { name: /Option 1/ }));
      const searchInput = screen.getByPlaceholderText('Search...');

      expect(dialog).toContainElement(screen.getByRole('listbox'));
      expect(searchInput).toHaveFocus();

      await user.keyboard('3');

      expect(searchInput).toHaveValue('3');
      expect(screen.getAllByRole('option')).toHaveLength(1);

      await user.keyboard('{ArrowDown}{Enter}');

      expect(onChange).toHaveBeenCalledWith('3');
    });
  });

  describe('List placement outside a dialog', () => {
    it('renders the list beside the trigger when usePortal is false', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <div data-testid="host">
          <Select value="1" options={mockOptions} onChange={vi.fn()} usePortal={false} />
        </div>
      );

      await user.click(screen.getByRole('button', { name: /Option 1/ }));

      expect(screen.getByTestId('host')).toContainElement(screen.getByRole('listbox'));
    });

    it('renders the list in the page body when usePortal is true', async () => {
      const user = userEvent.setup();
      renderWithChakra(
        <div data-testid="host">
          <Select value="1" options={mockOptions} onChange={vi.fn()} usePortal />
        </div>
      );

      await user.click(screen.getByRole('button', { name: /Option 1/ }));

      expect(screen.getByTestId('host')).not.toContainElement(screen.getByRole('listbox'));
    });

    it.each(dropdownPlacements)('keeps the list rendered $placement open while the page scrolls or resizes', async ({ usePortal }) => {
      const user = userEvent.setup();
      renderWithChakra(
        <div data-testid="scrolling-host">
          <Select value="1" options={mockOptions} onChange={vi.fn()} usePortal={usePortal} />
        </div>
      );

      await user.click(screen.getByRole('button', { name: /Option 1/ }));

      fireEvent.scroll(screen.getByTestId('scrolling-host'));
      fireEvent.scroll(document);
      fireEvent(window, new Event('resize'));

      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });
  });
});
