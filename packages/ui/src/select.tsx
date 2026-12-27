import {
    Box,
    HStack,
    Input,
    Portal,
    Spinner,
    Text,
    VStack,
} from '@chakra-ui/react';
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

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
  sectionLabel?: string | undefined;
  noWrap?: boolean;
  openUpwards?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  variant?: 'bordered' | 'borderless';
  usePortal?: boolean;
}

const NO_OPTION_INDEX = -1;
const FIRST_OPTION_INDEX = 0;
const SPACE_KEY = ' ';
const TEXT_CARET_KEYS = ['Home', 'End'];

type ActiveIndexResolver = (currentIndex: number, lastIndex: number) => number;

const NEXT_ACTIVE_INDEX_BY_KEY: Record<string, ActiveIndexResolver> = {
  ArrowDown: (currentIndex, lastIndex) => Math.min(currentIndex + 1, lastIndex),
  ArrowUp: (currentIndex, lastIndex) =>
    currentIndex === NO_OPTION_INDEX ? lastIndex : Math.max(currentIndex - 1, FIRST_OPTION_INDEX),
  Home: () => FIRST_OPTION_INDEX,
  End: (_currentIndex, lastIndex) => lastIndex,
};

const UNSELECTED_OPENING_INDEX_BY_KEY: Record<string, (lastIndex: number) => number> = {
  ArrowDown: () => FIRST_OPTION_INDEX,
  ArrowUp: (lastIndex) => lastIndex,
  Enter: () => NO_OPTION_INDEX,
  [SPACE_KEY]: () => NO_OPTION_INDEX,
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
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0, width: 0 });

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const clickedInsideContainer = containerRef.current?.contains(target);
      const clickedInsideDropdown = dropdownRef.current?.contains(target);
      
      if (!clickedInsideContainer && !clickedInsideDropdown) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      setDropdownPosition({
        top: openUpwards ? rect.top - 8 : rect.bottom + 8,
        left: rect.left,
        width: rect.width,
      });
    }
  }, [isOpen, openUpwards]);

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    if (onSearchChange) {
      onSearchChange(query);
    }
  };

  const filteredOptions = enableSearch && searchQuery && !onSearchChange
    ? options.filter((opt) =>
        opt.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
        opt.value.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : options;

  const selectedOption = options.find((opt) => opt.value === value);

  const navigableOptions = isLoading ? [] : filteredOptions;
  const hasNavigableOptions = navigableOptions.length > 0;
  const lastIndex = navigableOptions.length - 1;
  const selectedIndex = navigableOptions.findIndex((opt) => opt.value === value);
  const activeIndex = navigableOptions.findIndex((opt) => opt.value === activeValue);
  const getOptionId = (index: number) => `${listboxId}-option-${index}`;

  useEffect(() => {
    if (!isOpen) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;

      event.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
    };

    window.addEventListener('keydown', handleEscape, true);

    return () => {
      window.removeEventListener('keydown', handleEscape, true);
    };
  }, [isOpen]);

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

  const handleSelect = (optionValue: string) => {
    if (dropdownRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
    onChange(optionValue);
    setIsOpen(false);
    setSearchQuery('');
  };

  const handleClosedKeyDown = (event: ReactKeyboardEvent) => {
    const resolveUnselectedOpeningIndex = UNSELECTED_OPENING_INDEX_BY_KEY[event.key];
    if (!resolveUnselectedOpeningIndex) return;

    event.preventDefault();
    const openingIndex = selectedIndex === NO_OPTION_INDEX ? resolveUnselectedOpeningIndex(lastIndex) : selectedIndex;
    setActiveValue(navigableOptions[openingIndex]?.value ?? null);
    setIsOpen(true);
  };

  const handleOpenKeyDown = (event: ReactKeyboardEvent) => {
    const isTypingInSearch = event.target instanceof HTMLInputElement;

    if (event.key === 'Tab') {
      triggerRef.current?.focus();
      setIsOpen(false);
      return;
    }

    const resolveNextActiveIndex = NEXT_ACTIVE_INDEX_BY_KEY[event.key];
    if (resolveNextActiveIndex) {
      if (isTypingInSearch && TEXT_CARET_KEYS.includes(event.key)) return;
      event.preventDefault();
      const currentIndex = activeIndex === NO_OPTION_INDEX ? selectedIndex : activeIndex;
      setActiveValue(navigableOptions[resolveNextActiveIndex(currentIndex, lastIndex)]?.value ?? null);
      return;
    }

    const isCommitKey = event.key === 'Enter' || (event.key === SPACE_KEY && !isTypingInSearch);
    const activeOption = navigableOptions[activeIndex];
    if (!isCommitKey || !activeOption) return;

    event.preventDefault();
    handleSelect(activeOption.value);
  };

  const sizeStyles = {
    xs: { px: 2, py: 1.5, fontSize: 'xs' },
    sm: { px: 3, py: 2, fontSize: 'sm' },
    md: { px: 4, py: 2.5, fontSize: 'sm' },
    lg: { px: 5, py: 3, fontSize: 'md' },
  };

  const currentSize = sizeStyles[size];

  const isBordered = variant === 'bordered';

  const dropdownContent = (
    <>
      {enableSearch && (
        <Box p={3} borderBottomWidth="1px" borderColor="border">
          <Input
            placeholder={searchPlaceholder}
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            size="sm"
            bg="bg.muted"
            borderColor="border"
            _focus={{ borderColor: 'accent.solid' }}
            autoFocus
            px={3}
            {...(hasNavigableOptions ? { 'aria-controls': listboxId } : {})}
            {...(activeIndex === NO_OPTION_INDEX ? {} : { 'aria-activedescendant': getOptionId(activeIndex) })}
          />
        </Box>
      )}

      {isLoading && (
        <Box p={4} textAlign="center">
          <Spinner size="sm" color="blue.fg" />
        </Box>
      )}

      {!isLoading && filteredOptions.length === 0 && (
        <Box p={4} textAlign="center">
          <Text color="fg.muted" fontSize="sm">
            {emptyMessage}
          </Text>
        </Box>
      )}

      {!isLoading && filteredOptions.length > 0 && (
        <>
          {sectionLabel && (
            <Box px={3} py={2} bg="bg.muted">
              <Text fontSize="xs" color="fg.muted" fontWeight="medium">
                {sectionLabel}
              </Text>
            </Box>
          )}
          <VStack
            gap={0}
            align="stretch"
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            aria-labelledby={triggerId}
          >
            {filteredOptions.map((option, index) => (
              <Box
                key={option.value}
                id={getOptionId(index)}
                role="option"
                aria-selected={value === option.value}
                {...(index === activeIndex && !enableSearch ? { tabIndex: -1 } : {})}
                px={4}
                py={2.5}
                cursor="pointer"
                bg={value === option.value || index === activeIndex ? 'bg.muted' : 'transparent'}
                _hover={{ bg: 'bg.muted' }}
                onClick={() => handleSelect(option.value)}
                borderBottomWidth="1px"
                borderColor="border"
              >
                <VStack align="start" gap={0}>
                  <Text fontWeight="medium" fontSize="sm" color="fg">
                    {option.label}
                  </Text>
                  {option.description && (
                    <Text fontSize="xs" color="fg.muted">
                      {option.description}
                    </Text>
                  )}
                </VStack>
              </Box>
            ))}
          </VStack>
        </>
      )}
    </>
  );

  return (
    <Box
      position="relative"
      w="100%"
      minW={minWidth}
      ref={containerRef}
      onKeyDown={isOpen ? handleOpenKeyDown : handleClosedKeyDown}
    >
      <Box
        as="button"
        ref={triggerRef}
        id={triggerId}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        {...(isOpen && hasNavigableOptions ? { 'aria-controls': listboxId } : {})}
        w="100%"
        px={currentSize.px}
        py={currentSize.py}
        bg={isBordered ? 'bg.panel' : 'transparent'}
        border={isBordered ? '1px solid' : undefined}
        borderColor={isBordered ? 'border' : undefined}
        textAlign="left"
        cursor="pointer"
        borderRadius="md"
        _hover={{ bg: 'bg.muted', borderColor: isBordered ? 'fg.muted' : undefined }}
        onClick={() => {
          setActiveValue(null);
          setIsOpen(!isOpen);
        }}
      >
        <HStack justify="space-between">
          <VStack align="start" gap={0}>
            {label && (
              <Text fontSize={size === 'xs' ? '2xs' : 'xs'} color="fg.muted">
                {label}
              </Text>
            )}
            <Text fontSize={currentSize.fontSize} fontWeight="medium" color="fg" whiteSpace={noWrap ? 'nowrap' : undefined}>
              {selectedOption?.label ?? placeholder}
            </Text>
            {description && selectedOption && (
              <Text fontSize={size === 'xs' ? '2xs' : 'xs'} color="fg.muted">
                {description}
              </Text>
            )}
          </VStack>
          <Text fontSize={size === 'xs' ? '2xs' : 'xs'} color="fg.muted">▼</Text>
        </HStack>
      </Box>

      {isOpen && (
        usePortal ? (
          <Portal>
            <Box
              ref={dropdownRef}
              position="fixed"
              top={openUpwards ? 'auto' : `${dropdownPosition.top}px`}
              bottom={openUpwards ? `calc(100vh - ${dropdownPosition.top}px)` : 'auto'}
              left={`${dropdownPosition.left}px`}
              width={`${dropdownPosition.width}px`}
              bg="bg.panel"
              border="1px solid"
              borderColor="border"
              borderRadius="md"
              shadow="lg"
              zIndex={99999}
              maxH="400px"
              overflowY="auto"
            >
              {dropdownContent}
            </Box>
          </Portal>
        ) : (
          <Box
            ref={dropdownRef}
            position="absolute"
            top={openUpwards ? 'auto' : '100%'}
            bottom={openUpwards ? '100%' : 'auto'}
            left={0}
            width="100%"
            bg="bg.panel"
            border="1px solid"
            borderColor="border"
            borderRadius="md"
            shadow="lg"
            zIndex={1}
            maxH="400px"
            overflowY="auto"
            mt={openUpwards ? 0 : 2}
            mb={openUpwards ? 2 : 0}
          >
            {dropdownContent}
          </Box>
        )
      )}
    </Box>
  );
};
