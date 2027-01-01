import { HStack, Text } from '@chakra-ui/react';
import { Input, Switch } from '@renderer/components/ui';
import type { KeyboardEvent, ReactElement } from 'react';
import type { ProtectionLeg } from './useProtectionLeg';

const DIMMED_OPACITY = 0.4;

interface ProtectionFieldProps {
  testId: string;
  label: string;
  leg: ProtectionLeg;
  placeholder: string;
  invalid: boolean;
  dimmed: boolean;
  onPriceKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export const ProtectionField = ({ testId, label, leg, placeholder, invalid, dimmed, onPriceKeyDown }: ProtectionFieldProps): ReactElement => (
  <HStack gap={1.5} opacity={dimmed ? DIMMED_OPACITY : 1}>
    <Switch checked={leg.isEnabled} onCheckedChange={leg.setEnabled} size="sm" aria-label={label} data-testid={`${testId}-switch`} disabled={dimmed} />
    <Text fontSize="2xs" color="fg.muted" minW="20px">{label}</Text>
    <Input
      size="xs"
      aria-label={label}
      value={leg.price}
      onChange={(e) => leg.changePrice(e.target.value)}
      onKeyDown={onPriceKeyDown}
      placeholder={placeholder}
      type="number"
      disabled={!leg.isEnabled || dimmed}
      flex={1}
      borderColor={invalid ? 'trading.loss' : undefined}
      data-testid={`${testId}-input`}
    />
    <Input
      size="xs"
      aria-label={`${label} %`}
      value={leg.percent}
      onChange={(e) => leg.changePercent(e.target.value)}
      type="number"
      disabled={!leg.isEnabled || dimmed}
      w="76px"
      flexShrink={0}
      textAlign="right"
      data-testid={`${testId}-percent`}
    />
  </HStack>
);
