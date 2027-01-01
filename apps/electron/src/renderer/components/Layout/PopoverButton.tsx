import { Button, IconButton, TooltipWrapper } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';

export type TriggerVariant = 'icon' | 'labeled';
export type TriggerPlacement = 'right-start' | 'bottom-start';

interface PopoverButtonProps {
  variant: TriggerVariant;
  placement: TriggerPlacement;
  icon: ReactNode;
  title: string;
  tooltip: string;
  isOpen: boolean;
  testId?: string;
}

export const PopoverButton = ({ variant, placement, icon, title, tooltip, isOpen, testId }: PopoverButtonProps): ReactElement => (
  <TooltipWrapper label={tooltip} showArrow placement={placement === 'bottom-start' ? 'bottom' : 'right'} isDisabled={isOpen}>
    {variant === 'labeled' ? (
      <Button
        aria-label={tooltip}
        size="2xs"
        variant="outline"
        color="fg.muted"
        fontWeight="medium"
        gap={1.5}
        data-testid={testId}
      >
        {icon}
        {title}
      </Button>
    ) : (
      <IconButton aria-label={tooltip} size="2xs" variant="outline" color="fg.muted" data-testid={testId}>
        {icon}
      </IconButton>
    )}
  </TooltipWrapper>
);
