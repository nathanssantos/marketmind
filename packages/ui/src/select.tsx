import { Box, Portal } from '@chakra-ui/react';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { InsideDialogContext } from './inside-dialog-context';
import { InlineList, PortalledList } from './select-dropdown';
import {
  commitsActiveOption,
  findNextIndexResolver,
  findOpeningIndexResolver,
  movesTextCaret,
  NO_OPTION_INDEX,
} from './select-keyboard';
import { SelectOptionList, type SelectOption } from './select-option-list';
import {
  captureTriggerSnapshot,
  fitsBetterAbove,
  measureListAnchor,
  placeListAtAnchor,
  placeListInsideWindow,
  type ListAnchor,
  type TriggerSnapshot,
} from './select-placement';
import { SelectTrigger, type SelectSize, type SelectVariant } from './select-trigger';
import { useSelectDismissal } from './use-select-dismissal';

export interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  enableSearch?: boolean;
  label?: string;
  description?: string;
  isLoading?: boolean;
  onSearchChange?: (query: string) => void;
  searchPlaceholder?: string;
  emptyMessage?: string;
  minWidth?: string;
  sectionLabel?: string;
  noWrap?: boolean;
  openUpwards?: boolean;
  size?: SelectSize;
  variant?: SelectVariant;
  usePortal?: boolean;
  disabled?: boolean;
}

const filterOptions = (options: SelectOption[], searchQuery: string): SelectOption[] => {
  const query = searchQuery.toLowerCase();
  return options.filter((opt) => opt.label.toLowerCase().includes(query) || opt.value.toLowerCase().includes(query));
};

