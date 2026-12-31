import type { ReactNode } from 'react';
import { DialogShell, type DialogSize } from './dialog-shell';

interface FormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  size?: DialogSize;
  children: ReactNode;
  footer?: ReactNode;
  isLoading?: boolean;
  onSubmit?: () => void;
  submitLabel?: string;
  submitColorPalette?: string;
  submitDisabled?: boolean;
  hideFooter?: boolean;
  hideCloseButton?: boolean;
  bodyPadding?: number | string;
  contentMaxH?: string;
}

export const FormDialog = (props: FormDialogProps) => <DialogShell {...props} />;
