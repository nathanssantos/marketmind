
export type CloseTarget =
  | { kind: 'modal-clear' }
  | { kind: 'ts-disable' }
  | { kind: 'sltp'; sltpType: 'stopLoss' | 'takeProfit'; executionIds: string[] }
  | { kind: 'exchange'; isAlgo: boolean; exchangeOrderId: string; rawId: string }
  | { kind: 'execution'; executionId: string };

export const parseCloseTarget = (id: string | null): CloseTarget => {
  if (!id) return { kind: 'modal-clear' };
  if (id === 'ts-disable') return { kind: 'ts-disable' };

  if (id.startsWith('sltp:')) {
    const firstColon = id.indexOf(':');
    const secondColon = id.indexOf(':', firstColon + 1);
    if (secondColon === -1) {
      return { kind: 'sltp', sltpType: 'stopLoss', executionIds: [] };
    }
    const sltpType = id.substring(firstColon + 1, secondColon) as 'stopLoss' | 'takeProfit';
    const executionIds = id.substring(secondColon + 1).split(',').filter(Boolean);
    return { kind: 'sltp', sltpType, executionIds };
  }

  if (id.startsWith('exchange-order-') || id.startsWith('exchange-algo-')) {
    const isAlgo = id.startsWith('exchange-algo-');
    const exchangeOrderId = id.replace(/^exchange-(order|algo)-/, '');
    return { kind: 'exchange', isAlgo, exchangeOrderId, rawId: id };
  }

  return { kind: 'execution', executionId: id };
};
