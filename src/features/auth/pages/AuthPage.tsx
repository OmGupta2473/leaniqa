import { Logo } from "@/shared/components/Logo";
// OAUTH SETUP REQUIRED:
// 1. Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID
// 2. Authorized JavaScript origins: http://localhost:3000 (dev) + https://leaniqa.com (prod)
// 3. Authorized redirect URIs: https://YOUR_PROJECT.supabase.co/auth/v1/callback
//    (Get exact URL from: Supabase Dashboard → Authentication → Providers → Google → Callback URL)
// 4. Supabase Dashboard → Authentication → URL Configuration:
//    Site URL: http://localhost:3000
//    Redirect URLs: http://localhost:3000/** (note the /** wildcard)
// 5. If OAuth consent screen is in "Testing" mode, add your email as a test user.

import { useState, useEffect, FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '@/shared/utils/supabase';
import { Turnstile } from '@marsidev/react-turnstile';
import { Mail, AlertTriangle, X, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { pageVariants, hover, tap } from '@/features/reports/components/motion';
import { haptics } from '@/shared/utils/haptics';
import { useToast } from '@/shared/components/Toast';

const AUTH_CALLBACK_ERRORS: Record<string, string> = {
  identity_already_exists:
    'This Google account is already used by an existing LeanIQA account. Sign in with Google instead, or use a different Google account.',
  email_exists:
    'That email is already registered. Sign in instead, or use a different email.',
  user_already_exists:
    'An account already exists with that email. Sign in instead.',
  invalid_request:
    'Sign-in could not be completed. Please try again.',
  access_denied:
    'Sign-in was cancelled.',
  provider_disabled:
    'That sign-in method is not available right now.',
  otp_expired:
    'That link has expired. Please request a new one.',
};

const GoogleIcon = ({ className }: { className?: string }) => (
  <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M22.56 12.25C22.56 11.47 22.49 10.72 22.36 10H12V14.26H17.92C17.66 15.63 16.88 16.8 15.72 17.58V20.34H19.29C21.37 18.42 22.56 15.6 22.56 12.25Z" fill="#4285F4"/>
    <path d="M12 23C14.97 23 17.46 22.02 19.29 20.34L15.72 17.58C14.73 18.24 13.48 18.64 12 18.64C9.13 18.64 6.7 16.7 5.81 14.12H2.14V16.97C3.96 20.58 7.69 23 12 23Z" fill="#34A853"/>
    <path d="M5.81 14.12C5.58 13.44 5.45 12.73 5.45 12C5.45 11.27 5.58 10.56 5.81 9.88V7.03H2.14C1.39 8.52 0.95 10.21 0.95 12C0.95 13.79 1.39 15.48 2.14 16.97L5.81 14.12Z" fill="#FBBC05"/>
    <path d="M12 5.36C13.62 5.36 15.07 5.92 16.21 7.01L19.36 3.86C17.46 2.08 14.97 1 12 1C7.69 1 3.96 3.42 2.14 7.03L5.81 9.88C6.7 7.3 9.13 5.36 12 5.36Z" fill="#EA4335"/>
  </svg>
);

export function AuthPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [showEmailSuggestion, setShowEmailSuggestion] = useState(false);
  const [isOtpSent, setIsOtpSent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [guestLoading, setGuestLoading] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [callbackError, setCallbackError] = useState<string | null>(null);
  const [callbackErrorCode, setCallbackErrorCode] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const code = params.get('error_code');
    const description = params.get('error_description');
    if (!code && !description) return;
    const friendly =
      (code && AUTH_CALLBACK_ERRORS[code]) ||
      (description ? decodeURIComponent(description.replace(/\+/g, ' ')) : null);
    if (friendly) {
      setCallbackError(friendly);
      setCallbackErrorCode(code);
    }
    const url = new URL(window.location.href);
    ['error', 'error_code', 'error_description'].forEach((k) =>
      url.searchParams.delete(k),
    );
    window.history.replaceState({}, '', url.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getRedirectUrl = () => {
    let nextPath = '';
    const searchParams = new URLSearchParams(location.search);
    if (searchParams.get('next')) {
      nextPath = searchParams.get('next') as string;
    } else if (location.state?.from?.pathname) {
      nextPath = location.state.from.pathname + (location.state.from.search || '');
    }
    if (nextPath) {
      return `${window.location.origin}/login?next=${encodeURIComponent(nextPath)}`;
    }
    return `${window.location.origin}/dashboard`;
  };

  const handleEmailLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setLoading(true);
    const redirectUrl = getRedirectUrl();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, emailRedirectTo: redirectUrl },
    });
    if (error) {
      if (error.message.includes('fetch') || error.message.includes('Network')) {
        toast({ type: 'warning', message: 'No internet connection. Please check your network and try again.' });
      } else if (error.message.includes('rate limit') || error.message.includes('429')) {
        toast({ type: 'warning', message: 'Too many requests. Please wait a minute before trying again.' });
      } else {
        toast({ type: 'error', message: 'Could not send the login link. Please try again.' });
      }
    } else {
      setIsOtpSent(true);
      haptics.success();
      toast({ type: 'success', message: 'Magic link sent! Check your email.' });
    }
    setLoading(false);
  };

  const handleOAuthLogin = async (provider: 'google' | 'apple') => {
    setLoading(true);
    setShowEmailSuggestion(false);
    const redirectUrl = getRedirectUrl();
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: redirectUrl },
    });
    if (error) {
      if (error.message.includes('fetch') || error.message.includes('Network')) {
        toast({ type: 'warning', message: 'Network offline' });
      } else if (error.message.toLowerCase().includes('exchange') || error.message.toLowerCase().includes('redirect_uri_mismatch')) {
        toast({ type: 'error', message: 'Google sign-in configuration error. Please contact support or use email sign-in.' });
        setShowEmailSuggestion(true);
      } else {
        toast({ type: 'error', message: 'Authentication failed' });
        setShowEmailSuggestion(true);
      }
      setLoading(false);
    }
  };

  const handleGuestSignIn = async () => {
    if (!turnstileToken || guestLoading) return;
    setGuestError(null);
    setGuestLoading(true);
    try {
      const { data, error } = await supabase.auth.signInAnonymously({
        options: { captchaToken: turnstileToken },
      });
      if (error) {
        setGuestError(error.message || 'Could not start a guest session.');
        setGuestLoading(false);
        return;
      }
      if (data.user) {
        navigate('/onboarding');
      }
    } catch {
      setGuestError('Something went wrong. Please try again.');
      setGuestLoading(false);
    }
  };

  return (
    <motion.div
      key="auth-page"
      variants={pageVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="relative min-h-[100dvh] bg-[#0A0A0B] text-white flex flex-col items-center justify-center px-5 py-6 overflow-x-hidden"
    >
      {/* Ambient background orbs */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div className="absolute -top-[25%] -left-[15%] w-[500px] h-[500px] rounded-full bg-[#D4FF00] opacity-[0.05] blur-[160px]" />
        <div className="absolute -bottom-[25%] -right-[15%] w-[500px] h-[500px] rounded-full bg-[#378ADD] opacity-[0.06] blur-[160px]" />
      </div>

      <div className="relative z-10 w-full max-w-[400px]">
        {/* Brand mark */}
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <Logo className="w-8 h-8" />
          <span className="text-[17px] font-semibold tracking-tight">LeanIQA</span>
        </div>

        {/* Card */}
        <div className="rounded-[24px] border border-white/[0.06] bg-white/[0.02] backdrop-blur-xl p-6 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.6)]">
          {/* Header */}
          <div className="mb-5">
            <h1 className="text-[22px] font-semibold tracking-tight text-white mb-1">
              Sign in
            </h1>
            <p className="text-[13px] text-white/50 leading-relaxed">
              Choose how you&apos;d like to continue.
            </p>
          </div>

          {/* Callback error banner */}
          <AnimatePresence initial={false}>
            {callbackError && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div
                  className="mb-4 rounded-2xl border border-[rgba(255,77,28,0.3)] bg-[rgba(255,77,28,0.08)] p-3.5"
                  role="alert"
                >
                  <div className="flex gap-3">
                    <AlertTriangle className="w-4 h-4 text-[#FF4D1C] shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-semibold text-white leading-snug mb-1">
                        {callbackErrorCode === 'identity_already_exists'
                          ? 'Google account already linked'
                          : callbackErrorCode === 'email_exists'
                          ? 'Email already registered'
                          : 'Sign-in error'}
                      </div>
                      <p className="text-[12px] text-white/70 leading-relaxed">
                        {callbackError}
                      </p>
                      {callbackErrorCode === 'identity_already_exists' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCallbackError(null);
                            setCallbackErrorCode(null);
                            handleOAuthLogin('google');
                          }}
                          className="mt-2.5 px-3 py-1.5 rounded-full bg-[#D4FF00] text-black text-[12px] font-semibold hover:opacity-90"
                        >
                          Sign in with Google
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCallbackError(null);
                        setCallbackErrorCode(null);
                      }}
                      aria-label="Dismiss"
                      className="w-5 h-5 rounded-full flex items-center justify-center text-white/50 hover:text-white shrink-0 -mt-0.5"
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Google — white primary */}
          <motion.button
            whileHover={hover.subtle}
            whileTap={tap.scale}
            onClick={() => handleOAuthLogin('google')}
            disabled={loading}
            className="w-full h-11 rounded-full bg-white text-black font-semibold text-[14px] flex items-center justify-center gap-2.5 hover:bg-white/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <GoogleIcon className="w-[18px] h-[18px] shrink-0" />
            Continue with Google
          </motion.button>

          {/* Suggestion banner */}
          <AnimatePresence initial={false}>
            {showEmailSuggestion && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="mt-3 rounded-xl border border-[rgba(212,255,0,0.25)] bg-[rgba(212,255,0,0.08)] p-2.5 text-[12px] text-[#D4FF00] text-center font-medium leading-snug">
                  Having trouble with Google? Try email below.
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Divider */}
          <div className="flex items-center gap-3 my-4">
            <div className="flex-1 h-px bg-white/[0.08]" />
            <span className="text-[10px] font-semibold text-white/35 uppercase tracking-[0.15em]">or</span>
            <div className="flex-1 h-px bg-white/[0.08]" />
          </div>

          {/* Email form / OTP-sent */}
          <AnimatePresence mode="wait" initial={false}>
            {!isOtpSent ? (
              <motion.form
                key="email-form"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onSubmit={handleEmailLogin}
                className="space-y-2.5"
              >
                <div>
                  <label
                    htmlFor="email-input"
                    className="block text-[12px] font-medium text-white/60 mb-1.5"
                  >
                    Email address
                  </label>
                  <input
                    id="email-input"
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={loading}
                    autoComplete="email"
                    inputMode="email"
                    className="input-apple w-full min-h-[44px]"
                    required
                  />
                </div>
                <motion.button
                  whileHover={hover.glow}
                  whileTap={tap.scale}
                  type="submit"
                  disabled={loading || !email.trim()}
                  className="btn-primary w-full min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-[14px]"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Sending link…
                    </>
                  ) : (
                    'Continue with email'
                  )}
                </motion.button>
              </motion.form>
            ) : (
              <motion.div
                key="otp-sent"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="rounded-2xl border border-[rgba(212,255,0,0.2)] bg-[rgba(212,255,0,0.04)] p-5 text-center"
              >
                <div className="w-11 h-11 rounded-full bg-[rgba(212,255,0,0.15)] flex items-center justify-center mx-auto mb-3">
                  <Mail className="w-5 h-5 text-[#D4FF00]" />
                </div>
                <h3 className="text-[16px] font-semibold text-white mb-1 tracking-tight">
                  Check your inbox
                </h3>
                <p className="text-[13px] text-white/60 leading-relaxed mb-4">
                  We sent a sign-in link to
                  <br />
                  <span className="text-white font-medium break-all">{email}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setIsOtpSent(false)}
                  className="text-[13px] text-[#D4FF00] font-semibold hover:opacity-80 transition-opacity px-4 py-2 min-h-[36px] rounded-full bg-[rgba(212,255,0,0.1)]"
                >
                  Use a different email
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Divider */}
          <div className="flex items-center gap-3 my-4">
            <div className="flex-1 h-px bg-white/[0.08]" />
            <span className="text-[10px] font-semibold text-white/35 uppercase tracking-[0.15em]">or</span>
            <div className="flex-1 h-px bg-white/[0.08]" />
          </div>

          {/* Guest — secondary */}
          <button
            type="button"
            onClick={handleGuestSignIn}
            disabled={!turnstileToken || guestLoading}
            className="w-full min-h-[44px] rounded-full border border-white/[0.1] text-white/85 hover:text-white hover:border-white/20 text-[14px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {guestLoading ? 'Starting guest session…' : 'Continue as guest'}
          </button>
          <p className="text-[11px] text-white/40 text-center mt-2 leading-relaxed">
            No account needed. Progress stays on this device.
          </p>
          {guestError && (
            <p className="text-center text-[12px] text-red-400 mt-2">{guestError}</p>
          )}
        </div>

        {/* Turnstile — invisible until challenge */}
        <div className="flex justify-center pt-3">
          <Turnstile
            siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY}
            options={{ appearance: 'interaction-only', theme: 'dark' }}
            onSuccess={(token) => setTurnstileToken(token)}
            onError={() => setTurnstileToken(null)}
            onExpire={() => setTurnstileToken(null)}
          />
        </div>

        {/* Footer */}
        <div className="mt-4 flex justify-center items-center gap-1 text-[12px] font-medium text-white/35">
          <button
            type="button"
            onClick={() => navigate('/privacy')}
            className="min-h-[40px] flex items-center px-2.5 hover:text-white/60 transition-colors"
          >
            Privacy
          </button>
          <span className="text-white/15">·</span>
          <button
            type="button"
            onClick={() => navigate('/terms')}
            className="min-h-[40px] flex items-center px-2.5 hover:text-white/60 transition-colors"
          >
            Terms
          </button>
        </div>
      </div>
    </motion.div>
  );
}