import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db.js';
import {
  authenticateToken,
  createAuthMiddleware,
  createEvalUser,
  createUser,
  extractBearerToken,
  loginUser,
  mintToken,
  revokeToken,
  updateUserProfile,
  type AuthenticatedRequest,
} from './auth.js';
import {
  CommerceError,
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  getSmartSuggestions,
  getUserPreferences,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from './commerce.js';
import { createMcpHttpHandler } from './mcp.js';
import { resolveLlmConfig, runGenieTurn, type ChatMessageRecord } from './agent.js';
import { advanceOrderStage, startOrderSimulator } from './simulator.js';
import {
  addGroupOrderItem,
  createGroupOrder,
  getGroupOrder,
  loadGroupIntoHostCart,
} from './groups.js';
import { eventBus } from './events.js';
import type { OrderRecord } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(options: { dbPath?: string; startSimulator?: boolean } = {}) {
  const db = createDatabase(options.dbPath);
  const app = express();
  const requireAuth = createAuthMiddleware(db);

  app.use(
    cors({
      origin: process.env.CORS_ORIGIN || '*',
      exposedHeaders: ['Mcp-Session-Id'],
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const handleError = (res: Response, err: unknown) => {
    if (err instanceof CommerceError) {
      res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }
    console.error('[Twiggy Error]', err);
    res.status(500).json({
      error: 'INTERNAL_ERROR',
      message: err instanceof Error ? err.message : 'Unexpected server error',
    });
  };

  // --- Health & meta ---
  app.get('/api/health', (_req, res) => {
    const restCount = (db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c;
    const dishCount = (db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c;
    const llm = resolveLlmConfig();
    res.json({
      status: 'ok',
      service: 'twiggy-genie',
      restaurants: restCount,
      dishes: dishCount,
      agent: { mode: llm.mode, provider: llm.provider, model: llm.model },
      mcp_endpoint: '/mcp',
    });
  });

  app.get('/api/cities', (_req, res) => {
    const rows = db
      .prepare('SELECT DISTINCT city FROM restaurants ORDER BY city ASC')
      .all() as Array<{ city: string }>;
    res.json({ cities: rows.map((r) => r.city) });
  });

  // --- REQUIRED EVAL CONTRACT ---
  // POST /api/eval/token -> creates a fresh user with the supplied profile and returns { token }
  app.post('/api/eval/token', (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        diet?: string;
        allergens?: string[];
        city?: string;
        budget?: number;
        address?: string;
        name?: string;
      };
      const { user, token } = createEvalUser(db, body);
      res.status(201).json({
        token,
        user_id: user.id,
        profile: {
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          address: user.address,
          budget: user.default_budget,
        },
        mcp_endpoint: '/mcp',
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- M1: Auth & Profile ---
  app.post('/api/auth/signup', (req: Request, res: Response) => {
    try {
      const { email, password, name, city, address, diet, allergens, default_budget } = req.body ?? {};
      if (!email || !password || String(password).length < 6) {
        res.status(400).json({
          error: 'INVALID_INPUT',
          message: 'Valid email and password (min 6 characters) are required.',
        });
        return;
      }
      const existing = db
        .prepare('SELECT id FROM users WHERE email = ?')
        .get(String(email).trim().toLowerCase());
      if (existing) {
        res.status(409).json({
          error: 'EMAIL_EXISTS',
          message: 'An account with this email already exists.',
        });
        return;
      }
      const user = createUser(db, {
        email: String(email),
        password: String(password),
        name: String(name ?? 'Foodie'),
        city,
        address,
        diet,
        allergens,
        default_budget,
      });
      const token = mintToken(db, user.id, 'web');
      res.status(201).json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const { email, password } = req.body ?? {};
    if (!email || !password) {
      res.status(400).json({ error: 'INVALID_INPUT', message: 'Email and password are required.' });
      return;
    }
    const result = loginUser(db, String(email), String(password));
    if (!result) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
      return;
    }
    res.json(result);
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.bearerToken) revokeToken(db, req.bearerToken);
    res.json({ ok: true });
  });

  app.get('/api/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const tokens = db
      .prepare(
        'SELECT token_prefix, label, created_at, last_used_at, revoked_at FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 10'
      )
      .all(req.user!.id);
    res.json({
      user: req.user,
      preferences: getUserPreferences(db, req.user!),
      active_tokens: tokens,
    });
  });

  app.put('/api/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const updated = updateUserProfile(db, req.user!.id, req.body ?? {});
    res.json({ user: updated });
  });

  app.post('/api/profile/mcp-token', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const label = String(req.body?.label ?? 'external-mcp-client').slice(0, 40);
    const token = mintToken(db, req.user!.id, label);
    res.status(201).json({ token, label, mcp_endpoint: '/mcp' });
  });

  app.get('/api/suggestions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json(getSmartSuggestions(db, req.user!));
  });

  app.get('/api/guardrails/events', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare(
        'SELECT id, rule, severity, message, context_json, created_at FROM guardrail_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 40'
      )
      .all(req.user!.id);
    res.json({ events: rows });
  });

  // --- M2: Commerce API ---
  app.get('/api/restaurants', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const q = req.query;
      const restaurants = searchRestaurants(db, req.user!, {
        city: q.city ? String(q.city) : undefined,
        cuisine: q.cuisine ? String(q.cuisine) : undefined,
        query: q.query ? String(q.query) : undefined,
        veg_only: q.veg === 'true' || q.veg_only === 'true',
        diet: q.diet ? String(q.diet) : undefined,
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        open_only: q.open_only === 'true',
        sort: q.sort === 'eta' || q.sort === 'price' ? q.sort : 'rating',
        limit: q.limit ? Number(q.limit) : 40,
      });
      res.json({ count: restaurants.length, restaurants });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/restaurants/:id/menu', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const q = req.query;
      const result = getMenu(db, req.user!, String(req.params.id), {
        diet: q.diet ? String(q.diet) : undefined,
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_spice: q.min_spice !== undefined ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        search: q.search ? String(q.search) : undefined,
        jain_only: q.jain_only === 'true',
        safe_only: q.safe_only === 'true',
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/cart', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ cart: viewCart(db, req.user!) });
  });

  app.post('/api/cart/items', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const { dish_id, quantity, replace_cart } = req.body ?? {};
      const cart = addToCart(db, req.user!, String(dish_id ?? ''), Number(quantity ?? 1), {
        replaceCart: Boolean(replace_cart),
      });
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.patch('/api/cart/items/:dishId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const cart = updateCartItem(db, req.user!, String(req.params.dishId), Number(req.body?.quantity ?? 1));
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/cart/items/:dishId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const cart = removeFromCart(db, req.user!, String(req.params.dishId));
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/cart', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ cart: clearCart(db, req.user!) });
  });

  app.post('/api/orders/preview', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json({ preview: previewOrder(db, req.user!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const order = placeOrder(db, req.user!, {
        confirmation_id: req.body?.confirmation_id,
        confirm_high_value: Boolean(req.body?.confirm_high_value),
      });
      res.status(201).json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/orders', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ orders: listOrders(db, req.user!) });
  });

  app.get('/api/orders/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json({ order: trackOrder(db, req.user!, String(req.params.id)) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json({ order: cancelOrder(db, req.user!, String(req.params.id)) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders/:id/advance', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      // Ensure user owns the order before advancing in demo/test mode
      const owned = trackOrder(db, req.user!, String(req.params.id));
      const updated = advanceOrderStage(db, owned.id);
      res.json({ order: updated });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- G3: Live order status SSE pushed to browser & chat ---
  app.get('/api/events', (req: Request, res: Response) => {
    const token =
      extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : null);
    if (!token) {
      res.status(401).json({ error: 'UNAUTHORIZED' });
      return;
    }
    const user = authenticateToken(db, token);
    if (!user) {
      res.status(401).json({ error: 'UNAUTHORIZED' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    res.write(`event: connected\ndata: ${JSON.stringify({ user_id: user.id })}\n\n`);

    const onOrder = (order: OrderRecord) => {
      res.write(`event: order_update\ndata: ${JSON.stringify(order)}\n\n`);
    };

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);
    keepAlive.unref();

    eventBus.on(`user:${user.id}:order`, onOrder);
    req.on('close', () => {
      clearInterval(keepAlive);
      eventBus.off(`user:${user.id}:order`, onOrder);
    });
  });

  // --- M4 + G1: Genie Chat Agent (streaming SSE) ---
  app.get('/api/chat/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const conv = db
      .prepare('SELECT id, title, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(req.user!.id) as { id: string; title: string; updated_at: string } | undefined;

    if (!conv) {
      res.json({ conversation_id: null, messages: [] });
      return;
    }

    const rows = db
      .prepare('SELECT id, role, content, tool_trace_json, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
      .all(conv.id) as Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      tool_trace_json: string | null;
      created_at: string;
    }>;

    res.json({
      conversation_id: conv.id,
      messages: rows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        tool_trace: r.tool_trace_json ? JSON.parse(r.tool_trace_json) : undefined,
        created_at: r.created_at,
      })),
    });
  });

  app.post('/api/chat/reset', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    db.prepare('DELETE FROM conversations WHERE user_id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/chat/stream', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const userMessage = String(req.body?.message ?? '').trim();
    if (!userMessage) {
      res.status(400).json({ error: 'EMPTY_MESSAGE', message: 'Message cannot be empty.' });
      return;
    }

    // Ensure conversation
    let convId = typeof req.body?.conversation_id === 'string' ? req.body.conversation_id : null;
    if (convId) {
      const check = db
        .prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?')
        .get(convId, req.user!.id) as { id: string } | undefined;
      if (!check) convId = null;
    }
    if (!convId) {
      const existing = db
        .prepare('SELECT id FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1')
        .get(req.user!.id) as { id: string } | undefined;
      if (existing) {
        convId = existing.id;
      } else {
        convId = `conv_${crypto.randomUUID().slice(0, 10)}`;
        const now = new Date().toISOString();
        db.prepare('INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
          convId,
          req.user!.id,
          userMessage.slice(0, 48),
          now,
          now
        );
      }
    }

    // Load history before inserting current message
    const histRows = db
      .prepare('SELECT id, role, content, tool_trace_json, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
      .all(convId) as Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      tool_trace_json: string | null;
      created_at: string;
    }>;

    const history: ChatMessageRecord[] = histRows.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      tool_trace: r.tool_trace_json ? JSON.parse(r.tool_trace_json) : undefined,
      created_at: r.created_at,
    }));

    const userMsgId = `msg_${crypto.randomUUID().slice(0, 10)}`;
    const userTs = new Date().toISOString();
    db.prepare('INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
      userMsgId,
      convId,
      'user',
      userMessage,
      userTs
    );

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    res.write(`event: conversation\ndata: ${JSON.stringify({ conversation_id: convId })}\n\n`);

    try {
      const outcome = await runGenieTurn(db, req.user!, history, userMessage, (ev) => {
        res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`);
      });

      const asstId = `msg_${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO messages (id, conversation_id, role, content, tool_trace_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(asstId, convId, 'assistant', outcome.reply, JSON.stringify(outcome.tool_trace), now);
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, convId);
    } catch (err) {
      res.write(
        `event: error\ndata: ${JSON.stringify({
          message: err instanceof Error ? err.message : 'Agent error',
        })}\n\n`
      );
    } finally {
      res.end();
    }
  });

  // --- Bonus: Group Orders via shareable link ---
  app.post('/api/groups', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const group = createGroupOrder(db, req.user!, req.body ?? {});
      res.status(201).json({ group, share_path: `/group/${group.code}` });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/groups/:code', (req: Request, res: Response) => {
    try {
      const group = getGroupOrder(db, String(req.params.code));
      const restFilter = group.restaurant_id ? { restaurant_id: group.restaurant_id } : undefined;
      res.json({ group, locked_restaurant: restFilter ?? null });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Public menu view for group participants joining via shared link
  app.get('/api/groups/:code/restaurants', (req: Request, res: Response) => {
    try {
      const group = getGroupOrder(db, String(req.params.code));
      const host = {
        id: group.host_user_id,
        email: '',
        name: group.host_name,
        city: group.city,
        address: '',
        lat: 12.9716,
        lng: 77.5946,
        diet: group.diet_policy as 'veg' | 'jain' | 'eggetarian' | 'nonveg',
        allergens: group.allergens,
        default_budget: 500,
        is_eval: false,
        created_at: group.created_at,
      };
      if (group.restaurant_id) {
        const menu = getMenu(db, host, group.restaurant_id, { safe_only: true });
        res.json({ restaurants: [menu.restaurant], menu });
        return;
      }
      const restaurants = searchRestaurants(db, host, { city: group.city, open_only: true, limit: 20 });
      res.json({ restaurants });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/groups/:code/menu/:restaurantId', (req: Request, res: Response) => {
    try {
      const group = getGroupOrder(db, String(req.params.code));
      const host = {
        id: group.host_user_id,
        email: '',
        name: group.host_name,
        city: group.city,
        address: '',
        lat: 12.9716,
        lng: 77.5946,
        diet: group.diet_policy as 'veg' | 'jain' | 'eggetarian' | 'nonveg',
        allergens: group.allergens,
        default_budget: 500,
        is_eval: false,
        created_at: group.created_at,
      };
      res.json(getMenu(db, host, String(req.params.restaurantId), { safe_only: true }));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/groups/:code/items', (req: Request, res: Response) => {
    try {
      const group = addGroupOrderItem(db, String(req.params.code), {
        member_name: String(req.body?.member_name ?? 'Friend'),
        dish_id: String(req.body?.dish_id ?? ''),
        quantity: Number(req.body?.quantity ?? 1),
      });
      res.json({ group });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/groups/:code/checkout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      res.json(loadGroupIntoHostCart(db, req.user!, String(req.params.code)));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/groups/:code/stream', (req: Request, res: Response) => {
    const code = String(req.params.code).toUpperCase();
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    const onUpdate = (payload: unknown) => {
      res.write(`event: group_update\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    eventBus.on(`group:${code}`, onUpdate);
    req.on('close', () => {
      eventBus.off(`group:${code}`, onUpdate);
    });
  });

  // --- M3: Remote Streamable HTTP MCP Endpoint ---
  const mcpHandler = createMcpHttpHandler(db);
  app.post('/mcp', mcpHandler);
  app.get('/mcp', mcpHandler);
  app.delete('/mcp', mcpHandler);

  // --- Serve built React SPA ---
  const webDistCandidates = [
    path.resolve(__dirname, '../web'),
    path.resolve(process.cwd(), 'dist/web'),
  ];
  const webDist = webDistCandidates.find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (webDist) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  let stopSimulator = () => {};
  if (options.startSimulator !== false) {
    const interval = Number(process.env.ORDER_STAGE_INTERVAL_MS ?? 8000);
    stopSimulator = startOrderSimulator(db, Number.isFinite(interval) ? interval : 8000);
  }

  return { app, db, stopSimulator };
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  const { app } = createApp();
  app.listen(port, '0.0.0.0', () => {
    const llm = resolveLlmConfig();
    console.log(`Twiggy Genie server running at http://localhost:${port}`);
    console.log(`MCP endpoint (Streamable HTTP): http://localhost:${port}/mcp`);
    console.log(`Agent mode: ${llm.mode} (${llm.provider} / ${llm.model})`);
  });
}
