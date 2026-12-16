import { useMemo, useState } from 'react';
import { ArrowRight, Clock, FileText, Key, Layers } from 'lucide-react';
import { Skeleton, Stat, duration, formatDateTime, modelTone, num, timeAgo } from './apiKeyHelpers';

function dayKey(ts) {
  if (!ts) return '';
  const d = new Date(String(ts).includes('T') ? ts : `${ts}Z`);
  return Number.isNaN(d.getTime()) ? String(ts).slice(0, 10) : d.toISOString().slice(0, 10);
}

/* Smooth SVG worm / area chart with interactive point hover */
function WormChart({ title, subtitle, data, stroke = '#d97736', formatVal = num }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const w = 420;
  const h = 116;
  const padX = 10;
  const padY = 12;
  const max = Math.max(1, ...data.map((d) => d.value));

  const pts = data.map((d, i) => ({
    x: padX + (data.length > 1 ? (i / (data.length - 1)) * (w - padX * 2) : (w - padX * 2) / 2),
    y: padY + (1 - d.value / max) * (h - padY * 2),
    ...d,
  }));

  const linePath = pts.reduce((acc, p, i, arr) => {
    if (i === 0) return `M ${p.x} ${p.y}`;
    const prev = arr[i - 1];
    const cx = (prev.x + p.x) / 2;
    return `${acc} C ${cx} ${prev.y}, ${cx} ${p.y}, ${p.x} ${p.y}`;
  }, '');
  const areaPath = pts.length
    ? `${linePath} L ${pts[pts.length - 1].x} ${h - padY} L ${pts[0].x} ${h - padY} Z`
    : '';
  const gradId = `worm-${title.replace(/[^a-z0-9]/gi, '')}`;
  const active = hoverIdx != null ? pts[hoverIdx] : null;

  return (
    <section className="rounded-xl border border-line bg-surface/85 p-4 backdrop-blur-md">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-ink">{title}</h4>
          {subtitle && <span className="text-[11px] text-muted">{subtitle}</span>}
        </div>
        <span className="font-mono text-xs font-semibold tabular-nums text-ink">
          {active ? `${active.label}: ${formatVal(active.value)}` : formatVal(data.reduce((s, d) => s + d.value, 0))}
        </span>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="h-28 w-full overflow-visible" onMouseLeave={() => setHoverIdx(null)}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((g) => (
          <line
            key={g}
            x1={padX}
            x2={w - padX}
            y1={padY + g * (h - padY * 2)}
            y2={padY + g * (h - padY * 2)}
            stroke="currentColor"
            className="text-line/60"
            strokeDasharray="2 3"
          />
        ))}
        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {linePath && <path d={linePath} fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" />}
        {pts.map((p, i) => (
          <g key={p.label} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
            <rect x={p.x - 14} y={0} width={28} height={h} fill="transparent" />
            <circle
              cx={p.x}
              cy={p.y}
              r={hoverIdx === i ? 4.5 : p.value > 0 ? 2.6 : 0}
              fill={stroke}
              stroke="#fff"
              strokeWidth={hoverIdx === i ? 1.5 : 0}
            />
          </g>
        ))}
      </svg>

      <div className="mt-1 flex justify-between px-1 font-mono text-[10px] text-muted">
        <span>{data[0]?.short}</span>
        <span>{data[Math.floor(data.length / 2)]?.short}</span>
        <span>{data[data.length - 1]?.short}</span>
      </div>
    </section>
  );
}

