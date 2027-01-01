import { Box, Input, Spinner, Text, VStack } from '@chakra-ui/react';
import type { RefObject } from 'react';
import { NO_OPTION_INDEX } from './select-keyboard';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

interface SelectOptionListProps {
  value: string;
  options: SelectOption[];
  activeIndex: number;
  onSelect: (value: string) => void;
  listboxRef: RefObject<HTMLDivElement | null>;
  listboxId: string;
  triggerId: string;
  isLoading: boolean;
  emptyMessage: string;
  sectionLabel?: string;
  enableSearch: boolean;
  searchQuery: string;
  searchPlaceholder: string;
  onSearchChange: (query: string) => void;
}

const optionId = (listboxId: string, index: number): string => `${listboxId}-option-${index}`;

const SelectOptionRow = ({ id, option, isSelected, isActive, isFocusable, onSelect }: {
  id: string;
  option: SelectOption;
  isSelected: boolean;
  isActive: boolean;
  isFocusable: boolean;
  onSelect: (value: string) => void;
}) => (
  <Box
    id={id}
    role="option"
    aria-selected={isSelected}
    {...(isFocusable ? { tabIndex: -1 } : {})}
    px={4}
    py={2.5}
    cursor="pointer"
    bg={isSelected || isActive ? 'bg.muted' : 'transparent'}
    _hover={{ bg: 'bg.muted' }}
    onClick={() => onSelect(option.value)}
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
);

const SelectListBody = ({
  value,
  options,
  activeIndex,
  onSelect,
  listboxRef,
  listboxId,
  triggerId,
  isLoading,
  emptyMessage,
  sectionLabel,
  enableSearch,
}: SelectOptionListProps) => {
  if (isLoading) {
    return (
      <Box p={4} textAlign="center">
        <Spinner size="sm" color="blue.fg" />
      </Box>
    );
  }

  if (options.length === 0) {
    return (
      <Box p={4} textAlign="center">
        <Text color="fg.muted" fontSize="sm">
          {emptyMessage}
        </Text>
      </Box>
    );
  }

  return (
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
        {options.map((option, index) => (
          <SelectOptionRow
            key={option.value}
            id={optionId(listboxId, index)}
            option={option}
            isSelected={value === option.value}
            isActive={index === activeIndex}
            isFocusable={index === activeIndex && !enableSearch}
            onSelect={onSelect}
          />
        ))}
      </VStack>
    </>
  );
};

export const SelectOptionList = (props: SelectOptionListProps) => {
  const { enableSearch, searchPlaceholder, searchQuery, onSearchChange, isLoading, options, listboxId, activeIndex } = props;
  const isListboxRendered = !isLoading && options.length > 0;

  return (
    <>
      {enableSearch && (
        <Box p={3} borderBottomWidth="1px" borderColor="border">
          <Input
            placeholder={searchPlaceholder}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            size="sm"
            bg="bg.muted"
            borderColor="border"
            _focus={{ borderColor: 'accent.solid' }}
            autoFocus
            px={3}
            {...(isListboxRendered ? { 'aria-controls': listboxId } : {})}
            {...(activeIndex === NO_OPTION_INDEX ? {} : { 'aria-activedescendant': optionId(listboxId, activeIndex) })}
          />
        </Box>
      )}
      <SelectListBody {...props} />
    </>
  );
};
