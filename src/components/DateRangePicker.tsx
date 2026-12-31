import React, { useMemo, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  today: string;
  onChange: (start: string, end: string) => void;
}

function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function startOfMonth(year: number, monthIdx: number): string {
  return new Date(Date.UTC(year, monthIdx, 1)).toISOString().slice(0, 10);
}

function daysInMonth(year: number, monthIdx: number): number {
  return new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
}

export const DateRangePicker: React.FC<DateRangePickerProps> = ({ startDate, endDate, today, onChange }) => {
  const [open, setOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(startDate);
  const [draftEnd, setDraftEnd] = useState(endDate);
  const [pickingEnd, setPickingEnd] = useState(false);

  const initialYear = Number(endDate.slice(0, 4)) || new Date().getUTCFullYear();
  const initialMonth = (Number(endDate.slice(5, 7)) || 1) - 1;
  const [viewYear, setViewYear] = useState(initialYear);
  const [viewMonth, setViewMonth] = useState(initialMonth);

  const label = startDate === endDate ? startDate : `${startDate} → ${endDate}`;

  const presets = useMemo(() => {
    const [ty, tm] = today.split('-').map(Number);
    const thisMonthStart = startOfMonth(ty, tm - 1);
    const prevMonthEnd = addDays(thisMonthStart, -1);
    const [py, pm] = prevMonthEnd.split('-').map(Number);
    const prevMonthStart = startOfMonth(py, pm - 1);
    return [
      { label: 'Today', start: today, end: today },
      { label: 'Yesterday', start: addDays(today, -1), end: addDays(today, -1) },
      { label: 'Last 7 days', start: addDays(today, -6), end: today },
      { label: 'Last 14 days', start: addDays(today, -13), end: today },
      { label: 'Last 30 days', start: addDays(today, -29), end: today },
      { label: 'This month', start: thisMonthStart, end: today },
      { label: 'Last month', start: prevMonthStart, end: prevMonthEnd },
    ];
  }, [today]);

  const monthTitle = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(viewYear, viewMonth, 1))
  );
  const firstDow = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay();
  const totalDays = daysInMonth(viewYear, viewMonth);

  const handleOpen = () => {
    setDraftStart(startDate);
    setDraftEnd(endDate);
    setPickingEnd(false);
    setOpen((v) => !v);
  };

  const handleDayClick = (iso: string) => {
    if (!pickingEnd) {
      setDraftStart(iso);
      setDraftEnd(iso);
      setPickingEnd(true);
    } else {
      if (iso < draftStart) {
        setDraftEnd(draftStart);
        setDraftStart(iso);
      } else {
        setDraftEnd(iso);
      }
      setPickingEnd(false);
    }
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={handleOpen}
        className="flex items-center gap-2 rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-sm font-medium text-[#172b4d] shadow-xs hover:bg-slate-50"
      >
        <Calendar className="h-4 w-4 text-[#647184]" />
        <span>{label}</span>
        <ChevronDown className="h-3.5 w-3.5 text-[#647184]" />
      </button>

      {open && (
        <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
      )}
      {open && (
        <div className="absolute right-0 z-50 mt-2 flex w-[min(92vw,460px)] flex-col overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xl sm:flex-row">
          <div className="flex flex-row flex-wrap gap-1 border-b border-[#dfe5ef] bg-slate-50 p-2.5 sm:w-36 sm:flex-col sm:border-r sm:border-b-0">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  onChange(p.start, p.end);
                  setOpen(false);
                }}
                className="rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[#172b4d] hover:bg-white hover:shadow-xs"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex-1 p-3">
            <div className="mb-2 flex items-center justify-between">
              <button type="button" onClick={prevMonth} className="rounded p-1 hover:bg-slate-100" aria-label="Previous month">
                <ChevronLeft className="h-4 w-4 text-[#172b4d]" />
              </button>
              <span className="text-sm font-semibold text-[#172b4d]">{monthTitle}</span>
              <button type="button" onClick={nextMonth} className="rounded p-1 hover:bg-slate-100" aria-label="Next month">
                <ChevronRight className="h-4 w-4 text-[#172b4d]" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-[#647184]">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                <div key={d} className="py-1">{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {Array.from({ length: firstDow }).map((_, i) => (
                <div key={`pad-${i}`} />
              ))}
              {Array.from({ length: totalDays }).map((_, i) => {
                const dayNum = i + 1;
                const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                const isEdge = iso === draftStart || iso === draftEnd;
                const inRange = iso > draftStart && iso < draftEnd;
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => handleDayClick(iso)}
                    className={`rounded-md py-1.5 font-medium transition ${
                      isEdge
                        ? 'bg-[#162849] text-white'
                        : inRange
                          ? 'bg-blue-50 text-[#162849]'
                          : 'text-[#172b4d] hover:bg-slate-100'
                    }`}
                  >
                    {dayNum}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-[#dfe5ef] pt-2.5 text-xs">
              <span className="text-[#647184]">
                {draftStart} → {draftEnd}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-md border border-[#dfe5ef] px-2.5 py-1 font-medium text-[#647184] hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onChange(draftStart, draftEnd);
                    setOpen(false);
                  }}
                  className="rounded-md bg-[#162849] px-3 py-1 font-semibold text-white hover:bg-[#0c1935]"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
