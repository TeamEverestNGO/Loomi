/*
 * Loomi logo mark, animated.
 *   1. The root dot on the right pops in.
 *   2. The stem grows left from the dot and splits into four branches.
 *   3. A new dot grows at the tip of each branch.
 *   4. After that, small dots keep flowing from the root out along the branches.
 * Colour follows the theme: espresso brown #503424 (light), #e4e4e7 (dark).
 * Users with "reduce motion" turned on see the finished logo with no animation.
 */
const BRANCHES = [
  { d: 'M 172 128 C 100 128 108 48 30 48', tip: [30, 48] },
  { d: 'M 172 128 C 112 128 104 94 42 94', tip: [42, 94] },
  { d: 'M 172 128 C 112 128 104 162 38 162', tip: [38, 162] },
  { d: 'M 172 128 C 100 128 108 208 28 208', tip: [28, 208] },
];

const CSS = `
.lm-root { transform-box: fill-box; transform-origin: center; animation: lm-pop .45s cubic-bezier(.34,1.56,.64,1) both; }
.lm-stem { stroke-dasharray: 1; stroke-dashoffset: 1; animation: lm-draw .35s ease-out .35s forwards; }
.lm-branch { stroke-dasharray: 1; stroke-dashoffset: 1; animation: lm-draw .7s cubic-bezier(.4,0,.2,1) forwards; }
.lm-tip { transform-box: fill-box; transform-origin: center; transform: scale(0); animation: lm-pop .5s cubic-bezier(.34,1.56,.64,1) forwards; }
.lm-flow { opacity: 0; animation: lm-fade .3s ease 2.2s forwards; }
@keyframes lm-draw { to { stroke-dashoffset: 0; } }
@keyframes lm-pop { 0% { transform: scale(0); } 100% { transform: scale(1); } }
@keyframes lm-fade { to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .lm-root, .lm-stem, .lm-branch, .lm-tip { animation: none !important; stroke-dashoffset: 0; transform: none; }
  .lm-flow { display: none; }
}
`;

export default function ChandraMark({ size = 56, className = '', label = 'Loomi', flow = true }) {
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox="0 0 256 256"
      className={`inline-block flex-none text-[#503424] dark:text-[#e4e4e7] ${className}`}
    >
      <style>{CSS}</style>
      <g fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round">
        {/* Stem: grows from the root dot towards the split point */}
        <path className="lm-stem" d="M 214 128 H 172" pathLength="1" />
        {/* Branches: grow outwards from the split point */}
        {BRANCHES.map((b, i) => (
          <path key={i} className="lm-branch" d={b.d} pathLength="1" style={{ animationDelay: `${0.65 + i * 0.08}s` }} />
        ))}
      </g>

      {/* Root dot */}
      <circle className="lm-root" cx="226" cy="128" r="14" fill="currentColor" />

      {/* Dots that grow at each branch tip */}
      {BRANCHES.map((b, i) => (
        <circle
          key={i}
          className="lm-tip"
          cx={b.tip[0]}
          cy={b.tip[1]}
          r="11"
          fill="currentColor"
          style={{ animationDelay: `${1.3 + i * 0.1}s` }}
        />
      ))}

      {/* Small dots flowing from the root out along each branch, on a loop */}
      {flow && <g className="lm-flow" fill="currentColor">
        {BRANCHES.map((b, i) => (
          <circle key={i} r="5" opacity="0">
            <animateMotion
              dur="2.4s"
              begin={`${2.2 + i * 0.6}s`}
              repeatCount="indefinite"
              path={`M 214 128 H 172 ${b.d.replace(/^M 172 128 /, '')}`}
              keyPoints="0;1"
              keyTimes="0;1"
              calcMode="spline"
              keySplines=".4 0 .2 1"
            />
            <animate
              attributeName="opacity"
              values="0;.9;.9;0"
              keyTimes="0;.15;.8;1"
              dur="2.4s"
              begin={`${2.2 + i * 0.6}s`}
              repeatCount="indefinite"
            />
            <animate
              attributeName="r"
              values="3;6;3"
              dur="2.4s"
              begin={`${2.2 + i * 0.6}s`}
              repeatCount="indefinite"
            />
          </circle>
        ))}
      </g>}
    </svg>
  );
}
