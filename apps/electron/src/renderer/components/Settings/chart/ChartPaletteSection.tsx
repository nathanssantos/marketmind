import { Box, Flex, Grid, HStack, Text } from '@chakra-ui/react';
import { FormSection, useColorMode } from '@renderer/components/ui';
import { PALETTE_IDS, getPalette } from '@renderer/constants/chartPalettes';
import { useChartPref } from '@renderer/store/preferencesStore';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const PREVIEW_CANDLES = ['bullish', 'bearish', 'bullish', 'bearish'] as const;
const PREVIEW_GRID_CELLS = [0, 1, 2];

interface PaletteOptionProps {
  id: string;
  isSelected: boolean;
  onSelect: () => void;
}

const PaletteOption = ({ id, isSelected, onSelect }: PaletteOptionProps): ReactElement => {
  const { colorMode } = useColorMode();
  const palette = getPalette(id, colorMode);

  return (
    <Box
      cursor="pointer"
      borderWidth={2}
      borderColor={isSelected ? 'accent.solid' : 'transparent'}
      borderRadius="md"
      p={1.5}
      bg={palette.background}
      onClick={onSelect}
      transition="border-color 0.15s"
      _hover={{ borderColor: isSelected ? 'blue.400' : 'gray.500' }}
      data-testid={`chart-palette-${id}`}
    >
      <Flex gap={1} mb={1} justify="center">
        {PREVIEW_CANDLES.map((candle, index) => (
          <Box key={index} w="12px" h="22px" bg={palette[candle]} borderRadius="sm" />
        ))}
      </Flex>
      <HStack gap={0} justify="center">
        {PREVIEW_GRID_CELLS.map((cell) => <Box key={cell} flex={1} h="1px" bg={palette.grid} />)}
      </HStack>
      <Text fontSize="2xs" textAlign="center" mt={1} color={colorMode === 'dark' ? 'gray.300' : 'gray.600'}>
        {palette.name}
      </Text>
    </Box>
  );
};

export const ChartPaletteSection = (): ReactElement => {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useChartPref<string>('chartColorPalette', 'default');

  return (
    <FormSection title={t('settings.chart.colorPalette')}>
      <Grid templateColumns="repeat(5, 1fr)" gap={2}>
        {PALETTE_IDS.map((id) => (
          <PaletteOption key={id} id={id} isSelected={selectedId === id} onSelect={() => setSelectedId(id)} />
        ))}
      </Grid>
    </FormSection>
  );
};
