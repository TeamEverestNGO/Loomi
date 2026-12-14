import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, RotateCcw, ShieldCheck, TriangleAlert, User } from 'lucide-react';
import TemporalLoom from '../brand/TemporalLoom';
import LoomiMark from '../brand/LoomiMark';

/*
  Design note
  -----------
  No card, no outline. The form itself is the Loomi mark. In the logo, four threads converge into one point,
  one thread leaves it, and a dot ends the line. Here:

        ╭──────────── thread wraps over the form ───────────╮
        ──────[ Username ]────────────────────────────────╮ │
        ──────[ Password ]────────────────────────────────┴─●───●   (junction, stem, dot)
        ╰──────────── thread wraps under the form ─────────╯

  One thread passes through the Username field, one through the Password field, and two wrap around the
  form. All four meet at the junction on the right. The animation follows the logo: the dot pops in, a thread
  grows out of it to the junction, the four threads grow out of the junction toward the form, and the
  form fades in as they connect. While signing in, light flows along the threads toward the junction.
*/

const REACH = 150;    // px the threads extend to the left of the form
const JX = 96;        // px from the form's right edge to the junction where the four threads meet
const STEM = 54;      // px from the junction to the dot
const ARCH = 34;      // px the two wrapping threads sit above / below the form

// Every path is drawn outward from the junction / field edge, so the growth animation spreads out from the dot
// and the "light flowing in" while signing in runs the other way, back toward the junction.
function buildPaths({ Wc, Hc, yU, yP }) {
  const Jx = Wc + JX, Jy = Hc / 2, gx = Jx - Wc;
  const tips = [
    { x: -REACH + 16, y: yU - 112 }, // wraps over the form
    { x: -REACH + 36, y: yU - 36 },  // goes through Username
    { x: -REACH + 30, y: yP + 36 },  // goes through Password
    { x: -REACH + 14, y: yP + 112 }, // wraps under the form
  ];
  const wrap = (t, edge) => {
    const dx = Wc * 0.5 - t.x;
    return `M ${Jx} ${Jy} C ${Jx - 60} ${Jy}, ${Wc * 0.75} ${edge}, ${Wc * 0.5} ${edge} C ${Wc * 0.25} ${edge}, ${t.x + 0.45 * dx} ${t.y}, ${t.x} ${t.y}`;
  };
  const right = (y) => `M ${Jx} ${Jy} C ${Jx - 0.5 * gx} ${Jy}, ${Wc + 0.5 * gx} ${y}, ${Wc} ${y}`;
  const left = (t, y) => {
    const dx = -t.x;
    return `M 0 ${y} C ${-0.5 * dx} ${y}, ${t.x + 0.55 * dx} ${t.y}, ${t.x} ${t.y}`;
  };
  return {
    Jx, Jy,
    wrapTop: wrap(tips[0], -ARCH),
    wrapBottom: wrap(tips[3], Hc + ARCH),
    userRight: right(yU), userLeft: left(tips[1], yU),
    passRight: right(yP), passLeft: left(tips[2], yP),
    stem: `M ${Jx + STEM} ${Jy} H ${Jx}`,
    stemOut: `M ${Jx} ${Jy} H ${Jx + STEM}`,
  };
}

