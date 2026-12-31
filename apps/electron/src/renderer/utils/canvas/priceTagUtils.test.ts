import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ORDER_LINE_LAYOUT } from '@shared/constants';
import { getReadableTextColor } from './cssColor';
import { drawPriceTag } from './priceTagUtils';

describe('getReadableTextColor', () => {
  it('returns black for light backgrounds', () => {
    expect(getReadableTextColor('#ffffff')).toBe('#000000');
    expect(getReadableTextColor('#cccccc')).toBe('#000000');
    expect(getReadableTextColor('#ffff00')).toBe('#000000');
    expect(getReadableTextColor('#00ffff')).toBe('#000000');
    expect(getReadableTextColor('#00ff00')).toBe('#000000');
  });

  it('returns white for dark / mid backgrounds', () => {
    expect(getReadableTextColor('#000000')).toBe('#ffffff');
    expect(getReadableTextColor('#333333')).toBe('#ffffff');
    expect(getReadableTextColor('#ff0000')).toBe('#ffffff');
    expect(getReadableTextColor('#0000ff')).toBe('#ffffff');
  });

  it('handles short hex (#fff / #000)', () => {
    expect(getReadableTextColor('#fff')).toBe('#000000');
    expect(getReadableTextColor('#000')).toBe('#ffffff');
  });

  it('handles rgb() and rgba() syntax', () => {
    expect(getReadableTextColor('rgb(255, 255, 255)')).toBe('#000000');
    expect(getReadableTextColor('rgba(20, 20, 20, 0.9)')).toBe('#ffffff');
  });

  it('falls back to white for unparseable input', () => {
    expect(getReadableTextColor('papayawhip')).toBe('#ffffff');
    expect(getReadableTextColor('hsl(0, 100%, 50%)')).toBe('#ffffff');
    expect(getReadableTextColor('not-a-color')).toBe('#ffffff');
  });
});

describe('drawPriceTag — dynamic text color', () => {
  let ctx: CanvasRenderingContext2D;

  beforeEach(() => {
    ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arcTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D;
  });

  it('uses dark text on a light fill when textColor is omitted', () => {
    drawPriceTag({ ctx, priceText: '12345.67', y: 100, x: 500, fillColor: '#ffffff' });
    expect(ctx.fillStyle).toBe('#000000');
  });

  it('uses light text on a dark fill when textColor is omitted', () => {
    drawPriceTag({ ctx, priceText: '12345.67', y: 100, x: 500, fillColor: '#1a1a2e' });
    expect(ctx.fillStyle).toBe('#ffffff');
  });

  it('respects an explicit textColor override on a light fill', () => {
    drawPriceTag({ ctx, priceText: '12345.67', y: 100, x: 500, fillColor: '#ffffff', fixedWidth: 64, textColor: '#ff00ff' });
    expect(ctx.fillStyle).toBe('#ff00ff');
  });
});

