import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { Switch } from '@marketmind/ui';

interface PopoverListProps {
  children: ReactNode;
  p?: number;
  maxH?: string;
}

export const PopoverList = ({ children, p = 2, maxH = '400px' }: PopoverListProps) => (
  <Box p={p}>
    <Stack gap={2} maxH={maxH} overflowY="auto">
      {children}
    </Stack>
  </Box>
);

interface PopoverListHeaderProps {
  title: ReactNode;
  action?: ReactNode;
}

export const PopoverListHeader = ({ title, action }: PopoverListHeaderProps) => (
  <Flex justify="space-between" align="center" px={1} py={0.5}>
    <Text fontSize="sm" fontWeight="semibold">{title}</Text>
    {action !== undefined && <Box flexShrink={0}>{action}</Box>}
  </Flex>
);

interface PopoverSectionLabelProps {
  children: ReactNode;
}

export const PopoverSectionLabel = ({ children }: PopoverSectionLabelProps) => (
  <Text
    fontSize="2xs"
    fontWeight="bold"
    color="fg.muted"
    textTransform="uppercase"
    letterSpacing="wide"
    px={1}
    pt={1}
  >
    {children}
  </Text>
);

interface PopoverActionItemProps {
  icon?: ReactNode;
  label: ReactNode;
  active?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
  onClick?: () => void;
  'data-testid'?: string;
}

export const PopoverActionItem = ({
  icon,
  label,
  active = false,
  disabled = false,
  trailing,
  onClick,
  'data-testid': testId,
}: PopoverActionItemProps) => (
  <Flex
    align="center"
    justify="space-between"
    gap={2}
    px={2}
    py={1.5}
    borderRadius="md"
    cursor={disabled ? 'not-allowed' : 'pointer'}
    bg={active ? 'bg.muted' : 'transparent'}
    opacity={disabled ? 0.5 : 1}
    _hover={disabled ? undefined : { bg: 'bg.muted' }}
    onClick={disabled ? undefined : onClick}
    data-testid={testId}
  >
    <Flex align="center" gap={2} flex={1} minW={0}>
      {icon !== undefined && <Box color="fg.muted" flexShrink={0}>{icon}</Box>}
      <Text fontSize="xs" fontWeight={active ? 'semibold' : 'medium'} truncate>
        {label}
      </Text>
    </Flex>
    {trailing !== undefined && <Box flexShrink={0}>{trailing}</Box>}
  </Flex>
);

interface PopoverToggleItemProps {
  icon?: ReactNode;
  label: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  trailing?: ReactNode;
  'data-testid'?: string;
  ariaLabel?: string;
}

export const PopoverToggleItem = ({
  icon,
  label,
  checked,
  onCheckedChange,
  disabled = false,
  trailing,
  'data-testid': testId,
  ariaLabel,
}: PopoverToggleItemProps) => (
  <Flex align="center" justify="space-between" gap={2} px={2} py={1}>
    <Flex align="center" gap={2} flex={1} minW={0}>
      {icon !== undefined && <Box color="fg.muted" flexShrink={0}>{icon}</Box>}
      <Text fontSize="xs" fontWeight="medium" truncate>{label}</Text>
    </Flex>
    {trailing !== undefined && <Box flexShrink={0}>{trailing}</Box>}
    <Switch
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel ?? (typeof label === 'string' ? label : '')}
      data-testid={testId}
    />
  </Flex>
);
