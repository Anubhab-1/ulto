import type { PartRecord, TrayGridConfig } from '../../types/models';
import { rowLetter, trayCellCodes } from '../../utils/mathUtils';
import { PART_TYPE_LABELS } from '../common/stepMeta';

interface TrayGridVisualizerProps {
  config: TrayGridConfig;
  parts: PartRecord[];
  selectedCell: string | null;
  highlightCell: string | null;
  onSelectCell: (code: string) => void;
}

/** Interactive physical organizer tray: rows A–B, columns 1–4 by default. */
export function TrayGridVisualizer({ config, parts, selectedCell, highlightCell, onSelectCell }: TrayGridVisualizerProps) {
  const cells = trayCellCodes(config.rows, config.cols);
  const byCell = new Map<string, PartRecord[]>();
  for (const part of parts) {
    const list = byCell.get(part.trayCellCode) ?? [];
    list.push(part);
    byCell.set(part.trayCellCode, list);
  }

  return (
    <div className="overflow-x-auto">
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: `1.5rem repeat(${config.cols}, minmax(96px, 1fr))` }}
        role="grid"
        aria-label="Hardware organizer tray grid"
      >
        {/* Column headers */}
        <div aria-hidden="true" />
        {Array.from({ length: config.cols }, (_, c) => (
          <div key={`col-${c}`} className="pb-1 text-center text-xs font-bold tracking-wide text-muted">
            {c + 1}
          </div>
        ))}

        {Array.from({ length: config.rows }, (_, r) => {
          const letter = rowLetter(r);
          return (
            <div key={`row-${letter}`} className="contents">
              <div className="flex items-center justify-center text-xs font-bold text-muted">{letter}</div>
              {Array.from({ length: config.cols }, (_, c) => {
                const code = `${letter}${c + 1}`;
                const cellParts = byCell.get(code) ?? [];
                const occupied = cellParts.length > 0;
                const selected = selectedCell === code;
                const highlighted = highlightCell === code;
                const first = cellParts[0];
                const totalQty = cellParts.reduce((sum, p) => sum + (p.quantity ?? 0), 0);
                return (
                  <button
                    key={code}
                    type="button"
                    role="gridcell"
                    aria-pressed={selected}
                    aria-label={`Tray cell ${code}: ${occupied ? cellParts.map((p) => `${p.quantity ?? ''} ${p.label}`).join(', ') : 'empty'}`}
                    onClick={() => onSelectCell(code)}
                    className={`relative flex min-h-24 flex-col items-start gap-1 rounded-xl border-2 p-2 text-left transition-all ${
                      selected
                        ? 'border-accent bg-accent/10 shadow-md'
                        : highlighted
                          ? 'border-accent/70 bg-accent/5 shadow-[0_0_0_3px_rgba(235,101,52,0.25)]'
                          : occupied
                            ? 'border-line bg-white hover:border-accent/50 hover:bg-accent/5'
                            : 'border-dashed border-line bg-card/60 hover:border-muted/40'
                    }`}
                  >
                    <span className={`text-xs font-extrabold ${occupied ? 'text-ink' : 'text-muted'}`}>{code}</span>
                    {occupied && first ? (
                      <>
                        <span className="line-clamp-2 text-xs font-semibold leading-tight text-ink">{first.label}</span>
                        <span className="mt-auto flex flex-wrap items-center gap-1">
                          {totalQty > 0 ? (
                            <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">{totalQty}x</span>
                          ) : null}
                          <span className="rounded-full bg-card px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                            {PART_TYPE_LABELS[first.partType]}
                          </span>
                          {cellParts.length > 1 ? (
                            <span className="rounded-full bg-ink px-1.5 py-0.5 text-[10px] font-bold text-white">+{cellParts.length - 1}</span>
                          ) : null}
                        </span>
                      </>
                    ) : (
                      <span className="mt-auto text-[11px] text-muted/70">Empty</span>
                    )}
                    {cellParts.some((p) => p.reconciledInReassembly) ? (
                      <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-success" title="Reconciled in reassembly" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      {cells.length > 0 ? (
        <p className="mt-2 text-[11px] text-muted">
          Green dot = reconciled during reassembly. Tap a cell to see its parts and origin step. Tap a timeline step to
          light up its cell here.
        </p>
      ) : null}
    </div>
  );
}
