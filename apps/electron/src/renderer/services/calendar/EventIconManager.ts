import type { EventIcon } from '@marketmind/types';
import { CHART_CONFIG } from '@shared/constants';

const FLAG_IMAGE_URL = 'https://flagcdn.com/24x18';

const imageUrlOf = ({ type, value }: EventIcon): string | null => {
  if (type === 'flag') return `${FLAG_IMAGE_URL}/${value.toLowerCase()}.png`;
  return type === 'image' ? value : null;
};

const TEXT_ICON_FONTS: Partial<Record<EventIcon['type'], string>> = {
  emoji: 'Arial',
  icon: 'monospace',
};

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
    const font = TEXT_ICON_FONTS[icon.type];
    if (font) {
      ctx.font = `${size}px ${font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon.value, x, y);
      return true;
    }

    const image = this.getImage(icon);
    if (!image) return false;

    const drawWidth = size * (image.width / image.height);
    ctx.drawImage(image, x - drawWidth / 2, y - size / 2, drawWidth, size);
    return true;
  }

  private getImage(icon: EventIcon): HTMLImageElement | null {
    const url = imageUrlOf(icon);
    if (!url) return null;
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
