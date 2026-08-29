import React, { useState, useEffect } from 'react';
import { Loader2, Search, Train, Info, Zap, Clock, X } from 'lucide-react';
import { toast } from 'sonner';

type StationEntry = {
  stationCode: string;
  stationName: string;
  scheduledArrival?: string;
  scheduledDeparture?: string;
  actualArrival?: string;
  actualDeparture?: string;
  dayCount?: number;
  delay?: string | number;
};

type TrainStatusData = {
  trainName?: string;
  trainNo?: string;
  date?: string;
  disclaimer?: string;
  currentStatus?: string;
  stations?: StationEntry[];
  [key: string]: any;
};

type ApiResult = {
  source: 'railkit' | 'gemini-fallback';
  data: TrainStatusData;
};

type RecentSearch = { trainNo: string; trainName?: string; date: string };

const RECENT_KEY = 'ta-recent-trains';
const MAX_RECENT = 5;

function saveRecent(entry: RecentSearch) {
  const prev: RecentSearch[] = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
  const filtered = prev.filter(r => !(r.trainNo === entry.trainNo && r.date === entry.date));
  const next = [entry, ...filtered].slice(0, MAX_RECENT);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
}

function loadRecent(): RecentSearch[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); }
  catch { return []; }
}

function toApiDate(isoDate: string) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-');
  return `${d}-${m}-${y}`;
}

function toInputDate(ddmmyyyy: string) {
  if (!ddmmyyyy) return '';
  const [d, m, y] = ddmmyyyy.split('-');
  return `${y}-${m}-${d}`;
}

