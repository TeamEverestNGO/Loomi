import LoomiMark from '../brand/LoomiMark';

export const wantsImage = (text) =>
  /\b(generate|create|draw|make|design)\b.{0,40}\b(image|picture|photo|logo|poster|illustration|wallpaper)\b/i.test(text || '');

const CSS = `
.igCard{position:relative;width:100%;max-width:448px;aspect-ratio:16/9;overflow:hidden;border-radius:16px;border:1px solid rgba(128,128,128,.25);background:rgba(128,128,128,.08)}
.igDots,.igGlow{position:absolute;inset:0;background-image:radial-gradient(circle,currentColor 1.2px,transparent 1.8px);background-size:18px 18px}
.igDots{opacity:.14}
.igGlow{opacity:.8;
  -webkit-mask:radial-gradient(closest-side,#000,transparent) no-repeat 0 50%/45% 80%;
  mask:radial-gradient(closest-side,#000,transparent) no-repeat 0 50%/45% 80%;
  animation:igDrift 5s ease-in-out infinite}
.igSweep{position:absolute;inset:0;background:linear-gradient(105deg,transparent 35%,rgba(255,255,255,.35) 50%,transparent 65%);animation:igSweep 2.4s ease-in-out infinite}
.igCenter{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px}
.igIconWrap{position:relative;display:grid;place-items:center;width:42px;height:42px}
.igRing{position:absolute;inset:0;border-radius:12px;border:1.5px solid currentColor;animation:igRing 1.8s ease-out infinite}
.igIcon{animation:igTwinkle 1.8s ease-in-out infinite}
.igDot{animation:igBlink 1.2s infinite}
@keyframes igDrift{0%,100%{-webkit-mask-position:0 20%;mask-position:0 20%}25%{-webkit-mask-position:55% 90%;mask-position:55% 90%}50%{-webkit-mask-position:100% 25%;mask-position:100% 25%}75%{-webkit-mask-position:45% 0;mask-position:45% 0}}
@keyframes igSweep{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
@keyframes igRing{from{opacity:.5;transform:scale(1)}to{opacity:0;transform:scale(1.8)}}
@keyframes igTwinkle{50%{transform:scale(1.25) rotate(12deg)}}
@keyframes igBlink{0%,100%{opacity:.2}40%{opacity:1}}
@media (prefers-reduced-motion:reduce){.igGlow,.igRing,.igIcon,.igDot{animation:none}.igSweep,.igRing{display:none}}
`;

const LAYOUT_RES = {
  square: '1024 × 1024',
  mobile: '768 × 1344',
  portrait: '896 × 1152',
  landscape: '1344 × 896',
};

export default function ImageCreation({ prompt, resolution, layout }) {
  const badge = resolution || (layout && LAYOUT_RES[layout]) || '1024 × 1024';
  return (
    <div className="w-full max-w-md text-ink">
      <style>{CSS}</style>
      <div className="igCard">
        <span className="igDots" aria-hidden />
        <span className="igGlow" aria-hidden />
        <span className="igSweep" aria-hidden />
        {badge && (
          <span className="absolute right-3 top-3 rounded-lg border border-line bg-surface/90 px-2.5 py-1 font-mono text-[11px] font-semibold">
            {badge}
          </span>
        )}
        <div className="igCenter" role="status">
          <span className="igIconWrap" aria-hidden>
            <span className="igRing" />
            <span className="relative grid h-full w-full place-items-center rounded-xl border border-line bg-surface">
              <LoomiMark size={24} className="igIcon" />
            </span>
          </span>
          <span className="text-[13px] font-semibold">
            Generating image
            {[0, 1, 2].map((i) => (
              <span key={i} aria-hidden className="igDot" style={{ animationDelay: `${i * 0.2}s` }}>.</span>
            ))}
          </span>
        </div>
      </div>
      {prompt && <p className="mt-2 line-clamp-2 text-[13px] text-muted">“{prompt}”</p>}
    </div>
  );
}

export { ImageCreation as ImageGeneration };