import type { Order } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type {
  OrderCloseButton,
  OrderHitbox,
  PartOfTag,
  PositionActionsButton,
  ScreenBox,
  SLTPCloseButton,
  SLTPHitbox,
  SlTpButtonHitbox,
  TrailingStopCloseButton,
} from './orderLineTypes';

const contains = (box: ScreenBox, x: number, y: number): boolean =>
  x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

const boxAt = <Box extends ScreenBox>(x: number, y: number, boxes: Box[]): Box | undefined =>
  boxes.find((box) => contains(box, x, y));

export const getClickedOrderId = (
  x: number,
  y: number,
  tsCloseButtons: TrailingStopCloseButton[],
  sltpCloseButtons: SLTPCloseButton[],
  closeButtons: OrderCloseButton[],
): string | null => {
  const isOnTrailingStop = tsCloseButtons.some(({ x: left, y: top, size }) => contains({ x: left, y: top, width: size, height: size }, x, y));
  if (isOnTrailingStop) return 'ts-disable';

  const exit = boxAt(x, y, sltpCloseButtons);
  if (exit) return `sltp:${exit.type}:${exit.orderIds.join(',')}`;

  return boxAt(x, y, closeButtons)?.orderId ?? null;
};

export const getHoveredOrder = (x: number, y: number, orderHitboxes: OrderHitbox[]): Order | null =>
  boxAt(x, y, orderHitboxes)?.order ?? null;

interface OrderHitTest {
  x: number;
  y: number;
  manager: CanvasManager | null;
  hasTradingEnabled: boolean;
  orderHitboxes: OrderHitbox[];
}

export const getOrderAtPosition = ({ x, y, manager, hasTradingEnabled, orderHitboxes }: OrderHitTest): Order | null => (manager && hasTradingEnabled ? getHoveredOrder(x, y, orderHitboxes) : null);

export const getSLTPAtPosition = (
  x: number,
  y: number,
  sltpHitboxes: SLTPHitbox[],
): GrabbedExit | null => {
  const hitbox = boxAt(x, y, sltpHitboxes);
  return hitbox ? { orderId: hitbox.orderId, type: hitbox.type, price: hitbox.price } : null;
};

export interface PositionActionsAnchor {
  positionId: string;
  rect: ScreenBox;
}

export type GrabbedExit = Pick<SLTPHitbox, 'orderId' | 'type' | 'price'>;

export type ExitButton = Pick<SlTpButtonHitbox, 'executionId' | 'type'>;

export const getClickedPositionActions = (
  x: number,
  y: number,
  actionsButtons: PositionActionsButton[],
): PositionActionsAnchor | null => {
  const button = boxAt(x, y, actionsButtons);
  if (!button) return null;
  return {
    positionId: button.positionId,
    rect: { x: button.x, y: button.y, width: button.width, height: button.height },
  };
};

export const getSlTpButtonAtPosition = (
  x: number,
  y: number,
  slTpButtonHitboxes: SlTpButtonHitbox[],
): ExitButton | null => {
  const button = boxAt(x, y, slTpButtonHitboxes);
  return button ? { executionId: button.executionId, type: button.type } : null;
};

export const partsOfTopTagAt = <T>(
  x: number,
  y: number,
  tagsInDrawOrder: ScreenBox[],
  parts: PartOfTag<T>[],
): PartOfTag<T>[] => {
  const topTag = tagsInDrawOrder.filter((tag) => contains(tag, x, y)).at(-1);
  return topTag ? parts.filter((part) => part.tag === topTag) : [];
};
