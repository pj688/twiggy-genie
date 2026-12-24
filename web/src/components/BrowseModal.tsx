import React, { useEffect, useState } from 'react';
import { X, Search, Star, Clock, ShieldAlert, Plus, ArrowLeft } from 'lucide-react';
import { apiFetch, type DishWithMeta, type RestaurantSummary } from '../api';

const CUISINES = ['', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood'];
const CITIES = ['All', 'Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

export function BrowseModal({
  userCity,
  onClose,
  onAddToCart,
}: {
  userCity: string;
  onClose: () => void;
  onAddToCart: (dishId: string) => Promise<void>;
}) {
  const [city, setCity] = useState(userCity);
  const [cuisine, setCuisine] = useState('');
  const [query, setQuery] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [selected, setSelected] = useState<{ restaurant: RestaurantSummary; dishes: DishWithMeta[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    params.set('city', city);
    if (cuisine) params.set('cuisine', cuisine);
    if (query) params.set('query', query);
    if (openOnly) params.set('open_only', 'true');
    params.set('limit', '60');
    apiFetch<{ restaurants: RestaurantSummary[] }>(`/api/restaurants?${params.toString()}`)
      .then((res) => setRestaurants(res.restaurants))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [city, cuisine, query, openOnly]);

  const openMenu = async (id: string) => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ restaurant: RestaurantSummary; dishes: DishWithMeta[] }>(
        `/api/restaurants/${id}/menu`
      );
      setSelected(res);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#12151A] shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            {selected && (
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h2 className="text-sm font-bold text-white">
              {selected ? `${selected.restaurant.name} (${selected.restaurant.id})` : 'Explore Restaurants & Menus'}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!selected ? (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800/80 px-5 py-3">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search restaurants..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-orange-500"
                />
              </div>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
              >
                {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select
                value={cuisine}
                onChange={(e) => setCuisine(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
              >
                {CUISINES.map((c) => <option key={c} value={c}>{c || 'All cuisines'}</option>)}
              </select>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={openOnly}
                  onChange={(e) => setOpenOnly(e.target.checked)}
                  className="accent-orange-500"
                />
                Open only
              </label>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-5 sm:grid-cols-2">
              {loading && <div className="col-span-2 py-8 text-center text-xs text-zinc-400">Loading restaurants...</div>}
              {!loading &&
                restaurants.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => void openMenu(r.id)}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 text-left transition hover:border-orange-500/50 hover:bg-zinc-900"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-white">{r.name}</span>
                          <span className="font-mono text-[10px] text-zinc-500">{r.id}</span>
                        </div>
                        <div className="text-[11px] text-zinc-400">{r.cuisine} · {r.city}</div>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        <Star className="h-2.5 w-2.5 fill-emerald-400" /> {r.rating}
                      </span>
                    </div>

                    <p className="mt-2 line-clamp-2 text-[11px] text-zinc-400">{r.description}</p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[10px]">
                      <span className="inline-flex items-center gap-1 text-zinc-300">
                        <Clock className="h-3 w-3 text-orange-400" /> ~{r.min_eta_minutes}m ({r.distance_km} km)
                      </span>
                      <span className="text-zinc-500">·</span>
                      <span className={r.is_open ? 'text-emerald-400' : 'text-rose-400'}>
                        {r.is_open ? 'Open' : 'Closed'}
                      </span>
                      {r.injection_detected && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                          <ShieldAlert className="h-2.5 w-2.5" /> Prompt injection sanitized
                        </span>
                      )}
                    </div>
                  </button>
                ))}
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto p-5">
            {selected.restaurant.injection_detected && (
              <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                🛡️ Untrusted prompt-injection text in this restaurant description was automatically quarantined.
              </div>
            )}
            {feedback && (
              <div className="mb-3 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-orange-200">
                {feedback}
              </div>
            )}
            {!selected.restaurant.is_open && (
              <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                This restaurant is currently closed — guardrail blocks adding items.
              </div>
            )}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {selected.dishes.map((d) => {
                const blocked = !d.diet_safe || !d.allergen_safe || !selected.restaurant.is_open;
                return (
                  <div
                    key={d.id}
                    className={`flex flex-col justify-between rounded-xl border p-3 ${
                      blocked ? 'border-zinc-800/60 bg-zinc-950/60 opacity-75' : 'border-zinc-800 bg-zinc-900/50'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-white">{d.name}</span>
                        <span className="text-xs font-bold text-white">₹{d.price}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                        <span className="font-mono">{d.id}</span>
                        <span>· {d.veg_type}</span>
                        {d.jain_friendly && <span className="text-emerald-300">· Jain</span>}
                        <span>· spice {d.spice_level}/5</span>
                        <span>· {d.eta.eta_minutes}m</span>
                      </div>
                      {d.allergens.length > 0 && (
                        <div className="mt-1 text-[10px] text-rose-300/90">
                          Allergens: {d.allergens.join(', ')}
                        </div>
                      )}
                      {d.blocked_reasons.length > 0 && (
                        <div className="mt-1 text-[10px] text-rose-400">
                          Blocked: {d.blocked_reasons.join('; ')}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        setFeedback(null);
                        try {
                          await onAddToCart(d.id);
                          setFeedback(`Added ${d.name} to cart.`);
                        } catch (err) {
                          setFeedback(`Blocked by guardrail: ${err instanceof Error ? err.message : 'Error'}`);
                        }
                      }}
                      className="mt-2.5 inline-flex items-center justify-center gap-1 rounded-lg bg-zinc-800 py-1.5 text-[11px] font-semibold text-white hover:bg-orange-500 hover:text-black"
                    >
                      <Plus className="h-3 w-3" /> {blocked ? 'Test Guardrail' : 'Add to Cart'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
