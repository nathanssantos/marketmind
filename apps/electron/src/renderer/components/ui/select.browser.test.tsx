import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { Select } from '@marketmind/ui';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { findSettledDialog, isInsideViewport, isWhatThePointerHits, listOpenedBy } from '../../../tests/utils/dialogPointer';
import { DialogShell } from './dialog-shell';

const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const SHORT_VIEWPORT = { width: 1280, height: 420 };
const initialViewport = { width: window.innerWidth, height: window.innerHeight };

const FIVE_OPTIONS = ['One', 'Two', 'Three', 'Four', 'Five'].map((label) => ({ value: label, label }));
const THIRTY_OPTIONS = Array.from({ length: 30 }, (_, index) => ({ value: `choice-${index}`, label: `Choice ${index}` }));
const SPACE_THAT_LEAVES_NO_ROOM_BELOW_PX = 500;
const SPACE_THAT_LEAVES_ROOM_ON_BOTH_SIDES_PX = 260;

const openSelectInDialog = async (select: ReactElement, spaceAbovePx = 0) => {
  const { container } = render(
    <ChakraProvider value={system}>
      <DialogShell isOpen onClose={vi.fn()} title="List placement">
        <div style={{ height: spaceAbovePx }} />
        {select}
      </DialogShell>
    </ChakraProvider>,
  );
  const dialog = await findSettledDialog(container);
  const trigger = dialog.querySelector('button[aria-haspopup="listbox"]') as HTMLElement;
  await userEvent.click(trigger);
  await screen.findByRole('listbox');
  return { trigger, list: listOpenedBy(trigger) };
};

describe('Select list placement inside a dialog', () => {
  afterAll(async () => {
    await page.viewport(initialViewport.width, initialViewport.height);
  });

  it('opens below the trigger when the list fits there', async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
    const { trigger, list } = await openSelectInDialog(<Select value="One" options={FIVE_OPTIONS} onChange={vi.fn()} />);

    expect(list.getBoundingClientRect().top).toBeGreaterThanOrEqual(trigger.getBoundingClientRect().bottom);
    expect(isInsideViewport(list)).toBe(true);
  });

  it('opens above the trigger when the list does not fit below', async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
    const { trigger, list } = await openSelectInDialog(
      <Select value="One" options={FIVE_OPTIONS} onChange={vi.fn()} />,
      SPACE_THAT_LEAVES_NO_ROOM_BELOW_PX,
    );

    expect(list.getBoundingClientRect().bottom).toBeLessThanOrEqual(trigger.getBoundingClientRect().top);
    expect(isInsideViewport(list)).toBe(true);
    for (const option of screen.getAllByRole('option')) {
      await waitFor(() => expect(isWhatThePointerHits(option), `"${option.textContent}" is not what the pointer hits`).toBe(true));
    }
  });

  it('opens above the trigger when the consumer asks for it and the list fits there', async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
    const { trigger, list } = await openSelectInDialog(
      <Select value="One" options={FIVE_OPTIONS} onChange={vi.fn()} openUpwards />,
      SPACE_THAT_LEAVES_ROOM_ON_BOTH_SIDES_PX,
    );

    expect(list.getBoundingClientRect().bottom).toBeLessThanOrEqual(trigger.getBoundingClientRect().top);
    expect(isInsideViewport(list)).toBe(true);
  });

  it('caps a long list to the room left in a short window and lets it scroll', async () => {
    await page.viewport(SHORT_VIEWPORT.width, SHORT_VIEWPORT.height);
    const { trigger, list } = await openSelectInDialog(<Select value="choice-0" options={THIRTY_OPTIONS} onChange={vi.fn()} />);
    const listBox = list.getBoundingClientRect();
    const triggerBox = trigger.getBoundingClientRect();

    expect(isInsideViewport(list)).toBe(true);
    expect(listBox.bottom <= triggerBox.top || listBox.top >= triggerBox.bottom).toBe(true);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  });

  it('reads with the font size and line height the dialog gives its fields', async () => {
    await page.viewport(DESKTOP_VIEWPORT.width, DESKTOP_VIEWPORT.height);
    const { trigger, list } = await openSelectInDialog(<Select value="One" options={FIVE_OPTIONS} onChange={vi.fn()} />);
    const field = getComputedStyle(trigger.parentElement as HTMLElement);
    const listText = getComputedStyle(list);

    expect(listText.fontSize).toBe(field.fontSize);
    expect(listText.lineHeight).toBe(field.lineHeight);
    expect(field.lineHeight).not.toBe(getComputedStyle(document.body).lineHeight);
  });
});
