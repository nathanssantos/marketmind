export type ProtectionUpdateLeg = 'stopLoss' | 'takeProfit';

export interface ProtectionUpdateReport {
  refused: { leg: ProtectionUpdateLeg; reason: string }[];
  changed: { leg: ProtectionUpdateLeg; price: string }[];
}
