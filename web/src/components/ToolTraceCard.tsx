import React, { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, Wrench, CheckCircle2, XCircle } from 'lucide-react';
import type { ToolTraceEntry } from '../api';

export function ToolTraceCard({ traces }: { traces: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  if (!traces || traces.length === 0) return null;

  const totalMs = traces.reduce((a, b) => a + (b.duration_ms || 0), 0);
  const guardrails = traces.flatMap((t) => t.guardrail_flags ?? []);

  return (
    <div className="mb-2 rounded-xl border border-zinc-800/90 bg-zinc-950/70">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-zinc-400 transition hover:text-zinc-200"
      >
        <div className="flex flex-wrap items-center gap-2">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          <Wrench className="h-3 w-3 text-orange-400" />
          <span className="font-mono text-[11px]">
            {traces.length} MCP tool{traces.length > 1 ? 's' : ''}
          </span>
          <span className="text-zinc-600">·</span>
          <span className="font-mono text-[11px] text-zinc-500">{totalMs}ms</span>
          {guardrails.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              <ShieldAlert className="h-2.5 w-2.5" />
              {guardrails.length} guardrail{guardrails.length > 1 ? 's' : ''}
            </span>
          )}
        </div>
        <span className="truncate font-mono text-[10px] text-zinc-500">
          {traces.map((t) => t.tool).join(' → ')}
        </span>
      </button>

      {open && (
        <div className="space-y-1.5 border-t border-zinc-800/80 p-2">
          {traces.map((t, idx) => (
            <div key={idx} className="rounded-lg border border-zinc-800/60 bg-zinc-900/60">
              <button
                type="button"
                onClick={() => setExpandedIdx(expandedIdx === idx ? null : idx)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px]"
              >
                <div className="flex items-center gap-1.5">
                  {t.blocked ? (
                    <XCircle className="h-3.5 w-3.5 text-rose-400" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  <span className="font-mono font-medium text-orange-300">{t.tool}</span>
                  {t.guardrail_flags?.map((f) => (
                    <span
                      key={f}
                      className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] text-amber-300"
                    >
                      {f}
                    </span>
                  ))}
                </div>
                <span className="font-mono text-[10px] text-zinc-500">{t.duration_ms}ms</span>
              </button>

              {expandedIdx === idx && (
                <div className="space-y-1.5 border-t border-zinc-800/60 px-2.5 py-2 font-mono text-[10px]">
                  <div>
                    <div className="mb-0.5 text-zinc-500">args:</div>
                    <pre className="max-h-32 overflow-auto rounded bg-zinc-950 p-1.5 text-zinc-300">
                      {JSON.stringify(t.args, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="mb-0.5 text-zinc-500">{t.blocked ? 'error:' : 'output:'}</div>
                    <pre className="max-h-40 overflow-auto rounded bg-zinc-950 p-1.5 text-zinc-300">
                      {t.blocked ? t.error : JSON.stringify(t.result, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
