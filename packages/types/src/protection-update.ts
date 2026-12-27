export type ProtectionUpdateLeg = 'stopLoss' | 'takeProfit';

export interface ProtectionUpdateReport {
  refused: Array<{ leg: ProtectionUpdateLeg; reason: string }>;
  changed: Array<{ leg: ProtectionUpdateLeg; price: string }>;
}
