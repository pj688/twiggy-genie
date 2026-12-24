export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  default_budget: number;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  min_eta_minutes: number;
  avg_price: number;
  safe_dish_count: number;
  injection_detected: boolean;
  injection_warning?: string;
}

export interface DishWithMeta {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  diet_safe: boolean;
  allergen_safe: boolean;
  blocked_reasons: string[];
  eta: {
    prep_minutes: number;
    distance_km: number;
    travel_minutes: number;
    eta_minutes: number;
  };
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  estimated_eta_minutes: number | null;
  exceeds_default_budget: boolean;
  exceeds_high_value_threshold: boolean;
  default_budget: number;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  eta_minutes: number;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  high_value_warning?: string;
}

export interface OrderRecord {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  eta_minutes: number;
  timeline: Array<{ status: string; timestamp: string; note: string }>;
  created_at: string;
  updated_at: string;
}

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  result?: unknown;
  error?: string;
  duration_ms: number;
  blocked?: boolean;
  guardrail_flags?: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_trace?: ToolTraceEntry[];
  order_card?: OrderRecord;
  created_at: string;
}

export interface SmartSuggestions {
  time_slot: string;
  weather: { condition: string; temp_c: number; vibe: string };
  prompts: string[];
  preferences: {
    total_past_orders: number;
    favorite_restaurants: Array<{ id: string; name: string; count: number }>;
    usual_dishes: Array<{ dish_id: string; name: string; restaurant_name: string; count: number; price: number }>;
  };
}

export interface GroupOrderView {
  code: string;
  host_name: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  city: string;
  diet_policy: string;
  allergens: string[];
  status: string;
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

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data as T;
}
