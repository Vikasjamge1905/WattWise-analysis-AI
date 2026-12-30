import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Zap } from 'lucide-react';
import { authService } from '@/src/services';
import { useAppStore } from '@/src/stores/appStore';
import type { UserRole } from '@/src/types/api';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

const fieldLabelClass =
  'font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#5E6D82]';

const inputClass =
  'w-full rounded-[6px] border border-[#D8DFE9] bg-[#F4F6F9] px-4 py-3 font-mono text-[0.88rem] text-[#0A111F] placeholder:text-[#8E9BAE] outline-none transition-all focus:border-[#0284C7] focus:bg-white focus:ring-[3px] focus:ring-[#0284C7]/15';

export function AuthPage() {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [industry, setIndustry] = useState('Retail Chain');
  const [resetToken, setResetToken] = useState('');
  const [loading, setLoading] = useState(false);

  const setAuth = useAppStore((s) => s.setAuth);
  const navigate = useNavigate();

  const handleDemo = async (role: UserRole) => {
    setLoading(true);
    try {
      const res = await authService.demoLogin(role);
      setAuth(res.token, res.user);
      toast.success(`Signed in as ${res.user.full_name} (Demo ${role.replace('_', ' ')})`);
      navigate('/dashboard');
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await authService.login(email, password);
        setAuth(res.token, res.user);
        toast.success(`Welcome back, ${res.user.full_name}`);
        navigate('/dashboard');
      } else if (mode === 'register') {
        const res = await authService.register({
          full_name: fullName,
          email,
          password,
          business_name: businessName || undefined,
          industry,
        });
        setAuth(res.token, res.user);
        toast.success('Account created successfully.');
        navigate('/dashboard');
      } else if (mode === 'forgot') {
        const res = await authService.forgotPassword(email);
        toast.success(res.message);
        if (res.reset_token_preview) {
          setResetToken(res.reset_token_preview);
          setMode('reset');
        }
      } else if (mode === 'reset') {
        const res = await authService.resetPassword(resetToken, password);
        toast.success(res.message);
        setMode('login');
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#F4F6F9] font-[var(--font-jakarta)] text-[#0A111F] selection:bg-[#0284C7] selection:text-white">
      {/* Subtle ambient radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -right-52 -top-52 h-[700px] w-[700px] rounded-full bg-[radial-gradient(circle,rgba(2,132,199,0.09)_0%,transparent_70%)]"
      />

      <div className="relative z-10 mx-auto grid min-h-screen w-full max-w-[1540px] grid-rows-[auto_1fr_auto] gap-7 px-5 py-6 sm:px-10 lg:px-14 lg:py-9">
        {/* Minimalist Editorial Topbar */}
        <header className="flex items-center justify-between border-b-2 border-[#0A111F] pb-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-[#0A111F] text-white">
              <Zap className="h-5 w-5" strokeWidth={2.4} />
            </div>
            <span className="text-[1.35rem] font-extrabold uppercase tracking-[-0.03em] text-[#0A111F] whitespace-nowrap">
              WattWise AI
            </span>
          </div>
          <span className="hidden sm:inline-block rounded-md bg-[#E0F2FE] px-3.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-[#0369A1] whitespace-nowrap">
            Multi-Branch Energy Platform
          </span>
        </header>

        {/* Main Structural Split */}
        <main className="grid min-h-0 grid-cols-1 items-stretch gap-7 lg:grid-cols-[1.28fr_1fr] lg:gap-10">
          {/* Left Side: Editorial Presentation */}
          <section className="relative hidden flex-col justify-between rounded-[12px] border border-[#D8DFE9] bg-white p-10 shadow-[0_4px_20px_rgba(10,17,31,0.03)] lg:flex xl:px-13 xl:py-14">
            <span className="absolute right-8 top-7 font-mono text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#8E9BAE]">
              Commercial Portfolio
            </span>

            <div className="my-auto flex max-w-[680px] flex-col gap-6">
              <div className="font-mono text-[11.5px] font-bold uppercase tracking-[0.14em] text-[#0369A1]">
                Enterprise Energy Intelligence
              </div>

              <h1 className="text-[clamp(2.35rem,3vw,3.25rem)] font-extrabold leading-[1.08] tracking-[-0.04em] text-[#0A111F] text-balance">
                Energy intelligence built for multi-branch enterprises
              </h1>

              <p className="text-[1.05rem] leading-[1.6] text-[#5E6D82]">
                Automate electricity bill extraction with Document AI, validate meter math before approval, forecast consumption using walk-forward ML models, and manage budgets in real time.
              </p>

              <div className="mt-2 grid gap-5 border-t border-[#D8DFE9] pt-8">
                <div className="grid grid-cols-[44px_1fr] gap-3">
                  <span className="flex h-7 items-center justify-center rounded-[4px] bg-[#E0F2FE] font-mono text-xs font-bold text-[#0369A1]">
                    [01]
                  </span>
                  <div>
                    <h4 className="mb-1 text-[0.98rem] font-bold tracking-[-0.01em] text-[#0A111F]">
                      Structured Bill Processing
                    </h4>
                    <p className="text-[0.85rem] leading-[1.45] text-[#5E6D82]">
                      Supports MSEDCL, Tata Power, Adani Electricity, BEST, and generic PDF or image bills.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-[44px_1fr] gap-3">
                  <span className="flex h-7 items-center justify-center rounded-[4px] bg-[#E0F2FE] font-mono text-xs font-bold text-[#0369A1]">
                    [02]
                  </span>
                  <div>
                    <h4 className="mb-1 text-[0.98rem] font-bold tracking-[-0.01em] text-[#0A111F]">
                      Leakage-Free Forecasting
                    </h4>
                    <p className="text-[0.85rem] leading-[1.45] text-[#5E6D82]">
                      Chronological walk-forward validation across baseline, Ridge, Random Forest, and boosted tree models.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-[44px_1fr] gap-3">
                  <span className="flex h-7 items-center justify-center rounded-[4px] bg-[#E0F2FE] font-mono text-xs font-bold text-[#0369A1]">
                    [03]
                  </span>
                  <div>
                    <h4 className="mb-1 text-[0.98rem] font-bold tracking-[-0.01em] text-[#0A111F]">
                      Automated Quality Assurance
                    </h4>
                    <p className="text-[0.85rem] leading-[1.45] text-[#5E6D82]">
                      Detects duplicate uploads, meter reading mismatches, and sudden cost spikes before data enters analytics.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-6 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-[#0369A1]">
              Commercial Bill Processing &amp; Forecasting
            </div>
          </section>

          {/* Right Side: Light Editorial Login Card */}
          <section className="flex flex-col justify-center rounded-[12px] border border-[#D8DFE9] bg-white px-6 py-10 shadow-[0_10px_30px_rgba(10,17,31,0.04)] sm:px-10 lg:px-12 lg:py-14">
            <div className="mx-auto flex w-full max-w-[410px] flex-col gap-6">
              <div>
                <h2 className="mb-1.5 text-[1.85rem] font-extrabold tracking-[-0.03em] text-[#0A111F]">
                  {mode === 'login' && 'Sign in to WattWise AI'}
                  {mode === 'register' && 'Create enterprise account'}
                  {mode === 'forgot' && 'Reset your password'}
                  {mode === 'reset' && 'Set a new password'}
                </h2>
                <p className="text-[0.88rem] text-[#5E6D82]">
                  {mode === 'login' && 'Access dashboards, bill processing, and ML forecasts.'}
                  {mode === 'register' && 'Register your account and onboard your first business.'}
                  {mode === 'forgot' && 'Enter your email address to generate a reset token.'}
                  {mode === 'reset' && 'Enter your reset token and choose a strong password.'}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="flex flex-col gap-[18px]">
                {mode === 'register' && (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="ww-name" className={fieldLabelClass}>Full name</label>
                      <input
                        id="ww-name"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Aarav Mehta"
                        className={inputClass}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="ww-biz" className={fieldLabelClass}>Business name</label>
                        <input
                          id="ww-biz"
                          value={businessName}
                          onChange={(e) => setBusinessName(e.target.value)}
                          placeholder="Acme Retail Ltd."
                          className={inputClass}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="ww-ind" className={fieldLabelClass}>Industry</label>
                        <input
                          id="ww-ind"
                          value={industry}
                          onChange={(e) => setIndustry(e.target.value)}
                          placeholder="Retail Chain"
                          className={inputClass}
                        />
                      </div>
                    </div>
                  </>
                )}

                {mode !== 'reset' && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="ww-email" className={fieldLabelClass}>Work email</label>
                    <input
                      id="ww-email"
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      className={inputClass}
                    />
                  </div>
                )}

                {mode === 'reset' && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="ww-token" className={fieldLabelClass}>Reset token</label>
                    <input
                      id="ww-token"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Paste reset token"
                      className={inputClass}
                    />
                  </div>
                )}

                {mode !== 'forgot' && (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="ww-password" className={fieldLabelClass}>
                      {mode === 'reset' ? 'New password' : 'Password'}
                    </label>
                    <input
                      id="ww-password"
                      required
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className={inputClass}
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-1 w-full rounded-[6px] bg-[#0A111F] px-4 py-3.5 text-[0.95rem] font-bold uppercase tracking-[0.05em] text-white transition-colors hover:bg-[#1E293B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/50 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {loading
                    ? 'Please wait...'
                    : mode === 'login'
                    ? 'Sign in'
                    : mode === 'register'
                    ? 'Create account'
                    : mode === 'forgot'
                    ? 'Send reset link'
                    : 'Update password'}
                </button>
              </form>

              <div className="flex items-center justify-between font-mono text-[0.72rem]">
                {mode === 'login' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setMode('forgot')}
                      className="text-[#5E6D82] transition-colors hover:text-[#0A111F] cursor-pointer"
                    >
                      Forgot password?
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('register')}
                      className="font-bold text-[#0369A1] transition-colors hover:text-[#0284C7] cursor-pointer"
                    >
                      Create account
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className="font-bold text-[#0369A1] transition-colors hover:text-[#0284C7] cursor-pointer"
                  >
                    Back to sign in
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-3 border-t border-[#D8DFE9] pt-5">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#5E6D82]">
                  Explore with synthetic demo data (local development workspace)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemo('admin')}
                    className="whitespace-nowrap rounded-[5px] border border-[#D8DFE9] bg-[#F4F6F9] px-1 py-2.5 text-center font-mono text-[11px] font-semibold text-[#0A111F] transition-all hover:border-[#0284C7] hover:bg-white hover:text-[#0369A1] disabled:opacity-50 cursor-pointer"
                  >
                    Demo Admin
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemo('energy_manager')}
                    className="whitespace-nowrap rounded-[5px] border border-[#D8DFE9] bg-[#F4F6F9] px-1 py-2.5 text-center font-mono text-[11px] font-semibold text-[#0A111F] transition-all hover:border-[#0284C7] hover:bg-white hover:text-[#0369A1] disabled:opacity-50 cursor-pointer"
                  >
                    Demo Manager
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemo('viewer')}
                    className="whitespace-nowrap rounded-[5px] border border-[#D8DFE9] bg-[#F4F6F9] px-1 py-2.5 text-center font-mono text-[11px] font-semibold text-[#0A111F] transition-all hover:border-[#0284C7] hover:bg-white hover:text-[#0369A1] disabled:opacity-50 cursor-pointer"
                  >
                    Demo Viewer
                  </button>
                </div>
              </div>
            </div>
          </section>
        </main>

        {/* Clean Editorial Footer */}
        <footer className="flex flex-col gap-2 border-t border-[#D8DFE9] pt-5 font-mono text-[11.5px] text-[#5E6D82] sm:flex-row sm:items-center sm:justify-between">
          <div>WattWise AI · Commercial Energy Processing &amp; Forecasting Platform</div>
          <div className="flex items-center gap-3 text-[#059669]">
            <span>Role-Based Access</span>
            <span aria-hidden="true" className="text-[#8E9BAE]">·</span>
            <span>Demo Ready</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
