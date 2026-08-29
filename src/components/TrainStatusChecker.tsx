import React, { useState } from 'react';
import { Loader2, Search, Train, Info, Zap } from 'lucide-react';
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

export function TrainStatusChecker() {
  const [trainNo, setTrainNo] = useState('');
  const [date, setDate] = useState(''); // Expected format: DD-MM-YYYY
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ApiResult | null>(null);

  const handleCheck = async () => {
    if (!trainNo || !date) {
      toast.error('Please enter both Train Number and Date (DD-MM-YYYY)');
      return;
    }

    setLoading(true);
    setResult(null);

    try {
      const response = await fetch(`/api/train-status?trainNo=${encodeURIComponent(trainNo)}&date=${encodeURIComponent(date)}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch train status');
      }

      setResult(data);
      if (data.source === 'gemini-fallback') {
        toast.warning('RailKit quota exhausted — showing Gemini AI estimate (scheduled times only).');
      } else {
        toast.success('Train status retrieved successfully!');
      }
    } catch (error: any) {
      console.error(error);
      toast.error(error.message || 'Error checking train status');
    } finally {
      setLoading(false);
    }
  };

  const d = result?.data;
  const stations: StationEntry[] = d?.stations ?? [];

  return (
    <div className="bg-white p-6 rounded-xl border border-neutral-200 shadow-sm mt-8">
      <div className="flex items-center gap-2 mb-1">
        <Train className="w-5 h-5 text-indigo-600" />
        <h3 className="font-semibold text-lg text-neutral-800">Check Train Running Status</h3>
      </div>
      <p className="text-sm text-neutral-500 mb-5">
        TA bill बनाते समय ट्रेन की असली arrival/departure टाइम वेरीफाई करें।
      </p>

      <div className="flex flex-col sm:flex-row gap-4 mb-5">
        <div className="flex-1">
          <label className="block text-xs font-semibold text-neutral-600 mb-1">Train Number</label>
          <input
            type="text"
            className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
            placeholder="e.g. 12345"
            value={trainNo}
            onChange={(e) => setTrainNo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCheck()}
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs font-semibold text-neutral-600 mb-1">Date (DD-MM-YYYY)</label>
          <input
            type="text"
            className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
            placeholder="e.g. 03-06-2026"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCheck()}
          />
        </div>
        <div className="flex items-end">
          <button
            onClick={handleCheck}
            disabled={loading}
            className="w-full sm:w-auto flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 shadow-sm"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Check
          </button>
        </div>
      </div>

      {result && d && (
        <div className="space-y-3">
          {/* Header */}
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <p className="font-bold text-slate-800 text-base">{d.trainName ?? `Train #${d.trainNo}`}</p>
              <p className="text-xs text-slate-500">Date: {d.date} {d.currentStatus ? `· ${d.currentStatus}` : ''}</p>
            </div>
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${
                result.source === 'railkit'
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              <Zap className="w-3 h-3" />
              {result.source === 'railkit' ? 'Live Data (RailKit)' : 'AI Estimate (Gemini)'}
            </span>
          </div>

          {/* Disclaimer for Gemini */}
          {result.source === 'gemini-fallback' && d.disclaimer && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{d.disclaimer}</span>
            </div>
          )}

          {/* Stations Table */}
          {stations.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-neutral-200">
              <table className="min-w-full text-xs divide-y divide-neutral-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold text-slate-600">Station</th>
                    <th className="px-3 py-2 text-center font-semibold text-slate-600">Arr.</th>
                    <th className="px-3 py-2 text-center font-semibold text-slate-600">Dep.</th>
                    {stations.some(s => s.actualArrival || s.actualDeparture) && (
                      <th className="px-3 py-2 text-center font-semibold text-slate-600">Actual Arr.</th>
                    )}
                    {stations.some(s => s.delay != null) && (
                      <th className="px-3 py-2 text-center font-semibold text-slate-600">Delay</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {stations.map((s, i) => (
                    <tr key={i} className="hover:bg-slate-50 transition-colors">
                      <td className="px-3 py-2 font-medium text-slate-700">
                        {s.stationName}
                        {s.stationCode && <span className="ml-1 text-slate-400">({s.stationCode})</span>}
                      </td>
                      <td className="px-3 py-2 text-center text-slate-600">{s.scheduledArrival ?? '--'}</td>
                      <td className="px-3 py-2 text-center text-slate-600">{s.scheduledDeparture ?? '--'}</td>
                      {stations.some(st => st.actualArrival || st.actualDeparture) && (
                        <td className="px-3 py-2 text-center text-emerald-700 font-semibold">{s.actualArrival ?? '--'}</td>
                      )}
                      {stations.some(st => st.delay != null) && (
                        <td className={`px-3 py-2 text-center font-semibold ${
                          Number(s.delay) > 0 ? 'text-red-600' : 'text-emerald-600'
                        }`}>
                          {s.delay != null ? `${s.delay} min` : '--'}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            /* Fallback: show raw JSON if no stations array */
            <div className="p-3 bg-neutral-50 rounded-lg border border-neutral-200 overflow-x-auto">
              <pre className="text-xs text-neutral-700 whitespace-pre-wrap">{JSON.stringify(d, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
