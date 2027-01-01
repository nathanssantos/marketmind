interface StepSizes {
  tickSize?: number;
  stepSize?: number;
}

export interface OrderSteps {
  tickSize?: string;
  stepSize?: string;
}

export const orderStepsOf = (filters: StepSizes | undefined): OrderSteps => ({
  tickSize: filters?.tickSize?.toString(),
  stepSize: filters?.stepSize?.toString(),
});
