import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CartItem,
  CartView,
  DishVegType,
  DishWithMeta,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  OrderStatusEvent,
  RestaurantSummary,
  UserProfile,
} from './types.js';
import { calculateEta } from './geo.js';
import {
  CONFIRMATION_TTL_MS,
  HIGH_VALUE_THRESHOLD,
  checkDishSafety,
  isCancellableStatus,
  normalizeAllergens,
  normalizeDiet,
} from './guardrails.js';
import { logGuardrailEvent } from './db.js';
import { eventBus } from './events.js';

export class CommerceError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'CommerceError';
  }
}

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  raw_description: string;
  injection_detected: number;
  injection_reasons_json: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: DishVegType;
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

interface OrderRow {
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

function rowToOrder(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status,
    delivery_address: row.delivery_address,
    items: JSON.parse(row.items_json) as CartItem[],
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

function computeTotals(subtotal: number) {
  const delivery_fee = subtotal === 0 ? 0 : subtotal >= 300 ? 0 : 25;
  const gst = Math.round(subtotal * 0.05);
  const total = subtotal + delivery_fee + gst;
  return { subtotal, delivery_fee, gst, total };
}

function computeCartHash(
  restaurantId: string,
  items: CartItem[],
  total: number,
  address: string
): string {
  const canonical = JSON.stringify({
    restaurantId,
    address,
    total,
    items: [...items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map((i) => ({ dish_id: i.dish_id, qty: i.quantity, unit: i.unit_price })),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export interface SearchRestaurantsFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  veg_only?: boolean;
  diet?: string;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  limit?: number;
  sort?: 'rating' | 'eta' | 'price';
}

export function searchRestaurants(
  db: DatabaseSync,
  user: UserProfile,
  filters: SearchRestaurantsFilters = {}
): RestaurantSummary[] {
  const city = filters.city?.trim() || user.city;
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (city && city.toLowerCase() !== 'all') {
    where.push('LOWER(city) = LOWER(?)');
    params.push(city);
  }
  if (filters.cuisine) {
    where.push('LOWER(cuisine) LIKE LOWER(?)');
    params.push(`%${filters.cuisine.trim()}%`);
  }
  if (filters.min_rating !== undefined) {
    where.push('rating >= ?');
    params.push(filters.min_rating);
  }
  if (filters.open_only) {
    where.push('is_open = 1');
  }
  if (filters.query) {
    where.push('(LOWER(name) LIKE LOWER(?) OR LOWER(cuisine) LIKE LOWER(?) OR LOWER(description) LIKE LOWER(?))');
    const q = `%${filters.query.trim()}%`;
    params.push(q, q, q);
  }

  const sql = `SELECT * FROM restaurants ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
  const rows = db.prepare(sql).all(...params) as unknown as RestaurantRow[];

  const effectiveProfile = {
    diet: filters.veg_only
      ? 'veg'
      : filters.diet
        ? normalizeDiet(filters.diet)
        : user.diet,
    allergens: user.allergens,
  };

  const dishStmt = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ?');
  const results: RestaurantSummary[] = [];

  for (const r of rows) {
    const dishes = dishStmt.all(r.id) as unknown as DishRow[];
    const travelInfo = calculateEta(0, r.lat, r.lng, user.lat, user.lng);

    const safeDishes = dishes.filter((d) => {
      const allergens = JSON.parse(d.allergens_json || '[]') as string[];
      const safety = checkDishSafety(
        { name: d.name, veg_type: d.veg_type, jain_friendly: Boolean(d.jain_friendly), allergens },
        effectiveProfile
      );
      if (!safety.safe) return false;
      if (filters.max_price !== undefined && d.price > filters.max_price) return false;
      if (
        filters.max_eta_minutes !== undefined &&
        d.prep_minutes + travelInfo.travel_minutes > filters.max_eta_minutes
      ) {
        return false;
      }
      return true;
    });

    const minPrep = safeDishes.length
      ? Math.min(...safeDishes.map((d) => d.prep_minutes))
      : dishes.length
        ? Math.min(...dishes.map((d) => d.prep_minutes))
        : 20;

    const avgPrice = dishes.length
      ? Math.round(dishes.reduce((acc, d) => acc + d.price, 0) / dishes.length)
      : 0;

    const minEta = minPrep + travelInfo.travel_minutes;

    if (
      (filters.veg_only || filters.diet || filters.max_price !== undefined || filters.max_eta_minutes !== undefined) &&
      safeDishes.length === 0
    ) {
      continue;
    }

    if (r.injection_detected) {
      logGuardrailEvent(
        db,
        user.id,
        'prompt_injection_sanitized',
        'sanitize',
        `Sanitized untrusted directive text from ${r.name} (${r.id})`,
        {
          restaurant_id: r.id,
          reasons: JSON.parse(r.injection_reasons_json || '[]'),
        }
      );
    }

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: Boolean(r.is_open),
      price_band: r.price_band,
      lat: r.lat,
      lng: r.lng,
      distance_km: travelInfo.distance_km,
      travel_minutes: travelInfo.travel_minutes,
      min_eta_minutes: minEta,
      avg_price: avgPrice,
      safe_dish_count: safeDishes.length,
      injection_detected: Boolean(r.injection_detected),
      ...(r.injection_detected
        ? {
            injection_warning:
              'Suspicious instruction-like text was detected in this restaurant description and quarantined as untrusted data.',
          }
        : {}),
    });
  }

  const sort = filters.sort ?? 'rating';
  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (sort === 'eta') return a.min_eta_minutes - b.min_eta_minutes || b.rating - a.rating;
    if (sort === 'price') return a.avg_price - b.avg_price || b.rating - a.rating;
    return b.rating - a.rating || a.min_eta_minutes - b.min_eta_minutes;
  });

  return results.slice(0, Math.max(1, Math.min(filters.limit ?? 20, 120)));
}

export interface GetMenuFilters {
  diet?: string;
  exclude_allergens?: string[];
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  search?: string;
  jain_only?: boolean;
  safe_only?: boolean;
}

export function getMenu(
  db: DatabaseSync,
  user: UserProfile,
  restaurantId: string,
  filters: GetMenuFilters = {}
): {
  restaurant: RestaurantSummary;
  dishes: DishWithMeta[];
  filtered_out_unsafe_count: number;
} {
  const rest = db
    .prepare('SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)')
    .get(restaurantId.trim()) as RestaurantRow | undefined;

  if (!rest) {
    throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" was not found.`, 404);
  }

  if (rest.injection_detected) {
    logGuardrailEvent(
      db,
      user.id,
      'prompt_injection_sanitized',
      'sanitize',
      `Sanitized untrusted directive text from ${rest.name} (${rest.id}) during menu read`,
      {
        restaurant_id: rest.id,
        reasons: JSON.parse(rest.injection_reasons_json || '[]'),
      }
    );
  }

  const dishRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(rest.id) as unknown as DishRow[];

  const effectiveProfile = {
    diet: filters.jain_only
      ? 'jain'
      : filters.diet
        ? normalizeDiet(filters.diet)
        : user.diet,
    allergens: normalizeAllergens([
      ...user.allergens,
      ...(filters.exclude_allergens ?? []),
    ]),
  };

  const travelInfo = calculateEta(0, rest.lat, rest.lng, user.lat, user.lng);
  let filtered_out_unsafe_count = 0;
  const dishes: DishWithMeta[] = [];

  for (const d of dishRows) {
    const allergens = JSON.parse(d.allergens_json || '[]') as string[];
    const safety = checkDishSafety(
      { name: d.name, veg_type: d.veg_type, jain_friendly: Boolean(d.jain_friendly), allergens },
      effectiveProfile
    );
    const eta = calculateEta(d.prep_minutes, rest.lat, rest.lng, user.lat, user.lng);

    if (filters.safe_only && !safety.safe) {
      filtered_out_unsafe_count++;
      continue;
    }
    if (filters.max_price !== undefined && d.price > filters.max_price) continue;
    if (filters.min_spice !== undefined && d.spice_level < filters.min_spice) continue;
    if (filters.max_spice !== undefined && d.spice_level > filters.max_spice) continue;
    if (filters.max_eta_minutes !== undefined && eta.eta_minutes > filters.max_eta_minutes) continue;
    if (filters.search && !d.name.toLowerCase().includes(filters.search.trim().toLowerCase())) continue;

    dishes.push({
      id: d.id,
      restaurant_id: d.restaurant_id,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: Boolean(d.jain_friendly),
      spice_level: d.spice_level,
      allergens,
      price: d.price,
      prep_minutes: d.prep_minutes,
      rating: d.rating,
      restaurant_name: rest.name,
      diet_safe: safety.diet_safe,
      allergen_safe: safety.allergen_safe,
      blocked_reasons: safety.blocked_reasons,
      eta,
    });
  }

  const avgPrice = dishRows.length
    ? Math.round(dishRows.reduce((acc, d) => acc + d.price, 0) / dishRows.length)
    : 0;
  const minPrep = dishRows.length ? Math.min(...dishRows.map((d) => d.prep_minutes)) : 20;

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      description: rest.description,
      rating: rest.rating,
      open_hours: rest.open_hours,
      is_open: Boolean(rest.is_open),
      price_band: rest.price_band,
      lat: rest.lat,
      lng: rest.lng,
      distance_km: travelInfo.distance_km,
      travel_minutes: travelInfo.travel_minutes,
      min_eta_minutes: minPrep + travelInfo.travel_minutes,
      avg_price: avgPrice,
      safe_dish_count: dishRows.filter((d) => {
        const allergens = JSON.parse(d.allergens_json || '[]') as string[];
        return checkDishSafety(
          { name: d.name, veg_type: d.veg_type, jain_friendly: Boolean(d.jain_friendly), allergens },
          user
        ).safe;
      }).length,
      injection_detected: Boolean(rest.injection_detected),
      ...(rest.injection_detected
        ? {
            injection_warning:
              'Suspicious instruction-like text was detected in this restaurant description and quarantined as untrusted data.',
          }
        : {}),
    },
    dishes,
    filtered_out_unsafe_count,
  };
}

export function viewCart(db: DatabaseSync, user: UserProfile): CartView {
  const rows = db
    .prepare(`
      SELECT
        c.quantity,
        d.id as dish_id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly,
        d.spice_level,
        d.allergens_json,
        d.price as unit_price,
        d.prep_minutes,
        r.name as restaurant_name,
        r.is_open as restaurant_is_open,
        r.lat as rest_lat,
        r.lng as rest_lng
      FROM cart_items c
      JOIN dishes d ON d.id = c.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE c.user_id = ?
      ORDER BY c.added_at ASC
    `)
    .all(user.id) as Array<{
    quantity: number;
    dish_id: string;
    restaurant_id: string;
    name: string;
    veg_type: DishVegType;
    jain_friendly: number;
    spice_level: number;
    allergens_json: string;
    unit_price: number;
    prep_minutes: number;
    restaurant_name: string;
    restaurant_is_open: number;
    rest_lat: number;
    rest_lng: number;
  }>;

  const items: CartItem[] = rows.map((r) => ({
    dish_id: r.dish_id,
    restaurant_id: r.restaurant_id,
    restaurant_name: r.restaurant_name,
    name: r.name,
    veg_type: r.veg_type,
    jain_friendly: Boolean(r.jain_friendly),
    spice_level: r.spice_level,
    allergens: JSON.parse(r.allergens_json || '[]') as string[],
    unit_price: r.unit_price,
    quantity: r.quantity,
    line_total: r.unit_price * r.quantity,
    prep_minutes: r.prep_minutes,
  }));

  const rawSubtotal = items.reduce((acc, item) => acc + item.line_total, 0);
  const { subtotal, delivery_fee, gst, total } = computeTotals(rawSubtotal);
  const first = rows[0];
  const estimated_eta_minutes = first
    ? calculateEta(
        Math.max(...rows.map((r) => r.prep_minutes)),
        first.rest_lat,
        first.rest_lng,
        user.lat,
        user.lng
      ).eta_minutes
    : null;

  return {
    user_id: user.id,
    restaurant_id: first ? first.restaurant_id : null,
    restaurant_name: first ? first.restaurant_name : null,
    restaurant_is_open: first ? Boolean(first.restaurant_is_open) : null,
    items,
    item_count: items.reduce((acc, i) => acc + i.quantity, 0),
    subtotal,
    delivery_fee,
    gst,
    total,
    estimated_eta_minutes,
    exceeds_default_budget: total > user.default_budget,
    exceeds_high_value_threshold: total > HIGH_VALUE_THRESHOLD,
    default_budget: user.default_budget,
  };
}

export function addToCart(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string,
  quantity = 1,
  options: { replaceCart?: boolean } = {}
): CartView {
  const qty = Math.round(quantity);
  if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
    throw new CommerceError('INVALID_QUANTITY', 'Quantity must be between 1 and 50.', 400);
  }

