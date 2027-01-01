import { Flex } from '@chakra-ui/react';
import { Badge } from '@renderer/components/ui';
import type { ReactElement } from 'react';

interface SetupBadgesProps {
  setups: string[];
  limit: number;
  size: 'xs' | 'sm';
  labelOf?: (setup: string) => string;
}

export const SetupBadges = ({ setups, limit, size, labelOf = (setup) => setup }: SetupBadgesProps): ReactElement => (
  <Flex flexWrap="wrap" gap={1}>
    {setups.slice(0, limit).map((setup) => (
      <Badge key={setup} size={size} colorPalette="blue" variant="subtle">
        {labelOf(setup)}
      </Badge>
    ))}
    {setups.length > limit && (
      <Badge size={size} colorPalette="gray" variant="subtle">
        +{setups.length - limit}
      </Badge>
    )}
  </Flex>
);
