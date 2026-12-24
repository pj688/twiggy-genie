export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export type DishVegType = 'veg' | 'egg' | 'nonveg';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const ORDER_LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;

export type CityName = (typeof CITIES)[number];

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  default_budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Restaurant extends RawRestaurant {
  raw_description: string;
  injection_detected: boolean;
  injection_reasons: string[];
}

export interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: DishVegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface EtaBreakdown {
  prep_minutes: number;
  distance_km: number;
  travel_minutes: number;
  eta_minutes: number;
}

export interface DishWithMeta extends RawDish {
  restaurant_name: string;
  diet_safe: boolean;
  allergen_safe: boolean;
  blocked_reasons: string[];
  eta: EtaBreakdown;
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
  lat: number;
  lng: number;
  distance_km: number;
  travel_minutes: number;
  min_eta_minutes: number;
  avg_price: number;
  safe_dish_count: number;
  injection_detected: boolean;
  injection_warning?: string;
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: DishVegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartView {
  user_id: string;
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
  exceeds_default_budget: boolean;
  message: string;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  delivery_address: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  eta_minutes: number;
  confirmation_id: string;
  high_value_confirmed: boolean;
  timeline: OrderStatusEvent[];
  created_at: string;
  updated_at: string;
}

export interface GuardrailEvent {
  id: string;
  user_id: string;
  rule: string;
  severity: 'block' | 'warn' | 'sanitize';
  message: string;
  context_json: string;
  created_at: string;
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
