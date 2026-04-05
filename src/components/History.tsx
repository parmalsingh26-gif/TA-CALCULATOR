import React, { useState, useEffect, useMemo, useRef } from 'react';
import { auth } from '../firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { ArrowLeft, Clock, FileText, IndianRupee, Calendar, Download, Search, Filter, ChevronDown, Printer, FileSpreadsheet } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { SignedInBadge } from './SignedInBadge';
import { toast } from 'sonner';
import ExcelJS from 'exceljs';

export default function History() {
  const [bills, setBills] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [sortBy, setSortBy] = useState('date-desc');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const downloadStoredBill = async (billId: string, employeeName: string, format: 'xlsx' | 'pdf' | 'zip') => {
    if (!auth.currentUser) {
      toast.error('Please sign in again');
      return;
    }
    setDownloadingId(`${billId}-${format}`);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/ta-bills/history/${billId}/file?format=${format}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const base = (employeeName || 'TA_Bill').replace(/\s+/g, '_');
      const ext = format === 'pdf' ? 'pdf' : format === 'zip' ? 'zip' : 'xlsx';
      a.download = `TA_Bill_${base}.${ext}`;
      document.body.appendChild(a);
      a.click();
      URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast.success(
        format === 'pdf' ? 'PDF downloaded' : format === 'zip' ? 'ZIP downloaded' : 'Excel downloaded'
      );
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setDownloadingId(null);
    }
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setBills([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/ta-bills/history', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error('Failed to load history');
        const fetchedBills = await res.json();
        if (!cancelled) setBills(Array.isArray(fetchedBills) ? fetchedBills : []);
      } catch (error) {
        console.error('Error fetching history:', error);
        if (!cancelled) toast.error('Failed to load bill history');
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const filteredBills = useMemo(() => {
    let result = bills.filter(bill => {
      const matchesSearch = bill.employeeName?.toLowerCase().includes(searchQuery.toLowerCase()) || 
                            bill.monthYear?.toLowerCase().includes(searchQuery.toLowerCase());
      
      let matchesMonth = true;
      let matchesYear = true;
      
      if (filterMonth || filterYear) {
        if (filterMonth) {
          matchesMonth = bill.monthYear?.toLowerCase().includes(filterMonth.toLowerCase());
        }
        if (filterYear) {
          matchesYear = bill.monthYear?.includes(filterYear);
        }
      }
      
      return matchesSearch && matchesMonth && matchesYear;
    });

    result.sort((a, b) => {
      if (sortBy === 'date-desc') {
        return new Date(b.generatedDate).getTime() - new Date(a.generatedDate).getTime();
      } else if (sortBy === 'date-asc') {
        return new Date(a.generatedDate).getTime() - new Date(b.generatedDate).getTime();
      } else if (sortBy === 'amount-desc') {
        return (b.totalAmount || 0) - (a.totalAmount || 0);
      } else if (sortBy === 'amount-asc') {
        return (a.totalAmount || 0) - (b.totalAmount || 0);
      }
      return 0;
    });

    return result;
  }, [bills, searchQuery, filterMonth, filterYear, sortBy]);

  const exportToCSV = () => {
    if (filteredBills.length === 0) {
      toast.error('No data to export');
      return;
    }

    const headers = ['Employee Name', 'Designation', 'Department', 'PF No', 'Month/Year', 'Generated Date', 'Journeys', 'Local Trips', 'TA Amount', 'Contingency Amount', 'Total Amount'];
    const csvData = filteredBills.map(bill => [
      `"${bill.employeeName || ''}"`,
      `"${bill.designation || ''}"`,
      `"${bill.department || ''}"`,
      `"${bill.pfNo || ''}"`,
      `"${bill.monthYear || ''}"`,
      `"${new Date(bill.generatedDate).toLocaleDateString()}"`,
      bill.journeyCount || 0,
      bill.contingencyCount || 0,
      bill.taAmount || 0,
      bill.contingencyAmount || 0,
      bill.totalAmount || 0
    ]);

    const csvContent = [
      headers.join(','),
      ...csvData.map(row => row.join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `TA_Bills_History_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setShowExportMenu(false);
    toast.success('Exported to CSV successfully');
  };

  const exportToExcel = async () => {
    if (filteredBills.length === 0) {
      toast.error('No data to export');
      return;
    }

    try {
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('TA Bills History');

      worksheet.columns = [
        { header: 'Employee Name', key: 'employeeName', width: 20 },
        { header: 'Designation', key: 'designation', width: 20 },
        { header: 'Department', key: 'department', width: 20 },
        { header: 'PF No', key: 'pfNo', width: 15 },
        { header: 'Month/Year', key: 'monthYear', width: 15 },
        { header: 'Generated Date', key: 'generatedDate', width: 15 },
        { header: 'Journeys', key: 'journeyCount', width: 10 },
        { header: 'Local Trips', key: 'contingencyCount', width: 12 },
        { header: 'TA Amount', key: 'taAmount', width: 15 },
        { header: 'Contingency Amount', key: 'contingencyAmount', width: 20 },
        { header: 'Total Amount', key: 'totalAmount', width: 15 }
      ];

      // Style headers
      worksheet.getRow(1).font = { bold: true };
      worksheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE0E0E0' }
      };

      filteredBills.forEach(bill => {
        worksheet.addRow({
          employeeName: bill.employeeName || '',
          designation: bill.designation || '',
          department: bill.department || '',
          pfNo: bill.pfNo || '',
          monthYear: bill.monthYear || '',
          generatedDate: new Date(bill.generatedDate).toLocaleDateString(),
          journeyCount: bill.journeyCount || 0,
          contingencyCount: bill.contingencyCount || 0,
          taAmount: bill.taAmount || 0,
          contingencyAmount: bill.contingencyAmount || 0,
          totalAmount: bill.totalAmount || 0
        });
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `TA_Bills_History_${new Date().toISOString().split('T')[0]}.xlsx`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setShowExportMenu(false);
      toast.success('Exported to Excel successfully');
    } catch (error) {
      console.error('Error exporting to Excel:', error);
      toast.error('Failed to export to Excel');
    }
  };

  const printHistory = () => {
    window.print();
    setShowExportMenu(false);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12">
        <header className="bg-white border-b border-slate-200 sticky top-0 z-10 shadow-sm">
          <div className="max-w-4xl mx-auto px-4 h-16 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-slate-200 rounded-lg animate-pulse"></div>
              <div className="w-32 h-6 bg-slate-200 rounded animate-pulse"></div>
            </div>
          </div>
        </header>
        <main className="max-w-4xl mx-auto px-4 py-8">
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="p-6 border-b border-slate-100 bg-slate-50/50 flex items-center gap-3">
              <div className="w-12 h-12 bg-slate-200 rounded-full animate-pulse"></div>
              <div className="space-y-2">
                <div className="w-48 h-5 bg-slate-200 rounded animate-pulse"></div>
                <div className="w-64 h-4 bg-slate-200 rounded animate-pulse"></div>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {[1, 2, 3].map((i) => (
                <div key={i} className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="w-32 h-6 bg-slate-200 rounded animate-pulse"></div>
                      <div className="w-16 h-5 bg-slate-200 rounded-full animate-pulse"></div>
                    </div>
                    <div className="flex gap-4">
                      <div className="w-24 h-4 bg-slate-200 rounded animate-pulse"></div>
                      <div className="w-24 h-4 bg-slate-200 rounded animate-pulse"></div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="w-20 h-3 bg-slate-200 rounded mb-2 ml-auto animate-pulse"></div>
                    <div className="w-24 h-6 bg-slate-200 rounded ml-auto animate-pulse"></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-10 shadow-sm">
        <div className="max-w-4xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => navigate('/')} className="p-2 hover:bg-slate-100 rounded-lg text-slate-600 transition-colors shrink-0">
              <ArrowLeft size={20} />
            </button>
            <h1 className="text-xl font-bold tracking-tight text-slate-800 truncate">Bill History</h1>
          </div>
          <SignedInBadge />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in-up">
          <div className="p-6 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="bg-blue-100 p-3 rounded-full text-blue-600">
                <Clock size={24} />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-800">Generated TA Bills</h2>
                <p className="text-sm text-slate-500 mt-0.5">
                  View past bills. New saves include Excel/PDF re-download; older rows may show summary only.
                </p>
              </div>
            </div>
            {bills.length > 0 && (
              <div className="relative" ref={exportMenuRef}>
                <button
                  onClick={() => setShowExportMenu(!showExportMenu)}
                  className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium py-2 px-4 rounded-lg transition-colors shadow-sm"
                >
                  <Download size={18} />
                  Export
                  <ChevronDown size={16} className={`transition-transform ${showExportMenu ? 'rotate-180' : ''}`} />
                </button>
                
                {showExportMenu && (
                  <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-lg border border-slate-200 overflow-hidden z-20 animate-fade-in-up">
                    <button
                      onClick={exportToCSV}
                      className="w-full flex items-center gap-3 px-4 py-3 text-left text-sm text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      <FileText size={16} className="text-slate-400" />
                      Export as CSV
                    </button>
                    <button
                      onClick={exportToExcel}
                      className="w-full flex items-center gap-3 px-4 py-3 text-left text-sm text-slate-700 hover:bg-slate-50 transition-colors border-t border-slate-100"
                    >
                      <FileSpreadsheet size={16} className="text-emerald-500" />
                      Export as Excel
                    </button>
                    <button
                      onClick={printHistory}
                      className="w-full flex items-center gap-3 px-4 py-3 text-left text-sm text-slate-700 hover:bg-slate-50 transition-colors border-t border-slate-100"
                    >
                      <Printer size={16} className="text-blue-500" />
                      Print / PDF
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {bills.length > 0 && (
            <div className="p-4 border-b border-slate-100 bg-white flex flex-col sm:flex-row gap-4">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  type="text"
                  placeholder="Search by name or month/year..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="px-4 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all bg-white text-sm"
                >
                  <option value="date-desc">Newest First</option>
                  <option value="date-asc">Oldest First</option>
                  <option value="amount-desc">Highest Amount</option>
                  <option value="amount-asc">Lowest Amount</option>
                </select>
                <div className="relative">
                  <Filter className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <select
                    value={filterMonth}
                    onChange={(e) => setFilterMonth(e.target.value)}
                    className="pl-10 pr-8 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all appearance-none bg-white text-sm"
                  >
                    <option value="">All Months</option>
                    <option value="January">January</option>
                    <option value="February">February</option>
                    <option value="March">March</option>
                    <option value="April">April</option>
                    <option value="May">May</option>
                    <option value="June">June</option>
                    <option value="July">July</option>
                    <option value="August">August</option>
                    <option value="September">September</option>
                    <option value="October">October</option>
                    <option value="November">November</option>
                    <option value="December">December</option>
                  </select>
                </div>
                <select
                  value={filterYear}
                  onChange={(e) => setFilterYear(e.target.value)}
                  className="px-4 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all bg-white text-sm"
                >
                  <option value="">All Years</option>
                  <option value="2023">2023</option>
                  <option value="2024">2024</option>
                  <option value="2025">2025</option>
                  <option value="2026">2026</option>
                </select>
              </div>
            </div>
          )}

          <div className="p-0">
            {filteredBills.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                <FileText size={48} className="mx-auto mb-4 text-slate-300" />
                <p className="text-lg font-medium text-slate-600">No bills found</p>
                <p className="text-sm mt-1">
                  {bills.length === 0 
                    ? "You haven't generated any TA bills yet." 
                    : "No bills match your current filters."}
                </p>
                {bills.length === 0 ? (
                  <button 
                    onClick={() => navigate('/')}
                    className="mt-6 bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 px-6 rounded-xl transition-colors"
                  >
                    Generate New Bill
                  </button>
                ) : (
                  <button 
                    onClick={() => {
                      setSearchQuery('');
                      setFilterMonth('');
                      setFilterYear('');
                    }}
                    className="mt-6 bg-slate-200 hover:bg-slate-300 text-slate-700 font-medium py-2 px-6 rounded-xl transition-colors"
                  >
                    Clear Filters
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredBills.map((bill) => (
                  <div key={bill.id} className="p-6 hover:bg-slate-50 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-800 text-lg">{bill.employeeName}</span>
                        <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 text-xs font-medium">
                          {bill.monthYear}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-500">
                        <div className="flex items-center gap-1.5">
                          <Calendar size={14} />
                          <span>Generated: {new Date(bill.generatedDate).toLocaleDateString()}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <FileText size={14} />
                          <span>{bill.journeyCount || 0} Journeys</span>
                        </div>
                        {(bill.contingencyCount || 0) > 0 && (
                          <div className="flex items-center gap-1.5">
                            <FileText size={14} />
                            <span>{bill.contingencyCount} Local Trips</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 lg:shrink-0">
                      <div className="flex flex-col items-end gap-1 sm:justify-end sm:min-w-[8rem]">
                        <div className="text-right">
                          <p className="text-xs text-slate-500 font-medium uppercase tracking-wider mb-0.5">Total Amount</p>
                          <div className="flex items-center gap-1 text-lg font-bold text-slate-800">
                            <IndianRupee size={18} className="text-slate-400" />
                            {bill.totalAmount?.toLocaleString('en-IN') || '0'}
                          </div>
                        </div>
                        {(bill.taAmount > 0 || bill.contingencyAmount > 0) && (
                          <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] font-medium mt-1">
                            {bill.taAmount > 0 && (
                              <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded border border-blue-100">
                                TA: ₹{bill.taAmount.toLocaleString('en-IN')}
                              </span>
                            )}
                            {bill.contingencyAmount > 0 && (
                              <span className="bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded border border-emerald-100">
                                Contingency: ₹{bill.contingencyAmount.toLocaleString('en-IN')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2 justify-end sm:flex-col sm:justify-end">
                        {bill.canRedownload ? (
                          <>
                            <button
                              type="button"
                              disabled={downloadingId !== null}
                              onClick={() => downloadStoredBill(bill.id, bill.employeeName, 'xlsx')}
                              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-medium px-4 py-2.5 transition-colors shadow-sm"
                            >
                              <FileSpreadsheet size={18} />
                              {downloadingId === `${bill.id}-xlsx` ? '…' : 'Excel again'}
                            </button>
                            <button
                              type="button"
                              disabled={downloadingId !== null}
                              onClick={() => downloadStoredBill(bill.id, bill.employeeName, 'pdf')}
                              className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-700 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium px-4 py-2.5 transition-colors shadow-sm"
                            >
                              <FileText size={18} />
                              {downloadingId === `${bill.id}-pdf` ? '…' : 'PDF again'}
                            </button>
                            <button
                              type="button"
                              disabled={downloadingId !== null}
                              onClick={() => downloadStoredBill(bill.id, bill.employeeName, 'zip')}
                              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium px-4 py-2.5 transition-colors shadow-sm"
                            >
                              <Download size={18} />
                              {downloadingId === `${bill.id}-zip` ? '…' : 'ZIP (Excel+PDF)'}
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-slate-400 text-right max-w-[11rem] sm:max-w-[14rem] leading-snug self-end">
                            Re-download not stored for this entry (created before snapshot save). Generate a new bill to save a full copy.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