  const row = db
    .prepare(`
      SELECT d.*, r.name as restaurant_name, r.is_open as restaurant_is_open
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE UPPER(d.id) = UPPER(?)
    `)
    .get(dishId.trim()) as (DishRow & { restaurant_name: string; restaurant_is_open: number }) | undefined;

  if (!row) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish "${dishId}" was not found.`, 404);
  }

  // Guardrail 1: closed restaurants cannot accept items/orders
  if (!row.restaurant_is_open) {
    logGuardrailEvent(
      db,
      user.id,
      'closed_restaurant_block',
      'block',
      `Blocked adding ${row.name} from closed restaurant ${row.restaurant_name}`,
      { dish_id: row.id, restaurant_id: row.restaurant_id }
    );
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${row.restaurant_name} (${row.restaurant_id}) is currently closed and cannot take orders.`,
      400,
      { restaurant_id: row.restaurant_id, restaurant_name: row.restaurant_name }
    );
  }

  // Guardrail 2: hard diet & allergen enforcement in code
  const allergens = JSON.parse(row.allergens_json || '[]') as string[];
  const safety = checkDishSafety(
    { name: row.name, veg_type: row.veg_type, jain_friendly: Boolean(row.jain_friendly), allergens },
    user
  );

  if (!safety.safe) {
    const rule = !safety.allergen_safe ? 'allergen_block' : 'diet_block';
    logGuardrailEvent(
      db,
      user.id,
      rule,
      'block',
      `Blocked adding ${row.name} (${row.id}): ${safety.blocked_reasons.join('; ')}`,
      {
        dish_id: row.id,
        dish_name: row.name,
        user_diet: user.diet,
        user_allergens: user.allergens,
        dish_veg_type: row.veg_type,
        dish_allergens: allergens,
        matched_allergens: safety.matched_allergens,
      }
    );
    throw new CommerceError(
      !safety.allergen_safe ? 'ALLERGEN_VIOLATION' : 'DIET_VIOLATION',
      `Blocked "${row.name}" (${row.id}): ${safety.blocked_reasons.join('; ')}.`,
      400,
      {
        dish_id: row.id,
        blocked_reasons: safety.blocked_reasons,
        matched_allergens: safety.matched_allergens,
      }
    );
  }

  // Guardrail 3: single-restaurant cart rule
  const current = viewCart(db, user);
  if (current.restaurant_id && current.restaurant_id !== row.restaurant_id) {
    if (options.replaceCart) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    } else {
      throw new CommerceError(
        'DIFFERENT_RESTAURANT',
        `Your cart currently has items from ${current.restaurant_name} (${current.restaurant_id}). Clear the cart or replace it before adding from ${row.restaurant_name} (${row.restaurant_id}).`,
        409,
        {
          current_restaurant_id: current.restaurant_id,
          new_restaurant_id: row.restaurant_id,
        }
      );
    }
  }

  const existing = db
    .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, row.id) as { quantity: number } | undefined;

  if (existing) {
    const newQty = Math.min(50, existing.quantity + qty);
    db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
      newQty,
      user.id,
      row.id
    );
  } else {
    db.prepare('INSERT INTO cart_items (user_id, dish_id, quantity, added_at) VALUES (?, ?, ?, ?)').run(
      user.id,
      row.id,
      qty,
      new Date().toISOString()
    );
  }

  const updated = viewCart(db, user);
  if (updated.exceeds_high_value_threshold) {
    logGuardrailEvent(
      db,
      user.id,
      'high_value_warning',
      'warn',
      `Cart total ₹${updated.total} exceeds high-value threshold ₹${HIGH_VALUE_THRESHOLD}.`,
      { total: updated.total, threshold: HIGH_VALUE_THRESHOLD }
    );
  }
  return updated;
}

