import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

const { sendToken, refetch } = vi.hoisted(() => ({ sendToken: vi.fn(), refetch: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../utils/trpc', () => ({
  trpc: {
    auth: new Proxy({}, {
      get: (_target, procedure: string) =>
        procedure === 'me'
          ? { useQuery: () => ({ data: undefined, isLoading: false, refetch }) }
          : { useMutation: () => useMutation({ mutationFn: procedure === 'verifyEmail' ? sendToken : async () => undefined }) },
    }),
  },
}));

import { VerifyEmailPage } from './VerifyEmailPage';

it('sends the token of the link once', async () => {
  sendToken.mockRejectedValue(new Error('invalid'));
  render(
    <ChakraProvider value={defaultSystem}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/verify/abc']}>
          <Routes><Route path="/verify/:token" element={<VerifyEmailPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </ChakraProvider>,
  );
  expect(await screen.findByText('auth.verifyEmail.invalidToken')).toBeInTheDocument();
  expect(sendToken).toHaveBeenCalledTimes(1);
});
