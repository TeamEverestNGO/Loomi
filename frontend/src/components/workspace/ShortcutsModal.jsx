import { Keyboard } from 'lucide-react';
import Modal, { ModalBody, ModalFooter } from '../ui/Modal';
import { Button } from '../ui/kit';

export default function ShortcutsModal({ open, onClose }) {
  const shortcuts = [
    { key: '⌘ / Ctrl + O', desc: 'Open file picker to upload documents' },
    { key: '⌘ / Ctrl + V', desc: 'Paste image or screenshot directly from clipboard' },
    { key: '1 – 6', desc: 'Switch view tabs (Document, Markdown, Tables, Plain Text, JSON, Raw)' },
    { key: 'O', desc: 'Toggle bounding-box visual outlines on the scan' },
    { key: 'R', desc: 'Rotate document image clockwise by 90°' },
    { key: 'Shift + R', desc: 'Rotate document image counter-clockwise' },
    { key: '+ / -', desc: 'Zoom in / Zoom out on scan image' },
    { key: '0', desc: 'Reset zoom to 100% / Fit width' },
    { key: '?', desc: 'Toggle this keyboard shortcuts dialog' },
    { key: 'Esc', desc: 'Close dialogs or clear selection' },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="Keyboard Shortcuts"
      description="Navigate and analyze documents with lightning speed"
      icon={Keyboard}>
      <ModalBody>
        <div className="divide-y divide-white/40 dark:divide-white/10">
          {shortcuts.map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-4 py-2.5 text-sm">
              <span className="text-muted">{s.desc}</span>
              <kbd className="flex-none rounded-lg border border-white/60 bg-white/45 px-2.5 py-1 font-mono text-xs font-medium text-ink shadow-sm dark:border-white/15 dark:bg-white/10">
                {s.key}
              </kbd>
            </div>
          ))}
        </div>
      </ModalBody>

      <ModalFooter>
        <Button variant="primary" size="sm" onClick={onClose}>
          Got it
        </Button>
      </ModalFooter>
    </Modal>
  );
}
