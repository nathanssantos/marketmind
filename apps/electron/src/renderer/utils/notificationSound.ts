let audioContext: AudioContext | null = null;

const getContext = (): AudioContext | null => {
  if (typeof window === 'undefined' || typeof window.AudioContext === 'undefined') return null;
  if (!audioContext) {
    try {
      audioContext = new window.AudioContext();
    } catch {
      return null;
    }
  }
  return audioContext;
};

const START_GAIN = 0.05;
const FADED_GAIN = 0.001;
const DURATION_SECONDS = 0.15;

const FREQ_BY_TYPE: Record<NotificationSoundType, number> = {
  success: 880,
  info: 660,
  warning: 440,
  error: 220,
};

export type NotificationSoundType = 'success' | 'info' | 'warning' | 'error';

export const playNotificationSound = (type: NotificationSoundType): void => {
  const ctx = getContext();
  if (!ctx) return;

  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = FREQ_BY_TYPE[type];
    osc.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(START_GAIN, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(FADED_GAIN, ctx.currentTime + DURATION_SECONDS);
    osc.start();
    osc.stop(ctx.currentTime + DURATION_SECONDS);
  } catch {
    return;
  }
};
