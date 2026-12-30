import type { Order } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { OrderCloseButton, OrderHitbox, PartOfTag, PositionActionsButton, ScreenBox, SLTPHitbox, SLTPCloseButton, SlTpButtonHitbox } from './orderLineTypes';

export const getClickedOrderId = (
  x: number,
  y: number,
  tsCloseButtons: Array<{ x: number; y: number; size: number }>,
  sltpCloseButtons: SLTPCloseButton[],
  closeButtons: OrderCloseButton[]
): string | null => {
  for (const btn of tsCloseButtons) {
    if (x >= btn.x && x <= btn.x + btn.size && y >= btn.y && y <= btn.y + btn.size) return 'ts-disable';
  }

  for (const button of sltpCloseButtons) {
    if (
      x >= button.x &&
      x <= button.x + button.width &&
      y >= button.y &&
      y <= button.y + button.height
    ) {
      return `sltp:${button.type}:${button.orderIds.join(',')}`;
    }
  }

  for (const button of closeButtons) {
    if (
      x >= button.x &&
      x <= button.x + button.width &&
      y >= button.y &&
      y <= button.y + button.height
    ) {
      return button.orderId;
    }
  }
  return null;
};

export const getOrderAtPosition = (
  x: number,
  y: number,
  manager: CanvasManager | null,
  hasTradingEnabled: boolean,
  orderHitboxes: OrderHitbox[]
): Order | null => {
  if (!manager || !hasTradingEnabled) return null;

  for (const hitbox of orderHitboxes) {
    if (
      x >= hitbox.x &&
      x <= hitbox.x + hitbox.width &&
      y >= hitbox.y &&
      y <= hitbox.y + hitbox.height
    ) {
      return hitbox.order;
    }
  }

  return null;
};

export const getHoveredOrder = (
  x: number,
  y: number,
  orderHitboxes: OrderHitbox[]
): Order | null => {
  for (const hitbox of orderHitboxes) {
    if (
      x >= hitbox.x &&
      x <= hitbox.x + hitbox.width &&
      y >= hitbox.y &&
      y <= hitbox.y + hitbox.height
    ) {
      return hitbox.order;
    }
  }

  return null;
};

export const getSLTPAtPosition = (
  x: number,
  y: number,
  sltpHitboxes: SLTPHitbox[]
): { orderId: string; type: 'stopLoss' | 'takeProfit'; price: number } | null => {
  for (const hitbox of sltpHitboxes) {
    if (
      x >= hitbox.x &&
      x <= hitbox.x + hitbox.width &&
      y >= hitbox.y &&
      y <= hitbox.y + hitbox.height
    ) {
      return {
        orderId: hitbox.orderId,
        type: hitbox.type,
        price: hitbox.price,
      };
    }
  }
  return null;
};

export interface ClickedPositionActions {
  positionId: string;
  rect: { x: number; y: number; width: number; height: number };
}

export const getClickedPositionActions = (
  x: number,
  y: number,
  actionsButtons: PositionActionsButton[]
): ClickedPositionActions | null => {
  for (const button of actionsButtons) {
    if (
      x >= button.x &&
      x <= button.x + button.width &&
      y >= button.y &&
      y <= button.y + button.height
    ) {
      return {
        positionId: button.positionId,
        rect: { x: button.x, y: button.y, width: button.width, height: button.height },
      };
    }
  }
  return null;
};

export const getSlTpButtonAtPosition = (
  x: number,
  y: number,
  slTpButtonHitboxes: SlTpButtonHitbox[]
): { executionId: string; type: 'stopLoss' | 'takeProfit' } | null => {
  for (const hitbox of slTpButtonHitboxes) {
    if (
      x >= hitbox.x &&
      x <= hitbox.x + hitbox.width &&
      y >= hitbox.y &&
      y <= hitbox.y + hitbox.height
    ) {
      return { executionId: hitbox.executionId, type: hitbox.type };
    }
  }
  return null;
};

const contains = (box: ScreenBox, x: number, y: number): boolean =>
  x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

export const partsOfTopTagAt = <T>(
  x: number,
  y: number,
  tagsInDrawOrder: ScreenBox[],
  parts: PartOfTag<T>[],
): PartOfTag<T>[] => {
  const topTag = tagsInDrawOrder.filter((tag) => contains(tag, x, y)).at(-1);
  if (!topTag) return [];
  return parts.filter((part) => part.tag === topTag);
};
