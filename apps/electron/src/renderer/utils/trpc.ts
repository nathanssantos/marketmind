import { createTRPCReact } from '@trpc/react-query';
import type { AppRouter } from '@marketmind/backend';

export const trpc = createTRPCReact<AppRouter>();
