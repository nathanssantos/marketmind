import { ChakraProvider } from '@chakra-ui/react';
import { useEffect, useState } from 'react';
import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom';
import { createPlatformAdapter } from './adapters/factory';
import type { PlatformAdapter } from './adapters/types';
import App from './App';
import { AuthGuard } from './components/Auth/AuthGuard';
import { LanguageSyncProvider } from './components/LanguageSyncProvider';
import { TrpcProvider } from './components/TrpcProvider';
import { ColorModeProvider } from './components/ui';
import { PlatformProvider } from './context/PlatformProvider';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { TwoFactorPage } from './pages/TwoFactorPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { ChartWindow } from './pages/ChartWindow';
import { system } from '@marketmind/tokens';
import { PreReactLogo } from './components/PreReactLogo';

const PlatformRouter = ({ platform, children }: { platform: 'electron' | 'web'; children: React.ReactNode }) => {
  if (platform === 'web') {
    return <BrowserRouter>{children}</BrowserRouter>;
  }
  return <HashRouter>{children}</HashRouter>;
};

export const Root = () => {
  const [adapter, setAdapter] = useState<PlatformAdapter | null>(null);

  useEffect(() => {
    void createPlatformAdapter().then(setAdapter);
  }, []);

  if (!adapter) {
    return <PreReactLogo />;
  }

  return (
    <TrpcProvider>
      <PlatformProvider adapter={adapter}>
        <ChakraProvider value={system}>
          <ColorModeProvider>
            <LanguageSyncProvider>
              <PlatformRouter platform={adapter.platform}>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
                  <Route path="/verify-email/:token?" element={<VerifyEmailPage />} />
                  <Route path="/two-factor" element={<TwoFactorPage />} />
                  <Route path="/" element={<AuthGuard><App /></AuthGuard>} />
                  <Route path="/chart" element={<AuthGuard><ChartWindow /></AuthGuard>} />
                  <Route path="/chart/:symbol" element={<AuthGuard><ChartWindow /></AuthGuard>} />
                  <Route path="/chart/:symbol/:timeframe" element={<AuthGuard><ChartWindow /></AuthGuard>} />
                </Routes>
              </PlatformRouter>
            </LanguageSyncProvider>
          </ColorModeProvider>
        </ChakraProvider>
      </PlatformProvider>
    </TrpcProvider>
  );
};
