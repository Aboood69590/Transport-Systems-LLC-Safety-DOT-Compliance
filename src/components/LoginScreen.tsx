import React, { useState } from 'react';
import { ShieldCheck, Mail, AlertCircle, Loader2, KeyRound } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';

interface LoginScreenProps {
  externalError?: string | null;
  onLocalLogin: (token: string) => Promise<void>;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ externalError, onLocalLogin }) => {
  const [loading, setLoading] = useState(false);
  const [localLoading, setLocalLoading] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
      if (msg.toLowerCase().includes('popup-closed-by-user')) {
        setError('Sign-in popup was closed before completing.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLocalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('Enter both username and password.');
      return;
    }
    if (mfaRequired && mfaCode.trim().length !== 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setError(null);
    setLocalLoading(true);
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          ...(mfaRequired ? { mfa_code: mfaCode.trim() } : {}),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        token?: string;
        mfaRequired?: boolean;
        error?: string;
      };
      if (resp.ok && data.mfaRequired) {
        setMfaRequired(true);
        setMfaCode('');
        return;
      }
      if (!resp.ok || !data.token) {
        throw new Error(data.error || 'Invalid username or password.');
      }
      await onLocalLogin(data.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLocalLoading(false);
    }
  };

  const displayError = error || externalError;

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#0c1935] px-4 py-10">
      <img
        src="/assets/aistudio/thumb-1920-1390014_31f8ee24.jpg"
        alt="Transport Systems LLC fleet truck"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-50"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#0c1935]/90 via-[#162849]/75 to-[#0c1935]/90" />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/15 bg-white/95 p-8 shadow-2xl backdrop-blur-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <img
            src="/assets/aistudio/Logo_50306402.png"
            alt="Transport Systems LLC"
            className="mb-4 h-16 w-auto object-contain"
          />
          <span className="mb-2 inline-block rounded bg-[#c8102e] px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-white uppercase">
            Safety &amp; DOT Compliance
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-[#162849]">
            Fleet Compliance Portal
          </h1>
          <p className="mt-1.5 text-sm text-[#647184]">
            Live Motive HOS, ELD, DVIR audits, DOT logbook reviews, and driver document expiry tracking.
          </p>
        </div>

        {displayError && (
          <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{displayError}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleSignIn}
          disabled={loading || localLoading}
          className="flex w-full items-center justify-center gap-3 rounded-lg border border-[#dfe5ef] bg-white px-4 py-3 text-sm font-semibold text-[#172b4d] shadow-xs transition hover:border-[#162849]/40 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-5 w-5 animate-spin text-[#162849]" />
          ) : (
            <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.88-3c-1.07.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.11-6.7-4.94H1.29v3.1A12 12 0 0 0 12 24z" />
              <path fill="#FBBC05" d="M5.3 14.31a7.2 7.2 0 0 1 0-4.62v-3.1H1.29a12 12 0 0 0 0 10.82l4.01-3.1z" />
              <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.59l4.01 3.1C6.24 6.86 8.88 4.75 12 4.75z" />
            </svg>
          )}
          <span>{loading ? 'Signing in...' : 'Sign in with Google'}</span>
        </button>

        <div className="my-4 flex items-center gap-3">
          <div className="h-px flex-1 bg-[#dfe5ef]" />
          <span className="text-[11px] font-medium text-[#647184] uppercase">Or Team Login</span>
          <div className="h-px flex-1 bg-[#dfe5ef]" />
        </div>

        <form onSubmit={handleLocalSubmit} className="space-y-3">
          {!mfaRequired ? (
            <>
              <input
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username (e.g. admin, saleh, obaid)"
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2.5 text-sm text-[#162849] focus:border-[#162849] focus:outline-none"
              />
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2.5 text-sm text-[#162849] focus:border-[#162849] focus:outline-none"
              />
            </>
          ) : (
            <div className="space-y-2.5 rounded-xl border border-[#dfe5ef] bg-slate-50 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#162849]">
                <ShieldCheck className="h-4 w-4 text-[#c8102e]" />
                Two-Factor Verification Required
              </div>
              <p className="text-[11px] text-[#647184]">
                Enter the 6-digit code from your authenticator app for <strong>@{username.trim()}</strong>.
              </p>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                autoFocus
                autoComplete="one-time-code"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2.5 text-center font-mono text-lg font-bold tracking-[0.35em] text-[#162849] focus:border-[#162849] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setMfaRequired(false);
                  setMfaCode('');
                  setError(null);
                }}
                className="text-[11px] font-semibold text-[#162849] hover:underline"
              >
                ← Back to username &amp; password
              </button>
            </div>
          )}
          <button
            type="submit"
            disabled={loading || localLoading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#162849] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0c1935] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {localLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            <span>
              {localLoading ? 'Verifying...' : mfaRequired ? 'Verify Code & Sign In' : 'Sign in with Username'}
            </span>
          </button>
        </form>

        <div className="mt-5 space-y-2 rounded-xl border border-[#dfe5ef] bg-slate-50 p-3.5 text-[11px] text-[#647184]">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#128653]" />
            <span>Team accounts are managed under User Management with Admin, Auditor, and Viewer roles.</span>
          </div>
          <div className="flex items-start gap-2">
            <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#162849]" />
            <span>Use Google Sign-In for Cloud Work Archive access and read-only Gmail expiry sync.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
