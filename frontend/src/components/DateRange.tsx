import { CalendarDays, X } from 'lucide-react';
import { inputCls } from './forms';

/**
 * Labelled "From – To" date filter. Both ends are optional and inclusive; leaving one empty means "no limit".
 * Dates are interpreted as station-local days by the server.
 */
export function DateRange({
  from,
  to,
  onChange,
  label = 'Date range',
  className,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  label?: string;
  className?: string;
}) {
  const active = !!(from || to);
  return (
    <fieldset className={className}>
      <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600">
        <CalendarDays className="size-3.5" aria-hidden /> {label}
        <span className="font-normal text-slate-400">(optional – leave empty for all dates)</span>
      </legend>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <span className="w-9 shrink-0">From</span>
          <input type="date" aria-label={`${label} from`} className={`${inputCls} w-auto`} value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to })} />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <span className="w-5 shrink-0">To</span>
          <input type="date" aria-label={`${label} to`} className={`${inputCls} w-auto`} value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} />
        </label>
        {active && (
          <button type="button" onClick={() => onChange({ from: '', to: '' })} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-orange-700 hover:bg-orange-50">
            <X className="size-3.5" /> Clear dates
          </button>
        )}
      </div>
    </fieldset>
  );
}
