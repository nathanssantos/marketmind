import { VStack } from '@chakra-ui/react';
import type { ReactElement, ReactNode, SubmitEvent } from 'react';
import { Button } from '../ui';
import { AuthAlert } from './AuthAlert';

interface AuthFormProps {
  children: ReactNode;
  errorMessage?: string | null;
  submitLabel: string;
  isSubmitting: boolean;
  isSubmitDisabled?: boolean;
  secondaryAction?: ReactNode;
  onSubmit: () => Promise<void>;
}

export const AuthForm = ({
  children,
  errorMessage,
  submitLabel,
  isSubmitting,
  isSubmitDisabled,
  secondaryAction,
  onSubmit,
}: AuthFormProps): ReactElement => {
  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    void onSubmit();
  };

  return (
    <form onSubmit={handleSubmit}>
      <VStack gap={4} align="stretch">
        {errorMessage && <AuthAlert status="error">{errorMessage}</AuthAlert>}

        {children}

        <Button
          type="submit"
          colorPalette="blue"
          width="full"
          loading={isSubmitting}
          disabled={isSubmitDisabled}
        >
          {submitLabel}
        </Button>

        {secondaryAction}
      </VStack>
    </form>
  );
};
