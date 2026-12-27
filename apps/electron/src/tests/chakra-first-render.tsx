import { readFileSync } from 'node:fs';
import { expect } from 'vitest';

const CHAKRA_IMPORT = "from '@chakra-ui/react'";

const { testPath } = expect.getState();

if (testPath && readFileSync(testPath, 'utf8').includes(CHAKRA_IMPORT)) {
  const { ChakraProvider, defaultSystem } = await import('@chakra-ui/react');
  const { cleanup, render } = await import('@testing-library/react');

  render(<ChakraProvider value={defaultSystem}>{null}</ChakraProvider>);
  cleanup();
}