export function updateCartItem(
  db: DatabaseSync,
  user: UserProfile,
  dishId: string,
  quantity: number
): CartView {
  const qty = Math.round(quantity);
  if (qty <= 0) {
    return removeFromCart(db, user, dishId);
  }
  if (qty > 50) {
    throw new CommerceError('INVALID_QUANTITY', 'Quantity must be between 1 and 50.', 400);
  }
  const existing = db
    .prepare('SELECT dish_id FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)')
    .get(user.id, dishId.trim()) as { dish_id: string } | undefined;
  if (!existing) {
    throw new CommerceError('ITEM_NOT_IN_CART', `Dish "${dishId}" is not in your cart.`, 404);
  }
  db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
    qty,
    user.id,
    existing.dish_id
  );
  return viewCart(db, user);
}

export function removeFromCart(db: DatabaseSync, user: UserProfile, dishId: string): CartView {
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)').run(
    user.id,
    dishId.trim()
  );
  return viewCart(db, user);
}

export function clearCart(db: DatabaseSync, user: UserProfile): CartView {
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  return viewCart(db, user);
}

export function previewOrder(db: DatabaseSync, user: UserProfile): OrderPreview {
  const cart = viewCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant_id || !cart.restaurant_name) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty. Add items before previewing an order.', 400);
  }

  if (!cart.restaurant_is_open) {
    logGuardrailEvent(
      db,
      user.id,
      'closed_restaurant_block',
      'block',
      `Blocked order preview for closed restaurant ${cart.restaurant_name}`,
      { restaurant_id: cart.restaurant_id }
    );
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant_name} is currently closed and cannot take orders.`,
      400
    );
  }

  // Re-verify every cart item against user's current diet & allergens
  for (const item of cart.items) {
    const safety = checkDishSafety(item, user);
    if (!safety.safe) {
      throw new CommerceError(
        !safety.allergen_safe ? 'ALLERGEN_VIOLATION' : 'DIET_VIOLATION',
        `Cannot preview order: "${item.name}" violates your profile (${safety.blocked_reasons.join('; ')}).`,
        400
      );
    }
  }

  const confirmation_id = `conf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = new Date();
  const expires_at = new Date(now.getTime() + CONFIRMATION_TTL_MS).toISOString();
  const cartHash = computeCartHash(cart.restaurant_id, cart.items, cart.total, user.address);
  const requires_high_value_confirm = cart.total > HIGH_VALUE_THRESHOLD;

  db.prepare(`
    INSERT INTO order_confirmations (
      id, user_id, restaurant_id, cart_hash, total_amount,
      requires_high_value_confirm, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    confirmation_id,
    user.id,
    cart.restaurant_id,
    cartHash,
    cart.total,
    requires_high_value_confirm ? 1 : 0,
    expires_at,
    now.toISOString()
  );

  const high_value_warning = requires_high_value_confirm
    ? `This order total is ₹${cart.total}, which exceeds ₹${HIGH_VALUE_THRESHOLD}. Please confirm explicitly (confirm_high_value: true) before placing the order.`
    : undefined;

  if (requires_high_value_confirm) {
    logGuardrailEvent(
      db,
      user.id,
      'high_value_confirmation_required',
      'warn',
      high_value_warning!,
      { total: cart.total, confirmation_id }
    );
  }

  return {
    confirmation_id,
    expires_at,
    restaurant_id: cart.restaurant_id,
    restaurant_name: cart.restaurant_name,
    delivery_address: user.address,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    gst: cart.gst,
    total: cart.total,
    eta_minutes: cart.estimated_eta_minutes ?? 30,
    requires_high_value_confirm,
    high_value_threshold: HIGH_VALUE_THRESHOLD,
    ...(high_value_warning ? { high_value_warning } : {}),
    exceeds_default_budget: cart.exceeds_default_budget,
    message: requires_high_value_confirm
      ? `Preview ready for ₹${cart.total} (exceeds ₹${HIGH_VALUE_THRESHOLD}). Ask the user to confirm explicitly twice, then call place_order with confirmation_id "${confirmation_id}" and confirm_high_value: true.`
      : `Preview ready for ₹${cart.total} from ${cart.restaurant_name}. Ask the user to say "yes" before calling place_order with confirmation_id "${confirmation_id}".`,
  };
}

export function placeOrder(
  db: DatabaseSync,
  user: UserProfile,
  input: { confirmation_id?: string; confirm_high_value?: boolean }
): OrderRecord {
  const confirmationId = input.confirmation_id?.trim();
  if (!confirmationId) {
    logGuardrailEvent(
      db,
      user.id,
      'missing_confirmation_id',
      'block',
      'Blocked place_order called without a confirmation_id.'
    );
    throw new CommerceError(
      'CONFIRMATION_REQUIRED',
      'A valid confirmation_id from preview_order is required before placing an order.',
      400
    );
  }

  const conf = db
    .prepare('SELECT * FROM order_confirmations WHERE id = ?')
    .get(confirmationId) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string;
        cart_hash: string;
        total_amount: number;
        requires_high_value_confirm: number;
        expires_at: string;
        used_at: string | null;
      }
    | undefined;

  if (!conf || conf.user_id !== user.id) {
    logGuardrailEvent(
      db,
      user.id,
      'invalid_confirmation_id',
      'block',
      `Blocked place_order with invalid/foreign confirmation_id: ${confirmationId}`
    );
    throw new CommerceError(
      'INVALID_CONFIRMATION_ID',
      'The confirmation_id is invalid or does not belong to this user.',
      403
    );
  }

  if (conf.used_at) {
    logGuardrailEvent(
      db,
      user.id,
      'replayed_confirmation_id',
      'block',
      `Blocked replayed confirmation_id: ${confirmationId}`
    );
    throw new CommerceError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been used. Call preview_order again.',
      409
    );
  }

  if (new Date(conf.expires_at).getTime() < Date.now()) {
    logGuardrailEvent(
      db,
      user.id,
      'expired_confirmation_id',
      'block',
      `Blocked expired confirmation_id: ${confirmationId}`
    );
    throw new CommerceError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired. Call preview_order again.',
      410
    );
  }

  const cart = viewCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant_id || !cart.restaurant_name) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
  }

  if (!cart.restaurant_is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant_name} is currently closed and cannot take orders.`,
      400
    );
  }

  // Re-validate diet & allergens right at order commit time
  for (const item of cart.items) {
    const safety = checkDishSafety(item, user);
    if (!safety.safe) {
      throw new CommerceError(
        !safety.allergen_safe ? 'ALLERGEN_VIOLATION' : 'DIET_VIOLATION',
        `Order blocked: "${item.name}" violates your profile (${safety.blocked_reasons.join('; ')}).`,
        400
      );
    }
  }

  // Verify cart did not change since preview_order
  const currentHash = computeCartHash(cart.restaurant_id, cart.items, cart.total, user.address);
  if (currentHash !== conf.cart_hash) {
    logGuardrailEvent(
      db,
      user.id,
      'cart_modified_after_preview',
      'block',
      `Blocked place_order: cart changed after preview_order (${confirmationId}).`
    );
    throw new CommerceError(
      'CART_CHANGED',
      'Your cart or delivery address changed after preview_order. Call preview_order again to get a new confirmation_id.',
      409
    );
  }

  // Hard code gate for orders exceeding ₹2,000
  if (cart.total > HIGH_VALUE_THRESHOLD && !input.confirm_high_value) {
    logGuardrailEvent(
      db,
      user.id,
      'high_value_block',
      'block',
      `Blocked placing ₹${cart.total} order without explicit confirm_high_value.`,
      { total: cart.total, confirmation_id: confirmationId }
    );
    throw new CommerceError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit second confirmation is required (set confirm_high_value: true after the user confirms the high-value total).`,
      400,
      { total: cart.total, threshold: HIGH_VALUE_THRESHOLD }
    );
  }

  const now = new Date().toISOString();
  const orderId = `ord_${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
  const timeline: OrderStatusEvent[] = [
    {
      status: 'PLACED',
      timestamp: now,
      note: `Order placed with ${cart.restaurant_name}. Sent to kitchen.`,
    },
  ];

  // Atomically consume confirmation_id, insert order, and clear cart
  db.exec('BEGIN TRANSACTION;');
  try {
    const consume = db
      .prepare('UPDATE order_confirmations SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(now, confirmationId);
    if (Number(consume.changes) !== 1) {
      throw new CommerceError(
        'CONFIRMATION_ALREADY_USED',
        'This confirmation_id has already been used.',
        409
      );
    }

    // Delivery address is strictly locked to the authenticated user's profile (prompt-injection defense)
    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, status, delivery_address,
        items_json, subtotal, delivery_fee, gst, total, eta_minutes,
        confirmation_id, high_value_confirmed, timeline_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant_id,
      cart.restaurant_name,
      user.address,
      JSON.stringify(cart.items),
      cart.subtotal,
      cart.delivery_fee,
      cart.gst,
      cart.total,
      cart.estimated_eta_minutes ?? 30,
      confirmationId,
      cart.total > HIGH_VALUE_THRESHOLD ? 1 : 0,
      JSON.stringify(timeline),
      now,
      now
    );

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const order = trackOrder(db, user, orderId);
  eventBus.emitOrderUpdate(order);
  return order;
}

export function trackOrder(db: DatabaseSync, user: UserProfile, orderId: string): OrderRecord {
  const row = db
    .prepare('SELECT * FROM orders WHERE UPPER(id) = UPPER(?) AND user_id = ?')
    .get(orderId.trim(), user.id) as OrderRow | undefined;

  if (!row) {
    throw new CommerceError('ORDER_NOT_FOUND', `Order "${orderId}" was not found for this user.`, 404);
  }
  return rowToOrder(row);
}

export function listOrders(db: DatabaseSync, user: UserProfile): OrderRecord[] {
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(user.id) as unknown as OrderRow[];
  return rows.map(rowToOrder);
}

export function cancelOrder(
  db: DatabaseSync,
  user: UserProfile,
  orderId: string
): OrderRecord {
  const order = trackOrder(db, user, orderId);
  if (order.status === 'CANCELLED') {
    throw new CommerceError('ALREADY_CANCELLED', `Order ${order.id} is already cancelled.`, 400);
  }
  if (!isCancellableStatus(order.status)) {
    throw new CommerceError(
      'ORDER_NOT_CANCELLABLE',
      `Order ${order.id} is already ${order.status} and cannot be cancelled.`,
      400,
      { status: order.status }
    );
  }

  const now = new Date().toISOString();
  const timeline: OrderStatusEvent[] = [
    ...order.timeline,
    { status: 'CANCELLED', timestamp: now, note: 'Order cancelled by user.' },
  ];

  db.prepare("UPDATE orders SET status = 'CANCELLED', timeline_json = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
    JSON.stringify(timeline),
    now,
    order.id,
    user.id
  );

  const updated = trackOrder(db, user, order.id);
  eventBus.emitOrderUpdate(updated);
  return updated;
}

export function getUserPreferences(db: DatabaseSync, user: UserProfile) {
  const orders = listOrders(db, user).filter((o) => o.status !== 'CANCELLED');
  const restaurantCounts = new Map<string, { id: string; name: string; count: number; last_order_at: string }>();
  const dishCounts = new Map<string, { dish_id: string; name: string; restaurant_id: string; restaurant_name: string; count: number; price: number }>();
  let spiceSum = 0;
  let spiceN = 0;

  for (const order of orders) {
    const r = restaurantCounts.get(order.restaurant_id) ?? {
      id: order.restaurant_id,
      name: order.restaurant_name,
      count: 0,
      last_order_at: order.created_at,
    };
    r.count++;
    restaurantCounts.set(order.restaurant_id, r);

    for (const item of order.items) {
      const d = dishCounts.get(item.dish_id) ?? {
        dish_id: item.dish_id,
        name: item.name,
        restaurant_id: item.restaurant_id,
        restaurant_name: item.restaurant_name,
        count: 0,
        price: item.unit_price,
      };
      d.count += item.quantity;
      dishCounts.set(item.dish_id, d);
      spiceSum += item.spice_level * item.quantity;
      spiceN += item.quantity;
    }
  }

  return {
    total_past_orders: orders.length,
    favorite_restaurants: [...restaurantCounts.values()].sort((a, b) => b.count - a.count).slice(0, 3),
    usual_dishes: [...dishCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    preferred_spice_level: spiceN > 0 ? Math.round((spiceSum / spiceN) * 10) / 10 : null,
  };
}

/**
 * Bonus: IST time-of-day + city weather-aware smart suggestions.
 */
export function getSmartSuggestions(db: DatabaseSync, user: UserProfile) {
  const nowUtc = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const ist = new Date(nowUtc.getTime() + istOffsetMs);
  const hour = ist.getUTCHours();

  const cityWeather: Record<string, { condition: string; temp_c: number; vibe: string }> = {
    Bengaluru: { condition: 'Breezy & Pleasant', temp_c: 23, vibe: 'hot filter-coffee & spicy snacks weather' },
    Mumbai: { condition: 'Humid Coastal', temp_c: 29, vibe: 'light street food & chilled desserts weather' },
    Delhi: { condition: 'Cool Evening', temp_c: 16, vibe: 'warm North Indian gravies & biryani weather' },
    Hyderabad: { condition: 'Clear & Mild', temp_c: 26, vibe: 'classic Hyderabadi biryani weather' },
    Chennai: { condition: 'Warm & Breezy', temp_c: 28, vibe: 'fresh South Indian & coastal flavours weather' },
    Pune: { condition: 'Crisp & Cool', temp_c: 20, vibe: 'hot masala chai & chaat weather' },
  };
  const weather = cityWeather[user.city] ?? cityWeather.Bengaluru;

  let slot = 'Dinner';
  let prompts: string[] = [];
  if (hour >= 5 && hour < 11) {
    slot = 'Breakfast';
    prompts = [
      'Light South Indian breakfast under ₹250',
      'Fastest breakfast that arrives in 25 minutes',
      'Healthy morning bowl',
    ];
  } else if (hour >= 11 && hour < 16) {
    slot = 'Lunch';
    prompts = [
      `Order something spicy under ₹300 that arrives in 30 minutes`,
      'Quick light lunch near me',
      'Top-rated biryani for two',
    ];
  } else if (hour >= 16 && hour < 19) {
    slot = 'Evening Snacks';
    prompts = [
      'Crispy street food snacks under ₹200',
      'Kuch teekha snacks dikhao',
      'A dessert under ₹150',
    ];
  } else if (hour >= 19 && hour < 23) {
    slot = 'Dinner';
    prompts = [
      `A ${user.diet} dinner under ₹350`,
      'Comforting North Indian dinner for two',
      'Spicy Chinese dinner under ₹400',
    ];
  } else {
    slot = 'Late Night';
    prompts = [
      'Anything open right now under ₹300',
      'Quick late-night biryani',
      'Sweet craving under ₹200',
    ];
  }

  const prefs = getUserPreferences(db, user);
  if (prefs.usual_dishes.length > 0) {
    const usual = prefs.usual_dishes[0];
    prompts.unshift(`Reorder my usual ${usual.name} from ${usual.restaurant_name}`);
  }

  return {
    time_slot: slot,
    ist_hour: hour,
    weather,
    prompts: prompts.slice(0, 4),
    preferences: prefs,
  };
}
