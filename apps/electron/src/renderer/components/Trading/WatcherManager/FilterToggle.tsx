import { Box, Flex, Text } from '@chakra-ui/react';
import { Badge, Switch } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { DISABLED_OPACITY } from './constants';

export interface FilterToggleProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  tag?: string;
  tagColorPalette?: string;
}

export const FilterToggle = ({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  tag,
  tagColorPalette = 'gray',
}: FilterToggleProps): ReactElement => (
  <Box
    p={3}
    bg="bg.muted"
    borderRadius="md"
    borderWidth="1px"
    borderColor={checked ? 'trading.profit' : 'border'}
    opacity={disabled ? DISABLED_OPACITY : 1}
  >
    <Flex justify="space-between" align="flex-start" gap={3}>
      <Box flex={1}>
        <Flex align="center" gap={2}>
          <Text fontSize="sm" fontWeight="medium">
            {label}
          </Text>
          {tag && (
            <Badge size="sm" colorPalette={tagColorPalette} variant="subtle">
              {tag}
            </Badge>
          )}
        </Flex>
        <Text fontSize="xs" color="fg.muted" mt={1}>
          {description}
        </Text>
      </Box>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        size="sm"
      />
    </Flex>
  </Box>
);
