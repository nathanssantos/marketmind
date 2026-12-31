export const errorMessageOf = (error: unknown): string | undefined => (error instanceof Error ? error.message : undefined);
