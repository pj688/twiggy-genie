import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Request, Response, NextFunction } from 'express';
import type { DietType, UserProfile } from './types.js';
import { getCityCenter, normalizeCity } from './geo.js';
import { normalizeAllergens, normalizeDiet } from './guardrails.js';

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: string;
  allergens_json: string;
  default_budget: number;
  is_eval: number;
  created_at: string;
}

export function rowToUserProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: normalizeDiet(row.diet),
    allergens: JSON.parse(row.allergens_json || '[]') as string[],
    default_budget: row.default_budget,
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function mintToken(db: DatabaseSync, userId: string, label = 'session'): string {
  const raw = `twg_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(raw);
  db.prepare(`
    INSERT INTO api_tokens (token_hash, user_id, label, token_prefix, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, userId, label, raw.slice(0, 12), new Date().toISOString());
  return raw;
}

export function revokeToken(db: DatabaseSync, rawToken: string): void {
  db.prepare('UPDATE api_tokens SET revoked_at = ? WHERE token_hash = ?').run(
    new Date().toISOString(),
    hashToken(rawToken)
  );
}

export function authenticateToken(db: DatabaseSync, rawToken: string): UserProfile | null {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(`
      SELECT u.* FROM api_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.revoked_at IS NULL
    `)
    .get(tokenHash) as UserRow | undefined;

  if (!row) return null;
  db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?').run(
    new Date().toISOString(),
    tokenHash
  );
  return rowToUserProfile(row);
}

export function getUserById(db: DatabaseSync, userId: string): UserProfile | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  return row ? rowToUserProfile(row) : null;
}

export interface CreateUserInput {
  email: string;
  name: string;
  password: string;
  city?: string;
  address?: string;
  diet?: DietType | string;
  allergens?: string[];
  default_budget?: number;
  is_eval?: boolean;
}

export function createUser(db: DatabaseSync, input: CreateUserInput): UserProfile {
  const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
  const city = normalizeCity(input.city ?? 'Bengaluru');
  const center = getCityCenter(city);
  const address = input.address?.trim() || center.address;
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.round(Number(input.default_budget ?? 500)));
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, name, password_hash, city, address, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.email.trim().toLowerCase(),
    input.name.trim() || 'Foodie',
    hashPassword(input.password),
    city,
    address,
    center.lat,
    center.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.is_eval ? 1 : 0,
    now
  );

  return getUserById(db, id)!;
}

export function loginUser(
  db: DatabaseSync,
  email: string,
  password: string
): { user: UserProfile; token: string } | null {
  const row = db
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  if (!row) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  const user = rowToUserProfile(row);
  const token = mintToken(db, user.id, 'web');
  return { user, token };
}

/**
 * Required contract for automated evaluation:
 * POST /api/eval/token -> creates a fresh user with the given profile and returns { token }.
 */
export function createEvalUser(
  db: DatabaseSync,
  profile: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
    address?: string;
    name?: string;
  }
): { user: UserProfile; token: string } {
  const unique = crypto.randomUUID().slice(0, 8);
  const user = createUser(db, {
    email: `eval-${unique}@twiggy.local`,
    name: profile.name ?? `Eval User ${unique}`,
    password: crypto.randomBytes(16).toString('hex'),
    city: profile.city ?? 'Bengaluru',
    address: profile.address,
    diet: profile.diet ?? 'nonveg',
    allergens: profile.allergens ?? [],
    default_budget: profile.budget ?? 500,
    is_eval: true,
  });
  const token = mintToken(db, user.id, 'eval');
  return { user, token };
}

export function updateUserProfile(
  db: DatabaseSync,
  userId: string,
  patch: {
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    default_budget?: number;
  }
): UserProfile | null {
  const current = getUserById(db, userId);
  if (!current) return null;

  const city = patch.city ? normalizeCity(patch.city) : current.city;
  const center = getCityCenter(city);
  const cityChanged = city !== current.city;
  const lat = cityChanged ? center.lat : current.lat;
  const lng = cityChanged ? center.lng : current.lng;
  const address =
    patch.address !== undefined && patch.address.trim()
      ? patch.address.trim()
      : cityChanged
        ? center.address
        : current.address;
  const diet = patch.diet !== undefined ? normalizeDiet(patch.diet) : current.diet;
  const allergens =
    patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : current.allergens;
  const default_budget =
    patch.default_budget !== undefined
      ? Math.max(50, Math.round(Number(patch.default_budget)))
      : current.default_budget;
  const name = patch.name !== undefined && patch.name.trim() ? patch.name.trim() : current.name;

  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget = ?
    WHERE id = ?
  `).run(name, city, address, lat, lng, diet, JSON.stringify(allergens), default_budget, userId);

  return getUserById(db, userId);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function createAuthMiddleware(db: DatabaseSync) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Missing Authorization: Bearer <token> header.',
      });
      return;
    }
    const user = authenticateToken(db, token);
    if (!user) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Invalid or revoked bearer token.',
      });
      return;
    }
    req.user = user;
    req.bearerToken = token;
    next();
  };
}
