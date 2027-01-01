import { IconButton, TooltipWrapper } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';

interface RowActionProps {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  isDestructive?: boolean;
  isDisabled?: boolean;
}

export const RowAction = ({ label, icon, onClick, isDestructive = false, isDisabled = false }: RowActionProps): ReactElement => (
  <TooltipWrapper label={label}>
    <IconButton
      aria-label={label}
      size="2xs"
      variant="ghost"
      onClick={onClick}
      disabled={isDisabled}
      {...(isDestructive ? { colorPalette: 'red' } : {})}
    >
      {icon}
    </IconButton>
  </TooltipWrapper>
);
