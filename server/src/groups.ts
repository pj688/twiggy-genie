import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { UserProfile } from './types.js';
import { CommerceError, addToCart, previewOrder } from './commerce.js';
import { checkDishSafety, normalizeAllergens, normalizeDiet } from './guardrails.js';
import { eventBus } from './events.js';

export interface GroupOrderView {
  code: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  city: string;
  diet_policy: string;
  allergens: string[];
  status: string;
  order_id: string | null;
  created_at: string;
  items: Array<{
    id: string;
    member_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  total: number;
  member_totals: Record<string, number>;
}

export function createGroupOrder(
  db: DatabaseSync,
  host: UserProfile,
  input: { restaurant_id?: string; diet_policy?: string; allergens?: string[] } = {}
): GroupOrderView {
  let restaurant_id: string | null = null;
  let restaurant_name: string | null = null;

  if (input.restaurant_id) {
    const rest = db
      .prepare('SELECT id, name, is_open FROM restaurants WHERE UPPER(id) = UPPER(?)')
      .get(input.restaurant_id.trim()) as { id: string; name: string; is_open: number } | undefined;
    if (!rest) {
      throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant ${input.restaurant_id} not found.`, 404);
    }
    if (!rest.is_open) {
      throw new CommerceError('RESTAURANT_CLOSED', `${rest.name} is currently closed.`, 400);
    }
    restaurant_id = rest.id;
    restaurant_name = rest.name;
  }

  const code = crypto.randomBytes(4).toString('hex').toUpperCase();
  const diet_policy = normalizeDiet(input.diet_policy ?? host.diet);
  const allergens = normalizeAllergens(input.allergens ?? host.allergens);

  db.prepare(`
    INSERT INTO group_orders (code, host_user_id, host_name, restaurant_id, restaurant_name, city, diet_policy, allergens_json, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)
  `).run(
    code,
    host.id,
    host.name,
    restaurant_id,
    restaurant_name,
    host.city,
    diet_policy,
    JSON.stringify(allergens),
    new Date().toISOString()
  );

  return getGroupOrder(db, code);
}

export function getGroupOrder(db: DatabaseSync, code: string): GroupOrderView {
  const row = db
    .prepare('SELECT * FROM group_orders WHERE UPPER(code) = UPPER(?)')
    .get(code.trim()) as
    | {
        code: string;
        host_user_id: string;
        host_name: string;
        restaurant_id: string | null;
        restaurant_name: string | null;
        city: string;
        diet_policy: string;
        allergens_json: string;
        status: string;
        order_id: string | null;
        created_at: string;
      }
    | undefined;

  if (!row) {
    throw new CommerceError('GROUP_NOT_FOUND', `Group order "${code}" was not found.`, 404);
  }

  const itemRows = db
    .prepare('SELECT * FROM group_order_items WHERE group_code = ? ORDER BY added_at ASC')
    .all(row.code) as Array<{
    id: string;
    member_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
  }>;

  const items = itemRows.map((i) => ({
    ...i,
    line_total: i.unit_price * i.quantity,
  }));

  const member_totals: Record<string, number> = {};
  let total = 0;
  for (const item of items) {
    member_totals[item.member_name] = (member_totals[item.member_name] ?? 0) + item.line_total;
    total += item.line_total;
  }

  return {
    code: row.code,
    host_user_id: row.host_user_id,
    host_name: row.host_name,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    city: row.city,
    diet_policy: row.diet_policy,
    allergens: JSON.parse(row.allergens_json || '[]') as string[],
    status: row.status,
    order_id: row.order_id,
    created_at: row.created_at,
    items,
    total,
    member_totals,
  };
}

export function addGroupOrderItem(
  db: DatabaseSync,
  code: string,
  input: { member_name: string; dish_id: string; quantity?: number }
): GroupOrderView {
  const group = getGroupOrder(db, code);
  if (group.status !== 'OPEN') {
    throw new CommerceError('GROUP_CLOSED', 'This group order is already closed.', 400);
  }
  const memberName = input.member_name.trim().slice(0, 40) || 'Friend';
  const qty = Math.max(1, Math.min(20, Math.round(input.quantity ?? 1)));

  const dish = db
    .prepare(`
      SELECT d.*, r.name as restaurant_name, r.is_open as restaurant_is_open
      FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
      WHERE UPPER(d.id) = UPPER(?)
    `)
    .get(input.dish_id.trim()) as
    | {
        id: string;
        restaurant_id: string;
        restaurant_name: string;
        restaurant_is_open: number;
        name: string;
        veg_type: 'veg' | 'egg' | 'nonveg';
        jain_friendly: number;
        allergens_json: string;
        price: number;
      }
    | undefined;

  if (!dish) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish "${input.dish_id}" not found.`, 404);
  }
  if (!dish.restaurant_is_open) {
    throw new CommerceError('RESTAURANT_CLOSED', `${dish.restaurant_name} is closed.`, 400);
  }
  if (group.restaurant_id && group.restaurant_id !== dish.restaurant_id) {
    throw new CommerceError(
      'DIFFERENT_RESTAURANT',
      `This group order is locked to ${group.restaurant_name} (${group.restaurant_id}).`,
      409
    );
  }

  // Enforce group diet & allergen policy in code!
  const safety = checkDishSafety(
    {
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: Boolean(dish.jain_friendly),
      allergens: JSON.parse(dish.allergens_json || '[]') as string[],
    },
    { diet: normalizeDiet(group.diet_policy), allergens: group.allergens }
  );
  if (!safety.safe) {
    throw new CommerceError(
      'GROUP_POLICY_VIOLATION',
      `Blocked "${dish.name}" due to group policy: ${safety.blocked_reasons.join('; ')}`,
      400
    );
  }

  if (!group.restaurant_id) {
    db.prepare('UPDATE group_orders SET restaurant_id = ?, restaurant_name = ? WHERE code = ?').run(
      dish.restaurant_id,
      dish.restaurant_name,
      group.code
    );
  }

  db.prepare(`
    INSERT INTO group_order_items (id, group_code, member_name, dish_id, dish_name, unit_price, quantity, added_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `gi_${crypto.randomUUID().slice(0, 8)}`,
    group.code,
    memberName,
    dish.id,
    dish.name,
    dish.price,
    qty,
    new Date().toISOString()
  );

  const updated = getGroupOrder(db, group.code);
  eventBus.emitGroupUpdate(group.code, updated);
  return updated;
}

export function loadGroupIntoHostCart(db: DatabaseSync, host: UserProfile, code: string) {
  const group = getGroupOrder(db, code);
  if (group.host_user_id !== host.id) {
    throw new CommerceError('FORBIDDEN', 'Only the group host can checkout this group order.', 403);
  }
  if (group.items.length === 0) {
    throw new CommerceError('EMPTY_GROUP', 'No items in this group order yet.', 400);
  }

  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(host.id);
  for (const item of group.items) {
    addToCart(db, host, item.dish_id, item.quantity);
  }
  const preview = previewOrder(db, host);
  return { group, preview };
}
