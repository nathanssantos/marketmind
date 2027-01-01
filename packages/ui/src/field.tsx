import { Field as ChakraField } from '@chakra-ui/react';
import type { ReactNode } from 'react';

interface FieldProps {
  label?: string;
  helperText?: string;
  errorText?: string;
  required?: boolean;
  invalid?: boolean;
  hasMutedLabel?: boolean;
  children: ReactNode;
}

export const Field = (props: FieldProps) => {
  const { label, helperText, errorText, required, invalid, hasMutedLabel = false, children } = props;

  return (
    <ChakraField.Root required={required} invalid={invalid}>
      {label && <ChakraField.Label {...(hasMutedLabel ? { fontSize: 'xs', color: 'fg.muted' } : {})}>{label}</ChakraField.Label>}
      {children}
      {helperText && <ChakraField.HelperText>{helperText}</ChakraField.HelperText>}
      {errorText && <ChakraField.ErrorText>{errorText}</ChakraField.ErrorText>}
    </ChakraField.Root>
  );
};
