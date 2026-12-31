import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { zoom } = vi.hoisted(() => ({ zoom: { zoomLevel: 100, zoomIn: vi.fn(), zoomOut: vi.fn() } }));

vi.mock('@renderer/services/trpc', () => ({
  trpc: {
    layout: {
      get: { query: vi.fn().mockResolvedValue(null) },
      save: { mutate: vi.fn().mockResolvedValue({ success: true }) },
    },
  },
}));
vi.mock('../../hooks/useUIZoom', () => ({ useUIZoom: () => zoom }));

import { ZOOM_MAX, ZOOM_MIN } from '../../constants/defaults';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { LayoutTabBar } from './LayoutTabBar';

const [template] = useLayoutStore.getState().layoutPresets;

const renderBar = (names: string[]): void => {
  useLayoutStore.setState({
    layoutPresets: names.map((name) => ({ ...template!, id: `id-${name}`, name })),
    activeLayoutId: `id-${names[0]}`,
  });
  render(
    <ChakraProvider value={defaultSystem}>
      <LayoutTabBar />
    </ChakraProvider>,
  );
};

const layoutNames = (): string[] => useLayoutStore.getState().layoutPresets.map(({ name }) => name);

const openMenuOf = async (name: string): Promise<void> => {
  fireEvent.contextMenu(screen.getByText(name));
  await screen.findByText('Rename');
};

describe('LayoutTabBar', () => {
  beforeEach(() => {
    zoom.zoomLevel = 100;
  });

  it('activates the clicked layout', () => {
    renderBar(['Day', 'Swing']);
    fireEvent.click(screen.getByText('Swing'));
    expect(useLayoutStore.getState().activeLayoutId).toBe('id-Swing');
  });

  it('creates a layout with the suggested name of the template', async () => {
    renderBar(['Day']);
    fireEvent.click(screen.getByLabelText('Add layout'));
    const nameInput = await screen.findByPlaceholderText<HTMLInputElement>('Layout name');
    const suggestedName = nameInput.value;
    expect(suggestedName).not.toBe('');
    fireEvent.click(screen.getByText('Create'));

    await waitFor(() => expect(layoutNames()).toEqual(['Day', suggestedName]));
    await waitFor(() => expect(screen.queryByPlaceholderText('Layout name')).toBeNull());
  });

  it('renames a layout with Enter and trims the name', async () => {
    renderBar(['Day', 'Swing']);
    await openMenuOf('Swing');
    fireEvent.click(screen.getByText('Rename'));
    const nameInput = await screen.findByPlaceholderText('Layout name');
    expect(nameInput).toHaveValue('Swing');
    expect(screen.queryByText('Template')).toBeNull();
    fireEvent.change(nameInput, { target: { value: '  Weekly ' } });
    fireEvent.keyDown(nameInput, { key: 'Enter' });

    await waitFor(() => expect(layoutNames()).toEqual(['Day', 'Weekly']));
  });

  it('does not save an empty name', async () => {
    renderBar(['Day']);
    fireEvent.click(screen.getByLabelText('Add layout'));
    const nameInput = await screen.findByPlaceholderText('Layout name');
    fireEvent.change(nameInput, { target: { value: '  ' } });
    fireEvent.keyDown(nameInput, { key: 'Enter' });

    expect(screen.getByText('Create').closest('button')).toBeDisabled();
    expect(layoutNames()).toEqual(['Day']);
  });

  it('duplicates and deletes from the menu', async () => {
    renderBar(['Day', 'Swing']);
    await openMenuOf('Swing');
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() => expect(layoutNames()).toEqual(['Day']));

    await openMenuOf('Day');
    expect(screen.queryByText('Delete')).toBeNull();
    fireEvent.click(screen.getByText('Duplicate'));
    await waitFor(() => expect(layoutNames()).toHaveLength(2));
  });

  it.each([
    { level: ZOOM_MIN, blocked: 'header.zoomOut', open: 'header.zoomIn' },
    { level: ZOOM_MAX, blocked: 'header.zoomIn', open: 'header.zoomOut' },
  ])('stops the zoom at $level', ({ level, blocked, open }) => {
    zoom.zoomLevel = level;
    renderBar(['Day']);
    expect(screen.getByLabelText(blocked)).toBeDisabled();
    expect(screen.getByLabelText(open)).toBeEnabled();
    expect(screen.getByText(`${level}%`)).toBeInTheDocument();
  });
});
