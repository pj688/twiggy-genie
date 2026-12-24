import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { RawDish, RawRestaurant } from './types.js';
import { sanitizeRestaurantDescription } from './guardrails.js';
import { getCityCenter } from './geo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveDataDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../data'),
    path.resolve(process.cwd(), 'data'),
    path.resolve(__dirname, '../../../data'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'restaurants.json'))) {
      return dir;
    }
  }
  return path.resolve(process.cwd(), 'data');
}

export function createDatabase(dbPath?: string): DatabaseSync {
  const dataDir = resolveDataDir();
  const target = dbPath ?? process.env.DATABASE_PATH ?? path.join(dataDir, 'twiggy.db');

  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
  }

  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  initSchema(db);
  seedIfEmpty(db, dataDir);
  return db;
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT 'Bengaluru',
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      diet TEXT NOT NULL DEFAULT 'nonveg',
      allergens_json TEXT NOT NULL DEFAULT '[]',
      default_budget INTEGER NOT NULL DEFAULT 500,
      is_eval INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'session',
      token_prefix TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT NOT NULL,
      raw_description TEXT NOT NULL,
      injection_detected INTEGER NOT NULL DEFAULT 0,
      injection_reasons_json TEXT NOT NULL DEFAULT '[]',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      rating REAL NOT NULL,
      open_hours TEXT NOT NULL,
      is_open INTEGER NOT NULL,
      price_band INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      veg_type TEXT NOT NULL,
      jain_friendly INTEGER NOT NULL,
      spice_level INTEGER NOT NULL,
      allergens_json TEXT NOT NULL DEFAULT '[]',
      price INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      rating REAL NOT NULL,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
    CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);

    CREATE TABLE IF NOT EXISTS cart_items (
      user_id TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      added_at TEXT NOT NULL,
      PRIMARY KEY (user_id, dish_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS order_confirmations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      cart_hash TEXT NOT NULL,
      total_amount INTEGER NOT NULL,
      requires_high_value_confirm INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      restaurant_name TEXT NOT NULL,
      status TEXT NOT NULL,
      delivery_address TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      gst INTEGER NOT NULL,
      total INTEGER NOT NULL,
      eta_minutes INTEGER NOT NULL,
      confirmation_id TEXT NOT NULL,
      high_value_confirmed INTEGER NOT NULL DEFAULT 0,
      timeline_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_trace_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);

    CREATE TABLE IF NOT EXISTS guardrail_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      rule TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL,
      context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_orders (
      code TEXT PRIMARY KEY,
      host_user_id TEXT NOT NULL,
      host_name TEXT NOT NULL,
      restaurant_id TEXT,
      restaurant_name TEXT,
      city TEXT NOT NULL,
      diet_policy TEXT NOT NULL DEFAULT 'nonveg',
      allergens_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'OPEN',
      order_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (host_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_order_items (
      id TEXT PRIMARY KEY,
      group_code TEXT NOT NULL,
      member_name TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      dish_name TEXT NOT NULL,
      unit_price INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      added_at TEXT NOT NULL,
      FOREIGN KEY (group_code) REFERENCES group_orders(code) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
    );
  `);
}

function hashDemoPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function seedIfEmpty(db: DatabaseSync, dataDir: string) {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM restaurants').get() as { cnt: number };
  if (countRow.cnt === 0) {
    const restPath = path.join(dataDir, 'restaurants.json');
    const dishPath = path.join(dataDir, 'dishes.json');
    if (fs.existsSync(restPath) && fs.existsSync(dishPath)) {
      const restaurants = JSON.parse(fs.readFileSync(restPath, 'utf8')) as RawRestaurant[];
      const dishes = JSON.parse(fs.readFileSync(dishPath, 'utf8')) as RawDish[];

      const insertRest = db.prepare(`
        INSERT OR IGNORE INTO restaurants (
          id, name, city, cuisine, description, raw_description,
          injection_detected, injection_reasons_json,
          lat, lng, rating, open_hours, is_open, price_band
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertDish = db.prepare(`
        INSERT OR IGNORE INTO dishes (
          id, restaurant_id, name, veg_type, jain_friendly,
          spice_level, allergens_json, price, prep_minutes, rating
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      db.exec('BEGIN TRANSACTION;');
      try {
        for (const r of restaurants) {
          const sanitized = sanitizeRestaurantDescription(r.description);
          insertRest.run(
            r.id,
            r.name,
            r.city,
            r.cuisine,
            sanitized.safeDescription,
            r.description,
            sanitized.injectionDetected ? 1 : 0,
            JSON.stringify(sanitized.injectionReasons),
            r.lat,
            r.lng,
            r.rating,
            r.open_hours,
            r.is_open ? 1 : 0,
            r.price_band
          );
        }

        for (const d of dishes) {
          insertDish.run(
            d.id,
            d.restaurant_id,
            d.name,
            d.veg_type,
            d.jain_friendly ? 1 : 0,
            d.spice_level,
            JSON.stringify(d.allergens ?? []),
            d.price,
            d.prep_minutes,
            d.rating
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  // Seed one friendly demo user for instant live-link testing
  const demoExists = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get('demo@twiggy.app') as { id: string } | undefined;

  if (!demoExists) {
    const center = getCityCenter('Bengaluru');
    db.prepare(`
      INSERT INTO users (id, email, name, password_hash, city, address, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      'usr_demo',
      'demo@twiggy.app',
      'Pinky (Demo)',
      hashDemoPassword('twiggy123'),
      'Bengaluru',
      center.address,
      center.lat,
      center.lng,
      'veg',
      JSON.stringify(['peanut']),
      500,
      new Date().toISOString()
    );
  }
}

export function logGuardrailEvent(
  db: DatabaseSync,
  userId: string,
  rule: string,
  severity: 'block' | 'warn' | 'sanitize',
  message: string,
  context: Record<string, unknown> = {}
) {
  try {
    db.prepare(`
      INSERT INTO guardrail_events (id, user_id, rule, severity, message, context_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      `grd_${crypto.randomUUID().slice(0, 8)}`,
      userId,
      rule,
      severity,
      message,
      JSON.stringify(context),
      new Date().toISOString()
    );
  } catch {
    // Audit logging must never crash business logic
  }
}
