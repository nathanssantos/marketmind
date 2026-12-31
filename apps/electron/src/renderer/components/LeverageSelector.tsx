import { Button, Slider } from '@renderer/components/ui';
import {
  Box,
  Flex,
  HStack,
  Text,
  VStack,
} from '@chakra-ui/react';
import { LEVERAGE_PRESETS } from '@marketmind/types';
import { useCallback, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuTriangleAlert } from 'react-icons/lu';

const DEFAULT_MAX_LEVERAGE = 125;
const HIGH_RISK_ABOVE = 20;
const EXTREME_RISK_ABOVE = 50;

type RiskLevel = 'low' | 'high' | 'extreme';

const riskOf = (leverage: number): RiskLevel => {
  if (leverage > EXTREME_RISK_ABOVE) return 'extreme';
  return leverage > HIGH_RISK_ABOVE ? 'high' : 'low';
};

const RISK_PALETTES: Record<RiskLevel, string> = { low: 'green', high: 'orange', extreme: 'red' };
const RISK_COLORS: Record<RiskLevel, string> = { low: 'trading.profit', high: 'trading.warning', extreme: 'trading.loss' };

const RiskWarning = ({ isExtreme }: { isExtreme: boolean }): ReactElement => {
  const { t } = useTranslation();
  const palette = RISK_PALETTES[isExtreme ? 'extreme' : 'high'];

  return (
    <Box p={2} bg={`${palette}.subtle`} borderRadius="md" borderWidth="1px" borderColor={`${palette}.emphasized`}>
      <HStack gap={2}>
        <Box color={`${palette}.fg`}>
          <LuTriangleAlert size={14} />
        </Box>
        <Text fontSize="2xs" color={`${palette}.fg`}>
          {isExtreme ? t('futures.extremeRiskWarning') : t('futures.highRiskWarning')}
        </Text>
      </HStack>
    </Box>
  );
};

interface LeverageSelectorProps {
  value: number;
  onChange: (leverage: number) => void;
  maxLeverage?: number;
  disabled?: boolean;
}

export const LeverageSelector = ({
  value,
  onChange,
  maxLeverage = DEFAULT_MAX_LEVERAGE,
  disabled = false,
}: LeverageSelectorProps): ReactElement => {
  const { t } = useTranslation();
  const [sliderValue, setSliderValue] = useState(value);

  const handleSliderChange = useCallback(
    (values: number[]) => {
      const newValue = values[0] ?? value;
      setSliderValue(newValue);
      onChange(newValue);
    },
    [onChange, value]
  );

  const handlePresetClick = useCallback(
    (preset: number) => {
      const clampedValue = Math.min(preset, maxLeverage);
      setSliderValue(clampedValue);
      onChange(clampedValue);
    },
    [maxLeverage, onChange]
  );

  const risk = riskOf(value);
  const isHighRisk = risk !== 'low';

  return (
    <VStack gap={3} align="stretch" w="100%">
      <Flex justify="space-between" align="center">
        <Text fontSize="sm" fontWeight="medium" color="fg">
          {t('futures.leverage')}
        </Text>
        <Flex align="center" gap={2}>
          <Text fontSize="lg" fontWeight="bold" color={RISK_COLORS[risk]}>
            {value}x
          </Text>
          {isHighRisk && (
            <Box color="orange.fg">
              <LuTriangleAlert size={16} />
            </Box>
          )}
        </Flex>
      </Flex>

      <Box px={2}>
        <Slider
          value={[sliderValue]}
          min={1}
          max={maxLeverage}
          step={1}
          onValueChange={handleSliderChange}
        />
      </Box>

      <Flex wrap="wrap" gap={1} justify="center">
        {LEVERAGE_PRESETS.filter((p) => p <= maxLeverage).map((preset) => (
          <Button
            key={preset}
            size="2xs"
            variant={value === preset ? 'solid' : 'outline'}
            colorPalette={RISK_PALETTES[riskOf(preset)]}
            onClick={() => handlePresetClick(preset)}
            disabled={disabled}
            minW="40px"
          >
            {preset}x
          </Button>
        ))}
      </Flex>

      {isHighRisk && <RiskWarning isExtreme={risk === 'extreme'} />}

      <Flex justify="space-between" px={1}>
        <Text fontSize="2xs" color="fg.muted">
          {t('futures.minLeverage')}
        </Text>
        <Text fontSize="2xs" color="fg.muted">
          {t('futures.maxLeverage', { max: maxLeverage })}
        </Text>
      </Flex>
    </VStack>
  );
};
