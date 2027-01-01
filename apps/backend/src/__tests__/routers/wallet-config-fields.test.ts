import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { autoTradingConfig } from '../../db/schema';
import { appRouter } from '../../trpc/router';
import { applyConfigFieldsToUpdate } from '../../utils/config-field-registry';
import { applyFilterInputToUpdate } from '../../services/filters/filter-registry';

const updateConfigRoute: { _def: { inputs: unknown[] } } = appRouter.autoTrading.updateConfig;
const [updateConfigInput] = updateConfigRoute._def.inputs;

const fieldsAccepted = (): string[] => {
  if (!(updateConfigInput instanceof z.ZodObject)) throw new Error('The wallet config route no longer takes an object');
  return Object.keys(updateConfigInput.shape);
};

describe('the wallet config route', () => {
  const storedColumns = Object.keys(getTableColumns(autoTradingConfig));

  it('accepts only fields the wallet config table stores', () => {
    expect(fieldsAccepted().filter((field) => !storedColumns.includes(field))).toEqual([]);
  });

  it('writes no field the wallet config table lacks', () => {
    const everyKey: Record<string, unknown> = new Proxy({}, { get: () => [] });
    const update: Record<string, unknown> = {};
    applyConfigFieldsToUpdate(everyKey, update);
    applyFilterInputToUpdate(everyKey, update);

    expect(Object.keys(update).filter((field) => !storedColumns.includes(field))).toEqual([]);
  });
});
