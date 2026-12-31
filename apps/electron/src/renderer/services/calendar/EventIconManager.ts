import type { EventIcon } from '@marketmind/types';
import { CHART_CONFIG } from '@shared/constants';

const FLAG_IMAGE_URL = 'https://flagcdn.com/24x18';

const EMOJI_FONT = 'Arial';

export class EventIconManager {
  private readonly loadedImages = new Map<string, HTMLImageElement>();
  private readonly requestedUrls = new Set<string>();

  drawIcon(
    ctx: CanvasRenderingContext2D,
    icon: EventIcon,
    x: number,
    y: number,
    size: number = CHART_CONFIG.EVENT_ICON_SIZE,
  ): boolean {
    if (icon.type === 'emoji') {
      ctx.font = `${size}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon.value, x, y);
      return true;
    }

    const image = this.getFlag(icon.value);
    if (!image) return false;

    const drawWidth = size * (image.width / image.height);
    ctx.drawImage(image, x - drawWidth / 2, y - size / 2, drawWidth, size);
    return true;
  }

  private getFlag(country: string): HTMLImageElement | null {
    const url = `${FLAG_IMAGE_URL}/${country.toLowerCase()}.png`;
    const image = this.loadedImages.get(url);
    if (image) return image;
    this.requestImage(url);
    return null;
  }

  private requestImage(url: string): void {
    if (this.requestedUrls.has(url)) return;
    this.requestedUrls.add(url);
    const image = new Image();
    image.onload = () => { this.loadedImages.set(url, image); };
    image.crossOrigin = 'anonymous';
    image.src = url;
  }
}

let iconManagerInstance: EventIconManager | null = null;

export const getEventIconManager = (): EventIconManager => {
  iconManagerInstance ??= new EventIconManager();
  return iconManagerInstance;
};
