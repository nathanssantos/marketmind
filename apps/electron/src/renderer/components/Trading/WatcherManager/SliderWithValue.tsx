import { HStack, Text } from '@chakra-ui/react';
import { Slider } from '@renderer/components/ui';
import type { ReactElement } from 'react';

interface SliderWithValueProps {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  shownValue: string;
  valueWidth?: string;
}

export const SliderWithValue = ({
  value,
  onChange,
  min,
  max,
  step = 0.1,
  shownValue,
  valueWidth = '50px',
}: SliderWithValueProps): ReactElement => (
  <HStack gap={4}>
    <Slider
      value={[value]}
      onValueChange={([changed = value]) => onChange(changed)}
      min={min}
      max={max}
      step={step}
    />
    <Text fontSize="sm" fontWeight="medium" minW={valueWidth} textAlign="right">
      {shownValue}
    </Text>
  </HStack>
);