export default function ApiDashboardTab({
  stats, keyList, mine, onOpenTable, onSelectExtraction,
}) {
  const { totalRuns, totalTokens, avgSec, dailyReq, dailyTok, latencyWorm, byKey, byModel } = useMemo(() => {
    const list = mine || [];
    const tokens = list.reduce((s, r) => s + (Number(r.total_tokens) || 0), 0);
    const timed = list.filter((r) => Number(r.took_seconds) > 0);
    const avg = timed.length ? (timed.reduce((s, r) => s + Number(r.took_seconds), 0) / timed.length).toFixed(1) : null;

    const days = [];
    const now = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      days.push(d.toISOString().slice(0, 10));
    }
    const reqMap = Object.fromEntries(days.map((d) => [d, 0]));
    const tokMap = Object.fromEntries(days.map((d) => [d, 0]));
    const keyMap = {};
    const modelMap = {};

    for (const r of list) {
      const dk = dayKey(r.created_at);
      if (dk in reqMap) {
        reqMap[dk] += 1;
        tokMap[dk] += Number(r.total_tokens) || 0;
      }
      const kname = r.api_key_name || 'API Key';
      if (!keyMap[kname]) keyMap[kname] = { name: kname, runs: 0, tokens: 0, sumSec: 0, timed: 0 };
      keyMap[kname].runs += 1;
      keyMap[kname].tokens += Number(r.total_tokens) || 0;
      if (Number(r.took_seconds) > 0) {
        keyMap[kname].sumSec += Number(r.took_seconds);
        keyMap[kname].timed += 1;
      }

      const m = r.model || 'chandra';
      if (!modelMap[m]) modelMap[m] = { model: m, runs: 0, tokens: 0, sumSec: 0, timed: 0 };
      modelMap[m].runs += 1;
      modelMap[m].tokens += Number(r.total_tokens) || 0;
      if (Number(r.took_seconds) > 0) {
        modelMap[m].sumSec += Number(r.took_seconds);
        modelMap[m].timed += 1;
      }
    }

    const recentTimed = [...timed].slice(0, 20).reverse();

    return {
      totalRuns: list.length,
      totalTokens: tokens,
      avgSec: avg,
      dailyReq: days.map((d) => ({ label: d, short: d.slice(5), value: reqMap[d] })),
      dailyTok: days.map((d) => ({ label: d, short: d.slice(5), value: tokMap[d] })),
      latencyWorm: recentTimed.map((r, i) => ({
        label: `#${r.id}`,
        short: i === 0 ? `#${r.id}` : i === recentTimed.length - 1 ? `#${r.id}` : '',
        value: Number(r.took_seconds) || 0,
      })),
      byKey: Object.values(keyMap).sort((a, b) => b.runs - a.runs),
      byModel: Object.values(modelMap).sort((a, b) => b.runs - a.runs),
    };
  }, [mine]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {stats ? (
          <>
            <Stat icon={FileText} label="API extractions" value={num(totalRuns)} />
            <Stat icon={Layers} label="API tokens" value={num(totalTokens)} tone="text-accent" />
            <Stat icon={Clock} label="Avg extraction time" value={avgSec != null ? `${avgSec}s` : '—'} />
            <Stat icon={Key} label="Active keys" value={num(stats.active_api_keys ?? keyList.length)} tone="text-ok" />
          </>
        ) : (
          <><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <WormChart title="API requests per day" subtitle="Last 14 days" data={dailyReq} stroke="#d97736" />
        <WormChart title="Tokens per day" subtitle="Last 14 days" data={dailyTok} stroke="#38bdf8" />
        <WormChart
          title="Extraction speed (s)"
          subtitle="Last 20 timed runs"
          data={latencyWorm.length ? latencyWorm : [{ label: '—', short: '—', value: 0 }]}
          stroke="#10b981"
          formatVal={(v) => `${Number(v).toFixed(1)}s`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-line bg-surface/85 backdrop-blur-md">
          <div className="border-b border-line/70 px-4 py-2.5 text-xs font-bold text-ink">Usage by API key</div>
          {!byKey.length ? (
            <p className="px-4 py-8 text-center text-xs text-muted">No API activity yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line/60 bg-sunk/40 text-[11px] text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">API Key</th>
                  <th className="px-4 py-2 text-right font-medium">Runs</th>
                  <th className="px-4 py-2 text-right font-medium">Tokens</th>
                  <th className="px-4 py-2 text-right font-medium">Avg time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {byKey.map((k) => (
                  <tr key={k.name} className="hover:bg-sunk/40">
                    <td className="px-4 py-2 font-semibold text-ink">{k.name}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{num(k.runs)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-accent">{num(k.tokens)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-muted">{k.timed ? `${(k.sumSec / k.timed).toFixed(1)}s` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="overflow-hidden rounded-xl border border-line bg-surface/85 backdrop-blur-md">
          <div className="border-b border-line/70 px-4 py-2.5 text-xs font-bold text-ink">Usage by model</div>
          {!byModel.length ? (
            <p className="px-4 py-8 text-center text-xs text-muted">No model runs yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line/60 bg-sunk/40 text-[11px] text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">Model</th>
                  <th className="px-4 py-2 text-right font-medium">Runs</th>
                  <th className="px-4 py-2 text-right font-medium">Tokens</th>
                  <th className="px-4 py-2 text-right font-medium">Avg time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {byModel.map((m) => (
                  <tr key={m.model} className="hover:bg-sunk/40">
                    <td className="px-4 py-2"><span className={`rounded px-1.5 py-px font-mono text-[11px] font-bold ${modelTone(m.model)}`}>{m.model}</span></td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{num(m.runs)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{num(m.tokens)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-muted">{m.timed ? `${(m.sumSec / m.timed).toFixed(1)}s` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="overflow-hidden rounded-xl border border-line bg-surface/85 backdrop-blur-md">
        <div className="flex items-center justify-between border-b border-line/70 px-4 py-2.5">
          <h4 className="text-xs font-bold text-ink">Recent API extractions</h4>
          <button type="button" onClick={onOpenTable} className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">
            View full table <ArrowRight size={12} />
          </button>
        </div>
        {!mine.length ? (
          <p className="px-4 py-8 text-center text-xs text-muted">No API extractions yet.</p>
        ) : (
          <ul className="divide-y divide-line/50">
            {mine.slice(0, 5).map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => onSelectExtraction(h.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition hover:bg-sunk/40">
                  <span className="min-w-0 flex-1 truncate font-semibold text-ink">{h.filename}</span>
                  <span className="hidden rounded bg-sunk px-1.5 py-px text-[11px] text-muted sm:inline">{h.api_key_name || 'API'}</span>
                  <span className={`rounded px-1.5 py-px font-mono text-[10px] font-bold ${modelTone(h.model)}`}>{h.model}</span>
                  <span className="font-mono tabular-nums text-muted">{num(h.total_tokens)} tok · {duration(h.took_seconds)}</span>
                  <span className="text-[11px] text-muted" title={formatDateTime(h.created_at)}>{timeAgo(h.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
