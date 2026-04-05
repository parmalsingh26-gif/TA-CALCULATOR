import React, { useState, useEffect } from 'react';
import { auth } from '../firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { Save, User, ArrowLeft, Trash2, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { SignedInBadge } from './SignedInBadge';

const emptyForm = {
  employeeName: '',
  basicPay: '',
  payLevel: '',
  designation: '',
  department: '',
  pfNo: '',
  ticketNo: '',
  passNo: '',
  headquarter: '',
  appointmentDate: '',
  billUnit: '',
  billFormatPreference: 'GA31' as 'GA31' | 'WR',
};

export default function Settings() {
  const [formData, setFormData] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [showAdminLink, setShowAdminLink] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setFormData(emptyForm);
        setShowAdminLink(false);
        setLoading(false);
        return;
      }
      setLoading(true);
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
              ...emptyForm,
              employeeName: data.employeeName ?? '',
              basicPay: data.basicPay ?? '',
              payLevel: data.payLevel ?? '',
              designation: data.designation ?? '',
              department: data.department ?? '',
              pfNo: data.pfNo ?? '',
              ticketNo: data.ticketNo ?? '',
              passNo: data.passNo ?? '',
              headquarter: data.headquarter ?? '',
              appointmentDate: data.appointmentDate ?? '',
              billUnit: typeof data.billUnit === 'string' ? data.billUnit : '',
              billFormatPreference: data.billFormatPreference === 'WR' ? 'WR' : 'GA31',
            });
          }
        } else if (!cancelled) {
          toast.error('Failed to load profile');
        }
        if (adminRes.ok && !cancelled) {
          const ad = await adminRes.json();
          setShowAdminLink(Boolean(ad.isAdmin));
        }
      } catch (error) {
        console.error('Error fetching profile:', error);
        if (!cancelled) toast.error('Failed to load profile');
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;
    setSaving(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(formData),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Save failed');
      }
      toast.success('Profile saved successfully!');
    } catch (error: any) {
      console.error('Error saving profile:', error);
      toast.error(error?.message || 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (!auth.currentUser) return;
    if (!window.confirm('Are you sure you want to clear your saved profile details? This cannot be undone.')) return;

    setClearing(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch('/api/settings', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Clear failed');
      }
      setFormData(emptyForm);
      toast.success('Profile cleared successfully!');
    } catch (error: any) {
      console.error('Error clearing profile:', error);
      toast.error(error?.message || 'Failed to clear profile');
    } finally {
      setClearing(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-10 shadow-sm">
        <div className="max-w-3xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="p-2 hover:bg-slate-100 rounded-lg text-slate-600 transition-colors">
              <ArrowLeft size={20} />
            </button>
            <h1 className="text-xl font-bold tracking-tight text-slate-800">Profile Settings</h1>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <SignedInBadge />
            {showAdminLink && (
              <a
                href="/admin.html"
                className="flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-800"
                title="Admin dashboard"
              >
                <Shield size={18} />
                Admin
              </a>
            )}
            <button onClick={() => navigate('/history')} className="text-sm font-medium text-slate-600 hover:text-blue-600 transition-colors">
              View History
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in-up">
          <div className="p-6 border-b border-slate-100 bg-slate-50/50 flex items-center gap-3">
            <div className="bg-blue-100 p-3 rounded-full text-blue-600">
              <User size={24} />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-800">Default Details</h2>
              <p className="text-sm text-slate-500 mt-0.5">Save your details here to auto-fill the TA Bill generator (stored on the server).</p>
            </div>
          </div>

          <form onSubmit={handleSave} className="p-6 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Employee Name</label>
                <input type="text" name="employeeName" value={formData.employeeName} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="John Doe" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Basic Pay</label>
                <input type="number" name="basicPay" value={formData.basicPay} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="44900" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Pay Level</label>
                <input type="text" name="payLevel" value={formData.payLevel} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="e.g. Level 6" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Designation</label>
                <input type="text" name="designation" value={formData.designation} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="e.g., Fitter 1" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Department</label>
                <input type="text" name="department" value={formData.department} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="e.g., Mechanical" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Date of Appointment</label>
                <input type="date" name="appointmentDate" value={formData.appointmentDate} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">PF No.</label>
                <input type="text" name="pfNo" value={formData.pfNo} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="PF123456" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Ticket/Pass No.</label>
                <input type="text" name="ticketNo" value={formData.ticketNo} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="TKT-9876" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Pass No. / UPN No.</label>
                <input type="text" name="passNo" value={formData.passNo} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="UPN 35559998" />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <label className="text-sm font-semibold text-slate-700">Headquarter</label>
                <input type="text" name="headquarter" value={formData.headquarter} onChange={handleChange} className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all" placeholder="e.g., New Delhi" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-slate-700">Bill Unit (WR form)</label>
                <input
                  type="text"
                  name="billUnit"
                  value={formData.billUnit}
                  onChange={handleChange}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all"
                  placeholder="822102"
                />
                <p className="text-xs text-slate-500">Western Railway Excel header. Leave blank to use 822102.</p>
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <label className="text-sm font-semibold text-slate-700">Choose Bill Print Format</label>
                <select
                  name="billFormatPreference"
                  value={formData.billFormatPreference}
                  onChange={handleChange}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 outline-none transition-all bg-white"
                >
                  <option value="GA31">Standard Form (G.A. 31)</option>
                  <option value="WR">Western Railway Format</option>
                </select>
                <p className="text-xs text-slate-500">Used for Excel / PDF export from the dashboard preview.</p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex justify-between items-center">
              <button
                type="button"
                onClick={handleClear}
                disabled={clearing || saving}
                className="text-red-600 hover:text-red-700 hover:bg-red-50 font-medium py-2.5 px-4 rounded-xl transition-all flex items-center gap-2 disabled:opacity-70"
              >
                <Trash2 size={18} />
                {clearing ? 'Clearing...' : 'Clear Profile'}
              </button>
              <button
                type="submit"
                disabled={saving || clearing}
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-6 rounded-xl transition-all flex items-center gap-2 disabled:opacity-70 shadow-md shadow-blue-600/20"
              >
                <Save size={18} />
                {saving ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
