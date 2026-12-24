import type { DatabaseSync } from 'node:sqlite';
import { ORDER_LIFECYCLE, type OrderRecord, type OrderStatus, type OrderStatusEvent } from './types.js';
import { eventBus } from './events.js';

const STAGE_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order received and confirmed by Twiggy.',
  ACCEPTED: 'Restaurant accepted your order and assigned a chef.',
  PREPARING: 'Freshly cooking your dishes in the kitchen.',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way!',
  DELIVERED: 'Order delivered! Enjoy your meal.',
  CANCELLED: 'Order cancelled.',
};

interface SimOrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  delivery_address: string;
  items_json: string;
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  eta_minutes: number;
  confirmation_id: string;
  high_value_confirmed: number;
  timeline_json: string;
  created_at: string;
  updated_at: string;
}

function rowToOrder(row: SimOrderRow): OrderRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status,
    delivery_address: row.delivery_address,
    items: JSON.parse(row.items_json),
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    gst: row.gst,
    total: row.total,
    eta_minutes: row.eta_minutes,
    confirmation_id: row.confirmation_id,
    high_value_confirmed: Boolean(row.high_value_confirmed),
    timeline: JSON.parse(row.timeline_json) as OrderStatusEvent[],
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function advanceOrderStage(db: DatabaseSync, orderId: string): OrderRecord | null {
  const row = db
    .prepare('SELECT * FROM orders WHERE UPPER(id) = UPPER(?)')
    .get(orderId.trim()) as SimOrderRow | undefined;

  if (!row) return null;
  if (row.status === 'DELIVERED' || row.status === 'CANCELLED') {
    return rowToOrder(row);
  }

  const idx = ORDER_LIFECYCLE.indexOf(row.status);
  if (idx < 0 || idx >= ORDER_LIFECYCLE.length - 1) {
    return rowToOrder(row);
  }

  const nextStatus = ORDER_LIFECYCLE[idx + 1];
  const now = new Date().toISOString();
  const timeline = JSON.parse(row.timeline_json) as OrderStatusEvent[];
  timeline.push({
    status: nextStatus,
    timestamp: now,
    note: STAGE_NOTES[nextStatus],
  });

  db.prepare('UPDATE orders SET status = ?, timeline_json = ?, updated_at = ? WHERE id = ?').run(
    nextStatus,
    JSON.stringify(timeline),
    now,
    row.id
  );

  const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(row.id) as unknown as SimOrderRow;
  const order = rowToOrder(updated);
  eventBus.emitOrderUpdate(order);
  return order;
}

/**
 * Background order-status simulator that moves active orders through:
 * PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 */
export function startOrderSimulator(db: DatabaseSync, intervalMs = 8000): () => void {
  const timer = setInterval(() => {
    try {
      const nowMs = Date.now();
      const active = db
        .prepare("SELECT id, updated_at FROM orders WHERE status NOT IN ('DELIVERED', 'CANCELLED')")
        .all() as Array<{ id: string; updated_at: string }>;

      for (const row of active) {
        if (nowMs - new Date(row.updated_at).getTime() >= intervalMs) {
          advanceOrderStage(db, row.id);
        }
      }
    } catch {
      // keep simulator alive across transient errors
    }
  }, Math.max(1000, Math.min(intervalMs, 5000)));

  timer.unref();
  return () => clearInterval(timer);
}