const css = `
.ls-rise{animation:ls-up .7s cubic-bezier(.2,.75,.15,1) both}
@keyframes ls-up{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
/* two names for the same shake so it can restart without remounting the form */
.ls-shake-a{animation:ls-shake-a .4s ease-in-out}
.ls-shake-b{animation:ls-shake-b .4s ease-in-out}
@keyframes ls-shake-a{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
@keyframes ls-shake-b{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}

/* ---- the threads ---- */
.lm-svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;filter:drop-shadow(0 2px 8px rgba(3,3,8,.55))}
.lm-t{fill:none;stroke:#f4efe6;stroke-width:4.5;stroke-linecap:round;
  stroke-dasharray:1 2;stroke-dashoffset:1;opacity:0;
  animation:lm-grow var(--d) cubic-bezier(.22,1,.36,1) var(--t) both}
@keyframes lm-grow{0%{stroke-dashoffset:1;opacity:0}2%{opacity:1}100%{stroke-dashoffset:0;opacity:1}}
.lm-dot{position:absolute;width:18px;height:18px;border-radius:50%;background:#f4efe6;pointer-events:none;
  box-shadow:0 0 14px rgba(244,239,230,.5),0 2px 8px rgba(3,3,8,.5);
  transform:translate(-50%,-50%) scale(0);
  animation:lm-dot .5s cubic-bezier(.34,1.56,.64,1) both, lm-breathe 2.8s ease-in-out 3s infinite}
@keyframes lm-dot{from{transform:translate(-50%,-50%) scale(0)}to{transform:translate(-50%,-50%) scale(1)}}
@keyframes lm-breathe{0%,100%{transform:translate(-50%,-50%) scale(1)}50%{transform:translate(-50%,-50%) scale(1.14)}}

/* light flowing along the threads while signing in */
.lm-p{fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-dasharray:.14 2;stroke-dashoffset:-1;opacity:0;
  animation:lm-in 2.2s cubic-bezier(.45,0,.55,1) var(--t) infinite both}
.lm-p.out{animation-name:lm-out}
@keyframes lm-in{0%{stroke-dashoffset:-1;opacity:0}4%{opacity:1}40%{stroke-dashoffset:.14;opacity:1}46%{opacity:0}100%{stroke-dashoffset:.14;opacity:0}}
@keyframes lm-out{0%{stroke-dashoffset:.14;opacity:0}4%{opacity:1}40%{stroke-dashoffset:-1;opacity:1}46%{opacity:0}100%{stroke-dashoffset:-1;opacity:0}}

@media (max-width:700px){.lm-svg,.lm-dot{display:none}}

/* ---- soft, borderless dimming behind the form so text stays readable (no visible box edge) ---- */
.lc-panel{
  position:absolute;inset:-26px -36px;pointer-events:none;
  background:rgba(14,10,8,.34);
  -webkit-backdrop-filter:brightness(.5) saturate(1.15) blur(2px);
  backdrop-filter:brightness(.5) saturate(1.15) blur(2px);
  -webkit-mask-image:linear-gradient(to right,transparent,#000 44px,#000 calc(100% - 44px),transparent),linear-gradient(to bottom,transparent,#000 44px,#000 calc(100% - 44px),transparent);
  -webkit-mask-composite:source-in;
  mask-image:linear-gradient(to right,transparent,#000 44px,#000 calc(100% - 44px),transparent),linear-gradient(to bottom,transparent,#000 44px,#000 calc(100% - 44px),transparent);
  mask-composite:intersect;
  opacity:0;animation:lc-fade .9s ease 1.1s both;
}
.lc-light .lc-panel{background:rgba(24,15,9,.5);-webkit-backdrop-filter:brightness(.4) saturate(1.1) blur(3px);backdrop-filter:brightness(.4) saturate(1.1) blur(3px)}
.lc-light .lm-svg{filter:drop-shadow(0 0 1.5px rgba(40,24,12,.9)) drop-shadow(0 2px 8px rgba(40,24,12,.5))}
.lc-light .lm-dot{box-shadow:0 0 0 1.5px rgba(40,24,12,.7),0 2px 8px rgba(40,24,12,.5)}

.lc-content{position:relative;color:#f4efe6;animation:lc-fade .7s ease 1.3s both}
@keyframes lc-fade{from{opacity:0}to{opacity:1}}
.lc-content h2,.lc-content label,.lc-content p{text-shadow:0 1px 8px rgba(3,3,8,.7)}

/* loom thread divider */
.lc-loom-line{
  position:relative;
  height:1.5px;
  margin:18px 0;
  background:linear-gradient(90deg,transparent,rgba(244,239,230,.4) 14%,rgba(242,201,125,.8) 50%,rgba(244,239,230,.4) 86%,transparent);
  overflow:visible;
}
.lc-loom-line::before,.lc-loom-line::after{
  content:"";
  position:absolute;
  top:50%;
  border-radius:50%;
  transform:translateY(-50%);
}
.lc-loom-line::before{
  left:10%;
  width:5px;
  height:5px;
  background:#f4efe6;
  box-shadow:0 0 8px rgba(244,239,230,.7);
}
.lc-loom-line::after{
  left:10%;
  width:7px;
  height:7px;
  background:#f2c97d;
  box-shadow:0 0 12px 1px rgba(242,201,125,.85);
  animation:lc-thread 3.2s cubic-bezier(.45,.05,.55,.95) infinite;
}
@keyframes lc-thread{
  0%{left:10%;opacity:0;transform:translate(-50%,-50%) scale(.6)}
  15%{opacity:1;transform:translate(-50%,-50%) scale(1)}
  85%{opacity:1;transform:translate(-50%,-50%) scale(1)}
  100%{left:90%;opacity:0;transform:translate(-50%,-50%) scale(.6)}
}
@media (prefers-reduced-motion:reduce){.lc-loom-line::after{animation:none;left:50%;transform:translate(-50%,-50%)}}

/* verified stamp */
.lc-stamp{width:46px;height:46px;display:grid;place-items:center;border-radius:50%;border:2px dashed #f2c97d;color:#f2c97d;background:rgba(232,184,106,.12);box-shadow:0 0 18px -4px rgba(242,201,125,.6)}

/* ---- text ---- */
.lc-title{color:#f4efe6}
.lc-sub{color:rgba(244,239,230,.8)}
.lc-label{color:#f4efe6}
.lc-muted{color:rgba(244,239,230,.72)}

/* ---- inputs: solid enough that the thread never shows through them ---- */
.lc-field{
  width:100%;height:44px;padding-left:40px;
  border-radius:10px;
  background:rgba(12,8,6,.78);
  border:1.5px solid rgba(244,239,230,.55);
  color:#f4efe6;font-size:15px;
  transition:border-color .15s,box-shadow .15s,background .15s;
}
.lc-field::placeholder{color:rgba(244,239,230,.5)}
.lc-field:hover{border-color:rgba(244,239,230,.75)}
.lc-field:focus{outline:none;border-color:#e8b86a;background:rgba(12,8,6,.88);box-shadow:0 0 0 3px rgba(232,184,106,.24)}
.lc-field.bad{border-color:#ff8a7a;box-shadow:0 0 0 3px rgba(255,138,122,.18)}
.lc-field:-webkit-autofill,
.lc-field:-webkit-autofill:hover,
.lc-field:-webkit-autofill:focus{
  -webkit-text-fill-color:#f4efe6;
  caret-color:#f4efe6;
  -webkit-box-shadow:0 0 0 1000px #251b14 inset;
  transition:background-color 9999s ease-out 0s;
}
.lc-icon{position:absolute;left:14px;top:50%;transform:translateY(-50%);color:rgba(244,239,230,.65);pointer-events:none}
.lc-eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:32px;height:32px;display:grid;place-items:center;border-radius:8px;color:rgba(244,239,230,.7);transition:background .15s,color .15s}
.lc-eye:hover{background:rgba(244,239,230,.12);color:#f4efe6}
.lc-eye:focus-visible,.lc-cta:focus-visible,.lc-link:focus-visible{outline:2px solid #e8b86a;outline-offset:2px}

.lc-link{color:#f2c97d;font-size:12px;font-weight:600}
.lc-link:hover{text-decoration:underline}

/* ---- button ---- */
.lc-cta{
  display:flex;align-items:center;justify-content:center;gap:8px;
  width:100%;height:46px;border-radius:10px;
  background:#f4efe6;color:#1a120c;font-weight:700;font-size:15px;
  box-shadow:0 8px 24px -8px rgba(232,184,106,.55);
  transition:background .15s,transform .15s,box-shadow .15s;
}
.lc-cta:hover{background:#fff;box-shadow:0 10px 28px -8px rgba(242,201,125,.8)}
.lc-cta:active{transform:translateY(1px)}

/* ---- error banner ---- */
.lc-alert{background:rgba(40,12,8,.75);border:1px solid rgba(255,138,122,.5);color:#ffc2b8}

@media (prefers-reduced-motion:reduce){
  .ls-rise,.ls-shake-a,.ls-shake-b{animation:none!important}
  .lc-panel,.lc-content{animation:none!important;opacity:1}
  .lm-t{animation:none!important;stroke-dashoffset:0;opacity:1}
  .lm-dot{animation:none!important;transform:translate(-50%,-50%) scale(1)}
  .lm-p{display:none}
}
`;

