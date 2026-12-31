import { useDrawingStore } from '@renderer/store/drawingStore';
import { useQuickTradeStore } from '@renderer/store/quickTradeStore';

interface DrawingLocation {
  drawingId: string;
  symbol: string;
  timeframe: string;
}

export const prefillTicketFromDrawing = ({ drawingId, symbol, timeframe }: DrawingLocation): void => {
  const drawing = useDrawingStore.getState().getDrawingsForSymbol(symbol, timeframe).find(({ id }) => id === drawingId);
  if (drawing?.type !== 'longPosition' && drawing?.type !== 'shortPosition') return;
  useQuickTradeStore.getState().prefillFromDrawing({
    side: drawing.type === 'longPosition' ? 'BUY' : 'SELL',
    stopLoss: String(drawing.stopLossPrice),
    takeProfit: String(drawing.takeProfitPrice),
    entryPrice: String(drawing.entryPrice),
  });
};
