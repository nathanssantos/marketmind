import { Flex, Text } from '@chakra-ui/react';
import type { ReactElement, ReactNode } from 'react';

const DISABLED_OPACITY = 0.4;

interface PositionActionItemProps {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled: boolean;
  loading: boolean;
}

export const PositionActionItem = ({ icon, label, onClick, disabled, loading }: PositionActionItemProps): ReactElement => {
  const isBlocked = disabled || loading;

  return (
    <Flex
      role="menuitem"
      align="center"
      gap={2}
      px={3}
      py={2}
      cursor={isBlocked ? 'not-allowed' : 'pointer'}
      opacity={disabled ? DISABLED_OPACITY : 1}
      aria-disabled={disabled ? true : undefined}
      _hover={isBlocked ? {} : { bg: 'bg.muted' }}
      onClick={isBlocked ? undefined : onClick}
    >
      {icon}
      <Text fontSize="xs" color="fg">{label}</Text>
    </Flex>
  );
};
