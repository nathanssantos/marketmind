import { Stack } from '@chakra-ui/react';
import type { ReactElement } from 'react';
import { AgentActivityPanel } from './AgentActivityPanel';
import { AgentTradingSection } from './AgentTradingSection';
import { ChangePasswordSection } from './ChangePasswordSection';
import { SessionsSection } from './SessionsSection';
import { TwoFactorSection } from './TwoFactorSection';

export const SecurityTab = (): ReactElement => (
  <Stack gap={5}>
    <ChangePasswordSection />
    <TwoFactorSection />
    <SessionsSection />
    <AgentTradingSection />
    <AgentActivityPanel />
  </Stack>
);
