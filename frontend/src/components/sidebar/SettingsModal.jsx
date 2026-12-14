import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight, ChevronRight, Database, Key, LogOut, Moon,
  Settings, SlidersHorizontal, Sun, User,
} from 'lucide-react';
import Modal, { ModalBody } from '../ui/Modal';
import SunMoonThemeToggle from '../brand/SunMoonThemeToggle';
import { focus } from './sidebarHelpers';

const TABS = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, desc: 'Theme and display preferences.' },
  { id: 'account', label: 'Account', icon: User, desc: 'Profile and session controls.' },
  { id: 'developer', label: 'Developer', icon: Key, desc: 'API access and database tools.' },
];

function Row({ icon: Icon, title, desc, children, onClick, danger, external }) {
  const body = (
    <>
      {Icon && (
        <span
          className={`grid h-9 w-9 flex-none place-items-center rounded-xl border border-line/40 ${
            danger ? 'bg-danger/10 text-danger' : 'bg-sunk/70 text-ink/75'
          }`}>
          <Icon size={16} />
        </span>
      )}
      <span className="min-w-0 flex-1 text-left">
        <span className={`block truncate text-[13.5px] font-semibold ${danger ? 'text-danger' : 'text-ink'}`}>{title}</span>
        {desc && <span className="mt-0.5 block text-xs leading-snug text-muted">{desc}</span>}
      </span>
      {children}
    </>
  );
  const base = 'flex w-full items-center gap-3.5 rounded-2xl border border-line/60 bg-surface/85 px-3.5 py-3 shadow-sm';
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={`${base} transition-all hover:border-accent/40 hover:bg-surface ${focus}`}>
      {body}
      {external ? (
        <ArrowUpRight size={15} className="flex-none text-muted" />
      ) : (
        <ChevronRight size={15} className="flex-none text-muted" />
      )}
    </button>
  ) : (
    <div className={base}>{body}</div>
  );
}

function Group({ title, children }) {
  return (
    <section className="space-y-2.5">
      {title && (
        <h3 className="px-1 text-[11px] font-bold uppercase tracking-wider text-muted/85">{title}</h3>
      )}
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export default function SettingsModal({
  open, onClose, user, isAdmin, dark, onToggleTheme,
  onOpenApiKeys, onOpenDatabase, onLogout, initialTab = 'general',
}) {
  const [tab, setTab] = useState(initialTab);
  const tablistRef = useRef(null);

  useEffect(() => {
    if (open) setTab(TABS.some((t) => t.id === initialTab) ? initialTab : 'general');
  }, [open, initialTab]);

  const go = (fn) => () => {
    onClose?.();
    fn?.();
  };

  const initials = (user?.username || 'TE').slice(0, 2).toUpperCase();
  const activeTab = TABS.find((t) => t.id === tab) ?? TABS[0];

  const onTabKey = (e) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    const dir = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    const next = TABS[(i + dir + TABS.length) % TABS.length];
    setTab(next.id);
    requestAnimationFrame(() => tablistRef.current?.querySelector(`#settings-tab-${next.id}`)?.focus());
  };

  return (
    <Modal open={open} onClose={onClose} size="lg" title="Settings" icon={Settings}>
      <ModalBody flush className="flex flex-col sm:h-[420px] sm:flex-row">
        {/* Left navigation rail */}
        <div
          ref={tablistRef}
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          onKeyDown={onTabKey}
          className="flex flex-none gap-1 overflow-x-auto border-b border-line/60 bg-sunk/35 p-2.5 sm:w-52 sm:flex-col sm:overflow-visible sm:border-b-0 sm:border-r">
          {TABS.map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                id={`settings-tab-${t.id}`}
                role="tab"
                aria-selected={active}
                aria-controls={`settings-panel-${t.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(t.id)}
                className={`relative flex flex-none items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-all ${focus} ${
                  active
                    ? 'bg-surface text-ink shadow-sm ring-1 ring-line/60'
                    : 'text-muted hover:bg-surface/50 hover:text-ink'
                }`}>
                {active && (
                  <span
                    aria-hidden="true"
                    className="hidden h-4 w-[3px] rounded-full bg-accent sm:block"
                  />
                )}
                <t.icon size={15} className={active ? 'text-accent' : 'text-muted'} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right content panel */}
        <div
          role="tabpanel"
          id={`settings-panel-${tab}`}
          aria-labelledby={`settings-tab-${tab}`}
          className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6 [scrollbar-width:thin]">
          <header className="mb-5 border-b border-line/50 pb-3.5">
            <h3 className="font-display text-base font-bold tracking-tight text-ink">{activeTab.label}</h3>
            <p className="mt-0.5 text-xs text-muted">{activeTab.desc}</p>
          </header>

          <div key={tab} className="space-y-5 animate-fadeIn">
            {tab === 'general' && (
              <Group title="Appearance">
                <Row
                  icon={dark ? Moon : Sun}
                  title="Theme"
                  desc={dark ? 'Dark mode — monochrome space & stone grey' : 'Light mode — warm sand & espresso'}>
                  <SunMoonThemeToggle
                    theme={dark ? 'dark' : 'light'}
                    onThemeChange={(next) => {
                      if ((next === 'dark') !== !!dark) onToggleTheme?.();
                    }}
                    size={38}
                  />
                </Row>
              </Group>
            )}

            {tab === 'account' && (
              <>
                <Group>
                  <div className="flex items-center gap-3.5 rounded-2xl border border-line/60 bg-surface/90 p-4 shadow-sm">
                    <span
                      className="grid h-12 w-12 flex-none place-items-center rounded-2xl text-[15px] font-bold text-accent-ink shadow-sm"
                      style={{ background: 'var(--hv-gradient)' }}>
                      {initials}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-ink">{user?.username || 'Account'}</p>
                      <p className="truncate text-xs text-muted">{user?.email || 'No email on file'}</p>
                    </div>
                    <span className="flex-none rounded-lg border border-line/60 bg-sunk/70 px-2.5 py-1 text-[11px] font-semibold capitalize text-ink/80">
                      {user?.role || 'user'}
                    </span>
                  </div>
                </Group>
                <Group>
                  <Row
                    icon={LogOut}
                    title="Sign out"
                    desc="End your session on this device."
                    danger
                    onClick={go(onLogout)}
                  />
                </Group>
              </>
            )}

            {tab === 'developer' && (
              <Group title="Workspace tools">
                <Row
                  icon={Key}
                  title="API keys"
                  desc="Create and manage keys for the Chandra API."
                  external
                  onClick={go(onOpenApiKeys)}
                />
                {isAdmin && (
                  <Row
                    icon={Database}
                    title="Database"
                    desc="Inspect extractions, API keys, and users."
                    external
                    onClick={go(onOpenDatabase)}
                  />
                )}
              </Group>
            )}
          </div>
        </div>
      </ModalBody>
    </Modal>
  );
}
