const hasPixels = (canvas: HTMLCanvasElement): boolean => canvas.width > 0 && canvas.height > 0;

const hasSameSize = (a: HTMLCanvasElement, b: HTMLCanvasElement): boolean =>
  a.width === b.width && a.height === b.height;

export class BaseLayerSnapshot {
  private surface: HTMLCanvasElement | null = null;
  private surfaceCtx: CanvasRenderingContext2D | null = null;
  private valid = false;

  isValid(): boolean {
    return this.valid;
  }

  invalidate(): void {
    this.valid = false;
  }

  capture(source: HTMLCanvasElement): void {
    if (!hasPixels(source)) return;
    const surface = this.surfaceSizedAs(source);
    this.surfaceCtx ??= surface.getContext('2d');
    if (!this.surfaceCtx) return;
    this.surfaceCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.surfaceCtx.clearRect(0, 0, surface.width, surface.height);
    this.surfaceCtx.drawImage(source, 0, 0);
    this.valid = true;
  }

  restore(target: HTMLCanvasElement, targetCtx: CanvasRenderingContext2D): boolean {
    if (!this.surface || !this.valid) return false;
    if (!hasSameSize(this.surface, target)) {
      this.valid = false;
      return false;
    }
    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.clearRect(0, 0, target.width, target.height);
    targetCtx.drawImage(this.surface, 0, 0);
    targetCtx.restore();
    return true;
  }

  private surfaceSizedAs(source: HTMLCanvasElement): HTMLCanvasElement {
    this.surface ??= document.createElement('canvas');
    if (!hasSameSize(this.surface, source)) {
      this.surface.width = source.width;
      this.surface.height = source.height;
      this.surfaceCtx = this.surface.getContext('2d');
      this.valid = false;
    }
    return this.surface;
  }
}
