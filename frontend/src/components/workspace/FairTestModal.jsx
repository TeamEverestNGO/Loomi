import { BookOpen, Sparkles } from 'lucide-react';
import Modal, { ModalBody, ModalFooter } from '../ui/Modal';
import { Button } from '../ui/kit';

const STEPS = [
  {
    title: 'Collect 10 to 20 receipts',
    desc: 'Mix clean prints, wrinkled paper, faint ink and messy handwriting so the test reflects real use.',
  },
  {
    title: 'Upload them all at once',
    desc: 'Drag them onto the window or press Ctrl/⌘ O. All three models read every file in parallel.',
  },
  {
    title: 'Confirm the correct text',
    desc: 'Open each receipt, go to Compare & score and fix the text. “Start from Chandra 2” gives you a draft to correct.',
  },
  {
    title: 'Read the leaderboard',
    desc: 'Models are ranked by CER, WER, number accuracy and speed across every receipt you confirmed.',
  },
];

export default function FairTestModal({ open, onClose, onLoadDemoBenchmark }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="How to run a fair OCR test"
      description="Four steps, about ten minutes."
      icon={BookOpen}>
      <ModalBody>
        <ol>
          {STEPS.map((step, i) => (
            <li key={step.title} className="relative flex gap-4 pb-6 last:pb-0">
              {i < STEPS.length - 1 && (
                <span className="absolute left-[13px] top-8 h-[calc(100%-2rem)] w-px bg-line" aria-hidden="true" />
              )}
              <span
                className="relative z-10 grid h-7 w-7 flex-none place-items-center rounded-full font-mono text-xs font-bold text-accent-ink shadow-sm"
                style={{ background: 'linear-gradient(135deg, rgb(var(--accent)), rgb(var(--gradient-end)))' }}>
                {i + 1}
              </span>
              <div className="min-w-0 pt-0.5">
                <h4 className="text-sm font-bold text-ink">{step.title}</h4>
                <p className="mt-1 text-sm leading-relaxed text-muted">{step.desc}</p>
              </div>
            </li>
          ))}
        </ol>
      </ModalBody>

      <ModalFooter
        note={onLoadDemoBenchmark && (
          <button
            type="button"
            onClick={() => {
              onLoadDemoBenchmark();
              onClose();
            }}
            className="btn-glass px-3.5 py-2 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
            <Sparkles size={13} className="text-marker" />
            Try with demo receipts
          </button>
        )}>
        <Button variant="primary" size="sm" onClick={onClose}>
          Start testing
        </Button>
      </ModalFooter>
    </Modal>
  );
}
