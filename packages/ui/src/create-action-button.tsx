import type { ReactNode } from 'react';
import { LuPlus } from 'react-icons/lu';
import { Button } from './button';

export interface CreateActionButtonProps {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
}

export const CreateActionButton = ({
  label,
  onClick,
  icon,
  disabled = false,
  'data-testid': testId,
}: CreateActionButtonProps) => (
  <Button
    size="sm"
    variant="outline"
    onClick={onClick}
    disabled={disabled}
    data-testid={testId}
  >
    {icon ?? <LuPlus />}
    {label}
  </Button>
);
