import { NumberInput, type NumberInputProps } from '@renderer/components/ui';
import type { ChangeEvent, ReactElement } from 'react';

interface BoundedNumberInputProps extends Pick<NumberInputProps, 'size' | 'w' | 'step' | 'value'> {
  min: number;
  max: number;
  isInteger?: boolean;
  onCommit: (value: number) => void;
}

export const BoundedNumberInput = ({ min, max, isInteger = false, onCommit, ...props }: BoundedNumberInputProps): ReactElement => {
  const commitWithinBounds = ({ target }: ChangeEvent<HTMLInputElement>): void => {
    const value = isInteger ? parseInt(target.value, 10) : parseFloat(target.value);
    if (value >= min && value <= max) onCommit(value);
  };

  return <NumberInput {...props} min={min} max={max} onChange={commitWithinBounds} />;
};
