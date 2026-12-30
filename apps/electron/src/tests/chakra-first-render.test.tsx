import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { cleanup, render } from '@testing-library/react';
import { expect, it } from 'vitest';

it('starts with an empty document after the first Chakra render of the setup', () => {
  expect(document.body.innerHTML).toBe('');
  expect(document.head.innerHTML).toBe('');
});

it('gets the global Chakra styles again when a test renders', () => {
  render(<ChakraProvider value={defaultSystem}>{null}</ChakraProvider>);
  expect(document.head.querySelectorAll('style').length).toBeGreaterThan(0);

  cleanup();
  expect(document.head.innerHTML).toBe('');
});
