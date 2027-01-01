import type {
  DialogActionTriggerProps,
  DialogBackdropProps,
  DialogBodyProps,
  DialogCloseTriggerProps,
  DialogContentProps,
  DialogFooterProps,
  DialogHeaderProps,
  DialogPositionerProps,
  DialogRootProps,
  DialogTitleProps,
} from '@chakra-ui/react';
import {
  DialogActionTrigger as ChakraDialogActionTrigger,
  DialogBackdrop as ChakraDialogBackdrop,
  DialogBody as ChakraDialogBody,
  DialogCloseTrigger as ChakraDialogCloseTrigger,
  DialogContent as ChakraDialogContent,
  DialogFooter as ChakraDialogFooter,
  DialogHeader as ChakraDialogHeader,
  DialogPositioner as ChakraDialogPositioner,
  DialogRoot as ChakraDialogRoot,
  DialogTitle as ChakraDialogTitle,
  Portal,
} from '@chakra-ui/react';
import type { WithoutCssProp } from './without-css-prop';
import { InsideDialogContext } from './inside-dialog-context';

export const DialogRoot = ({ placement = 'center', ...props }: DialogRootProps) => (
  <ChakraDialogRoot placement={placement} {...props} />
);

export const DialogBackdrop = (props: WithoutCssProp<DialogBackdropProps>) => (
  <Portal>
    <ChakraDialogBackdrop {...props} />
  </Portal>
);

export const DialogPositioner = (props: WithoutCssProp<DialogPositionerProps>) => (
  <Portal>
    <ChakraDialogPositioner {...props} />
  </Portal>
);

export const DialogContent = ({ children, ...props }: WithoutCssProp<DialogContentProps>) => {
  const content = <InsideDialogContext.Provider value>{children}</InsideDialogContext.Provider>;
  return <ChakraDialogContent {...props}>{content}</ChakraDialogContent>;
};

export const DialogHeader = ({ px = 6, py = 4, ...props }: WithoutCssProp<DialogHeaderProps>) => (
  <ChakraDialogHeader px={px} py={py} {...props} />
);

export const DialogTitle = (props: WithoutCssProp<DialogTitleProps>) => (
  <ChakraDialogTitle {...props} />
);

export const DialogBody = ({ px = 6, py = 4, ...props }: WithoutCssProp<DialogBodyProps>) => (
  <ChakraDialogBody px={px} py={py} {...props} />
);

export const DialogFooter = ({ px = 6, py = 4, ...props }: WithoutCssProp<DialogFooterProps>) => (
  <ChakraDialogFooter px={px} py={py} {...props} />
);

export const DialogCloseTrigger = ({ 'aria-label': ariaLabel, ...props }: WithoutCssProp<DialogCloseTriggerProps>) => (
  <ChakraDialogCloseTrigger aria-label={ariaLabel ?? 'Close'} {...props} />
);

export const DialogActionTrigger = (props: WithoutCssProp<DialogActionTriggerProps>) => (
  <ChakraDialogActionTrigger {...props} />
);
