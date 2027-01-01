import type { Kline, Viewport } from '@marketmind/types';
import { CHART_CONFIG } from '@shared/constants';
import { BaseLayerSnapshot } from './BaseLayerSnapshot';
import {
    calculateBounds,
    clampViewport,
    priceToY,
    yToPrice,
    type Bounds,
    type Dimensions,
  type PriceScale,
} from './coordinateSystem';
import { clearCanvas, setupCanvas } from './drawingUtils';
import { PanelManager, type PanelConfig } from './PanelManager';
import {
    applyBoundsTransform,
    calculateInitialView,
    calculateKlineWidth,
    getMaxViewportEnd,
    panVerticalOffset,
    panViewport,
    zoomVerticalScale,
    zoomViewport,
} from './ViewportNavigator';

export type { PanelConfig };

const PANNING_WINDOW_MS = 200;

export interface DirtyFlags {
  klines: boolean;
  viewport: boolean;
  dimensions: boolean;
  overlays: boolean;
  all: boolean;
}

export class CanvasManager {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null = null;
  private klines: Kline[] = [];
  private viewport: Viewport;
  private bounds: Bounds | null = null;
  private rawBaseBounds: Bounds | null = null;
  private dimensions: Dimensions | null = null;
  private renderCallback: (() => void) | null = null;
  private priceOffset = 0;
  private priceScale = 1;
  private panelManager: PanelManager = new PanelManager();
  private animationFrameId: number | null = null;
  private isAnimating = false;
  private dirtyFlags: DirtyFlags = {
    klines: true,
    viewport: true,
    dimensions: true,
    overlays: true,
    all: true,
  };
  private lastRenderTimestamp = 0;
  private lastViewportDirtyAt = 0;
  private frameCache: Map<unknown, unknown> | null = null;
  private readonly baseLayer = new BaseLayerSnapshot();
  private resizeObserver: ResizeObserver | null = null;
  private cachedRect: DOMRectReadOnly | null = null;
  private paddingTop: number = CHART_CONFIG.CANVAS_PADDING_TOP;
  private paddingBottom: number = CHART_CONFIG.CANVAS_PADDING_BOTTOM;
  private flipped = false;

  constructor(
    canvas: HTMLCanvasElement,
    viewport: Viewport,
  ) {
    this.canvas = canvas;
    this.viewport = viewport;
    this.initialize();
    this.observeResize();

    globalThis.__canvasManagerInstances ??= new Set();
    globalThis.__canvasManagerInstances.add(this);
  }

