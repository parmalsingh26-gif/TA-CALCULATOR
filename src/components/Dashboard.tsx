import React, { useState, useRef, useEffect } from 'react';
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
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../firebase';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import { toast } from 'sonner';
import { SignedInBadge } from './SignedInBadge';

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
  const [showAdminLink, setShowAdminLink] = useState(false);

  const templateInputRef = useRef<HTMLInputElement>(null);
  const documentsInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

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

  if (loadingProfile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-gradient-to-b from-white via-white to-slate-50/90 shadow-sm">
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
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                title="Admin dashboard"
              >
                <Shield size={18} />
                Admin
              </a>
            )}
            <button onClick={() => navigate('/history')} className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="History">
              <Clock size={20} />
            </button>
            <button onClick={() => navigate('/settings')} className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Settings">
              <Settings size={20} />
            </button>
            <button onClick={handleLogout} className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors" title="Logout">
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

            {/* Step 2: Journey Details */}
            {step === 2 && (
              <div className="space-y-4 animate-fade-in-up">
                <div className="bg-blue-50 p-4 rounded-xl border border-blue-100">
                  <p className="text-sm text-blue-800 font-medium">
                    If you are uploading clear tickets or PDFs in the next step, you can leave this blank. The AI will extract details from the documents.
                  </p>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-600">Manual Journey Details</label>
                  <textarea
                    name="manualDetails"
                    value={formData.manualDetails}
                    onChange={handleInputChange}
                    rows={10}
                    className="w-full px-4 py-3 text-sm rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition-all resize-y"
                    placeholder="E.g., Departed HQ on 12/10/2023 at 08:00 AM via Train 12345 to Station B. Arrived at 14:00. Returned on 13/10/2023 at 18:00..."
                  ></textarea>
                </div>
              </div>
            )}

            {/* Step 3: Attachments */}
            {step === 3 && (
              <div className="space-y-5 animate-fade-in-up">
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-600">Attach Tickets, Office Orders, or Receipts (Images/PDFs)</label>
                  <div
                    onClick={() => documentsInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-colors ${documentFiles.length > 0 ? 'border-blue-400 bg-blue-50' : 'border-slate-300 hover:border-slate-400 bg-slate-50 hover:bg-slate-100'}`}
                  >
                    <input
                      type="file"
                      ref={documentsInputRef}
                      onChange={(e) => setDocumentFiles(Array.from(e.target.files || []))}
                      accept="image/*,.pdf"
                      multiple
                      className="hidden"
                    />
                    <FileText className={`mx-auto mb-3 ${documentFiles.length > 0 ? 'text-blue-600' : 'text-slate-400'}`} size={38} />
                    <p className="text-base font-semibold text-slate-800">
                      {documentFiles.length > 0 ? `${documentFiles.length} file(s) selected` : 'Click to upload documents'}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">Images and PDFs supported • Multiple files allowed</p>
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
                    <div><span className="text-slate-500">Documents:</span> <span className="font-medium text-slate-800">{documentFiles.length} files attached</span></div>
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

                {previewOpen && (
                  <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="font-semibold text-slate-800 text-sm">Preview (Editable)</div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => downloadFromPreview('xlsx')} className="text-sm font-semibold px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white">
                          Download Excel
                        </button>
                        <button type="button" onClick={() => downloadFromPreview('pdf')} className="text-sm font-semibold px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white">
                          Download PDF
                        </button>
                        <button type="button" onClick={() => downloadFromPreview('zip')} className="text-sm font-semibold px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white">
                          Download ZIP (both)
                        </button>
                      </div>
                    </div>
                    <div className="p-4">
                      <textarea
                        value={previewJson}
                        onChange={(e) => setPreviewJson(e.target.value)}
                        rows={16}
                        className="w-full font-mono text-xs px-3 py-2 rounded-lg border border-slate-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                      />
                      <p className="mt-2 text-xs text-slate-500">
                        You can make minor corrections here before downloading. Keep valid JSON.
                      </p>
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
      </main>
    </div>
  );
}
