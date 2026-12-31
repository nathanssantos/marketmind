import { Box, Flex, Text } from '@chakra-ui/react';
import { Slider } from '@renderer/components/ui';
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const DEFAULT_SIZE_PERCENT = 10;
const SMALLEST_SIZE_PERCENT = 0.3;

interface AutoTradeSizeSliderProps {
  storedPercent: string | undefined;
  limitPercent: number;
  onSave: (percent: number) => void;
}

export const AutoTradeSizeSlider = ({ storedPercent, limitPercent, onSave }: AutoTradeSizeSliderProps): ReactElement => {
  const { t } = useTranslation();
  const [percent, setPercent] = useState(DEFAULT_SIZE_PERCENT);

  useEffect(() => {
    setPercent(Math.min(Number(storedPercent ?? DEFAULT_SIZE_PERCENT), limitPercent));
  }, [storedPercent, limitPercent]);

  return (
    <Box>
      <Flex justify="space-between" align="center" mb={2}>
        <Text fontSize="xs" fontWeight="medium">{t('watcherManager.positionSize.sizePercent')}</Text>
        <Text fontSize="xs" color="fg.muted">{percent}%</Text>
      </Flex>
      <Slider
        value={[percent]}
        onValueChange={([changed = percent]) => setPercent(changed)}
        onValueChangeEnd={([chosen = percent]) => onSave(chosen)}
        min={SMALLEST_SIZE_PERCENT}
        max={limitPercent}
        step={0.1}
      />
    </Box>
  );
};
