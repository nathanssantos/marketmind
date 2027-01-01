import { TIME_MS, type StreamReconnectedPayload } from '@marketmind/types';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSocketEvent } from '../../hooks/socket';
import { socketBus } from '../../services/socketBus';
import { downWhileAwakeMs } from '../../utils/connectionDrop';
import { createSleepRecorder } from '../../utils/sleepRecorder';
import { toaster } from '../../utils/toaster';
import { EVERY_SUBJECT, type RefreshSubject } from './useScheduledRefresh';

const LONGEST_DROP_WITHOUT_NOTICE_MS = 30_000;
const RECOVERY_TOAST_MS = 5000;

interface StreamRecoveryOptions {
  hasWallet: boolean;
  showsNotices: boolean;
  scheduleRefresh: (...subjects: RefreshSubject[]) => void;
}

export const useStreamRecovery = ({ hasWallet, showsNotices, scheduleRefresh }: StreamRecoveryOptions): void => {
  const { t } = useTranslation();
  const [sleepRecorder] = useState(createSleepRecorder);
  const hasDisconnectedRef = useRef(false);

  useEffect(() => sleepRecorder.start(), [sleepRecorder]);

  const textOf = (hasSessionExpired: boolean, downMs: number): { title: string; description: string } =>
    (hasSessionExpired
      ? { title: t('streamReconnected.sessionRenewed.title'), description: t('streamReconnected.sessionRenewed.message') }
      : {
          title: t('streamReconnected.connectionDropped.title'),
          description: t('streamReconnected.connectionDropped.message', { seconds: Math.floor(downMs / TIME_MS.SECOND) }),
        });

  useSocketEvent('stream:reconnected', ({ down, reason }: StreamReconnectedPayload) => {
    scheduleRefresh(...EVERY_SUBJECT);
    if (!showsNotices) return;
    const downMs = downWhileAwakeMs(down, sleepRecorder);
    const hasSessionExpired = reason === 'listenkey_expired';
    if (downMs <= LONGEST_DROP_WITHOUT_NOTICE_MS && !hasSessionExpired) return;
    toaster.create({ type: 'info', ...textOf(hasSessionExpired, downMs), duration: RECOVERY_TOAST_MS });
  }, hasWallet);

  useEffect(() => {
    const handleConnect = (): void => {
      if (!hasDisconnectedRef.current) return;
      hasDisconnectedRef.current = false;
      scheduleRefresh(...EVERY_SUBJECT);
    };
    const handleDisconnect = (): void => {
      hasDisconnectedRef.current = true;
    };
    const socket = socketBus.getSocket();
    if (!socket) return;
    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
    };
  }, [scheduleRefresh]);
};
