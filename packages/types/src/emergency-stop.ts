interface EmergencyStopProblemParams {
  automationNotStopped: { reason: string };
  positionNotClosed: { symbol: string; reason: string };
  positionPartlyClosed: { symbol: string; executed: string; quantity: string };
  closeNotConfirmed: { symbol: string };
  orderNotCancelled: { symbol: string; reason: string };
  ordersNotReadable: { reason: string };
  positionsNotReadable: { reason: string };
  exitPriceNotFound: { symbol: string };
  entryOutcomeUnknown: { symbol: string };
  spotPositionsNotClosed: Record<string, never>;
  entryStillInProgress: { symbol: string };
}

type EmergencyStopProblemCode = keyof EmergencyStopProblemParams;

export type EmergencyStopProblem = {
  [Code in EmergencyStopProblemCode]: { code: Code; params: EmergencyStopProblemParams[Code] };
}[EmergencyStopProblemCode];
