import { Box, HStack, Text, VStack } from '@chakra-ui/react';
import type { RefObject } from 'react';

const SIZE_STYLES = {
  xs: { px: 2, py: 1.5, fontSize: 'xs', captionSize: '2xs' },
  sm: { px: 3, py: 2, fontSize: 'sm', captionSize: 'xs' },
  md: { px: 4, py: 2.5, fontSize: 'sm', captionSize: 'xs' },
  lg: { px: 5, py: 3, fontSize: 'md', captionSize: 'xs' },
} as const;

export type SelectSize = keyof typeof SIZE_STYLES;
export type SelectVariant = 'bordered' | 'borderless';

const BORDERED_FRAME = { bg: 'bg.panel', border: '1px solid', borderColor: 'border', _hover: { bg: 'bg.muted', borderColor: 'fg.muted' } };
const BORDERLESS_FRAME = { bg: 'transparent', _hover: { bg: 'bg.muted' } };

interface SelectTriggerProps {
  id: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  isOpen: boolean;
  controlledListboxId: string | null;
  onToggle: () => void;
  size: SelectSize;
  variant: SelectVariant;
  noWrap: boolean;
  label?: string;
  description?: string;
  selectedLabel?: string;
  placeholder: string;
  disabled: boolean;
}

export const SelectTrigger = ({
  id,
  triggerRef,
  isOpen,
  controlledListboxId,
  onToggle,
  size,
  variant,
  noWrap,
  label,
  description,
  selectedLabel,
  placeholder,
  disabled,
}: SelectTriggerProps) => {
  const { px, py, fontSize, captionSize } = SIZE_STYLES[size];
  const frame = variant === 'bordered' ? BORDERED_FRAME : BORDERLESS_FRAME;

  return (
    <Box
      as="button"
      ref={triggerRef}
      id={id}
      aria-haspopup="listbox"
      aria-expanded={isOpen}
      {...(controlledListboxId === null ? {} : { 'aria-controls': controlledListboxId })}
      w="100%"
      px={px}
      py={py}
      {...frame}
      textAlign="left"
      cursor={disabled ? 'not-allowed' : 'pointer'}
      {...(disabled ? { opacity: 0.5, disabled: true } : {})}
      borderRadius="md"
      onClick={onToggle}
    >
      <HStack justify="space-between">
        <VStack align="start" gap={0}>
          {label && (
            <Text fontSize={captionSize} color="fg.muted">
              {label}
            </Text>
          )}
          <Text fontSize={fontSize} fontWeight="medium" color="fg" whiteSpace={noWrap ? 'nowrap' : undefined}>
            {selectedLabel ?? placeholder}
          </Text>
          {description && selectedLabel !== undefined && (
            <Text fontSize={captionSize} color="fg.muted">
              {description}
            </Text>
          )}
        </VStack>
        <Text fontSize={captionSize} color="fg.muted">▼</Text>
      </HStack>
    </Box>
  );
};
