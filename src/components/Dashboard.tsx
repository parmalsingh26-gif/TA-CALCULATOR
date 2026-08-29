import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Upload,
  FileText,
  Send,
  FileSpreadsheet,
  Settings,
  LogOut,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  Clock,
  Shield,
  PenLine,
  Save,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../firebase';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import { toast } from 'sonner';
import { SignedInBadge } from './SignedInBadge';
import { TrainStatusChecker } from './TrainStatusChecker';
import { ThemeToggle } from './ThemeToggle';
/** Layered shadows for a crisp “raised / dimensional” look on the architect line (light header). */
const architectNameDepthStyle: React.CSSProperties = {
  fontFamily: "'Cormorant Garamond', Georgia, 'Times New Roman', serif",
  color: '#0c1222',
  textShadow: [
    '0 1px 0 rgba(255,255,255,1)',
    '0 -1px 0 rgba(148,163,184,0.25)',
    '0 1px 2px rgba(15,23,42,0.14)',
    '0 2px 4px rgba(15,23,42,0.1)',
    '0 4px 10px rgba(15,23,42,0.06)',
    '0 0 18px rgba(37,99,235,0.1)',
  ].join(', '),
};

const emptyDashboardForm = {
  employeeName: '',
  basicPay: '',
  payLevel: '',
  designation: '',
  department: '',
  appointmentDate: '',
  pfNo: '',
  ticketNo: '',
  passNo: '',
  headquarter: '',
  monthYear: '',
  manualDetails: '',
  billUnit: '',
  billFormatPreference: 'GA31' as 'GA31' | 'WR',
};

const MAX_DOCUMENT_FILES = 10;

