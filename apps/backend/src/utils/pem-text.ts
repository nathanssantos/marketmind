const PEM_BLOCK = /^-----BEGIN ([A-Z ]+)-----([A-Za-z0-9+/=\s]+)-----END \1-----$/;
const PEM_LINE = /.{1,64}/g;

export const restorePemLineBreaks = (text: string): string => {
  const [, label, body] = PEM_BLOCK.exec(text.trim()) ?? [];
  if (label === undefined || body === undefined) return text;

  const lines = body.replace(/\s+/g, '').match(PEM_LINE) ?? [];
  return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ''].join('\n');
};
