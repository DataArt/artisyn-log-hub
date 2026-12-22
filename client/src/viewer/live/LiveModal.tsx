/**
 * The Live view modal (2026-11-04 otel-live-view): a 90 % × 90 % dialog around `LiveWorkspace`
 * (header, tree, node view, details panel and the poll). Mounted by `LiveNavItem` while `?live=`
 * is in the URL (DD-15). The bare `/embed/live` page (`EmbedLivePage`) renders the same workspace
 * without the Dialog.
 */
import { useRef } from 'react';
import { Dialog, DialogContent } from '../ui/dialog';
import type { LiveEscapeHandler } from './LiveCharts';
import { LiveWorkspace } from './LiveWorkspace';
import { useLiveUrlState } from './useLiveUrlState';

export function LiveModal() {
  const { close } = useLiveUrlState();
  // While a chart tile is enlarged, Esc returns to the grid instead of closing the modal.
  const chartEscapeRef = useRef<LiveEscapeHandler | null>(null);

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent
        className="w-[90vw] h-[90vh] max-w-none p-0 gap-0 flex flex-col overflow-hidden"
        showCloseButton={false}
        aria-describedby={undefined}
        data-testid="live-modal"
        onEscapeKeyDown={(e) => {
          if (chartEscapeRef.current?.()) e.preventDefault();
        }}
      >
        <LiveWorkspace onClose={close} escapeRef={chartEscapeRef} />
      </DialogContent>
    </Dialog>
  );
}
