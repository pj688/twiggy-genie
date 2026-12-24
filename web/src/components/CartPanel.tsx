import React, { useState } from 'react';
import {
  ShoppingBag,
  Minus,
  Plus,
  Trash2,
  Clock,
  ShieldCheck,
  AlertTriangle,
  FastForward,
  XCircle,
  CheckCircle2,
} from 'lucide-react';
import type { CartView, OrderPreview, OrderRecord } from '../api';

const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

interface Props {
  cart: CartView | null;
  orders: OrderRecord[];
  activePreview: OrderPreview | null;
  onUpdateQty: (dishId: string, qty: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<void>;
  onPlaceOrder: (confirmationId: string, confirmHighValue: boolean) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
  onAdvanceOrder: (orderId: string) => Promise<void>;
}

export function CartPanel({
  cart,
  orders,
  activePreview,
  onUpdateQty,
  onClearCart,
  onPreviewOrder,
  onPlaceOrder,
  onCancelOrder,
  onAdvanceOrder,
}: Props) {
  const [tab, setTab] = useState<'cart' | 'orders'>('cart');
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const items = cart?.items ?? [];
  const activeOrders = orders.filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED');

  return (
    <aside className="flex h-full w-full flex-col border-l border-zinc-800/80 bg-[#101318] lg:w-[360px]">
      <div className="flex items-center border-b border-zinc-800/80 p-2">
        <button
          type="button"
          onClick={() => setTab('cart')}
          className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition ${
            tab === 'cart'
              ? 'bg-zinc-800 text-white'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <ShoppingBag className="h-3.5 w-3.5 text-orange-400" />
          Live Cart
          {cart && cart.item_count > 0 && (
            <span className="rounded-full bg-orange-500 px-1.5 py-0.5 text-[10px] font-bold text-black">
              {cart.item_count}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setTab('orders')}
          className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition ${
            tab === 'orders'
              ? 'bg-zinc-800 text-white'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Clock className="h-3.5 w-3.5 text-emerald-400" />
          Orders
          {activeOrders.length > 0 && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          )}
        </button>
      </div>

      {tab === 'cart' ? (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4">
            {items.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center text-center">
                <div className="mb-3 rounded-2xl bg-zinc-900 p-4 text-zinc-600">
                  <ShoppingBag className="h-7 w-7" />
                </div>
                <p className="text-sm font-medium text-zinc-300">Your cart is empty</p>
                <p className="mt-1 max-w-[220px] text-xs text-zinc-500">
                  Ask Genie to find something spicy, Jain-friendly, or browse the menu directly.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-white">{cart?.restaurant_name}</div>
                    {cart?.estimated_eta_minutes && (
                      <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                        <Clock className="h-3 w-3 text-orange-400" />
                        ETA ~{cart.estimated_eta_minutes} mins
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void onClearCart()}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" /> Clear
                  </button>
                </div>

                {items.map((item) => (
                  <div
                    key={item.dish_id}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2.5 w-2.5 rounded-sm border ${
                              item.veg_type === 'veg'
                                ? 'border-emerald-500 bg-emerald-500/30'
                                : item.veg_type === 'egg'
                                  ? 'border-amber-400 bg-amber-400/30'
                                  : 'border-rose-500 bg-rose-500/30'
                            }`}
                          />
                          <span className="text-xs font-medium text-white">{item.name}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                          <span className="font-mono">{item.dish_id}</span>
                          <span>·</span>
                          <span>{'🌶'.repeat(Math.min(3, Math.max(0, Math.ceil(item.spice_level / 2)))) || 'Mild'}</span>
                          {item.jain_friendly && (
                            <span className="rounded bg-emerald-500/15 px-1 text-emerald-300">Jain</span>
                          )}
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-white">₹{item.line_total}</span>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">₹{item.unit_price} each</span>
                      <div className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 p-0.5">
                        <button
                          type="button"
                          onClick={() => void onUpdateQty(item.dish_id, item.quantity - 1)}
                          className="rounded p-1 text-zinc-300 hover:bg-zinc-800"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-6 text-center text-xs font-semibold text-white">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onUpdateQty(item.dish_id, item.quantity + 1)}
                          className="rounded p-1 text-zinc-300 hover:bg-zinc-800"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}

                {cart?.exceeds_high_value_threshold && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <div>
                      <div className="font-semibold">Above ₹2,000 Guardrail</div>
                      <p className="mt-0.5 text-[11px] text-amber-200/80">
                        Explicit second confirmation is enforced in code before placing this order.
                      </p>
                    </div>
                  </div>
                )}

                {cart && !cart.exceeds_high_value_threshold && cart.exceeds_default_budget && (
                  <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-[11px] text-orange-200">
                    Above your default budget of ₹{cart.default_budget}.
                  </div>
                )}
              </div>
            )}
          </div>

          {items.length > 0 && cart && (
            <div className="border-t border-zinc-800 bg-zinc-950/80 p-4">
              <div className="space-y-1 text-xs text-zinc-400">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="text-zinc-200">₹{cart.subtotal}</span>
                </div>
                <div className="flex justify-between">
                  <span>Delivery fee</span>
                  <span className="text-zinc-200">{cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}</span>
                </div>
                <div className="flex justify-between">
                  <span>GST (5%)</span>
                  <span className="text-zinc-200">₹{cart.gst}</span>
                </div>
                <div className="flex justify-between border-t border-zinc-800 pt-2 text-sm font-bold text-white">
                  <span>Total</span>
                  <span>₹{cart.total}</span>
                </div>
              </div>

              {activePreview && activePreview.total === cart.total ? (
                <div className="mt-3 space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                  <div className="flex items-center justify-between text-[11px] text-emerald-300">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <ShieldCheck className="h-3.5 w-3.5" /> Ready to place
                    </span>
                    <span className="font-mono text-[10px]">{activePreview.confirmation_id}</span>
                  </div>
                  {activePreview.requires_high_value_confirm && (
                    <label className="flex cursor-pointer items-start gap-2 text-[11px] text-amber-200">
                      <input
                        type="checkbox"
                        checked={highValueChecked}
                        onChange={(e) => setHighValueChecked(e.target.checked)}
                        className="mt-0.5 accent-orange-500"
                      />
                      <span>I explicitly confirm placing this ₹{activePreview.total} order (&gt; ₹2,000).</span>
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={busy || (activePreview.requires_high_value_confirm && !highValueChecked)}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onPlaceOrder(activePreview.confirmation_id, highValueChecked);
                        setHighValueChecked(false);
                        setTab('orders');
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="w-full rounded-lg bg-emerald-500 py-2 text-xs font-bold text-black transition hover:bg-emerald-400 disabled:opacity-40"
                  >
                    Confirm & Place Order · ₹{activePreview.total}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onPreviewOrder();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="mt-3 w-full rounded-xl bg-orange-500 py-2.5 text-xs font-bold text-black transition hover:bg-orange-400 disabled:opacity-50"
                >
                  Preview Order (Get Confirmation ID)
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {orders.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center text-center text-zinc-500">
              <Clock className="mb-2 h-7 w-7 opacity-60" />
              <p className="text-sm font-medium text-zinc-300">No orders yet</p>
              <p className="mt-1 text-xs">Orders update live here and in chat via SSE.</p>
            </div>
          ) : (
            orders.map((order) => {
              const stageIdx = STAGES.indexOf(order.status);
              const cancellable = order.status === 'PLACED' || order.status === 'ACCEPTED';
              return (
                <div
                  key={order.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-mono text-[11px] text-orange-300">{order.id}</div>
                      <div className="text-xs font-semibold text-white">{order.restaurant_name}</div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        order.status === 'DELIVERED'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : order.status === 'CANCELLED'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-orange-500/20 text-orange-300'
                      }`}
                    >
                      {order.status}
                    </span>
                  </div>

                  {order.status !== 'CANCELLED' && (
                    <div className="mt-3 flex items-center gap-1">
                      {STAGES.map((s, i) => (
                        <div
                          key={s}
                          title={s}
                          className={`h-1.5 flex-1 rounded-full transition-all ${
                            i <= stageIdx ? 'bg-orange-500' : 'bg-zinc-800'
                          }`}
                        />
                      ))}
                    </div>
                  )}

                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-400">
                    <span>{order.items.reduce((a, b) => a + b.quantity, 0)} items · ₹{order.total}</span>
                    <span>ETA ~{order.eta_minutes}m</span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => void onAdvanceOrder(order.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[10px] text-zinc-200 hover:border-orange-500/50"
                      >
                        <FastForward className="h-3 w-3 text-orange-400" /> Next Stage
                      </button>
                    )}
                    {cancellable && (
                      <button
                        type="button"
                        onClick={() => void onCancelOrder(order.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/20"
                      >
                        <XCircle className="h-3 w-3" /> Cancel
                      </button>
                    )}
                    {order.status === 'DELIVERED' && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" /> Delivered
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
}
