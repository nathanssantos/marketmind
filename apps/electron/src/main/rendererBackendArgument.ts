const BACKEND_URL_ARGUMENT = '--mm-backend-url=';

export const rendererBackendArgument = (backendUrl: string): string => `${BACKEND_URL_ARGUMENT}${backendUrl}`;

export const readRendererBackendUrl = (argv: readonly string[]): string | null =>
  argv.find((argument) => argument.startsWith(BACKEND_URL_ARGUMENT))?.slice(BACKEND_URL_ARGUMENT.length) ?? null;
