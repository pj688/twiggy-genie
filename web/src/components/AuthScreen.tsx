import React, { useState } from 'react';
import { Sparkles, ShieldCheck, Cpu, ArrowRight } from 'lucide-react';
import { apiFetch, setStoredToken, type UserProfile } from '../api';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGEN_OPTIONS = ['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'shellfish', 'egg'];

export function AuthScreen({ onAuthenticated }: { onAuthenticated: (user: UserProfile) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<'veg' | 'jain' | 'eggetarian' | 'nonveg'>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const payload =
        mode === 'login'
          ? { email, password }
          : { email, password, name, city, diet, allergens, default_budget: 500 };
      const res = await apiFetch<{ token: string; user: UserProfile }>(path, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const loginDemo = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'demo@twiggy.app', password: 'twiggy123' }),
      });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B0D10] p-4">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-zinc-800/80 bg-[#12151A] shadow-2xl md:grid-cols-2">
        <div className="flex flex-col justify-between bg-gradient-to-br from-orange-500/20 via-[#15181F] to-[#12151A] p-8">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-xs font-semibold text-orange-300">
              <Sparkles className="h-3.5 w-3.5" /> Twiggy Genie · MCP Platform
            </div>
            <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-white">
              Order food from any AI assistant, safely.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">
              120 restaurants, 3,000 dishes across 6 Indian cities — exposed via an authenticated Streamable HTTP MCP server with code-enforced allergen, diet, budget, and prompt-injection guardrails.
            </p>
          </div>

          <div className="mt-8 space-y-3">
            <div className="flex items-start gap-3 text-xs text-zinc-300">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>Code-enforced diet, allergen & ₹2,000 double-confirmation gates</span>
            </div>
            <div className="flex items-start gap-3 text-xs text-zinc-300">
              <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
              <span>Works with Claude Desktop, Cursor, MCP Inspector & Genie Chat</span>
            </div>
          </div>
        </div>

        <div className="p-8">
          <div className="mb-5 flex rounded-xl border border-zinc-800 bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'login' ? 'bg-zinc-800 text-white' : 'text-zinc-400'
              }`}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'signup' ? 'bg-zinc-800 text-white' : 'text-zinc-400'
              }`}
            >
              Sign up
            </button>
          </div>

          <form onSubmit={submit} className="space-y-3">
            {mode === 'signup' && (
              <input
                type="text"
                required
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-orange-500"
              />
            )}
            <input
              type="email"
              required
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-orange-500"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password (min 6 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-orange-500"
            />

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as typeof diet)}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
                <div>
                  <div className="mb-1.5 text-[11px] text-zinc-400">Allergens to block in code</div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                          allergens.includes(a)
                            ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-black transition hover:bg-orange-400 disabled:opacity-50"
            >
              {mode === 'login' ? 'Log in' : 'Create account'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="my-4 flex items-center gap-3 text-[11px] text-zinc-500">
            <div className="h-px flex-1 bg-zinc-800" />
            OR
            <div className="h-px flex-1 bg-zinc-800" />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={loginDemo}
            className="w-full rounded-xl border border-zinc-700 bg-zinc-900 py-2.5 text-xs font-semibold text-zinc-200 transition hover:border-orange-500/60 hover:bg-zinc-800"
          >
            Continue as Demo User (Veg · No Peanuts · Bengaluru)
          </button>
        </div>
      </div>
    </div>
  );
}