const REMEMBER_KEY = 'chandra:last-username';

// Follows the app theme by watching the `dark` class on <html>, so this page needs no import from the theme hook.
function useIsDark() {
  const read = () => document.documentElement.classList.contains('dark');
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

const readStorage = (store, key) => {
  try {
    return store.getItem(key) || '';
  } catch {
    return '';
  }
};

/* ---------------------------------- page --------------------------------- */

export default function LoginPage({ onLoginSuccess, recoveryUrl }) {
  const dark = useIsDark();
  const remembered = useMemo(() => readStorage(localStorage, REMEMBER_KEY), []);

  // The intro plays once per browser session. Replay is available at the bottom of the page.
  const [introRun, setIntroRun] = useState(0);
  const [ready] = useState(true);
  const [surging, setSurging] = useState(false);

  const [username, setUsername] = useState(remembered);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [shakeKey, setShakeKey] = useState(0);
  const [geom, setGeom] = useState({ Wc: 400, Hc: 470, yU: 160, yP: 248 });

  const loomRef = useRef(null);
  const userRef = useRef(null);
  const passRef = useRef(null);
  const wrapRef = useRef(null);

  // The threads are drawn in pixels from the real positions of the two fields, so they stay connected
  // when an error message or the caps-lock hint changes the form's height.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    const measure = () => {
      const r = wrap.getBoundingClientRect();
      const u = userRef.current?.getBoundingClientRect();
      const p = passRef.current?.getBoundingClientRect();
      if (!u || !p) return;
      setGeom({
        Wc: Math.round(wrap.offsetWidth),
        Hc: Math.round(wrap.offsetHeight),
        yU: Math.round(u.top - r.top + u.height / 2),
        yP: Math.round(p.top - r.top + p.height / 2),
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, [introRun, error, fieldErrors, capsLock]);

  const replay = () => {
    setIntroRun((n) => n + 1);
    loomRef.current?.replayIntro();
  };

  // Focus the form once it is visible
  useEffect(() => {
    if (ready) (remembered ? passRef : userRef).current?.focus();
  }, [ready, remembered]);

  const fail = (message, fields = {}) => {
    setError(message);
    setFieldErrors(fields);
    setShakeKey((k) => k + 1);
  };

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (loading) return;

    const missing = {};
    if (!username.trim()) missing.username = 'Enter your username or email.';
    if (!password) missing.password = 'Enter your password.';
    if (Object.keys(missing).length) {
      fail(null, missing);
      (missing.username ? userRef : passRef).current?.focus();
      return;
    }

    setLoading(true);
    setError(null);
    setFieldErrors({});

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        const server = data.detail || data.error;
        const message =
          res.status === 401
            ? server || 'Incorrect username or password.'
            : res.status === 403
            ? server || "Your account doesn't have access yet. Ask an admin to add you to the right group."
            : res.status === 429
            ? 'Too many attempts. Wait a minute, then try again.'
            : server || 'Sign-in failed. Please try again.';
        fail(message);
        if (res.status === 401) {
          setPassword('');
          passRef.current?.focus();
        }
        return;
      }

      try {
        if (remember) localStorage.setItem(REMEMBER_KEY, username.trim());
        else localStorage.removeItem(REMEMBER_KEY);
      } catch {}

      loomRef.current?.surge();
      setSurging(true);
      await new Promise((r) => setTimeout(r, 650));
      onLoginSuccess(data.user || { username: data.username, role: data.role });
    } catch {
      fail("Can't reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const clear = (name) => {
    setError(null);
    if (fieldErrors[name]) setFieldErrors((f) => ({ ...f, [name]: undefined }));
  };

  const shakeClass = shakeKey ? (shakeKey % 2 ? 'ls-shake-a' : 'ls-shake-b') : '';
  const P = buildPaths(geom);
  // [path, delay, duration] for the growth. Right-hand parts leave the junction first, then the left parts leave the fields.
  const grow = [
    [P.stem, 0.3, 0.6],
    [P.wrapTop, 0.9, 1.0], [P.userRight, 0.98, 0.7], [P.passRight, 1.06, 0.7], [P.wrapBottom, 1.14, 1.0],
    [P.userLeft, 1.65, 0.7], [P.passLeft, 1.75, 0.7],
  ];
  // [path, delay, direction] for the light that runs while signing in.
  const flow = [
    [P.userLeft, 0, 'in'], [P.passLeft, 0.1, 'in'], [P.wrapTop, 0, 'in'], [P.wrapBottom, 0.1, 'in'],
    [P.userRight, 0.5, 'in'], [P.passRight, 0.6, 'in'], [P.stemOut, 1.1, 'out'],
  ];

  useEffect(() => {
    const id = 'loomi-login-styles';
    if (document.getElementById(id)) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = css;
    document.head.appendChild(style);
    return () => { style.remove(); };
  }, []);

  return (
    <div className={`relative isolate min-h-screen w-full overflow-hidden ${dark ? 'bg-[#030308]' : 'bg-[#c89b6d] lc-light'} text-[#f4efe6] selection:bg-[#e8b86a]/30`}>
      <TemporalLoom ref={loomRef} mode="full" sky={!dark} aria-hidden="true" intro={true} className="!fixed inset-0 z-0 pointer-events-none" />

      <div
        className={`pointer-events-none relative z-10 flex min-h-screen flex-col items-center justify-center px-5 pb-16 pt-20 transition-all duration-500 sm:px-8 ${surging ? 'scale-95 opacity-0' : ''}`}>
        {ready && (
          <div className="ls-rise w-full max-w-[25rem]">
            <div className="pointer-events-auto mb-[76px] text-center">
              <div className="mb-4 flex items-center justify-center gap-2.5">
                <LoomiMark size={52} color={dark ? '#f4efe6' : '#2b1a10'} className={dark ? 'drop-shadow-[0_2px_12px_rgba(3,3,8,0.85)]' : ''} />
                <span className={`font-display text-2xl font-bold tracking-tight ${dark ? 'text-[#f4efe6] drop-shadow-[0_2px_14px_rgba(3,3,8,0.9)]' : 'text-[#2b1a10]'}`}>Loomi</span>
              </div>
            </div>

            <div ref={wrapRef} className={`pointer-events-auto relative ${shakeClass}`}>
              <div className="lc-panel" aria-hidden="true" />

              {/* the logo threads: two wrap around the form, two run through the fields, all meet at the junction */}
              <svg key={`t${introRun}`} className="lm-svg" width={geom.Wc} height={geom.Hc} viewBox={`0 0 ${geom.Wc} ${geom.Hc}`} aria-hidden="true">
                {grow.map(([d, t, dur], i) => (
                  <path key={i} className="lm-t" pathLength="1" d={d} style={{ '--t': `${t}s`, '--d': `${dur}s` }} />
                ))}
                {loading && flow.map(([d, t, dir], i) => (
                  <path key={`p${i}`} className={`lm-p ${dir === 'out' ? 'out' : ''}`} pathLength="1" d={d} style={{ '--t': `${t}s` }} />
                ))}
              </svg>
              <span key={`d${introRun}`} className="lm-dot" aria-hidden="true" style={{ left: P.Jx + STEM, top: P.Jy }} />

              <div className="lc-content py-7">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="lc-title font-display text-2xl font-bold tracking-tight">Welcome back</h2>
                    <p className="lc-sub mt-1 text-sm">Sign in with your Authentik account.</p>
                  </div>
                  <div className="lc-stamp flex-none" aria-hidden="true">
                    <ShieldCheck size={20} />
                  </div>
                </div>

                <div className="lc-loom-line" aria-hidden="true" />

                {error && (
                  <div role="alert" className="lc-alert mb-4 flex items-start gap-2.5 rounded-lg px-3.5 py-3 text-sm">
                    <AlertCircle size={16} className="mt-0.5 flex-none" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="ls-user" className="lc-label text-sm font-semibold">Username or email</label>
                    <div className="relative">
                      <User size={16} className="lc-icon" />
                      <input
                        ref={userRef} id="ls-user" type="text" value={username}
                        onChange={(e) => { setUsername(e.target.value); clear('username'); }}
                        autoComplete="username" autoCapitalize="none" spellCheck={false}
                        aria-invalid={!!fieldErrors.username}
                        aria-describedby={fieldErrors.username ? 'ls-user-err' : undefined}
                        placeholder="you@company.com"
                        className={`lc-field pr-3.5 ${fieldErrors.username ? 'bad' : ''}`}
                      />
                    </div>
                    {fieldErrors.username && <p id="ls-user-err" className="text-xs font-medium text-[#ff9d8f]">{fieldErrors.username}</p>}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="ls-pass" className="lc-label text-sm font-semibold">Password</label>
                      {recoveryUrl && <a href={recoveryUrl} className="lc-link">Forgot password?</a>}
                    </div>
                    <div className="relative">
                      <Lock size={16} className="lc-icon" />
                      <input
                        ref={passRef} id="ls-pass" type={showPassword ? 'text' : 'password'} value={password}
                        onChange={(e) => { setPassword(e.target.value); clear('password'); }}
                        onKeyDown={(e) => setCapsLock(e.getModifierState?.('CapsLock') ?? false)}
                        onKeyUp={(e) => setCapsLock(e.getModifierState?.('CapsLock') ?? false)}
                        onBlur={() => setCapsLock(false)}
                        autoComplete="current-password"
                        aria-invalid={!!fieldErrors.password}
                        aria-describedby={fieldErrors.password ? 'ls-pass-err' : undefined}
                        placeholder="Enter your password"
                        className={`lc-field pr-11 ${fieldErrors.password ? 'bad' : ''}`}
                      />
                      <button
                        type="button" onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}
                        className="lc-eye">
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {fieldErrors.password && <p id="ls-pass-err" className="text-xs font-medium text-[#ff9d8f]">{fieldErrors.password}</p>}
                    {capsLock && (
                      <p className="flex items-center gap-1.5 text-xs font-medium text-[#f4efe6]">
                        <TriangleAlert size={13} className="text-[#f2c97d]" /> Caps Lock is on
                      </p>
                    )}
                  </div>

                  <label className="lc-muted flex cursor-pointer select-none items-center gap-2 text-sm">
                    <input
                      type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)}
                      className="h-4 w-4 rounded"
                      style={{ accentColor: '#e8b86a' }}
                    />
                    Remember my username on this device
                  </label>

                  <button
                    type="submit" disabled={loading}
                    className="lc-cta group disabled:pointer-events-none disabled:opacity-80">
                    {loading ? (
                      <><Loader2 size={16} className="animate-spin" />Signing in…</>
                    ) : (
                      <>Sign in<ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" /></>
                    )}
                  </button>
                </form>

                <div className="lc-loom-line" aria-hidden="true" />
              </div>
            </div>
          </div>
        )}
      </div>

      {ready && (
        <button
          type="button" onClick={replay}
          className={`absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e8b86a] ${dark ? 'text-[#f4efe6]/70 hover:text-[#f4efe6]' : 'text-[#2b1a10]/70 hover:text-[#2b1a10]'}`}>
          <RotateCcw size={11} /> Replay intro
        </button>
      )}
    </div>
  );
}