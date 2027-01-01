import { Flex, Stack, Text } from '@chakra-ui/react';
import { BrlValue } from '@renderer/components/BrlValue';
import type { ReactElement, ReactNode } from 'react';

interface ValueRowProps {
  label: ReactNode;
  children: ReactNode;
  usdtValue?: number;
  keepsLabelWhole?: boolean;
}

export const ValueRow = ({ label, children, usdtValue, keepsLabelWhole = false }: ValueRowProps): ReactElement => (
  <Flex justify="space-between">
    <Text color="fg.muted" {...(keepsLabelWhole ? { flexShrink: 0 } : {})}>{label}</Text>
    {usdtValue === undefined ? children : (
      <Stack gap={0} align="flex-end">
        {children}
        <BrlValue usdtValue={usdtValue} />
      </Stack>
    )}
  </Flex>
);
