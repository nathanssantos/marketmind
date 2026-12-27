import { describe, expect, it } from 'vitest';
import en from './en/translation.json';
import es from './es/translation.json';
import fr from './fr/translation.json';
import pt from './pt/translation.json';

const TEXTS_THAT_NAME_THE_TICKET_PANEL = [
  { text: 'the dialog that turns trailing off', read: (locale: typeof en): string => locale.trading.dialogs.chartDisableTrailingStop.section.reenable.description },
  { text: 'the helper of market orders without confirmation', read: (locale: typeof en): string => locale.settings.chart.skipMarketConfirmHelper },
];

describe.each([
  { language: 'en', locale: en },
  { language: 'pt', locale: pt as unknown as typeof en },
  { language: 'es', locale: es as unknown as typeof en },
  { language: 'fr', locale: fr as unknown as typeof en },
])('the name of the ticket panel in $language', ({ locale }) => {
  it.each(TEXTS_THAT_NAME_THE_TICKET_PANEL)('is its title in $text', ({ read }) => {
    expect(read(locale).toLowerCase()).toMatch(new RegExp(`(^|\\s)${locale.trading.ticket.title.toLowerCase()}(\\s|\\.)`));
  });
});
