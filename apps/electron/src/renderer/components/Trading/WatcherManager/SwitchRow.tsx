import { Box, Flex, HStack, Text } from '@chakra-ui/react';
import { Badge, Switch } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';

interface SwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  isDisabled?: boolean;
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
  tag,
  control,
  pl,
}: SwitchRowProps): ReactElement => {
  const toggle = <Switch checked={checked} onCheckedChange={onChange} disabled={isDisabled} />;

  return (
    <Flex justify="space-between" align="center" pl={pl}>
      <Box>
        {tag ? (
          <Flex align="center" gap={2}>
            <Text fontSize="sm">{label}</Text>
            <Badge size="sm" colorPalette="purple" variant="subtle">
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
