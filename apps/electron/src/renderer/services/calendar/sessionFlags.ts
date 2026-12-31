const FLAG_IMAGE_URL = 'https://flagcdn.com/24x18';

const loadedFlags = new Map<string, HTMLImageElement>();
const requestedCountries = new Set<string>();

const requestFlag = (country: string): void => {
  if (requestedCountries.has(country)) return;
  requestedCountries.add(country);
  const image = new Image();
  image.onload = () => { loadedFlags.set(country, image); };
  image.crossOrigin = 'anonymous';
  image.src = `${FLAG_IMAGE_URL}/${country}.png`;
};

export const drawFlag = (ctx: CanvasRenderingContext2D, country: string, { x, y, height }: { x: number; y: number; height: number }): boolean => {
  const image = loadedFlags.get(country);
  if (!image) {
    requestFlag(country);
    return false;
  }

  const width = height * (image.width / image.height);
  ctx.drawImage(image, x - width / 2, y - height / 2, width, height);
  return true;
};
