import { Box, Heading, Text, VStack } from '@chakra-ui/react';
import { Button } from '@renderer/components/ui';
import type { ErrorInfo, ReactNode } from 'react';
import { useCallback, useState } from 'react';
import { ErrorBoundary as ReactErrorBoundary } from 'react-error-boundary';
import type { FallbackProps } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';

const STACK_LINES_SHOWN = 5;

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

const toError = (e: unknown): Error | null => {
  if (e instanceof Error) return e;
  if (e && typeof e === 'object' && 'message' in e && typeof e.message === 'string') {
    const fake = new Error(e.message);
    if ('stack' in e && typeof e.stack === 'string') fake.stack = e.stack;
    return fake;
  }
  return null;
};

const ErrorFallback = ({ error, resetErrorBoundary }: FallbackProps) => {
  const { t } = useTranslation();
  const err = toError(error);
  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="center"
      minH="100vh"
      bg="bg.subtle"
      p={8}
    >
      <VStack gap={6} maxW="600px" textAlign="center">
        <Heading size="xl" color="red.fg">
          {t('errorScreen.title')}
        </Heading>
        <Text color="fg.muted">
          {t('errorScreen.description')}
        </Text>
        {err && (
          <Box
            p={4}
            bg="bg.subtle"
            borderRadius="md"
            w="100%"
            maxH="200px"
            overflow="auto"
          >
            <Text color="red.fg" fontSize="sm" fontFamily="mono">
              {err.message}
            </Text>
            {err.stack && (
              <Text color="fg.muted" fontSize="xs" fontFamily="mono" mt={2}>
                {err.stack.split('\n').slice(0, STACK_LINES_SHOWN).join('\n')}
              </Text>
            )}
          </Box>
        )}
        <Box display="flex" gap={4}>
          <Button colorScheme="blue" onClick={() => window.location.reload()}>
            {t('errorScreen.reload')}
          </Button>
          <Button variant="outline" onClick={resetErrorBoundary}>
            {t('errorScreen.retry')}
          </Button>
        </Box>
      </VStack>
    </Box>
  );
};

const handleError = (error: unknown, info: ErrorInfo) => {
  const err = toError(error);
  console.error('[ErrorBoundary] Caught error:', error);
  console.error('[ErrorBoundary] Component stack:', info.componentStack);
  try {
    const errorLog = {
      message: err?.message ?? String(error),
      stack: err?.stack,
      componentStack: info.componentStack,
      timestamp: new Date().toISOString(),
      url: window.location.href,
    };
    console.error('[ErrorBoundary] Error log:', errorLog);
  } catch (e) {
    console.error('[ErrorBoundary] Failed to save error log:', e);
  }
};

const handleReset = () => {
  console.log('[ErrorBoundary] Resetting error boundary...');
  try {
    sessionStorage.removeItem('marketmind:errorState');
  } catch (e) {
    console.error('[ErrorBoundary] Failed to clear error state:', e);
  }
};

export const ErrorBoundary = ({ children, fallback }: Props) => {
  const [resetKey, setResetKey] = useState(0);

  const onReset = useCallback(() => {
    handleReset();
    setResetKey(prev => prev + 1);
  }, []);

  return (
    <ReactErrorBoundary
      key={resetKey}
      FallbackComponent={fallback ? () => <>{fallback}</> : ErrorFallback}
      onError={handleError}
      onReset={onReset}
    >
      {children}
    </ReactErrorBoundary>
  );
};
