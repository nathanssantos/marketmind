import { Box, Flex, Text } from '@chakra-ui/react';
import type { ReactNode } from 'react';

interface DataCardProps {
  label: ReactNode;
  value: ReactNode;
  valueAside?: ReactNode;
  subtext?: ReactNode;
  valueColor?: string;
}

export const DataCard = ({
  label,
  value,
  valueAside,
  subtext,
  valueColor,
}: DataCardProps) => {
  const valueNode = typeof value === 'string' ? (
    <Text fontSize="sm" fontWeight="bold" color={valueColor}>
      {value}
    </Text>
  ) : value;

  return (
    <Box
      px={3}
      py={2}
      borderRadius="md"
      borderWidth="1px"
      borderColor="border"
      h="100%"
    >
      <Text fontSize="2xs" color="fg.muted" textTransform="uppercase">
        {label}
      </Text>
      {valueAside ? (
        <Flex align="baseline" gap={1}>
          {valueNode}
          <Text fontSize="2xs" color="fg.muted">{valueAside}</Text>
        </Flex>
      ) : valueNode}
      {subtext && (
        <Text fontSize="2xs" color="fg.muted">
          {subtext}
        </Text>
      )}
    </Box>
  );
};
