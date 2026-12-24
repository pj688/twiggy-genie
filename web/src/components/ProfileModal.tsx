import React, { useState } from 'react';
import { X, Copy, Check, KeyRound, LogOut } from 'lucide-react';
import { apiFetch, type UserProfile } from '../api';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGEN_OPTIONS = ['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'shellfish', 'egg'];

export function ProfileModal({
  user,
  onClose,
  onUpdated,
  onLogout,
}: {
  user: UserProfile;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
  onLogout: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(String(user.default_budget));
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [mcpToken, setMcpToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          default_budget: Number(budget) || 500,
        }),
      });
      onUpdated(res.user);
      setSavedMsg('Profile saved! Guardrails updated immediately.');
    } finally {
      setSaving(false);
    }
  };

  const mintMcp = async () => {
    const res = await apiFetch<{ token: string }>('/api/profile/mcp-token', {
      method: 'POST',
      body: JSON.stringify({ label: 'claude-cursor-mcp' }),
    });
    setMcpToken(res.token);
  };

  const origin = window.location.origin;
  const snippet = mcpToken
    ? JSON.stringify(
        {
          mcpServers: {
            'twiggy-genie': {
              url: `${origin}/mcp`,
              headers: { Authorization: `Bearer ${mcpToken}` },
            },
          },
        },
        null,
        2
      )
    : '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-zinc-800 bg-[#12151A] shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <h2 className="text-sm font-bold text-white">Profile, Guardrails & MCP Access</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={save} className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              >
                {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">Locked Delivery Address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Diet</label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as UserProfile['diet'])}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              >
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-veg</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Default Budget (₹)</label>
              <input
                type="number"
                min={50}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] text-zinc-400">Allergens (hard-blocked in code)</label>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGEN_OPTIONS.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] ${
                    allergens.includes(a)
                      ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>

          {savedMsg && <div className="text-xs text-emerald-400">{savedMsg}</div>}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 hover:bg-rose-500/20"
            >
              <LogOut className="h-3.5 w-3.5" /> Log out
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-orange-500 px-4 py-2 text-xs font-bold text-black hover:bg-orange-400 disabled:opacity-50"
            >
              Save Profile
            </button>
          </div>
        </form>

        <div className="border-t border-zinc-800 bg-zinc-950/70 p-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-white">
                <KeyRound className="h-3.5 w-3.5 text-orange-400" /> Connect External MCP Client
              </h3>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Use with Claude Desktop, Cursor, or MCP Inspector at <code className="text-orange-300">/mcp</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void mintMcp()}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:border-orange-500/50"
            >
              Mint Token
            </button>
          </div>

          {mcpToken && (
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-emerald-400">Token minted — copy now (stored hashed)</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(snippet);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-orange-300 hover:underline"
                >
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copied ? 'Copied' : 'Copy JSON'}
                </button>
              </div>
              <pre className="overflow-auto rounded-lg border border-zinc-800 bg-black p-3 font-mono text-[10px] text-zinc-300">
                {snippet}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
