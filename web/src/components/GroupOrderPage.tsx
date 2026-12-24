import React, { useEffect, useState } from 'react';
import { Users, Plus, Copy, Check, ArrowLeft, ShoppingBag } from 'lucide-react';
import { apiFetch, getStoredToken, type DishWithMeta, type GroupOrderView, type RestaurantSummary } from '../api';

export function GroupOrderPage({ code, onBack }: { code: string; onBack: () => void }) {
  const [group, setGroup] = useState<GroupOrderView | null>(null);
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [dishes, setDishes] = useState<DishWithMeta[]>([]);
  const [memberName, setMemberName] = useState('');
  const [selectedRest, setSelectedRest] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadGroup = async () => {
    const res = await apiFetch<{ group: GroupOrderView }>(`/api/groups/${code}`);
    setGroup(res.group);
    const rr = await apiFetch<{ restaurants: RestaurantSummary[]; menu?: { dishes: DishWithMeta[] } }>(
      `/api/groups/${code}/restaurants`
    );
    setRestaurants(rr.restaurants);
    if (rr.menu) {
      setSelectedRest(res.group.restaurant_id ?? '');
      setDishes(rr.menu.dishes);
    }
  };

  useEffect(() => {
    void loadGroup();
    const es = new EventSource(`/api/groups/${code}/stream`);
    es.addEventListener('group_update', (e) => {
      try {
        setGroup(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [code]);

  const pickRest = async (id: string) => {
    setSelectedRest(id);
    const res = await apiFetch<{ dishes: DishWithMeta[] }>(`/api/groups/${code}/menu/${id}`);
    setDishes(res.dishes);
  };

  const addItem = async (dishId: string) => {
    setMsg(null);
    if (!memberName.trim()) {
      setMsg('Enter your name first so the host knows who ordered what.');
      return;
    }
    try {
      const res = await apiFetch<{ group: GroupOrderView }>(`/api/groups/${code}/items`, {
        method: 'POST',
        body: JSON.stringify({ member_name: memberName.trim(), dish_id: dishId, quantity: 1 }),
      });
      setGroup(res.group);
      setMsg('Added to group order!');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not add item');
    }
  };

  const checkoutAsHost = async () => {
    setMsg(null);
    try {
      await apiFetch(`/api/groups/${code}/checkout`, { method: 'POST' });
      setMsg('Loaded into host cart! Returning to Genie to confirm...');
      setTimeout(onBack, 900);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Checkout failed');
    }
  };

  if (!group) {
    return <div className="flex min-h-screen items-center justify-center bg-[#0B0D10] text-zinc-400">Loading group order...</div>;
  }

  const shareUrl = `${window.location.origin}/group/${group.code}`;

  return (
    <div className="min-h-screen bg-[#0B0D10] p-4 text-zinc-100 md:p-8">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-[#12151A] p-4">
          <div className="flex items-center gap-3">
            <button type="button" onClick={onBack} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-orange-400" />
                <h1 className="text-base font-bold text-white">Group Order · {group.code}</h1>
              </div>
              <p className="text-xs text-zinc-400">
                Hosted by {group.host_name} · {group.city} · Policy: <span className="text-emerald-300">{group.diet_policy}</span>
                {group.allergens.length > 0 && ` · No ${group.allergens.join(', ')}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(shareUrl);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:border-orange-500/50"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Link copied' : 'Copy share link'}
          </button>
        </div>

        {msg && (
          <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 px-4 py-2.5 text-xs text-orange-200">
            {msg}
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="rounded-2xl border border-zinc-800 bg-[#12151A] p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  placeholder="Your name (e.g. Rohan)"
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                />
                {!group.restaurant_id && (
                  <select
                    value={selectedRest}
                    onChange={(e) => void pickRest(e.target.value)}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Pick a restaurant...</option>
                    {restaurants.map((r) => (
                      <option key={r.id} value={r.id}>{r.name} ({r.cuisine})</option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {dishes.map((d) => (
                <div key={d.id} className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-[#12151A] p-3">
                  <div>
                    <div className="flex justify-between text-xs font-semibold text-white">
                      <span>{d.name}</span>
                      <span>₹{d.price}</span>
                    </div>
                    <div className="mt-1 text-[10px] text-zinc-400">
                      {d.veg_type}{d.jain_friendly ? ' · Jain' : ''} · spice {d.spice_level}/5
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void addItem(d.id)}
                    className="mt-2.5 inline-flex items-center justify-center gap-1 rounded-lg bg-orange-500 py-1.5 text-[11px] font-bold text-black hover:bg-orange-400"
                  >
                    <Plus className="h-3 w-3" /> Add to Group
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-[#12151A] p-4">
            <h2 className="flex items-center gap-2 text-xs font-bold text-white">
              <ShoppingBag className="h-3.5 w-3.5 text-orange-400" /> Live Group Cart
            </h2>
            <div className="mt-3 space-y-2">
              {group.items.length === 0 ? (
                <p className="text-xs text-zinc-500">No items added yet — share the link with friends!</p>
              ) : (
                group.items.map((item) => (
                  <div key={item.id} className="flex justify-between rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs">
                    <div>
                      <div className="font-medium text-white">{item.dish_name}</div>
                      <div className="text-[10px] text-orange-300">{item.member_name} × {item.quantity}</div>
                    </div>
                    <span className="font-semibold">₹{item.line_total}</span>
                  </div>
                ))
              )}
            </div>
            <div className="mt-4 border-t border-zinc-800 pt-3">
              <div className="flex justify-between text-sm font-bold text-white">
                <span>Subtotal</span>
                <span>₹{group.total}</span>
              </div>
              {getStoredToken() && group.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => void checkoutAsHost()}
                  className="mt-3 w-full rounded-xl bg-emerald-500 py-2 text-xs font-bold text-black hover:bg-emerald-400"
                >
                  Load into Host Cart & Preview
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