export const Select = ({
  value,
  options,
  onChange,
  placeholder = 'Select an option',
  enableSearch = false,
  label,
  description,
  isLoading = false,
  onSearchChange,
  searchPlaceholder = 'Search...',
  emptyMessage = 'No options found',
  minWidth,
  sectionLabel,
  noWrap = false,
  openUpwards = false,
  size = 'md',
  variant = 'bordered',
  usePortal = true,
  disabled = false,
}: SelectProps) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeValue, setActiveValue] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const listboxId = `${baseId}-listbox`;
  const [listAnchor, setListAnchor] = useState<ListAnchor>({ top: 0, left: 0, width: 0 });
  const rendersInDialogLayer = useContext(InsideDialogContext) && !enableSearch;
  const [triggerSnapshot, setTriggerSnapshot] = useState<TriggerSnapshot | null>(null);
  const [opensAboveTrigger, setOpensAboveTrigger] = useState(openUpwards);
  const close = useCallback(() => setIsOpen(false), []);

  useSelectDismissal({ isOpen, close, rendersInDialogLayer, triggerSnapshot, containerRef, dropdownRef, triggerRef });

  useEffect(() => {
    if (isOpen && containerRef.current) setListAnchor(measureListAnchor(containerRef.current, openUpwards));
  }, [isOpen, openUpwards]);

  useLayoutEffect(() => {
    const list = dropdownRef.current;
    if (!isOpen || !triggerSnapshot || !list) return;
    setOpensAboveTrigger(fitsBetterAbove({ list, trigger: triggerSnapshot, prefersAbove: openUpwards }));
  }, [isOpen, triggerSnapshot, openUpwards]);

  const filteredOptions = enableSearch && !onSearchChange ? filterOptions(options, searchQuery) : options;
  const navigableOptions = isLoading ? [] : filteredOptions;
  const lastIndex = navigableOptions.length - 1;
  const selectedIndex = navigableOptions.findIndex((opt) => opt.value === value);
  const activeIndex = navigableOptions.findIndex((opt) => opt.value === activeValue);

  useEffect(() => {
    if (!isOpen) return;
    const activeOptionElement = listboxRef.current?.children.item(activeIndex);
    if (!(activeOptionElement instanceof HTMLElement)) return;

    if (enableSearch) {
      activeOptionElement.scrollIntoView({ block: 'nearest' });
      return;
    }

    activeOptionElement.focus();
  }, [isOpen, activeIndex, enableSearch]);

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    onSearchChange?.(query);
  };

  const handleSelect = (optionValue: string) => {
    if (dropdownRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
    onChange(optionValue);
    close();
    setSearchQuery('');
  };

  const openList = (initialActiveValue: string | null) => {
    if (rendersInDialogLayer && containerRef.current) setTriggerSnapshot(captureTriggerSnapshot(containerRef.current));
    setActiveValue(initialActiveValue);
    setIsOpen(true);
  };

  const handleClosedKeyDown = (event: ReactKeyboardEvent) => {
    const resolveOpeningIndex = findOpeningIndexResolver(event.key);
    if (disabled || !resolveOpeningIndex) return;

    event.preventDefault();
    const openingIndex = selectedIndex === NO_OPTION_INDEX ? resolveOpeningIndex(lastIndex) : selectedIndex;
    openList(navigableOptions[openingIndex]?.value ?? null);
  };

  const handleOpenKeyDown = (event: ReactKeyboardEvent) => {
    const isTypingInSearch = event.target instanceof HTMLInputElement;

    if (event.key === 'Tab') {
      triggerRef.current?.focus();
      close();
      return;
    }

    const resolveNextIndex = findNextIndexResolver(event.key);
    if (resolveNextIndex) {
      if (isTypingInSearch && movesTextCaret(event.key)) return;
      event.preventDefault();
      const currentIndex = activeIndex === NO_OPTION_INDEX ? selectedIndex : activeIndex;
      setActiveValue(navigableOptions[resolveNextIndex(currentIndex, lastIndex)]?.value ?? null);
      return;
    }

    const activeOption = navigableOptions[activeIndex];
    if (!activeOption || !commitsActiveOption(event.key, isTypingInSearch)) return;

    event.preventDefault();
    handleSelect(activeOption.value);
  };

  const optionList = (
    <SelectOptionList
      value={value}
      options={filteredOptions}
      activeIndex={activeIndex}
      onSelect={handleSelect}
      listboxRef={listboxRef}
      listboxId={listboxId}
      triggerId={triggerId}
      isLoading={isLoading}
      emptyMessage={emptyMessage}
      sectionLabel={sectionLabel}
      enableSearch={enableSearch}
      searchQuery={searchQuery}
      searchPlaceholder={searchPlaceholder}
      onSearchChange={handleSearchChange}
    />
  );

  return (
    <Box
      position="relative"
      w="100%"
      minW={minWidth}
      ref={containerRef}
      onKeyDown={isOpen ? handleOpenKeyDown : handleClosedKeyDown}
    >
      <SelectTrigger
        id={triggerId}
        triggerRef={triggerRef}
        isOpen={isOpen}
        controlledListboxId={isOpen && navigableOptions.length > 0 ? listboxId : null}
        onToggle={() => (isOpen ? close() : openList(null))}
        size={size}
        variant={variant}
        noWrap={noWrap}
        label={label}
        description={description}
        selectedLabel={options.find((opt) => opt.value === value)?.label}
        placeholder={placeholder}
        disabled={disabled}
      />

      {isOpen && (usePortal || rendersInDialogLayer) && (
        <Portal>
          <PortalledList
            dropdownRef={dropdownRef}
            {...(rendersInDialogLayer && triggerSnapshot
              ? { placement: placeListInsideWindow(triggerSnapshot, opensAboveTrigger), textStyle: { fontSize: triggerSnapshot.fontSize, lineHeight: triggerSnapshot.lineHeight } }
              : { placement: placeListAtAnchor(listAnchor, openUpwards) })}
          >
            {optionList}
          </PortalledList>
        </Portal>
      )}

      {isOpen && !usePortal && !rendersInDialogLayer && (
        <InlineList dropdownRef={dropdownRef} openUpwards={openUpwards}>
          {optionList}
        </InlineList>
      )}
    </Box>
  );
};
