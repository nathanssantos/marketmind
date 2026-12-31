import { Box } from '@chakra-ui/react';
import type { ReactElement } from 'react';

const HIDDEN_SERIES_OPACITY = 0.4;
const HIDDEN_SERIES_HOVER_OPACITY = 0.7;

interface SeriesLegendChipProps {
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
}

export const SeriesLegendChip = ({ label, color, active, onClick }: SeriesLegendChipProps): ReactElement => (
  <Box
    as="button"
    onClick={onClick}
    px={2}
    py={0.5}
    borderRadius="sm"
    fontSize="2xs"
    fontWeight="medium"
    cursor="pointer"
    opacity={active ? 1 : HIDDEN_SERIES_OPACITY}
    bg={active ? 'bg.muted' : 'transparent'}
    border="1px solid"
    borderColor={active ? 'border.muted' : 'transparent'}
    transition="opacity 0.15s, background 0.15s"
    _hover={{ opacity: active ? 1 : HIDDEN_SERIES_HOVER_OPACITY }}
  >
    <Box as="span" display="inline-block" w="8px" h="8px" borderRadius="full" bg={color} mr={1.5} />
    {label}
  </Box>
);
