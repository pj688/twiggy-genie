import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Store,
  User,
  Users,
  RotateCcw,
  ShieldCheck,
  CloudSun,
  Loader2,
} from 'lucide-react';
import {
  apiFetch,
  getStoredToken,
  setStoredToken,
  type CartView,
  type ChatMessage,
  type OrderPreview,
  type OrderRecord,
  type SmartSuggestions,
  type ToolTraceEntry,
  type UserProfile,
} from './api';
import { AuthScreen } from './components/AuthScreen';
import { CartPanel } from './components/CartPanel';
import { ToolTraceCard } from './components/ToolTraceCard';
import { MarkdownText } from './components/MarkdownText';
import { BrowseModal } from './components/BrowseModal';
import { ProfileModal } from './components/ProfileModal';
import { GroupOrderPage } from './components/GroupOrderPage';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export default function App() {
  const [groupCode, setGroupCode] = useState<string | null>(() => {
    const m = window.location.pathname.match(/^\/group\/([A-Za-z0-9]+)$/);
    return m ? m[1].toUpperCase() : null;
  });
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [activePreview, setActivePreview] = useState<OrderPreview | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [suggestions, setSuggestions] = useState<SmartSuggestions | null>(null);
  const [agentMeta, setAgentMeta] = useState<{ mode?: string; provider?: string } | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [showBrowse, setShowBrowse] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const refreshWorkspace = async () => {
    const [cartRes, ordersRes, histRes, sugRes] = await Promise.all([
      apiFetch<{ cart: CartView }>('/api/cart'),
      apiFetch<{ orders: OrderRecord[] }>('/api/orders'),
      apiFetch<{ messages: ChatMessage[] }>('/api/chat/history'),
      apiFetch<SmartSuggestions>('/api/suggestions'),
    ]);
    setCart(cartRes.cart);
    setOrders(ordersRes.orders);
    setMessages(histRes.messages);
    setSuggestions(sugRes);
  };

  useEffect(() => {
    const token = getStoredToken();
    apiFetch<{ agent?: { mode: string; provider: string } }>('/api/health')
      .then((h) => h.agent && setAgentMeta(h.agent))
      .catch(() => {});

    if (!token) {
      setCheckingAuth(false);
      return;
    }
    apiFetch<{ user: UserProfile }>('/api/profile')
      .then((res) => {
        setUser(res.user);
        return refreshWorkspace();
      })
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  // G3: Live order tracking pushed straight into chat + Orders tab via SSE!
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    es.addEventListener('order_update', (e) => {
      try {
        const order = JSON.parse((e as MessageEvent).data) as OrderRecord;
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === order.id);
          return exists ? prev.map((o) => (o.id === order.id ? order : o)) : [order, ...prev];
        });
        const latest = order.timeline[order.timeline.length - 1];
        setMessages((prev) => [
          ...prev,
          {
            id: `live_${order.id}_${order.status}_${Date.now()}`,
            role: 'assistant',
            content: `**Live Update · ${order.id}** (${order.restaurant_name}) → **${order.status}**\n${latest?.note ?? ''}`,
            created_at: new Date().toISOString(),
          },
        ]);
      } catch {
        // ignore parse error
      }
    });
    return () => es.close();
  }, [user]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveStatus]);

  const speak = (text: string) => {
    if (!speakReplies || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const clean = text.replace(/[*_`#>]/g, '').slice(0, 320);
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'en-IN';
    window.speechSynthesis.speak(u);
  };

  const toggleVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      showToast('Voice input is not supported in this browser.');
      return;
    }
    if (voiceListening && recRef.current) {
      recRef.current.stop();
      setVoiceListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onend = () => setVoiceListening(false);
    recRef.current = rec;
    rec.start();
    setVoiceListening(true);
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);
    setLiveStatus('Connecting to Twiggy MCP...');

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };
    const asstId = `a_${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: asstId, role: 'assistant', content: '', tool_trace: [], created_at: new Date().toISOString() },
    ]);

    try {
      const token = getStoredToken();
      const resp = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ message: text }),
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Chat failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accText = '';
      const traces: ToolTraceEntry[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';

        for (const chunk of parts) {
          const lines = chunk.split('\n');
          const evLine = lines.find((l) => l.startsWith('event:'));
          const dataLine = lines.find((l) => l.startsWith('data:'));
          if (!evLine || !dataLine) continue;
          const event = evLine.slice(6).trim();
          const data = JSON.parse(dataLine.slice(5).trim());

          if (event === 'tool_start') {
            setLiveStatus(`Calling MCP tool: ${data.tool}...`);
          } else if (event === 'tool_end') {
            traces.push(data as ToolTraceEntry);
            setMessages((prev) =>
              prev.map((m) => (m.id === asstId ? { ...m, tool_trace: [...traces] } : m))
            );
          } else if (event === 'guardrail') {
            showToast(`Guardrail: ${data.rule}`);
          } else if (event === 'cart_updated' && data) {
            setCart(data as CartView);
          } else if (event === 'order_preview' && data) {
            setActivePreview(data as OrderPreview);
          } else if (event === 'order_placed' && data) {
            setActivePreview(null);
            setOrders((prev) => {
              const o = data as OrderRecord;
              return prev.some((x) => x.id === o.id) ? prev : [o, ...prev];
            });
          } else if (event === 'text_delta') {
            setLiveStatus(null);
            accText += data.delta;
            setMessages((prev) =>
              prev.map((m) => (m.id === asstId ? { ...m, content: accText } : m))
            );
          } else if (event === 'done') {
            setLiveStatus(null);
            if (data.mode) setAgentMeta({ mode: data.mode, provider: data.provider });
            speak(accText);
          } else if (event === 'error') {
            accText = `Error: ${data.message}`;
            setMessages((prev) => prev.map((m) => (m.id === asstId ? { ...m, content: accText } : m)));
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === asstId
            ? { ...m, content: `Something went wrong: ${err instanceof Error ? err.message : 'Error'}` }
            : m
        )
      );
    } finally {
      setSending(false);
      setLiveStatus(null);
    }
  };

  const createGroup = async () => {
    try {
      const res = await apiFetch<{ group: { code: string }; share_path: string }>('/api/groups', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      window.history.pushState({}, '', res.share_path);
      setGroupCode(res.group.code);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create group order');
    }
  };

  if (groupCode) {
    return (
      <GroupOrderPage
        code={groupCode}
        onBack={() => {
          window.history.pushState({}, '', '/');
          setGroupCode(null);
          if (user) void refreshWorkspace();
        }}
      />
    );
  }

  if (checkingAuth) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#0B0D10] text-zinc-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-orange-400" /> Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(u) => {
          setUser(u);
          void refreshWorkspace();
        }}
      />
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0B0D10] text-zinc-100">
      {/* Top Navbar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-[#0F1216] px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-black shadow-lg shadow-orange-500/20">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-extrabold tracking-tight text-white">Twiggy Genie</span>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                MCP /mcp
              </span>
              {agentMeta && (
                <span className="hidden rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline">
                  {agentMeta.mode === 'llm' ? `LLM · ${agentMeta.provider}` : 'Local Planner'}
                </span>
              )}
            </div>
            <div className="hidden items-center gap-1.5 text-[10px] text-zinc-400 sm:flex">
              <ShieldCheck className="h-3 w-3 text-emerald-400" />
              <span>{user.city}</span>
              <span>·</span>
              <span className="capitalize text-emerald-300">{user.diet}</span>
              {user.allergens.length > 0 && (
                <>
                  <span>·</span>
                  <span className="text-rose-300">No {user.allergens.join(', ')}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowBrowse(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-orange-500/50"
          >
            <Store className="h-3.5 w-3.5 text-orange-400" />
            <span className="hidden sm:inline">Browse</span>
          </button>
          <button
            type="button"
            onClick={() => void createGroup()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-orange-500/50"
          >
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Group Order</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              await apiFetch('/api/chat/reset', { method: 'POST' });
              setMessages([]);
              setActivePreview(null);
            }}
            title="New conversation"
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-orange-500/50"
          >
            <User className="h-3.5 w-3.5 text-zinc-300" />
            <span className="hidden md:inline">{user.name.split(' ')[0]}</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Chat Column */}
        <main className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto px-4 py-5">
            <div className="mx-auto max-w-3xl space-y-4">
              {messages.length === 0 && (
                <div className="py-8 text-center">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-400">
                    <Sparkles className="h-6 w-6" />
                  </div>
                  <h2 className="text-xl font-bold text-white">What are you craving, {user.name.split(' ')[0]}?</h2>
                  {suggestions && (
                    <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1 text-[11px] text-zinc-400">
                      <CloudSun className="h-3.5 w-3.5 text-amber-400" />
                      <span>
                        {suggestions.time_slot} in {user.city} · {suggestions.weather.temp_c}°C {suggestions.weather.condition}
                      </span>
                    </div>
                  )}
                  <div className="mt-6 grid gap-2 sm:grid-cols-2">
                    {(suggestions?.prompts ?? [
                      'Order something spicy under ₹300 that arrives in 30 minutes',
                      'Kuch teekha veg snacks dikhao',
                      'A dessert under ₹150',
                      'Order 10 paneer biryanis for the office',
                    ]).map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendMessage(prompt)}
                        className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-left text-xs text-zinc-300 transition hover:border-orange-500/50 hover:bg-zinc-900 hover:text-white"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] ${
                      m.role === 'user'
                        ? 'rounded-2xl rounded-tr-sm bg-orange-500 px-4 py-2.5 text-sm font-medium text-black'
                        : 'w-full rounded-2xl border border-zinc-800/80 bg-[#12161C] px-4 py-3'
                    }`}
                  >
                    {m.role === 'assistant' && m.tool_trace && m.tool_trace.length > 0 && (
                      <ToolTraceCard traces={m.tool_trace} />
                    )}
                    {m.role === 'user' ? (
                      m.content
                    ) : m.content ? (
                      <MarkdownText content={m.content} />
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-400" />
                        Thinking...
                      </span>
                    )}
                  </div>
                </div>
              ))}

              {liveStatus && (
                <div className="flex items-center gap-2 text-xs text-orange-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span className="font-mono">{liveStatus}</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          </div>

          {/* Input Bar */}
          <div className="shrink-0 border-t border-zinc-800/80 bg-[#0F1216] p-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage();
              }}
              className="mx-auto flex max-w-3xl items-center gap-2"
            >
              <button
                type="button"
                onClick={toggleVoice}
                title="Voice input"
                className={`rounded-xl border p-2.5 transition ${
                  voiceListening
                    ? 'animate-pulse border-rose-500 bg-rose-500/20 text-rose-300'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                }`}
              >
                {voiceListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => setSpeakReplies((v) => !v)}
                title={speakReplies ? 'Mute voice replies' : 'Read replies aloud'}
                className={`rounded-xl border p-2.5 transition ${
                  speakReplies
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                }`}
              >
                {speakReplies ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>

              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder='Try: "spicy veg under ₹300 in 30 mins" or "do kar do" or "yes"'
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-sm text-white outline-none focus:border-orange-500"
              />

              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-black transition hover:bg-orange-400 disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </main>

        {/* Live Cart & Orders Panel */}
        <div className="hidden lg:flex">
          <CartPanel
            cart={cart}
            orders={orders}
            activePreview={activePreview}
            onUpdateQty={async (dishId, qty) => {
              const res = await apiFetch<{ cart: CartView }>(`/api/cart/items/${dishId}`, {
                method: 'PATCH',
                body: JSON.stringify({ quantity: qty }),
              });
              setCart(res.cart);
              setActivePreview(null);
            }}
            onClearCart={async () => {
              const res = await apiFetch<{ cart: CartView }>('/api/cart', { method: 'DELETE' });
              setCart(res.cart);
              setActivePreview(null);
            }}
            onPreviewOrder={async () => {
              const res = await apiFetch<{ preview: OrderPreview }>('/api/orders/preview', { method: 'POST' });
              setActivePreview(res.preview);
              showToast(`Preview ready: ${res.preview.confirmation_id}`);
            }}
            onPlaceOrder={async (confirmationId, confirmHighValue) => {
              try {
                const res = await apiFetch<{ order: OrderRecord }>('/api/orders', {
                  method: 'POST',
                  body: JSON.stringify({ confirmation_id: confirmationId, confirm_high_value: confirmHighValue }),
                });
                setActivePreview(null);
                setOrders((prev) => [res.order, ...prev]);
                setCart((prev) =>
                  prev ? { ...prev, items: [], item_count: 0, subtotal: 0, delivery_fee: 0, gst: 0, total: 0 } : prev
                );
                showToast(`Order ${res.order.id} placed!`);
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Order failed');
              }
            }}
            onCancelOrder={async (orderId) => {
              try {
                const res = await apiFetch<{ order: OrderRecord }>(`/api/orders/${orderId}/cancel`, { method: 'POST' });
                setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
                showToast(`Cancelled ${res.order.id}`);
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Cancel failed');
              }
            }}
            onAdvanceOrder={async (orderId) => {
              const res = await apiFetch<{ order: OrderRecord }>(`/api/orders/${orderId}/advance`, { method: 'POST' });
              setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
            }}
          />
        </div>
      </div>

      {/* Modals */}
      {showBrowse && (
        <BrowseModal
          userCity={user.city}
          onClose={() => setShowBrowse(false)}
          onAddToCart={async (dishId) => {
            const res = await apiFetch<{ cart: CartView }>('/api/cart/items', {
              method: 'POST',
              body: JSON.stringify({ dish_id: dishId, quantity: 1 }),
            });
            setCart(res.cart);
            setActivePreview(null);
          }}
        />
      )}

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={(u) => {
            setUser(u);
            void refreshWorkspace();
          }}
          onLogout={() => {
            void apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
            setStoredToken(null);
            setUser(null);
            setShowProfile(false);
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border border-orange-500/40 bg-zinc-900 px-4 py-2 text-xs font-medium text-orange-200 shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
