import { Box, Flex, Text } from '@chakra-ui/react';
import { Badge, Switch } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { DISABLED_OPACITY, UNAVAILABLE_OPACITY } from './constants';

export interface FilterToggleProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  tag?: string;
  tagColorPalette?: string;
  forceDisabled?: boolean;
}

export const FilterToggle = ({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  tag,
  tagColorPalette = 'gray',
  forceDisabled = false,
}: FilterToggleProps): ReactElement => {
  const isDisabled = disabled || forceDisabled;
  const disabledOpacity = forceDisabled ? UNAVAILABLE_OPACITY : DISABLED_OPACITY;

  return (
    <Box
      p={3}
      bg="bg.muted"
      borderRadius="md"
      borderWidth="1px"
      borderColor={!forceDisabled && checked ? 'trading.profit' : 'border'}
      opacity={isDisabled ? disabledOpacity : 1}
    >
      <Flex justify="space-between" align="flex-start" gap={3}>
        <Box flex={1}>
          <Flex align="center" gap={2}>
            <Text fontSize="sm" fontWeight="medium">
              {label}
            </Text>
            {tag && (
              <Badge size="sm" colorPalette={forceDisabled ? 'gray' : tagColorPalette} variant="subtle">
                {tag}
              </Badge>
            )}
          </Flex>
          <Text fontSize="xs" color="fg.muted" mt={1}>
            {description}
          </Text>
        </Box>
        <Switch
          checked={forceDisabled ? false : checked}
          onCheckedChange={onChange}
          disabled={isDisabled}
          size="sm"
        />
      </Flex>
    </Box>
  );
};
