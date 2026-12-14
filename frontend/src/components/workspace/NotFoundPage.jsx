import { ArrowLeft, Home } from 'lucide-react';
import HangingKeychain3D from '../brand/HangingKeychain3D';
import { Button } from '../ui/kit';

export default function NotFoundPage({ onHome }) {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center justify-end overflow-hidden px-6 pb-10 text-center sm:pb-14">
      <HangingKeychain3D letter="404" cameraZ={4.6} className="!absolute inset-0 h-full w-full" />
      <div className="pointer-events-auto relative z-10 max-w-lg">
        <p className="font-mono text-xs font-bold uppercase tracking-widest text-accent">Error 404</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
          This page is hanging out elsewhere
        </h1>
        <p className="mt-2 text-sm text-ink/80">
          The route you opened doesn&apos;t exist in Loomi. Move your cursor over the charms or head back home.
        </p>
        <div className="mt-5 flex items-center justify-center gap-3">
          <Button icon={Home} onClick={onHome}>Back to Loomi</Button>
          <Button variant="outline" icon={ArrowLeft} onClick={() => window.history.back()}>Go back</Button>
        </div>
      </div>
    </div>
  );
}
