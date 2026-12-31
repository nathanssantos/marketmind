import type { MarketType } from '@marketmind/types';
import { Box } from '@chakra-ui/react';
import { useTradingMarketType } from '@renderer/hooks/useTradingMarketType';
import { useUIPref } from '@renderer/store/preferencesStore';
import { memo, useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { TradeTicketActions } from './ticket/TradeTicketActions';

const SNAP_THRESHOLD = 16;
const EDGE_PADDING = 8;

interface Point {
  x: number;
  y: number;
}

const snapToSides = (start: number, panelLength: number, containerLength: number): number => {
  const furthest = containerLength - panelLength - EDGE_PADDING;
  if (start < SNAP_THRESHOLD + EDGE_PADDING) return EDGE_PADDING;
  if (start > furthest - SNAP_THRESHOLD) return Math.max(EDGE_PADDING, furthest);
  return Math.max(EDGE_PADDING, Math.min(start, furthest));
};

const snapToEdges = ({ x, y }: Point, container: DOMRect, panel: DOMRect): Point => ({
  x: snapToSides(x, panel.width, container.width),
  y: snapToSides(y, panel.height, container.height),
});

interface TradeTicketProps {
  symbol: string;
  marketType?: MarketType;
  onClose?: () => void;
}

export const TradeTicket = memo(({ symbol, marketType: chartMarketType, onClose }: TradeTicketProps) => {
  const marketType = useTradingMarketType(chartMarketType);
  const [savedPosition, setSavedPosition] = useUIPref<Point>('quickTradeToolbarPosition', { x: EDGE_PADDING, y: EDGE_PADDING });

  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragState = useRef({ dragging: false, startX: 0, startY: 0, originX: 0, originY: 0 });
  const [position, setPosition] = useState(savedPosition);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!dragState.current.dragging) setPosition(savedPosition);
  }, [savedPosition]);

  const handleDragStart = useCallback((e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragState.current = { dragging: true, startX: e.clientX, startY: e.clientY, originX: position.x, originY: position.y };
    setIsDragging(true);
  }, [position]);

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent): void => {
      const ds = dragState.current;
      if (!ds.dragging || !containerRef.current || !panelRef.current) return;
      const containerRect = containerRef.current.getBoundingClientRect();
      const panelRect = panelRef.current.getBoundingClientRect();
      const rawX = ds.originX + (e.clientX - ds.startX);
      const rawY = ds.originY + (e.clientY - ds.startY);
      setPosition(snapToEdges({ x: rawX, y: rawY }, containerRect, panelRect));
    };

    const handleMouseUp = (): void => {
      dragState.current.dragging = false;
      setIsDragging(false);
      setPosition((pos) => {
        setSavedPosition(pos);
        return pos;
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, setSavedPosition]);

  return (
    <Box ref={containerRef} position="absolute" top="56px" left={0} right={0} bottom={0} zIndex={10} pointerEvents="none">
      <Box
        ref={panelRef}
        position="absolute"
        top={`${position.y}px`}
        left={`${position.x}px`}
        zIndex={10}
        bg="bg.panel"
        borderRadius="md"
        border="1px solid"
        borderColor="border"
        boxShadow="sm"
        p={1.5}
        pointerEvents="auto"
        userSelect={isDragging ? 'none' : 'auto'}
      >
        <TradeTicketActions
          symbol={symbol}
          marketType={marketType}
          showDragHandle
          onDragStart={handleDragStart}
          isDragging={isDragging}
          onClose={onClose}
        />
      </Box>
    </Box>
  );
});

TradeTicket.displayName = 'TradeTicket';
