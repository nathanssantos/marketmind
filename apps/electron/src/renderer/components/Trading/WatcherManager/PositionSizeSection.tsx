import { Box, HStack, Stack, Text } from '@chakra-ui/react';
import { FormSection } from '@renderer/components/ui';
import { useTranslation } from 'react-i18next';
import { SliderWithValue } from './SliderWithValue';

export interface PositionSizeSectionProps {
  positionSizePercent: number;
  onPositionSizeChange: (value: number) => void;
  maxPositionSizePercent: number;
  manualPositionSizePercent: number;
  onManualPositionSizeChange: (value: number) => void;
  maxGlobalExposurePercent: number;
  onMaxGlobalExposureChange: (value: number) => void;
}

export const PositionSizeSection = ({
  positionSizePercent,
  onPositionSizeChange,
  maxPositionSizePercent,
  manualPositionSizePercent,
  onManualPositionSizeChange,
  maxGlobalExposurePercent,
  onMaxGlobalExposureChange,
}: PositionSizeSectionProps) => {
  const { t } = useTranslation();
  const autoTradeSizePercent = Math.min(positionSizePercent, maxPositionSizePercent);

  return (
    <FormSection
      title={t('watcherManager.positionSize.title')}
      description={t('watcherManager.positionSize.description')}
    >
      <Stack gap={4}>
        <Box>
          <Text fontSize="sm" fontWeight="semibold" mb={2}>
            {t('watcherManager.positionSize.globalExposure')}
          </Text>
          <Text fontSize="xs" color="fg.muted" mb={4}>
            {t('watcherManager.positionSize.globalExposureDescription')}
          </Text>
          <SliderWithValue
            value={maxGlobalExposurePercent}
            onChange={onMaxGlobalExposureChange}
            min={1}
            max={100}
            shownValue={`${maxGlobalExposurePercent}%`}
          />
          <HStack justify="space-between" mt={2}>
            <Text fontSize="xs" color="fg.muted">1%</Text>
            <Text fontSize="xs" color="fg.muted">100%</Text>
          </HStack>
        </Box>

        <Box>
          <Text fontSize="sm" fontWeight="semibold" mb={2}>
            {t('watcherManager.positionSize.sizePercent')}
          </Text>
          <Text fontSize="xs" color="fg.muted" mb={4}>
            {t('watcherManager.positionSize.sizePercentDescription', { max: maxPositionSizePercent })}
          </Text>
          <SliderWithValue
            value={autoTradeSizePercent}
            onChange={onPositionSizeChange}
            min={0.3}
            max={maxPositionSizePercent}
            shownValue={`${autoTradeSizePercent}%`}
          />
          <HStack justify="space-between" mt={2}>
            <Text fontSize="xs" color="fg.muted">0.3%</Text>
            <Text fontSize="xs" color="fg.muted">{maxPositionSizePercent}%</Text>
          </HStack>
        </Box>

        <Box>
          <Text fontSize="sm" fontWeight="semibold" mb={2}>
            {t('watcherManager.positionSize.manualSizePercent')}
          </Text>
          <Text fontSize="xs" color="fg.muted" mb={4}>
            {t('watcherManager.positionSize.manualSizePercentDescription')}
          </Text>
          <SliderWithValue
            value={manualPositionSizePercent}
            onChange={onManualPositionSizeChange}
            min={0.3}
            max={100}
            shownValue={`${manualPositionSizePercent}%`}
          />
          <HStack justify="space-between" mt={2}>
            <Text fontSize="xs" color="fg.muted">0.3%</Text>
            <Text fontSize="xs" color="fg.muted">100%</Text>
          </HStack>
        </Box>
      </Stack>
    </FormSection>
  );
};
