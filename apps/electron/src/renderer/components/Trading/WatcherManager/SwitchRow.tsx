import { Box, Flex, HStack, Text } from '@chakra-ui/react';
import { Badge, Switch } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { UNAVAILABLE_OPACITY } from './constants';

interface SwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  isDisabled?: boolean;
  isUnavailable?: boolean;
  tag?: string;
  control?: ReactNode;
  pl?: number;
}

export const SwitchRow = ({
  label,
  description,
  checked,
  onChange,
  isDisabled = false,
  isUnavailable = false,
  tag,
  control,
  pl,
}: SwitchRowProps): ReactElement => {
  const toggle = <Switch checked={!isUnavailable && checked} onCheckedChange={onChange} disabled={isDisabled || isUnavailable} />;

  return (
    <Flex justify="space-between" align="center" pl={pl} opacity={isUnavailable ? UNAVAILABLE_OPACITY : 1}>
      <Box>
        {tag ? (
          <Flex align="center" gap={2}>
            <Text fontSize="sm">{label}</Text>
            <Badge size="sm" colorPalette={isUnavailable ? 'gray' : 'purple'} variant="subtle">
              {tag}
            </Badge>
          </Flex>
        ) : (
          <Text fontSize="sm">{label}</Text>
        )}
        <Text fontSize="xs" color="fg.muted">{description}</Text>
      </Box>
      {control === undefined ? toggle : (
        <HStack gap={2}>
          {control}
          {toggle}
        </HStack>
      )}
    </Flex>
  );
};
