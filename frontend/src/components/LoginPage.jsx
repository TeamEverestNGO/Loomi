import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, RotateCcw, ShieldCheck, TriangleAlert, User } from 'lucide-react';
import LoginArchScene from './LoginArchScene';

const css = `
.ls-rise{animation:ls-up .7s cubic-bezier(.2,.75,.15,1) both}
@keyframes ls-up{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
.ls-shake{animation:ls-shake .4s ease-in-out}
@keyframes ls-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
@media (prefers-reduced-motion:reduce){.ls-rise,.ls-shake{animation:none!important}}
`;

const fieldBase = 'glass-input !h-11 !pl-10';
const fieldOk = '';
const fieldBad = '!shadow-[inset_0_0_0_1.5px_rgb(var(--danger)/0.8)]';

const REMEMBER_KEY = 'chandra:last-username';
const INTRO_KEY = 'chandra:intro-seen';

const readStorage = (store, key) => {
  try {
    return store.getItem(key) || '';
  } catch {
    return '';
  }
};

/* ---------------------------------- page --------------------------------- */

export default function LoginPage({ onLoginSuccess, recoveryUrl }) {
  const remembered = useMemo(() => readStorage(localStorage, REMEMBER_KEY), []);

  // The intro plays once per browser session. Replay is available at the bottom of the page.
  const [introRun, setIntroRun] = useState(0);
  const [instant, setInstant] = useState(() => !!readStorage(sessionStorage, INTRO_KEY));
  const [ready, setReady] = useState(false);

  const [username, setUsername] = useState(remembered);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [shakeKey, setShakeKey] = useState(0);

  const userRef = useRef(null);
  const passRef = useRef(null);

  const handleReady = () => {
    setReady(true);
    try {
      sessionStorage.setItem(INTRO_KEY, '1');
    } catch {}
  };

  const replay = () => {
    setReady(false);
    setInstant(false);
    setIntroRun((n) => n + 1);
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

  return (
    <div className="relative isolate min-h-screen w-full overflow-hidden bg-canvas text-ink selection:bg-accent/25">
      <div aria-hidden="true" className="hv-backdrop" />
      <style>{css}</style>

      {/* Intro: receipts build an arch, then open into an arc behind the form */}
      <LoginArchScene key={introRun} instant={instant} onReady={handleReady} />

      {/* The form stays hidden until the intro hands over; empty space still passes drags to the arc */}
      <div
        className="pointer-events-none relative z-10 flex min-h-screen flex-col items-center justify-center px-5 pb-16 pt-24 sm:px-8"
        style={{ visibility: ready ? 'visible' : 'hidden' }}>
        {ready && (
          <div className="ls-rise w-full max-w-md">
            <div className="pointer-events-auto mb-5 text-center">
              <h1 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">
                Documents in, structured data out.
              </h1>
              <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
                Chandra reads receipts, invoices and forms, then returns clean text your apps can use right away.
              </p>
            </div>

            <div
              key={shakeKey}
              className={`hv-glass-card pointer-events-auto !rounded-[26px] p-6 sm:p-8 ${
                shakeKey ? 'ls-shake' : ''
              }`}>
              <div className="mb-6 flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold tracking-tight">Welcome back</h2>
                  <p className="mt-1 text-sm text-muted">Sign in with your Authentik account.</p>
                </div>
                <div className="ai-avatar h-10 w-10 flex-none">
                  <ShieldCheck size={19} />
                </div>
              </div>

              {error && (
                <div role="alert" className="mb-4 flex items-start gap-2.5 rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger">
                  <AlertCircle size={16} className="mt-0.5 flex-none" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="ls-user" className="text-sm font-semibold">Username or email</label>
                  <div className="relative">
                    <User size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                    <input
                      ref={userRef} id="ls-user" type="text" value={username}
                      onChange={(e) => { setUsername(e.target.value); clear('username'); }}
                      autoComplete="username" autoCapitalize="none" spellCheck={false}
                      aria-invalid={!!fieldErrors.username}
                      aria-describedby={fieldErrors.username ? 'ls-user-err' : undefined}
                      placeholder="you@company.com"
                      className={`${fieldBase} pr-3.5 ${fieldErrors.username ? fieldBad : fieldOk}`}
                    />
                  </div>
                  {fieldErrors.username && <p id="ls-user-err" className="text-xs font-medium text-danger">{fieldErrors.username}</p>}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="ls-pass" className="text-sm font-semibold">Password</label>
                    {recoveryUrl && <a href={recoveryUrl} className="text-xs font-medium text-accent hover:underline">Forgot password?</a>}
                  </div>
                  <div className="relative">
                    <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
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
                      className={`${fieldBase} pr-11 ${fieldErrors.password ? fieldBad : fieldOk}`}
                    />
                    <button
                      type="button" onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}
                      className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-muted transition-colors hover:bg-sunk hover:text-ink">
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {fieldErrors.password && <p id="ls-pass-err" className="text-xs font-medium text-danger">{fieldErrors.password}</p>}
                  {capsLock && (
                    <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
                      <TriangleAlert size={13} className="text-danger" /> Caps Lock is on
                    </p>
                  )}
                </div>

                <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-muted">
                  <input
                    type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)}
                    className="h-4 w-4 rounded border-line accent-[rgb(var(--accent))]"
                  />
                  Remember my username on this device
                </label>

                <button
                  type="submit" disabled={loading}
                  className="btn-primary group h-11 w-full text-sm disabled:pointer-events-none disabled:opacity-70">
                  {loading ? (
                    <><Loader2 size={16} className="animate-spin" />Signing in…</>
                  ) : (
                    <>Sign in<ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" /></>
                  )}
                </button>
              </form>
            </div>

            <p className="pointer-events-auto mt-5 flex items-center justify-center gap-1.5 text-center text-xs text-muted">
              <ShieldCheck size={13} className="text-ok" />
              Protected by Authentik single sign-on. Need access? Ask your team admin.
            </p>
          </div>
        )}
      </div>

      {ready && (
        <button
          type="button" onClick={replay}
          className="absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-muted transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
          <RotateCcw size={11} /> Replay intro
        </button>
      )}
    </div>
  );
}