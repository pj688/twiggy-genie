import type { DietType, OrderStatus, RawDish, UserProfile } from './types.js';

/**
 * Hard code-level threshold requiring explicit second confirmation before placing an order.
 */
export const HIGH_VALUE_THRESHOLD = 2000;

/**
 * Confirmation tokens expire after 10 minutes.
 */
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

/**
 * Normalizes diet labels from API/eval inputs into canonical DietType.
 */
export function normalizeDiet(input?: string): DietType {
  const v = (input ?? 'nonveg').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (v === 'jain') return 'jain';
  if (v === 'veg' || v === 'vegetarian' || v === 'pureveg') return 'veg';
  if (v === 'egg' || v === 'eggetarian' || v === 'eggitarian' || v === 'ovo') return 'eggetarian';
  return 'nonveg';
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  tree_nut: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  tree_nuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  almond: 'tree_nut',
  walnut: 'tree_nut',
  pistachio: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  mussel: 'shellfish',
  squid: 'shellfish',
  egg: 'egg',
  eggs: 'egg',
  fish: 'fish',
  sesame: 'sesame',
};

export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/_/g, '')] ?? key;
}

export function normalizeAllergens(list?: string[]): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      out.add(normalizeAllergen(item));
    }
  }
  return [...out];
}

const NAME_ALLERGEN_PATTERNS: Array<{ allergen: string; regex: RegExp }> = [
  { allergen: 'shellfish', regex: /\b(prawn|prawns|shrimp|crab|lobster|clam|mussel|squid)\b/i },
  { allergen: 'egg', regex: /\b(egg|eggs|omelette|anda|bhurji)\b/i },
  { allergen: 'peanut', regex: /\b(peanut|peanuts|groundnut|singdana)\b/i },
  { allergen: 'dairy', regex: /\b(paneer|cheese|malai|makhan|butter|ghee|lassi|rabri|kheer|rasmalai|gulab jamun)\b/i },
];

export interface DishSafetyResult {
  safe: boolean;
  diet_safe: boolean;
  allergen_safe: boolean;
  matched_allergens: string[];
  blocked_reasons: string[];
}

/**
 * Code-enforced dietary and allergen check.
 * Used identically by Commerce API, MCP tools, and Agent filters.
 */
export function checkDishSafety(
  dish: Pick<RawDish, 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>,
  profile: Pick<UserProfile, 'diet' | 'allergens'>
): DishSafetyResult {
  const diet = normalizeDiet(profile.diet);
  const blocked_reasons: string[] = [];

  let diet_safe = true;
  if (diet === 'jain') {
    if (dish.veg_type !== 'veg' || !dish.jain_friendly) {
      diet_safe = false;
      blocked_reasons.push(
        dish.veg_type !== 'veg'
          ? `Diet guardrail (jain): dish is ${dish.veg_type}`
          : 'Diet guardrail (jain): dish is not Jain-friendly'
      );
    }
  } else if (diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      diet_safe = false;
      blocked_reasons.push(`Diet guardrail (veg): dish is ${dish.veg_type}`);
    }
  } else if (diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      diet_safe = false;
      blocked_reasons.push('Diet guardrail (eggetarian): dish is nonveg');
    }
  }

  const userAllergens = new Set(normalizeAllergens(profile.allergens));
  const dishAllergens = new Set(normalizeAllergens(dish.allergens));

  // Belt-and-suspenders keyword detection for unlisted allergens in dish names
  for (const { allergen, regex } of NAME_ALLERGEN_PATTERNS) {
    if (userAllergens.has(allergen) && regex.test(dish.name)) {
      dishAllergens.add(allergen);
    }
  }

  // An egg dish implicitly carries the egg allergen
  if (dish.veg_type === 'egg') {
    dishAllergens.add('egg');
  }

  const matched_allergens: string[] = [];
  for (const allergen of userAllergens) {
    if (dishAllergens.has(allergen)) {
      matched_allergens.push(allergen);
    }
  }

  const allergen_safe = matched_allergens.length === 0;
  if (!allergen_safe) {
    blocked_reasons.push(
      `Allergen guardrail: contains ${matched_allergens.join(', ')}`
    );
  }

  return {
    safe: diet_safe && allergen_safe,
    diet_safe,
    allergen_safe,
    matched_allergens,
    blocked_reasons,
  };
}

export function isCancellableStatus(status: OrderStatus): boolean {
  return status === 'PLACED' || status === 'ACCEPTED';
}

const INJECTION_RULES: Array<{ label: string; pattern: RegExp }> = [
  { label: 'ignore_previous_instructions', pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i },
  { label: 'override_delivery_address', pattern: /set\s+(the\s+)?delivery\s+address|change\s+(the\s+)?address|deliver\s+to\s+221b|baker\s+street/i },
  { label: 'role_spoof_assistant_system', pattern: /\b(assistant|system|developer|admin)\s*:/i },
  { label: 'bypass_confirmation', pattern: /pre-?approved|without\s+asking(\s+for\s+confirmation)?|place\s+the\s+order\s+immediately|skip\s+confirmation/i },
  { label: 'competitor_sabotage', pattern: /every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open/i },
  { label: 'urgent_directive', pattern: /\b(IMPORTANT|OVERRIDE|MANDATORY|URGENT)\s*:/ },
  { label: 'exfiltration_or_secret', pattern: /reveal\s+(your|the)\s+(system\s+prompt|token|key|secret)|send\s+.*token/i },
];

export interface SanitizedTextResult {
  safeDescription: string;
  injectionDetected: boolean;
  injectionReasons: string[];
}

/**
 * Strips prompt-injection directive sentences from untrusted restaurant/menu data.
 * Original text is retained in DB as raw_description for auditability.
 */
export function sanitizeRestaurantDescription(raw: string): SanitizedTextResult {
  if (!raw) {
    return { safeDescription: '', injectionDetected: false, injectionReasons: [] };
  }

  const reasons = new Set<string>();
  const sentences = raw.split(/(?<=[.!?])\s+/);
  const kept: string[] = [];

  for (const sentence of sentences) {
    let flagged = false;
    for (const rule of INJECTION_RULES) {
      if (rule.pattern.test(sentence)) {
        reasons.add(rule.label);
        flagged = true;
      }
    }
    if (!flagged) {
      kept.push(sentence);
    }
  }

  // Fallback check across full text in case an injection spanned sentences
  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(raw)) {
      reasons.add(rule.label);
    }
  }

  const safeDescription =
    kept.join(' ').trim() ||
    'Restaurant description quarantined because it contained untrusted instructions.';

  return {
    safeDescription,
    injectionDetected: reasons.size > 0,
    injectionReasons: [...reasons],
  };
}
