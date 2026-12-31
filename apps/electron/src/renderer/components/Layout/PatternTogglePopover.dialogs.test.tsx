import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mutations } = vi.hoisted(() => {
  const mutation = () => ({ mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false });
  return { mutations: { create: mutation(), update: mutation(), duplicate: mutation(), remove: mutation() } };
});

vi.mock('@renderer/services/trpc', () => ({
  trpc: {
    layout: {
      get: { query: vi.fn().mockResolvedValue(null) },
      save: { mutate: vi.fn().mockResolvedValue({ success: true }) },
    },
  },
}));
vi.mock('@renderer/hooks/useUserPatterns', async () => {
  const { BUILTIN_PATTERNS } = await import('@marketmind/trading-core');
  const [definition] = BUILTIN_PATTERNS;
  const pattern = { definition, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  return {
    useUserPatterns: () => ({
      patterns: [
        { ...pattern, id: 'built-in', patternId: 'one', label: 'Built in', isCustom: false },
        { ...pattern, id: 'mine', patternId: 'two', label: 'Mine', isCustom: true },
      ],
      isLoading: false,
      ...mutations,
    }),
  };
});
vi.mock('@renderer/components/Patterns/PatternConfigDialog', () => ({
  PatternConfigDialog: ({ isOpen, mode, pattern, onSubmit }: { isOpen: boolean; mode: string; pattern?: { label: string }; onSubmit: (definition: unknown) => void }) =>
    isOpen ? <button onClick={() => onSubmit('definition')}>{`save ${mode} ${pattern?.label ?? ''}`.trim()}</button> : null,
}));

import { useLayoutStore } from '@renderer/store/layoutStore';
import { PatternTogglePopover } from './PatternTogglePopover';

const openPopover = async (): Promise<void> => {
  render(
    <ChakraProvider value={defaultSystem}>
      <PatternTogglePopover />
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByLabelText('chart.patterns.configure'));
  await screen.findByText('Mine');
};

describe('PatternTogglePopover dialogs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLayoutStore.setState({ focusedPanelId: 'panel-1' });
  });

  it('creates a pattern and closes the dialog', async () => {
    await openPopover();
    fireEvent.click(screen.getByText('chart.patterns.new'));
    fireEvent.click(screen.getByText('save create'));
    expect(mutations.create.mutateAsync).toHaveBeenCalledWith({ definition: 'definition' });
    await waitFor(() => expect(screen.queryByText('save create')).toBeNull());
  });

  it('saves the edited pattern', async () => {
    await openPopover();
    fireEvent.click(screen.getAllByLabelText('common.edit')[1]!);
    fireEvent.click(screen.getByText('save edit Mine'));
    expect(mutations.update.mutateAsync).toHaveBeenCalledWith({ id: 'mine', definition: 'definition' });
    await waitFor(() => expect(screen.queryByText('save edit Mine')).toBeNull());
  });

  it('duplicates any pattern but deletes only a custom one, after a question', async () => {
    await openPopover();
    fireEvent.click(screen.getAllByLabelText('common.duplicate')[0]!);
    expect(mutations.duplicate.mutateAsync).toHaveBeenCalledWith({ id: 'built-in' });

    fireEvent.click(screen.getByLabelText('common.delete'));
    await screen.findByText('chart.patterns.deleteTitle');
    expect(mutations.remove.mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('common.delete'));
    await waitFor(() => expect(mutations.remove.mutateAsync).toHaveBeenCalledWith({ id: 'mine' }));
  });
});