export default function Dashboard() {
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState(emptyDashboardForm);

  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [documentFiles, setDocumentFiles] = useState<File[]>([]);
  const [showAdvancedTemplate, setShowAdvancedTemplate] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadingMessage, setLoadingMessage] = useState('Processing...');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewJson, setPreviewJson] = useState<string>('');
  const [previewData, setPreviewData] = useState<any>(null);
  const [showAdminLink, setShowAdminLink] = useState(false);

  const templateInputRef = useRef<HTMLInputElement>(null);
  const documentsInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  // ── Auto-Save draft: restore on load, save on change ──
  const DRAFT_KEY = 'ta-draft-manualDetails';
  const [draftRestored, setDraftRestored] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(DRAFT_KEY);
    if (saved && !draftRestored) {
      setFormData(prev => ({ ...prev, manualDetails: saved }));
      setDraftRestored(true);
      if (saved.trim()) toast.info('📋 Draft restored from last session', { duration: 3000 });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (formData.manualDetails !== undefined) {
      localStorage.setItem(DRAFT_KEY, formData.manualDetails);
    }
  }, [formData.manualDetails]);

  useEffect(() => {
    let cancelled = false;
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setShowAdminLink(false);
        setLoadingProfile(false);
        return;
      }
      setLoadingProfile(true);
      setShowAdminLink(false);
      try {
        const token = await user.getIdToken();
        const [settingsRes, adminRes] = await Promise.all([
          fetch('/api/settings', { headers: { Authorization: `Bearer ${token}` } }),
          fetch('/api/me/is-admin', { headers: { Authorization: `Bearer ${token}` } }),
        ]);
        if (settingsRes.ok) {
          const data = await settingsRes.json();
          if (data && typeof data === 'object' && !cancelled) {
            setFormData({
              ...emptyDashboardForm,
              ...data,
              billUnit: typeof data.billUnit === 'string' ? data.billUnit : '',
              billFormatPreference: data.billFormatPreference === 'WR' ? 'WR' : 'GA31',
            });
          }
        } else if (!cancelled) {
          toast.error('Failed to load profile data');
        }
        if (adminRes.ok && !cancelled) {
          const ad = await adminRes.json();
          setShowAdminLink(Boolean(ad.isAdmin));
        }
      } catch (error) {
        console.error('Error fetching profile:', error);
        if (!cancelled) toast.error('Failed to load profile data');
      } finally {
        if (!cancelled) setLoadingProfile(false);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (errors[name]) {
      setErrors(prev => {
        const newErrors = { ...prev };
        delete newErrors[name];
        return newErrors;
      });
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      navigate('/login');
    } catch (error) {
      toast.error('Failed to log out');
    }
  };

  const nextStep = () => {
    if (step === 1) {
      const newErrors: Record<string, string> = {};
      if (!formData.employeeName) newErrors.employeeName = 'Required';
      if (!formData.basicPay) newErrors.basicPay = 'Required';
      if (!formData.payLevel?.trim()) newErrors.payLevel = 'Required';
      if (!formData.designation) newErrors.designation = 'Required';
      if (!formData.department) newErrors.department = 'Required';
      if (!formData.pfNo) newErrors.pfNo = 'Required';
      if (!formData.headquarter) newErrors.headquarter = 'Required';
      if (!formData.monthYear) newErrors.monthYear = 'Required';

      if (Object.keys(newErrors).length > 0) {
        setErrors(newErrors);
        toast.error('Please fill all required fields in Step 1');
        return;
      }
      setErrors({});
    }
    if (step === 3) {
      // Template is optional; no blocking validation here.
    }
    setStep(s => Math.min(s + 1, 4));
  };

  const prevStep = () => setStep(s => Math.max(s - 1, 1));

  const handleClearForm = () => {
    if (window.confirm('Are you sure you want to clear the form? Your saved profile will be reloaded.')) {
      setStep(1);
      setTemplateFile(null);
      setDocumentFiles([]);
      setFormData(prev => ({ ...prev, manualDetails: '', monthYear: '' }));
      // Re-fetch profile to reset basic details
      const fetchProfile = async () => {
        if (!auth.currentUser) return;
        try {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch('/api/settings', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const data = await res.json();
            if (data && typeof data === 'object') {
              setFormData((prev) => ({ ...prev, ...data }));
            }
          }
        } catch (error) {
          console.error('Error fetching profile:', error);
        }
      };
      fetchProfile();
      toast.info('Form cleared and profile reloaded');
    }
  };

  const handleSubmit = async () => {
    if (!auth.currentUser) {
      toast.error('Please login again');
      return;
    }

    setIsLoading(true);
    setLoadingMessage('Generating preview...');

    const data = new FormData();
    Object.entries(formData).forEach(([key, value]) => {
      if (key === 'billFormatPreference') return;
      data.append(key, value as string);
    });
    data.append('billFormat', formData.billFormatPreference === 'WR' ? 'WR' : 'GA31');
    documentFiles.forEach(file => data.append('documents', file));

    try {
      const token = await auth.currentUser.getIdToken();
      
      // Simulate loading steps for better UX
      setTimeout(() => setLoadingMessage('Analyzing travel details with AI...'), 1200);
      setTimeout(() => setLoadingMessage('Preparing preview for review...'), 3500);

      const response = await fetch('/api/generate-ta/preview', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        },
        body: data,
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to generate TA Bill');
      }

      const json = await response.json();
      setPreviewJson(JSON.stringify(json, null, 2));
      setPreviewData(json);
      setPreviewOpen(true);
      toast.success('Preview generated. Review & download.');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const downloadFromPreview = async (format: 'xlsx' | 'pdf' | 'zip') => {
    if (!auth.currentUser) return;
    try {
      const token = await auth.currentUser.getIdToken();
      const parsed = JSON.parse(previewJson);
      const billFormat = formData.billFormatPreference === 'WR' ? 'WR' : 'GA31';
      const baseProf = (parsed.profile || {}) as Record<string, unknown>;
      const profile = {
        ...baseProf,
        billFormatPreference: billFormat,
        ...(formData.billUnit?.trim() ? { billUnit: formData.billUnit.trim() } : {}),
      };
      const response = await fetch('/api/generate-ta/render', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ ...parsed, profile, format, billFormat })
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to download');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const ext = format === 'zip' ? 'zip' : format;
      a.download = `TA_Bill_${formData.employeeName.replace(/\s+/g, '_') || 'Generated'}.${ext}`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast.success(format === 'zip' ? 'Downloaded ZIP (Excel + PDF)' : `Downloaded ${format.toUpperCase()}`);
    } catch (e: any) {
      toast.error(e.message || 'Download failed');
    }
  };

  // ── Table edit helpers: sync structured data → previewJson for downloads ──
  const updateTaRow = (index: number, field: string, value: string) => {
    setPreviewData((prev: any) => {
      if (!prev) return prev;
      const updated = { ...prev };
      const rows = [...(updated.travelData?.ta_bill || [])];
      rows[index] = { ...rows[index], [field]: field === 'amount' || field === 'absenceHours' || field === 'baseRate' ? (parseFloat(value) || 0) : value };
      updated.travelData = { ...updated.travelData, ta_bill: rows };
      // Recalculate totals
      const taTotal = rows.reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0);
      const contTotal = (updated.travelData.contingency_bill || []).reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0);
      updated.totals = { ...updated.totals, taAmount: taTotal, totalAmount: taTotal + contTotal };
      setPreviewJson(JSON.stringify(updated, null, 2));
      return updated;
    });
  };

  const updateContRow = (index: number, field: string, value: string) => {
    setPreviewData((prev: any) => {
      if (!prev) return prev;
      const updated = { ...prev };
      const rows = [...(updated.travelData?.contingency_bill || [])];
      rows[index] = { ...rows[index], [field]: field === 'amount' ? (parseFloat(value) || 0) : value };
      updated.travelData = { ...updated.travelData, contingency_bill: rows };
      // Recalculate totals
      const taTotal = (updated.travelData.ta_bill || []).reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0);
      const contTotal = rows.reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0);
      updated.totals = { ...updated.totals, contingencyAmount: contTotal, totalAmount: taTotal + contTotal };
      setPreviewJson(JSON.stringify(updated, null, 2));
      return updated;
    });
  };

  // ── CSV Export helper ──
  const downloadCSV = () => {
    if (!previewData) return;
    const taRows: any[] = previewData.travelData?.ta_bill || [];
    const contRows: any[] = previewData.travelData?.contingency_bill || [];

    const escCSV = (v: any) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const toCSV = (headers: string[], rows: any[][]) =>
      [headers, ...rows].map(r => r.map(escCSV).join(',')).join('\n');

    const taCSV = toCSV(
      ['Date', 'Train No', 'Dep Time', 'Arr Time', 'From', 'To', 'Hours', 'TA %', 'Amount (Rs)'],
      taRows.map(r => [r.date, r.trainNo, r.departureTime, r.arrivalTime, r.from, r.to, r.absenceHours, r.taPercentage, r.amount])
    );
    const contCSV = toCSV(
      ['Date', 'Particulars', 'KM', 'Rate', 'Amount (Rs)'],
      contRows.map(r => [r.date, r.particulars, r.km, r.rate, r.amount])
    );

    const combined = `TA BILL\n${taCSV}\n\nCONTINGENCY BILL\n${contCSV}`;
    const blob = new Blob([combined], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `TA_Bill_${(formData.employeeName || 'Generated').replace(/\s+/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    URL.revokeObjectURL(url);
    document.body.removeChild(a);
    toast.success('Downloaded CSV');
  };

  if (loadingProfile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans pb-12">
      <header className="sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-b from-white via-white to-slate-50/90 dark:from-slate-900 dark:via-slate-900 dark:to-slate-950/90 shadow-sm">
        <div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-3 px-4 py-2 sm:py-2.5">
          <div className="flex min-w-0 items-start gap-3 sm:items-center">
            <div className="mt-0.5 shrink-0 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 p-2 text-white shadow-md shadow-blue-600/25 ring-1 ring-blue-500/30 sm:mt-0">
              <FileSpreadsheet size={24} />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-slate-800 sm:text-xl">TA Bill Automator</h1>
              <p className="text-xs font-medium text-slate-500">AI-Powered Travel Allowance Generator</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 sm:mt-1 sm:gap-x-3">
                <div className="flex items-center gap-1.5 rounded-md border border-amber-200/80 bg-gradient-to-br from-amber-50/90 via-white to-amber-50/50 px-2 py-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_1px_2px_rgba(180,83,9,0.08)]">
                  <PenLine className="h-3 w-3 shrink-0 text-amber-700/85" strokeWidth={2.25} aria-hidden />
                  <span className="text-[8px] font-bold uppercase tracking-[0.22em] text-amber-900/75 sm:text-[9px] sm:tracking-[0.28em]">
                    System architect
                  </span>
                </div>
                <span
                  className="text-[11px] font-semibold tracking-[0.1em] sm:text-xs sm:tracking-[0.14em]"
                  style={architectNameDepthStyle}
                >
                  PARMAL SINGH GURJAR
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <SignedInBadge />
            {showAdminLink && (
              <a
                href="/admin.html"
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                title="Admin dashboard"
              >
                <Shield size={18} />
                Admin
              </a>
            )}
            <ThemeToggle />
            <button onClick={() => navigate('/history')} className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950 rounded-lg transition-colors" title="History">
              <Clock size={20} />
            </button>
            <button onClick={() => navigate('/settings')} className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950 rounded-lg transition-colors" title="Settings">
              <Settings size={20} />
            </button>
            <button onClick={handleLogout} className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950 rounded-lg transition-colors" title="Logout">
              <LogOut size={20} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8">
        {/* Progress Bar */}
        <div className="mb-8">
          <div className="flex items-center justify-between relative">
            <div className="absolute left-0 top-1/2 -translate-y-1/2 w-full h-1 bg-slate-200 rounded-full z-0"></div>
            <div className="absolute left-0 top-1/2 -translate-y-1/2 h-1 bg-blue-600 rounded-full z-0 transition-all duration-300" style={{ width: `${((step - 1) / 3) * 100}%` }}></div>
            
            {[1, 2, 3, 4].map((s) => (
              <div key={s} className={`relative z-10 flex flex-col items-center justify-center w-10 h-10 rounded-full font-bold text-sm transition-colors duration-300 ${step >= s ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30' : 'bg-slate-200 text-slate-500'}`}>
                {step > s ? <CheckCircle2 size={20} /> : s}
              </div>
            ))}
          </div>
          <div className="flex justify-between mt-2 text-xs font-semibold text-slate-500 px-1">
            <span>Basic Details</span>
            <span>Journey</span>
            <span>Attachments</span>
            <span>Review</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in-up">
          <div className="p-6 border-b border-slate-100 bg-slate-50/50">
            <h2 className="text-lg font-semibold text-slate-800">
              {step === 1 && 'Step 1: Basic Details'}
              {step === 2 && 'Step 2: Journey Details'}
              {step === 3 && 'Step 3: Attachments'}
              {step === 4 && 'Step 4: Review & Generate'}
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {step === 1 && 'Verify your details. These are auto-filled from your profile.'}
              {step === 2 && 'Provide manual journey details if you don\'t have clear tickets.'}
              {step === 3 && 'Upload your Excel template and any supporting documents.'}
              {step === 4 && 'Review your information before generating the TA bill.'}
            </p>
          </div>

          <div className="p-6">
            {/* Step 1: Basic Details */}
            {step === 1 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 animate-fade-in-up">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Employee Name *</label>
                  <input type="text" required name="employeeName" value={formData.employeeName} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.employeeName ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} placeholder="John Doe" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Basic Pay *</label>
                  <input type="number" required name="basicPay" value={formData.basicPay} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.basicPay ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} placeholder="e.g. 44900" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Pay Level *</label>
                  <input type="text" required name="payLevel" value={formData.payLevel} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.payLevel ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} placeholder="e.g. Level 6" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Designation *</label>
                  <input type="text" required name="designation" value={formData.designation} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.designation ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} placeholder="e.g., Fitter 1" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Department *</label>
                  <input type="text" required name="department" value={formData.department} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.department ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} placeholder="e.g., Mechanical" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Date of Appointment</label>
                  <input type="date" name="appointmentDate" value={formData.appointmentDate} onChange={handleInputChange} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition-all" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">PF No. *</label>
                  <input type="text" required name="pfNo" value={formData.pfNo} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.pfNo ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} placeholder="PF123456" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">T.No.</label>
                  <input type="text" name="ticketNo" value={formData.ticketNo} onChange={handleInputChange} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition-all" placeholder="2909" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Pass No. / UPN No.</label>
                  <input type="text" name="passNo" value={formData.passNo} onChange={handleInputChange} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition-all" placeholder="UPN 35559998" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Headquarter *</label>
                  <input type="text" required name="headquarter" value={formData.headquarter} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.headquarter ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} placeholder="e.g., New Delhi" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-600">Month & Year *</label>
                  <input type="month" required name="monthYear" value={formData.monthYear} onChange={handleInputChange} className={`w-full px-3 py-2 text-sm rounded-lg border ${errors.monthYear ? 'border-red-500 focus:ring-red-500' : 'border-slate-300 focus:border-blue-500 focus:ring-blue-500'} focus:ring-1 outline-none transition-all`} />
                </div>
              </div>
            )}

            {/* Step 2: Journey & Contingency Details */}
            {step === 2 && (
              <div className="space-y-5 animate-fade-in-up">
                <div className="bg-blue-50 p-4 rounded-xl border border-blue-100">
                  <p className="text-sm text-blue-800 font-medium">
                    Enter both your long-distance TA journey details (trains, flights, halts) AND local contingency/conveyance details (auto, bus, taxi) in the box below. The AI will automatically separate them. If you're uploading clear tickets/PDFs, you can leave this blank.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Journey & Contingency Details (Enter TA trains/halts AND local auto/bus details here)
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                        <Save size={10} /> Auto-saved
                      </span>
                      {formData.manualDetails && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormData(prev => ({ ...prev, manualDetails: '' }));
                            localStorage.removeItem(DRAFT_KEY);
                            toast.info('Draft cleared');
                          }}
                          className="text-[10px] text-red-500 hover:text-red-700 font-medium underline"
                        >
                          Clear draft
                        </button>
                      )}
                    </div>
                  </div>
                  <textarea
                    name="manualDetails"
                    value={formData.manualDetails}
                    onChange={handleInputChange}
                    rows={12}
                    className="w-full px-4 py-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition-all resize-y"
                    placeholder={`E.g.,\n\nTA Journey:\nDeparted HQ Surat on 12/10/2023 at 08:00 via Train 12345 to Ahmedabad. Arrived 14:00.\nReturned 13/10/2023 at 18:00 via Train 54321.\n\nLocal Conveyance:\n12/10/2023 - Auto from Surat station to office, 8 KMs, ₹120\n13/10/2023 - Bus ticket ₹15 from office to railway station`}
                  ></textarea>
                  <p className="text-[11px] text-slate-400">The AI will automatically separate train/flight journeys into TA Bill and local auto/bus/taxi fares into Contingency Bill.</p>
                </div>
              </div>
            )}

            {/* Step 3: Attachments */}
            {step === 3 && (
              <div className="space-y-5 animate-fade-in-up">
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-600">Attach Tickets, Office Orders, or Receipts (Images/PDFs) — max {MAX_DOCUMENT_FILES} files</label>
                  <div
                    onClick={() => documentsInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-colors ${documentFiles.length > 0 ? 'border-blue-400 bg-blue-50' : 'border-slate-300 hover:border-slate-400 bg-slate-50 hover:bg-slate-100'}`}
                  >
                    <input
                      type="file"
                      ref={documentsInputRef}
                      onChange={(e) => {
                        const selected = Array.from(e.target.files || []);
                        if (selected.length > MAX_DOCUMENT_FILES) {
                          toast.warning(`Maximum ${MAX_DOCUMENT_FILES} files allowed. Only the first ${MAX_DOCUMENT_FILES} will be used.`);
                          setDocumentFiles(selected.slice(0, MAX_DOCUMENT_FILES));
                        } else {
                          setDocumentFiles(selected);
                        }
                      }}
                      accept="image/*,.pdf"
                      multiple
                      className="hidden"
                    />
                    <FileText className={`mx-auto mb-3 ${documentFiles.length > 0 ? 'text-blue-600' : 'text-slate-400'}`} size={38} />
                    <p className="text-base font-semibold text-slate-800">
                      {documentFiles.length > 0 ? `${documentFiles.length} / ${MAX_DOCUMENT_FILES} file(s) selected` : 'Click to upload documents'}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">Images and PDFs supported • Up to {MAX_DOCUMENT_FILES} files</p>
                  </div>

                  {documentFiles.length > 0 && (
                    <ul className="text-xs text-slate-500 space-y-1 mt-2 pl-2 max-h-28 overflow-y-auto">
                      {documentFiles.map((f, i) => (
                        <li key={i} className="flex items-center gap-2 truncate">
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0"></div>
                          {f.name}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowAdvancedTemplate(v => !v)}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-2"
                >
                  <Settings size={14} />
                  Advanced: Use Custom Department Template
                </button>

                {showAdvancedTemplate && (
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-slate-600">Custom Department Template (.xlsx)</label>
                    <div
                      onClick={() => templateInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${templateFile ? 'border-blue-400 bg-blue-50' : 'border-slate-300 hover:border-slate-400 bg-slate-50 hover:bg-slate-100'}`}
                    >
                      <input
                        type="file"
                        ref={templateInputRef}
                        onChange={(e) => setTemplateFile(e.target.files?.[0] || null)}
                        accept=".xlsx"
                        className="hidden"
                      />
                      <Upload className={`mx-auto mb-2 ${templateFile ? 'text-blue-600' : 'text-slate-400'}`} size={28} />
                      <p className="text-sm font-medium text-slate-700">
                        {templateFile ? templateFile.name : 'Click to upload .xlsx template (optional)'}
                      </p>
                      {!templateFile && <p className="text-xs text-slate-500 mt-1">If skipped, we generate the official bill automatically</p>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Step 4: Review */}
            {step === 4 && (
              <div className="space-y-6 animate-fade-in-up">
                <div className="bg-slate-50 p-6 rounded-xl border border-slate-200">
                  <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider mb-4 border-b border-slate-200 pb-2">Summary</h3>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div><span className="text-slate-500">Name:</span> <span className="font-medium text-slate-800">{formData.employeeName}</span></div>
                    <div><span className="text-slate-500">Basic Pay:</span> <span className="font-medium text-slate-800">₹{formData.basicPay}</span></div>
                    <div><span className="text-slate-500">Pay Level:</span> <span className="font-medium text-slate-800">{formData.payLevel}</span></div>
                    <div><span className="text-slate-500">Month/Year:</span> <span className="font-medium text-slate-800">{formData.monthYear}</span></div>
                    <div>
                      <span className="text-slate-500">Bill format:</span>{' '}
                      <span className="font-medium text-slate-800">
                        {formData.billFormatPreference === 'WR' ? 'Western Railway' : 'Standard (G.A. 31)'}
                      </span>
                      <span className="text-slate-400 text-xs ml-1">(change in Settings)</span>
                    </div>
                    <div><span className="text-slate-500">Template:</span> <span className="font-medium text-slate-800">{templateFile?.name || 'None (Auto-generate)'}</span></div>
                    <div><span className="text-slate-500">Documents:</span> <span className="font-medium text-slate-800">{documentFiles.length} / {MAX_DOCUMENT_FILES} files attached</span></div>
                  </div>
                </div>

                <div className="bg-blue-50 p-4 rounded-xl border border-blue-100 flex items-start gap-3">
                  <div className="bg-blue-600 text-white rounded-full p-1 mt-0.5">
                    <Send size={14} />
                  </div>
                  <p className="text-sm text-blue-800 font-medium">
                    Ready to generate! The AI will process your documents and manual details, apply TA rules, and generate the final Excel sheet.
                  </p>
                </div>

                {previewOpen && previewData && (
                  <div className="space-y-5 animate-fade-in-up">

                    {/* Download Buttons Bar */}
                    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                      <div className="px-5 py-4 border-b border-slate-100 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-gradient-to-r from-slate-50 to-white">
                        <div>
                          <div className="font-bold text-slate-800 text-base">AI Preview — Review & Edit</div>
                          <p className="text-xs text-slate-500 mt-0.5">Click any cell to edit. Changes reflect in the downloaded file.</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" onClick={() => downloadFromPreview('xlsx')} className="text-sm font-semibold px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-all hover:shadow-md">
                            ⬇ Excel
                          </button>
                          <button type="button" onClick={() => downloadFromPreview('pdf')} className="text-sm font-semibold px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white shadow-sm transition-all hover:shadow-md">
                            ⬇ PDF
                          </button>
                          <button type="button" onClick={() => downloadFromPreview('zip')} className="text-sm font-semibold px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-all hover:shadow-md">
                            ⬇ ZIP (Both)
                          </button>
                          <button type="button" onClick={downloadCSV} className="text-sm font-semibold px-4 py-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white shadow-sm transition-all hover:shadow-md">
                            ⬇ CSV
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* TA Bill Table */}
                    {(previewData.travelData?.ta_bill?.length > 0) && (
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                        <div className="px-5 py-3 bg-gradient-to-r from-blue-600 to-indigo-600">
                          <h3 className="text-sm font-bold text-white tracking-wide uppercase">TA Bill Preview</h3>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200">
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">#</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">Date</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">Train No</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">Dep Time</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">Arr Time</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">From</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">To</th>
                                <th className="px-3 py-2.5 text-right font-semibold text-slate-600 whitespace-nowrap">Hrs</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">TA %</th>
                                <th className="px-3 py-2.5 text-right font-semibold text-slate-600 whitespace-nowrap">Amount (₹)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {previewData.travelData.ta_bill.map((row: any, i: number) => (
                                <tr key={i} className={`border-b border-slate-100 ${i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'} hover:bg-blue-50/40 transition-colors`}>
                                  <td className="px-3 py-2 text-slate-400 font-medium">{i + 1}</td>
                                  <td className="px-1 py-1"><input value={row.date || ''} onChange={e => updateTaRow(i, 'date', e.target.value)} className="w-[82px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent" /></td>
                                  <td className="px-1 py-1"><input value={row.trainNo || ''} onChange={e => updateTaRow(i, 'trainNo', e.target.value)} className="w-[70px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent" /></td>
                                  <td className="px-1 py-1"><input value={row.departureTime || ''} onChange={e => updateTaRow(i, 'departureTime', e.target.value)} className="w-[56px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent text-center" /></td>
                                  <td className="px-1 py-1"><input value={row.arrivalTime || ''} onChange={e => updateTaRow(i, 'arrivalTime', e.target.value)} className="w-[56px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent text-center" /></td>
                                  <td className="px-1 py-1"><input value={row.from || ''} onChange={e => updateTaRow(i, 'from', e.target.value)} className="w-[90px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent" /></td>
                                  <td className="px-1 py-1"><input value={row.to || ''} onChange={e => updateTaRow(i, 'to', e.target.value)} className="w-[90px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent" /></td>
                                  <td className="px-1 py-1"><input value={row.absenceHours ?? ''} onChange={e => updateTaRow(i, 'absenceHours', e.target.value)} className="w-[44px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent text-right" /></td>
                                  <td className="px-1 py-1"><input value={row.taPercentage || ''} onChange={e => updateTaRow(i, 'taPercentage', e.target.value)} className="w-[52px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent text-center" /></td>
                                  <td className="px-1 py-1"><input value={row.amount ?? ''} onChange={e => updateTaRow(i, 'amount', e.target.value)} className="w-[72px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-slate-300 focus:border-blue-400 focus:ring-1 focus:ring-blue-200 outline-none bg-transparent text-right font-semibold" /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Contingency Bill Table */}
                    {(previewData.travelData?.contingency_bill?.length > 0) && (
                      <div className="bg-white rounded-xl border border-amber-200 overflow-hidden shadow-sm">
                        <div className="px-5 py-3 bg-gradient-to-r from-amber-500 to-orange-500">
                          <h3 className="text-sm font-bold text-white tracking-wide uppercase">Contingency (Conveyance) Bill</h3>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="bg-amber-50 border-b border-amber-200">
                                <th className="px-3 py-2.5 text-left font-semibold text-amber-800 whitespace-nowrap">#</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-amber-800 whitespace-nowrap">Date</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-amber-800 whitespace-nowrap min-w-[200px]">Particulars</th>
                                <th className="px-3 py-2.5 text-right font-semibold text-amber-800 whitespace-nowrap">KM</th>
                                <th className="px-3 py-2.5 text-right font-semibold text-amber-800 whitespace-nowrap">Rate</th>
                                <th className="px-3 py-2.5 text-right font-semibold text-amber-800 whitespace-nowrap">Amount (₹)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {previewData.travelData.contingency_bill.map((row: any, i: number) => (
                                <tr key={i} className={`border-b border-amber-100 ${i % 2 === 0 ? 'bg-white' : 'bg-amber-50/30'} hover:bg-amber-50/60 transition-colors`}>
                                  <td className="px-3 py-2 text-amber-400 font-medium">{i + 1}</td>
                                  <td className="px-1 py-1"><input value={row.date || ''} onChange={e => updateContRow(i, 'date', e.target.value)} className="w-[82px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-amber-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-200 outline-none bg-transparent" /></td>
                                  <td className="px-1 py-1"><input value={row.particulars || ''} onChange={e => updateContRow(i, 'particulars', e.target.value)} className="w-full min-w-[180px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-amber-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-200 outline-none bg-transparent" /></td>
                                  <td className="px-1 py-1"><input value={row.km || ''} onChange={e => updateContRow(i, 'km', e.target.value)} className="w-[50px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-amber-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-200 outline-none bg-transparent text-right" /></td>
                                  <td className="px-1 py-1"><input value={row.rate || ''} onChange={e => updateContRow(i, 'rate', e.target.value)} className="w-[60px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-amber-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-200 outline-none bg-transparent text-right" /></td>
                                  <td className="px-1 py-1"><input value={row.amount ?? ''} onChange={e => updateContRow(i, 'amount', e.target.value)} className="w-[72px] px-2 py-1.5 text-xs rounded border border-transparent hover:border-amber-300 focus:border-amber-400 focus:ring-1 focus:ring-amber-200 outline-none bg-transparent text-right font-semibold" /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Summary Card */}
                    <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-xl p-5 text-white shadow-lg">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-4">Bill Summary</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="bg-white/5 rounded-lg px-4 py-3 border border-white/10">
                          <div className="text-[11px] text-slate-400 uppercase tracking-wide">TA Amount</div>
                          <div className="text-xl font-bold text-emerald-400 mt-1">₹{(previewData.totals?.taAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                        </div>
                        <div className="bg-white/5 rounded-lg px-4 py-3 border border-white/10">
                          <div className="text-[11px] text-slate-400 uppercase tracking-wide">Contingency</div>
                          <div className="text-xl font-bold text-amber-400 mt-1">₹{(previewData.totals?.contingencyAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                        </div>
                        <div className="bg-white/5 rounded-lg px-4 py-3 border border-white/10 ring-1 ring-white/10">
                          <div className="text-[11px] text-slate-400 uppercase tracking-wide">Grand Total</div>
                          <div className="text-xl font-bold text-white mt-1">₹{(previewData.totals?.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                          {previewData.totals?.amountInWords && (
                            <div className="text-[10px] text-slate-400 mt-1 italic capitalize">{previewData.totals.amountInWords}</div>
                          )}
                        </div>
                      </div>
                    </div>

                  </div>
                )}
              </div>
            )}

            {/* Navigation Buttons */}
            <div className="mt-8 pt-6 border-t border-slate-100 flex items-center justify-between">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={prevStep}
                  disabled={step === 1 || isLoading}
                  className={`flex items-center gap-2 font-semibold py-2.5 px-5 rounded-xl transition-all ${step === 1 ? 'opacity-0 pointer-events-none' : 'text-slate-600 bg-slate-100 hover:bg-slate-200'}`}
                >
                  <ChevronLeft size={18} />
                  Back
                </button>
                <button
                  type="button"
                  onClick={handleClearForm}
                  disabled={isLoading}
                  className="flex items-center gap-2 font-semibold py-2.5 px-5 rounded-xl transition-all text-red-600 bg-red-50 hover:bg-red-100"
                >
                  Reset Form
                </button>
              </div>

              {step < 4 ? (
                <button
                  type="button"
                  onClick={nextStep}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-6 rounded-xl transition-all flex items-center gap-2 shadow-md shadow-blue-600/20"
                >
                  Next Step
                  <ChevronRight size={18} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={isLoading}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-8 rounded-xl transition-all flex items-center gap-2 disabled:opacity-70 shadow-lg shadow-blue-600/30"
                >
                  {isLoading ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                      {loadingMessage}
                    </>
                  ) : (
                    <>
                      <Send size={18} />
                      Generate Official TA Bill
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        <TrainStatusChecker />
      </main>
    </div>
  );
}