export function TrainStatusChecker() {
  const [trainNo, setTrainNo] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ApiResult | null>(null);
  const [recents, setRecents] = useState<RecentSearch[]>([]);

  useEffect(() => { setRecents(loadRecent()); }, []);

  const handleCheck = async (overrideTrainNo?: string, overrideDate?: string) => {
    const tn = overrideTrainNo ?? trainNo;
    const dt = overrideDate ?? toApiDate(dateInput);
    if (!tn || !dt) {
      toast.error('Please enter both Train Number and Date');
      return;
    }
    setLoading(true);
    setResult(null);
    try {
      const response = await fetch(`/api/train-status?trainNo=${encodeURIComponent(tn)}&date=${encodeURIComponent(dt)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to fetch train status');
      setResult(data);
      const entry: RecentSearch = { trainNo: tn, date: dt, trainName: data.data?.trainName };
      saveRecent(entry);
      setRecents(loadRecent());
      if (data.source === 'gemini-fallback') {
        toast.warning('RailKit quota exhausted — showing Gemini AI estimate.');
      } else {
        toast.success('Train status retrieved!');
      }
    } catch (error: any) {
      toast.error(error.message || 'Error checking train status');
    } finally {
      setLoading(false);
    }
  };

  const removeRecent = (idx: number) => {
    const updated = recents.filter((_, i) => i !== idx);
    setRecents(updated);
    localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
  };

  const d = result?.data;
  const stations: StationEntry[] = d?.stations ?? [];

  return (
    <div className="bg-white dark:bg-slate-900 p-6 rounded-xl border border-neutral-200 dark:border-slate-800 shadow-sm mt-8">
      <div className="flex items-center gap-2 mb-1">
        <Train className="w-5 h-5 text-indigo-600" />
        <h3 className="font-semibold text-lg text-neutral-800 dark:text-neutral-100">Check Train Running Status</h3>
      </div>
      <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-5">
        TA bill बनाते समय ट्रेन की असली arrival/departure टाइम वेरीफाई करें।
      </p>
      <div className="flex flex-col sm:flex-row gap-4 mb-4">
        <div className="flex-1">
          <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1">Train Number</label>
          <input
            type="text"
            className="w-full px-3 py-2 border border-neutral-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
            placeholder="e.g. 12345"
            value={trainNo}
            onChange={(e) => setTrainNo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCheck()}
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1">Journey Date</label>
          <input
            type="date"
            className="w-full px-3 py-2 border border-neutral-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
            value={dateInput}
            onChange={(e) => setDateInput(e.target.value)}
          />
        </div>
        <div className="flex items-end">
          <button
            onClick={() => handleCheck()}
            disabled={loading}
            className="w-full sm:w-auto flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 shadow-sm"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Check
          </button>
        </div>
      </div>

      {recents.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center gap-1.5 mb-2">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">Recent Trains</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {recents.map((r, i) => (
              <div key={i} className="group flex items-center gap-1 bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-slate-700 rounded-lg px-2.5 py-1.5 text-xs transition-colors">
                <button
                  onClick={() => {
                    setTrainNo(r.trainNo);
                    setDateInput(toInputDate(r.date));
                    handleCheck(r.trainNo, r.date);
                  }}
                  className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 font-medium"
                >
                  <Train className="w-3 h-3 shrink-0" />
                  <span className="font-bold">{r.trainNo}</span>
                  {r.trainName && <span className="text-slate-400 font-normal truncate max-w-[120px]">· {r.trainName}</span>}
                  <span className="text-slate-400 font-normal ml-1">{r.date}</span>
                </button>
                <button
                  onClick={() => removeRecent(i)}
                  className="ml-1 text-slate-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Remove"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {result && d && (
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <p className="font-bold text-slate-800 dark:text-slate-100 text-base">{d.trainName ?? `Train #${d.trainNo}`}</p>
              <p className="text-xs text-slate-500">{d.date} {d.currentStatus ? `· ${d.currentStatus}` : ''}</p>
            </div>
            <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${result.source === 'railkit' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400' : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-400'}`}>
              <Zap className="w-3 h-3" />
              {result.source === 'railkit' ? 'Live Data (RailKit)' : 'AI Estimate (Gemini)'}
            </span>
          </div>
          {result.source === 'gemini-fallback' && d.disclaimer && (
            <div className="flex items-start gap-2 bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 rounded-lg p-3 text-xs text-amber-800 dark:text-amber-300">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{d.disclaimer}</span>
            </div>
          )}
          {stations.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-slate-700">
              <table className="min-w-full text-xs divide-y divide-neutral-200 dark:divide-slate-700">
                <thead className="bg-slate-50 dark:bg-slate-800">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold text-slate-600 dark:text-slate-300">Station</th>
                    <th className="px-3 py-2 text-center font-semibold text-slate-600 dark:text-slate-300">Sch. Arr.</th>
                    <th className="px-3 py-2 text-center font-semibold text-slate-600 dark:text-slate-300">Sch. Dep.</th>
                    {stations.some(s => s.actualArrival || s.actualDeparture) && (
                      <th className="px-3 py-2 text-center font-semibold text-slate-600 dark:text-slate-300">Actual Arr.</th>
                    )}
                    {stations.some(s => s.delay != null) && (
                      <th className="px-3 py-2 text-center font-semibold text-slate-600 dark:text-slate-300">Delay</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {stations.map((s, i) => (
                    <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
                      <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200">
                        {s.stationName}
                        {s.stationCode && <span className="ml-1 text-slate-400">({s.stationCode})</span>}
                      </td>
                      <td className="px-3 py-2 text-center text-slate-600 dark:text-slate-400">{s.scheduledArrival ?? '--'}</td>
                      <td className="px-3 py-2 text-center text-slate-600 dark:text-slate-400">{s.scheduledDeparture ?? '--'}</td>
                      {stations.some(st => st.actualArrival || st.actualDeparture) && (
                        <td className="px-3 py-2 text-center text-emerald-700 dark:text-emerald-400 font-semibold">{s.actualArrival ?? '--'}</td>
                      )}
                      {stations.some(st => st.delay != null) && (
                        <td className={`px-3 py-2 text-center font-semibold ${Number(s.delay) > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {s.delay != null ? (typeof s.delay === 'number' ? `${s.delay} min` : s.delay) : '--'}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-3 bg-neutral-50 dark:bg-slate-800 rounded-lg border border-neutral-200 dark:border-slate-700 overflow-x-auto">
              <pre className="text-xs text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap">{JSON.stringify(d, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
