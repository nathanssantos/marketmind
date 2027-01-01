import { HStack } from '@chakra-ui/react';
import { Button, type DirectionMode } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuArrowUpDown, LuTrendingDown, LuTrendingUp } from 'react-icons/lu';

interface DirectionButtonsProps {
  value: DirectionMode;
  onChange: (mode: DirectionMode) => void;
  disabled: boolean;
}

const DIRECTIONS: { mode: DirectionMode; labelKey: string; icon: ReactNode; selectedPalette: string }[] = [
  { mode: 'short_only', labelKey: 'shortOnly', icon: <LuTrendingDown />, selectedPalette: 'red' },
  { mode: 'auto', labelKey: 'auto', icon: <LuArrowUpDown />, selectedPalette: 'gray' },
  { mode: 'long_only', labelKey: 'longOnly', icon: <LuTrendingUp />, selectedPalette: 'green' },
];

export const DirectionButtons = ({ value, onChange, disabled }: DirectionButtonsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <HStack gap={1}>
      {DIRECTIONS.map(({ mode, labelKey, icon, selectedPalette }) => {
        const isSelected = value === mode;
        return (
          <Button
            key={mode}
            size="xs"
            variant={isSelected ? 'solid' : 'outline'}
            colorPalette={isSelected ? selectedPalette : 'gray'}
            onClick={() => onChange(isSelected ? 'auto' : mode)}
            disabled={disabled}
            flex={1}
          >
            {icon}
            {t(`settings.algorithmicAutoTrading.directionMode.${labelKey}`)}
          </Button>
        );
      })}
    </HStack>
  );
};
