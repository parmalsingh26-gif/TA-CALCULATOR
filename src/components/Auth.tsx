import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signInWithPopup, GoogleAuthProvider } from 'firebase/auth';
import { auth } from '../firebase';
import {
  FileSpreadsheet,
  Mail,
  Lock,
  LogIn,
  UserPlus,
  Sparkles,
  FileDown,
  UserCircle,
  ShieldCheck,
  PenLine,
} from 'lucide-react';
import { toast } from 'sonner';

const glassCard =
  'rounded-2xl border border-white/20 bg-white/[0.08] p-4 shadow-lg backdrop-blur-xl transition hover:bg-white/[0.12] hover:border-white/30';

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      if (isLogin) {
        await signInWithEmailAndPassword(auth, email, password);
        toast.success('Successfully logged in!');
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
        toast.success('Account created successfully!');
      }
      navigate('/');
    } catch (error: any) {
      console.error('Auth error:', error);
      toast.error(error.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      toast.success('Successfully logged in with Google!');
      navigate('/');
    } catch (error: any) {
      console.error('Google Auth error:', error);
      toast.error(error.message || 'Google authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const features = [
    {
      icon: Sparkles,
      title: 'AI-powered TA',
      desc: 'Turn journey details into structured TA rows with Gemini.',
    },
    {
      icon: FileDown,
      title: 'Excel & PDF',
      desc: 'Export official-format bills ready to submit.',
    },
    {
      icon: UserCircle,
      title: 'Saved profile',
      desc: 'Auto-fill employee details from your secure profile.',
    },
    {
      icon: ShieldCheck,
      title: 'Secure sign-in',
      desc: 'Firebase Auth — Google or email, encrypted in transit.',
    },
  ];

  return (
    <div className="relative min-h-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Atmospheric background — CSS only (no external images) */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 120% 80% at 100% 0%, rgba(59, 130, 246, 0.35) 0%, transparent 55%), radial-gradient(ellipse 90% 70% at 0% 100%, rgba(99, 102, 241, 0.3) 0%, transparent 50%), linear-gradient(165deg, #0f172a 0%, #1e3a5f 38%, #1e1b4b 100%)',
        }}
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-slate-950/50 via-transparent to-indigo-950/60" />
      <div className="pointer-events-none absolute -right-32 -top-32 h-[min(80vw,720px)] w-[min(80vw,720px)] rounded-full bg-blue-500/25 blur-[100px]" />
      <div className="pointer-events-none absolute -bottom-40 -left-24 h-[min(70vw,600px)] w-[min(70vw,600px)] rounded-full bg-indigo-500/20 blur-[90px]" />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.15]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-[1400px] flex-col lg:flex-row">
        {/* Left — brand + glass feature grid */}
        <div className="flex flex-1 flex-col justify-center px-6 py-10 sm:px-10 lg:px-14 xl:px-20 lg:py-16">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-blue-200/80">
            Indian Railways · 7th CPC TA
          </p>
          <h1 className="max-w-xl text-3xl font-bold leading-tight tracking-tight text-white sm:text-4xl lg:text-[2.65rem] lg:leading-[1.15]">
            Build official TA bills{' '}
            <span className="bg-gradient-to-r from-sky-300 via-blue-200 to-indigo-300 bg-clip-text text-transparent">
              faster
            </span>
            , with AI-assisted rows and exports.
          </h1>
          <p className="mt-4 max-w-lg text-sm leading-relaxed text-slate-300/90 sm:text-base">
            Official TA Bill Generator — travelling allowance and contingency in one workspace. Sign in to save your
            profile and generate bills securely.
          </p>

          <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
            {features.map(({ icon: Icon, title, desc }) => (
              <div key={title} className={glassCard}>
                <div className="flex gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-sky-200">
                    <Icon className="h-5 w-5" strokeWidth={2} />
                  </div>
                  <div>
                    <p className="font-semibold text-white">{title}</p>
                    <p className="mt-1 text-xs leading-snug text-slate-300/90">{desc}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Architect credit — compact, classic */}
          <div className="mt-12 flex items-stretch gap-4 sm:mt-14">
            <div
              className="w-1 shrink-0 rounded-full bg-gradient-to-b from-amber-300/90 via-amber-400/50 to-amber-600/30 shadow-[0_0_12px_rgba(251,191,36,0.25)]"
              aria-hidden
            />
            <div className="min-w-0 pt-0.5">
              <div className="flex items-center gap-2 text-amber-200/90">
                <PenLine className="h-3.5 w-3.5 opacity-80" strokeWidth={2} aria-hidden />
                <span className="text-[10px] font-semibold uppercase tracking-[0.32em]">System architecture</span>
              </div>
              <p
                className="mt-2 text-[0.95rem] font-semibold leading-snug tracking-[0.14em] text-white antialiased sm:text-[1.05rem] sm:tracking-[0.16em]"
                style={{
                  fontFamily: "'Cormorant Garamond', Georgia, 'Times New Roman', serif",
                  textShadow: '0 1px 2px rgba(0,0,0,0.35), 0 0 24px rgba(255,255,255,0.06)',
                }}
              >
                PARMAL SINGH GURJAR
              </p>
              <p className="mt-1 text-[11px] font-medium text-slate-400/95">Product design · technical build</p>
            </div>
          </div>
        </div>

        {/* Right — solid auth card */}
        <div className="flex flex-1 items-center justify-center px-4 pb-12 pt-4 sm:px-8 lg:px-12 lg:py-16">
          <div className="w-full max-w-md rounded-3xl border border-slate-200/80 bg-white p-6 shadow-2xl shadow-slate-900/25 sm:p-8">
            <div className="mb-6 flex flex-col items-center text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-lg shadow-blue-600/35">
                <FileSpreadsheet className="h-7 w-7" strokeWidth={2} />
              </div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Official TA Bill Generator</h2>
              <p className="mt-1 text-sm text-slate-500">
                {isLogin ? 'Welcome back — sign in to continue.' : 'Create an account to get started.'}
              </p>
            </div>

            {/* Login / Create tabs — same state as before */}
            <div className="mb-6 flex rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setIsLogin(true)}
                className={`flex-1 rounded-lg py-2.5 text-sm font-semibold transition-all ${
                  isLogin ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => setIsLogin(false)}
                className={`flex-1 rounded-lg py-2.5 text-sm font-semibold transition-all ${
                  !isLogin ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="ml-1 text-sm font-medium text-slate-700">Email address</label>
                <div className="relative">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
                    <Mail className="h-[18px] w-[18px] text-slate-400" />
                  </div>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-11 pr-4 text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                    placeholder="you@example.com"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="ml-1 text-sm font-medium text-slate-700">Password</label>
                <div className="relative">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
                    <Lock className="h-[18px] w-[18px] text-slate-400" />
                  </div>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-11 pr-4 text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                    placeholder="••••••••"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-3.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition hover:from-blue-500 hover:to-indigo-500 disabled:opacity-70"
              >
                {isLogin ? <LogIn className="h-[18px] w-[18px]" /> : <UserPlus className="h-[18px] w-[18px]" />}
                {isLogin ? 'Sign in securely' : 'Create account'}
              </button>
            </form>

            <div className="mt-6">
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white px-3 font-medium text-slate-400">or</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading}
                className="mt-5 flex w-full items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white py-3.5 text-sm font-semibold text-slate-800 shadow-sm transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-70"
              >
                <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden>
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                Continue with Google
              </button>
            </div>

            <div className="mt-8 border-t border-slate-100 pt-6 text-center">
              <div
                className="mx-auto mb-3 h-px max-w-[180px] bg-gradient-to-r from-transparent via-slate-300/90 to-transparent"
                aria-hidden
              />
              <p className="text-[9px] font-semibold uppercase tracking-[0.26em] text-slate-400">System architect</p>
              <p
                className="mt-1 text-sm font-semibold tracking-wide text-slate-700"
                style={{ fontFamily: "'Cormorant Garamond', Georgia, 'Times New Roman', serif" }}
              >
                PARMAL SINGH GURJAR
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
