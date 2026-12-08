import { useEffect, useRef, useState } from 'react';
import {
  BookOpen, ChevronRight, Database, HelpCircle, Key, LogOut, Moon, Settings, ShieldCheck, SlidersHorizontal, Sun, User,
} from 'lucide-react';
import Modal, { ModalBody } from '../ui/Modal';
import { Switch } from '../ui/kit';
import { focus } from './sidebarHelpers';

const TABS = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'account', label: 'Account', icon: User },
  { id: 'developer', label: 'Developer', icon: Key },
];

function Row({ icon: Icon, title, desc, children, onClick, danger }) {
  const body = (
    <>
      {Icon && (
        <span className={`grid h-8 w-8 flex-none place-items-center rounded-lg bg-ink/[0.05] ${danger ? 'text-danger' : 'text-muted'}`}>
          <Icon size={16} />
        </span>
      )}
      <span className="min-w-0 flex-1 text-left">
        <span className={`block truncate text-[13px] font-medium ${danger ? 'text-danger' : 'text-ink'}`}>{title}</span>
        {desc && <span className="mt-0.5 block text-xs leading-snug text-muted">{desc}</span>}
      </span>
      {children}
    </>
  );
  const base = 'flex w-full items-center gap-3 rounded-xl border border-line/60 bg-surface px-3 py-2.5';
  return onClick ? (
    <button type="button" onClick={onClick} className={`${base} transition-colors hover:bg-ink/[0.04] ${focus}`}>
      {body}
      <ChevronRight size={14} className="flex-none text-muted" />
    </button>
  ) : (
    <div className={base}>{body}</div>
  );
}

function Group({ title, children }) {
  return (
    <section className="space-y-2">
      {title && <h3 className="px-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</h3>}
      {children}
    </section>
  );
}

export default function SettingsModal({
  open, onClose, user, isAdmin, dark, onToggleTheme, statusText = 'Checking…',
  onOpenApiKeys, onOpenDatabase, onOpenShortcuts, onOpenFairTest, onLogout, initialTab = 'general',
}) {
  const [tab, setTab] = useState(initialTab);
  const tablistRef = useRef(null);

  useEffect(() => { if (open) setTab(initialTab); }, [open, initialTab]);

  const go = (fn) => () => { onClose?.(); fn?.(); };
  const initials = (user?.username || 'TE').slice(0, 2).toUpperCase();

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
      <ModalBody flush className="flex flex-col sm:h-[480px] sm:flex-row">
        <div
          ref={tablistRef}
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          onKeyDown={onTabKey}
          className="flex flex-none gap-1 overflow-x-auto border-b border-line/60 p-2 sm:w-48 sm:flex-col sm:overflow-visible sm:border-b-0 sm:border-r">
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
                className={`flex flex-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${focus} ${
                  active ? 'bg-ink/[0.07] text-ink' : 'text-muted hover:bg-ink/[0.04] hover:text-ink'
                }`}>
                <t.icon size={14} /> {t.label}
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          id={`settings-panel-${tab}`}
          aria-labelledby={`settings-tab-${tab}`}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 [scrollbar-width:thin]">
          {tab === 'general' && (
            <>
              <Group title="Appearance">
                <Row icon={dark ? Moon : Sun} title="Dark theme" desc="Switch between light and dark appearance.">
                  <Switch checked={!!dark} onChange={() => onToggleTheme?.()} label="Dark theme" />
                </Row>
              </Group>
              <Group title="Help">
                {onOpenShortcuts && (
                  <Row icon={HelpCircle} title="Keyboard shortcuts" desc="See every shortcut available in the app." onClick={go(onOpenShortcuts)} />
                )}
                {onOpenFairTest && (
                  <Row icon={BookOpen} title="Fair test guide" desc="How to compare models fairly." onClick={go(onOpenFairTest)} />
                )}
              </Group>
            </>
          )}

          {tab === 'account' && (
            <>
              <Group>
                <div className="flex items-center gap-3 rounded-xl border border-line/60 bg-surface p-3">
                  <span className="grid h-12 w-12 flex-none place-items-center rounded-full bg-ink/85 text-[15px] font-semibold text-surface">{initials}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{user?.username || 'Account'}</p>
                    <p className="truncate text-xs text-muted">{user?.email || 'No email on file'}</p>
                  </div>
                  <span className="flex-none rounded-md bg-ink/[0.06] px-2 py-0.5 text-[11px] font-medium capitalize text-muted">{user?.role || 'user'}</span>
                </div>
              </Group>
              <Group title="Service">
                <Row icon={ShieldCheck} title="Authentication" desc="Signed in with Authentik." />
                <Row title="Chandra 2" desc={`Model status: ${statusText.toLowerCase()}`} />
              </Group>
              <Group>
                <Row icon={LogOut} title="Sign out" desc="End your session on this device." danger onClick={go(onLogout)} />
              </Group>
            </>
          )}

          {tab === 'developer' && (
            <Group title="Developer">
              <Row icon={Key} title="API keys" desc="Create and manage keys for the Chandra API." onClick={go(onOpenApiKeys)} />
              {isAdmin && (
                <Row icon={Database} title="Database & Cloud" desc="Storage, backups and cloud configuration." onClick={go(onOpenDatabase)} />
              )}
            </Group>
          )}
        </div>
      </ModalBody>
    </Modal>
  );
}