describe('priceTagUtils', () => {
  describe('drawPriceTag', () => {
    let ctx: CanvasRenderingContext2D;

    beforeEach(() => {
      ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arcTo: vi.fn(),
        closePath: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(),
        fillStyle: '',
      } as unknown as CanvasRenderingContext2D;
    });

    it('should draw a price tag with default width', () => {
      const result = drawPriceTag({ ctx, priceText: '100.50', y: 200, x: 100, fillColor: 'rgba(34, 197, 94, 0.9)' });

      expect(result).toEqual({ width: 64, height: 18 });
      expect(ctx.save).toHaveBeenCalled();
      expect(ctx.restore).toHaveBeenCalled();
    });

    it('should draw a price tag with custom width', () => {
      const customWidth = 100;
      const result = drawPriceTag({ ctx, priceText: '99.99', y: 150, x: 50, fillColor: 'rgba(239, 68, 68, 0.9)', fixedWidth: customWidth });

      expect(result).toEqual({ width: 100, height: 18 });
      expect(ctx.fillText).toHaveBeenCalledWith('99.99', 50 + ORDER_LINE_LAYOUT.LABEL_PADDING, 150 + ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET);
    });

    it('should return correct dimensions for standard width (72px)', () => {
      const result = drawPriceTag({ ctx, priceText: '1234.56', y: 100, x: 200, fillColor: 'rgba(59, 130, 246, 0.9)', fixedWidth: 72 });

      expect(result.width).toBe(72);
      expect(result.height).toBe(18);
    });

    it('should handle different price formats', () => {
      const result1 = drawPriceTag({ ctx, priceText: '0.01', y: 100, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)' });
      expect(result1).toEqual({ width: 64, height: 18 });

      const result2 = drawPriceTag({ ctx, priceText: '99999.99', y: 100, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)' });
      expect(result2).toEqual({ width: 64, height: 18 });
    });

    it('should return the fixed width unchanged (no arrow)', () => {
      const fixedWidth = 72;
      const result = drawPriceTag({ ctx, priceText: '123.45', y: 200, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)', fixedWidth });

      expect(result.width).toBe(fixedWidth);
    });

    it('should always return height of 18px', () => {
      const result1 = drawPriceTag({ ctx, priceText: '50.00', y: 100, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)' });
      const result2 = drawPriceTag({ ctx, priceText: '999.99', y: 200, x: 200, fillColor: 'rgba(0, 0, 0, 0.9)', fixedWidth: 100 });

      expect(result1.height).toBe(18);
      expect(result2.height).toBe(18);
    });

    it('should handle various fixed widths correctly', () => {
      const widths = [50, 72, 100, 150];

      widths.forEach((width) => {
        const result = drawPriceTag({ ctx, priceText: '100.00', y: 100, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)', fixedWidth: width });
        expect(result.width).toBe(width);
      });
    });

    it('should execute without errors for valid inputs', () => {
      expect(() => {
        drawPriceTag({ ctx, priceText: '100.00', y: 100, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)' });
      }).not.toThrow();
    });

    it('should handle edge case positions', () => {
      const result1 = drawPriceTag({ ctx, priceText: '0.00', y: 0, x: 0, fillColor: 'rgba(0, 0, 0, 0.9)' });
      const result2 = drawPriceTag({ ctx, priceText: '999.99', y: 1000, x: 1000, fillColor: 'rgba(0, 0, 0, 0.9)' });

      expect(result1).toEqual({ width: 64, height: 18 });
      expect(result2).toEqual({ width: 64, height: 18 });
    });

    it('should work with different color formats', () => {
      const colors = [
        'rgba(34, 197, 94, 0.9)',
        'rgba(239, 68, 68, 0.9)',
        'rgba(59, 130, 246, 0.9)',
        '#22c55e',
      ];

      colors.forEach((color) => {
        const result = drawPriceTag({ ctx, priceText: '100.00', y: 100, x: 100, fillColor: color });
        expect(result).toEqual({ width: 64, height: 18 });
      });
    });

    it('should use rounded rectangle path (arcTo) instead of arrow', () => {
      drawPriceTag({ ctx, priceText: '50.00', y: 200, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)' });

      expect(ctx.arcTo).toHaveBeenCalled();
    });

    it('should render text with correct padding', () => {
      const x = 100;
      const y = 200;
      const labelPadding = ORDER_LINE_LAYOUT.LABEL_PADDING;

      drawPriceTag({ ctx, priceText: '123.45', y, x, fillColor: 'rgba(0, 0, 0, 0.9)' });

      expect(ctx.fillText).toHaveBeenCalledWith('123.45', x + labelPadding, y + ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET);
    });

    it('should set fill style to white for text on a dark fill', () => {
      drawPriceTag({ ctx, priceText: '100.00', y: 100, x: 100, fillColor: 'rgba(0, 0, 0, 0.9)' });

      expect(ctx.fillStyle).toBe('#ffffff');
    });
  });
});
