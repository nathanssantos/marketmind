import { createInstance } from 'i18next';
import { describe, expect, it } from 'vitest';
import en from '@renderer/locales/en/translation.json';
import es from '@renderer/locales/es/translation.json';
import fr from '@renderer/locales/fr/translation.json';
import pt from '@renderer/locales/pt/translation.json';
import { emergencyStopQuestion } from './emergencyStopNotice';

const LANGUAGES = Object.entries({ en, es, fr, pt }).map(([language, texts]) => ({ language, texts }));

describe.each(LANGUAGES)('the emergency stop question in $language', ({ language, texts }) => {
  const ask = async (wallet: Parameters<typeof emergencyStopQuestion>[1]): Promise<string> => {
    const i18n = createInstance();
    await i18n.init({ lng: language, resources: { [language]: { translation: texts } }, interpolation: { escapeValue: false } });
    return emergencyStopQuestion(i18n.t, wallet);
  };
  const { confirmDescription, problems } = texts.tradingProfiles.emergencyStop;

  it.each(['live', 'testnet'])('tells the owner of a %s spot wallet to close the positions by hand, in the words of the notice', async (walletType) => {
    const question = await ask({ walletType, marketType: 'SPOT' });

    expect(question).toContain(problems.spotPositionsNotClosed);
    expect(question).not.toBe(confirmDescription);
  });

  it('keeps the question of a live futures wallet', async () => {
    expect(await ask({ walletType: 'live', marketType: 'FUTURES' })).toBe(confirmDescription);
    expect(await ask({ walletType: 'live', marketType: null })).toBe(confirmDescription);
  });

  it.each(['SPOT', 'FUTURES'] as const)('has its own text for a paper %s wallet, whose positions do close', async (marketType) => {
    const question = await ask({ walletType: 'paper', marketType });

    expect(question).toBe(texts.tradingProfiles.emergencyStop.confirmDescriptionPaper);
    expect(question).not.toContain(problems.spotPositionsNotClosed);
  });
});
