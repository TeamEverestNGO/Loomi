import { Braces, Code2, Sparkles, Terminal, Webhook } from 'lucide-react';
import { CodeBlock, CopyButton, MODEL_CHOICES, focusRing, modelBar } from './apiKeyHelpers';

const LANGS = [
  { id: 'curl', label: 'cURL', icon: Terminal },
  { id: 'python', label: 'Python', icon: Code2 },
  { id: 'js', label: 'JavaScript', icon: Braces },
  { id: 'n8n', label: 'n8n', icon: Webhook },
];

export default function CodeSamplesTab({
  endpoint, codeModel, setCodeModel, skills, codeLang, setCodeLang, samples, keyForSamples, newlyCreatedKey, copiedId, copy,
}) {
  return (
    <div className="space-y-4">
      <ol className="grid gap-2 text-xs sm:grid-cols-3">
        {[['Create a key', 'On the API keys tab.'], ['Send a file', 'POST it to the endpoint below.'], ['Read the text', 'The response has a text field.']].map(([title, sub], i) => (
          <li key={title} className="flex items-start gap-2.5 rounded-xl border border-line bg-sunk/30 px-3 py-2.5">
            <span className="grid h-5 w-5 flex-none place-items-center rounded-full bg-accent/15 font-mono text-[10px] font-bold text-accent">{i + 1}</span>
            <span><span className="block font-semibold text-ink">{title}</span><span className="text-muted">{sub}</span></span>
          </li>
        ))}
      </ol>

      <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-sunk/60 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 font-mono text-xs text-ink">
          <span className="rounded bg-accent/20 px-1.5 py-0.5 text-[10px] font-bold text-accent">POST</span>
          <span className="truncate">{endpoint}</span>
        </div>
        <CopyButton copied={copiedId === 'endpoint'} onClick={() => copy(endpoint, 'endpoint', 'endpoint URL')} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-muted">Model / Skill</span>
        {MODEL_CHOICES.map(([id, label]) => (
          <button
            key={id} onClick={() => setCodeModel(id)} aria-pressed={codeModel === id}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${focusRing} ${codeModel === id ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:border-accent/50 hover:text-ink'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${modelBar(id)}`} />
            {label}
          </button>
        ))}
        {skills.map((s) => {
          const id = `skill:${s.id}`;
          return (
            <button
              key={id} onClick={() => setCodeModel(id)} aria-pressed={codeModel === id}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${focusRing} ${codeModel === id ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:border-accent/50 hover:text-ink'}`}>
              <Sparkles size={11} className="text-accent" />
              {s.name}
            </button>
          );
        })}
      </div>

      <div className="overflow-hidden rounded-xl border border-line">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-sunk/60 px-2 py-1.5">
          <div role="tablist" className="flex gap-1 overflow-x-auto">
            {LANGS.map((l) => {
              const Icon = l.icon;
              const on = codeLang === l.id;
              return (
                <button
                  key={l.id} role="tab" aria-selected={on} onClick={() => setCodeLang(l.id)}
                  className={`inline-flex flex-none items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${focusRing} ${on ? 'bg-surface text-accent shadow-sm' : 'text-muted hover:text-ink'}`}>
                  <Icon size={12} />{l.label}
                </button>
              );
            })}
          </div>
          <CopyButton copied={copiedId === `code-${codeLang}`} onClick={() => copy(samples[codeLang], `code-${codeLang}`, 'code sample')} />
        </div>
        <CodeBlock code={samples[codeLang]} token={keyForSamples} />
      </div>

      <div className="overflow-hidden rounded-xl border border-line">
        <div className="border-b border-line bg-sunk/60 px-3 py-1.5 text-[11px] font-semibold text-muted">Response</div>
        <CodeBlock
          code={`{
  "id": "ext-42",
  "filename": "receipt.jpg",
  "model": "${codeModel}",
  "text": "Extracted receipt text…",
  "took": 8.4,
  "usage": { "prompt_tokens": 1200, "completion_tokens": 310, "total_tokens": 1510 }
}`}
        />
      </div>

      <p className="text-xs text-muted">
        {newlyCreatedKey ? 'The samples above use the key you just created.' : (
          <>Replace <span className="font-mono text-ink">YOUR_API_KEY</span> with a key from the API keys tab.</>
        )}{' '}
        Keep it private and never put it in client-side code that others can see.
      </p>
    </div>
  );
}