  private resizeRafId: number | null = null;
  private observeResize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    this.resizeObserver = new ResizeObserver(() => {
      if (this.resizeRafId !== null) return;
      this.resizeRafId = requestAnimationFrame(() => {
        this.resizeRafId = null;
        this.ctx = setupCanvas(this.canvas);
        this.cachedRect = this.canvas.getBoundingClientRect();
        this.updateDimensions();
        this.updateKlineWidth();
        this.baseLayer.invalidate();
        this.markDirty('all');
      });
    });
    this.resizeObserver.observe(parent);
  }

  public getCachedRect(): DOMRectReadOnly {
    if (this.cachedRect) return this.cachedRect;
    this.cachedRect = this.canvas.getBoundingClientRect();
    return this.cachedRect;
  }

  public setRenderCallback(callback: (() => void) | null): void {
    this.renderCallback = callback;
    if (callback) this.scheduleRender();
  }

  private scheduleRender(): void {
    if (this.isAnimating || !this.isDirty()) return;

    this.isAnimating = true;
    this.animationFrameId = requestAnimationFrame((timestamp) => {
      const elapsed = timestamp - this.lastRenderTimestamp;
      const budgetElapsed = elapsed >= CHART_CONFIG.FRAME_BUDGET_MS - CHART_CONFIG.FRAME_BUDGET_TOLERANCE_MS;

      if (!budgetElapsed && !this.dirtyFlags.all) {
        this.isAnimating = false;
        this.scheduleRender();
        return;
      }

      if (!this.canvas.width || !this.canvas.height) {
        this.isAnimating = false;
        this.animationFrameId = null;
        if (this.isDirty()) this.scheduleRender();
        return;
      }

      if (this.renderCallback && this.isDirty()) {
        this.renderCallback();
        this.lastRenderTimestamp = timestamp;
      }

      this.isAnimating = false;
      this.animationFrameId = null;
    });
  }

  public isDirty(): boolean {
    return this.dirtyFlags.all ||
           this.dirtyFlags.klines ||
           this.dirtyFlags.viewport ||
           this.dirtyFlags.dimensions ||
           this.dirtyFlags.overlays;
  }

  public markDirty(flag: keyof DirtyFlags = 'all'): void {
    this.dirtyFlags[flag] = true;
    if (flag !== 'overlays') this.baseLayer.invalidate();
    if (flag === 'viewport') this.lastViewportDirtyAt = performance.now();
    this.scheduleRender();
  }

  public isRecentlyPanning(windowMs = PANNING_WINDOW_MS): boolean {
    return performance.now() - this.lastViewportDirtyAt < windowMs;
  }

  public shouldSnapshotBaseLayer(): boolean {
    return !this.dirtyFlags.viewport;
  }

  public clearDirtyFlags(): void {
    this.dirtyFlags = { klines: false, viewport: false, dimensions: false, overlays: false, all: false };
    if (this.frameCache) this.frameCache.clear();
  }

  public getFrameCached<T>(key: unknown, compute: () => T): T {
    this.frameCache ??= new Map();
    if (this.frameCache.has(key)) return this.frameCache.get(key) as T;
    const value = compute();
    this.frameCache.set(key, value);
    return value;
  }

  public snapshotBaseLayer(): void {
    this.baseLayer.capture(this.canvas);
  }

  public restoreBaseLayer(): boolean {
    return this.ctx !== null && this.baseLayer.restore(this.canvas, this.ctx);
  }

  public invalidateBaseLayer(): void {
    this.baseLayer.invalidate();
  }

  public hasBaseSnapshot(): boolean {
    return this.baseLayer.isValid();
  }

  public getDirtyFlags(): Readonly<DirtyFlags> {
    return { ...this.dirtyFlags };
  }

  private initialize(): void {
    this.ctx = setupCanvas(this.canvas);
    this.cachedRect = this.canvas.getBoundingClientRect();
    this.updateDimensions();
    this.updateKlineWidth();
  }

  private updateDimensions(): void {
    const rect = this.getCachedRect();
    const totalPanelHeight = this.panelManager.getTotalPanelHeight();
    const chartHeight = rect.height - CHART_CONFIG.CANVAS_PADDING_BOTTOM - totalPanelHeight - this.panelManager.getEventRowHeight();

    this.dimensions = {
      width: rect.width,
      height: rect.height,
      chartHeight,
      chartWidth: rect.width - CHART_CONFIG.CANVAS_PADDING_RIGHT,
    };

    this.markDirty('dimensions');
  }

  public setKlines(klines: Kline[]): void {
    const oldFirst = this.klines[0];
    const oldLast = this.klines[this.klines.length - 1];
    const newFirst = klines[0];
    const newLast = klines[klines.length - 1];

    const changed =
      this.klines.length !== klines.length || !oldLast || oldLast.openTime !== newLast?.openTime || oldLast.open !== newLast.open ||
      oldLast.high !== newLast.high || oldLast.low !== newLast.low ||
      oldLast.close !== newLast.close || oldLast.volume !== newLast.volume;

    const firstChanged = (oldFirst?.openTime ?? 0) !== (newFirst?.openTime ?? 0);

    this.klines = klines;
    if (firstChanged || this.rawBaseBounds === null) {
      this.refitBaseBounds();
    }
    if (firstChanged) {
      this.markDirty('all');
    } else if (changed) {
      this.markDirty('klines');
    }
  }

  public getKlines(): Kline[] { return this.klines; }

  public setViewport(viewport: Viewport): void {
    const changed =
      this.viewport.start !== viewport.start ||
      this.viewport.end !== viewport.end ||
      this.viewport.klineWidth !== viewport.klineWidth;

    this.viewport = clampViewport(viewport, this.klines.length);
    this.applyTransform();
    if (changed) this.markDirty('viewport');
  }

  public getViewport(): Viewport { return this.viewport; }

  private refitBaseBounds(): void {
    if (this.klines.length === 0) {
      this.bounds = null;
      this.rawBaseBounds = null;
      return;
    }
    this.rawBaseBounds = calculateBounds(this.klines, this.viewport);
    this.bounds = applyBoundsTransform(this.rawBaseBounds, this.priceOffset, this.priceScale);
  }

  private applyTransform(): void {
    if (!this.rawBaseBounds) {
      this.refitBaseBounds();
      return;
    }
    if (this.klines.length === 0) {
      this.bounds = null;
      return;
    }
    const transformed = applyBoundsTransform(this.rawBaseBounds, this.priceOffset, this.priceScale);
    const currentForVolume = calculateBounds(this.klines, this.viewport);
    this.bounds = {
      ...transformed,
      minVolume: currentForVolume.minVolume,
      maxVolume: currentForVolume.maxVolume,
    };
  }

  public getBounds(): Bounds | null { return this.bounds; }
  public getDimensions(): Dimensions | null { return this.dimensions; }
  public getContext(): CanvasRenderingContext2D | null { return this.ctx; }

  public setPanelHeight(panelId: string, height: number): void {
    if (this.panelManager.setPanelHeight(panelId, height)) {
      this.updateDimensions();
      this.markDirty('dimensions');
    }
  }

  public getPanelHeight(panelId: string): number { return this.panelManager.getPanelHeight(panelId); }
  public getTotalPanelHeight(): number { return this.panelManager.getTotalPanelHeight(); }

  public getPanelTop(panelId: string): number {
    if (!this.dimensions) return 0;
    return this.panelManager.getPanelTop(panelId, this.dimensions.chartHeight);
  }

  public getActivePanels(): PanelConfig[] { return this.panelManager.getActivePanels(); }

  public getPanelInfo(panelId: string): { y: number; height: number } | null {
    if (!this.dimensions) return null;
    return this.panelManager.getPanelInfo(panelId, this.dimensions.chartHeight);
  }

  public setEventRowHeight(height: number): void {
    if (this.panelManager.setEventRowHeight(height)) this.updateDimensions();
  }

  public getEventRowHeight(): number { return this.panelManager.getEventRowHeight(); }

  public getEventRowY(): number {
    if (!this.dimensions) return 0;
    return this.panelManager.getEventRowY(this.dimensions.chartHeight);
  }

  public clear(): void {
    if (!this.ctx || !this.dimensions) return;
    clearCanvas(this.ctx, this.dimensions.width, this.dimensions.height);
  }

  public resize(): void {
    this.initialize();
    this.applyTransform();
    this.markDirty('all');
  }

  public setChartPadding(top: number, bottom: number): void {
    this.paddingTop = top;
    this.paddingBottom = bottom;
  }

  public setFlipped(flipped: boolean): void {
    if (this.flipped === flipped) return;
    this.flipped = flipped;
    this.markDirty('all');
  }

  public isFlipped(): boolean {
    return this.flipped;
  }

  private currentPriceScale(): PriceScale | null {
    if (!this.bounds || !this.dimensions) return null;
    return {
      bounds: this.bounds,
      dimensions: this.dimensions,
      paddingTop: this.paddingTop,
      paddingBottom: this.paddingBottom,
      flipped: this.flipped,
    };
  }

  public priceToY(price: number): number {
    const scale = this.currentPriceScale();
    return scale ? priceToY(price, scale) : 0;
  }

  public yToPrice(y: number): number {
    const scale = this.currentPriceScale();
    return scale ? yToPrice(y, scale) : 0;
  }

  public indexToX(index: number): number {
    if (!this.dimensions) return 0;
    const visibleRange = this.viewport.end - this.viewport.start;
    if (visibleRange === 0) return 0;
    return (index - this.viewport.start) * (this.dimensions.chartWidth / visibleRange);
  }

  public indexToCenterX(index: number): number {
    if (!this.dimensions) return 0;
    const visibleRange = this.viewport.end - this.viewport.start;
    if (visibleRange === 0) return 0;
    const widthPerKline = this.dimensions.chartWidth / visibleRange;
    return (index - this.viewport.start) * widthPerKline + widthPerKline / 2;
  }

  public getKlineTime(index: number): number | undefined {
    return this.klines[index]?.openTime;
  }

  public timeToIndex(timestamp: number): number {
    if (this.klines.length === 0) return -1;
    let left = 0;
    let right = this.klines.length - 1;

    while (left < right) {
      const middle = Math.floor((left + right) / 2);
      const kline = this.klines[middle];
      if (kline && kline.openTime < timestamp) left = middle + 1;
      else right = middle;
    }
    return left;
  }

  public timestampToIndex(timestamp: number, intervalMs: number): number {
    const lastKline = this.klines[this.klines.length - 1];
    if (!lastKline) return 0;
    if (timestamp <= lastKline.openTime) return this.timeToIndex(timestamp);
    return this.klines.length - 1 + Math.ceil((timestamp - lastKline.openTime) / intervalMs);
  }

  public timestampToX(timestamp: number, intervalMs: number): number {
    return this.indexToCenterX(this.timestampToIndex(timestamp, intervalMs));
  }

  public getMaxViewportEnd(): number {
    return getMaxViewportEnd(this.klines, this.viewport);
  }

  public getVisibleKlines(): Kline[] {
    const start = Math.floor(this.viewport.start);
    const end = Math.min(Math.ceil(this.viewport.end), this.klines.length);
    return this.klines.slice(start, end);
  }

  public zoom(delta: number, centerX?: number): void {
    if (!this.dimensions) return;
    this.viewport = zoomViewport(
      { viewport: this.viewport, priceOffset: this.priceOffset, priceScale: this.priceScale },
      this.dimensions, this.klines, delta, centerX
    );
    this.updateKlineWidth();
    this.applyTransform();
    this.markDirty('viewport');
  }

  public pan(deltaX: number): void {
    if (!this.dimensions) return;
    this.viewport = panViewport(this.viewport, this.dimensions, this.klines, deltaX);
    this.applyTransform();
    this.markDirty('viewport');
  }

  public panVertical(deltaY: number): void {
    if (!this.dimensions) return;
    const adjustedDeltaY = this.flipped ? -deltaY : deltaY;
    this.priceOffset = panVerticalOffset(this.priceOffset, adjustedDeltaY, this.dimensions.chartHeight, this.rawBaseBounds, this.priceScale);
    this.applyTransform();
    this.markDirty('viewport');
  }

  public zoomVertical(deltaY: number): void {
    if (!this.bounds || !this.dimensions) return;
    this.priceScale = zoomVerticalScale(this.priceScale, deltaY, this.dimensions.chartHeight);
    this.applyTransform();
    this.markDirty('viewport');
  }

  public resetVerticalZoom(): void {
    this.priceOffset = 0;
    this.priceScale = 1;
    this.refitBaseBounds();
    this.markDirty('viewport');
  }

  public resetForSymbolChange(): void {
    this.resetVerticalZoom();
    this.updateKlineWidth();
    this.markDirty('all');
  }

  public resetToInitialView(): void {
    this.viewport = calculateInitialView(this.klines, this.viewport);
    this.resetVerticalZoom();
    this.updateKlineWidth();
    this.markDirty('all');
  }

  public panToNextKline(): void {
    if (this.klines.length === 0) return;
    const newEnd = this.viewport.end + 1;
    if (newEnd <= this.getMaxViewportEnd()) {
      this.viewport = { ...this.viewport, start: this.viewport.start + 1, end: newEnd };
      this.updateKlineWidth();
      this.applyTransform();
      this.markDirty('viewport');
    }
  }

  private updateKlineWidth(): void {
    if (!this.dimensions) return;
    this.viewport.klineWidth = calculateKlineWidth(this.viewport, this.dimensions.chartWidth);
  }

  public destroy(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.isAnimating = false;
    this.renderCallback = null;

    if (this.ctx) {
      this.clear();
      this.ctx = null;
    }

    this.klines = [];
    this.bounds = null;
    this.dimensions = null;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.resizeRafId !== null) {
      cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }

    if (globalThis.__canvasManagerInstances) {
      globalThis.__canvasManagerInstances.delete(this);
    }
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (globalThis.__canvasManagerInstances) {
      globalThis.__canvasManagerInstances.forEach((manager) => {
        manager.destroy();
      });
      globalThis.__canvasManagerInstances.clear();
    }
  });
}
