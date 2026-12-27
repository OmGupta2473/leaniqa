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
import { AuthBrandPanel } from '../components/AuthBrandPanel';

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
    } catch (err) {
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
      className="min-h-[100dvh] bg-[#080809] text-white flex flex-col lg:flex-row overflow-x-hidden"
    >
      <AuthBrandPanel />

      <main className="flex-1 flex flex-col relative px-5 sm:px-8 lg:px-12 xl:px-16 py-10 lg:py-16">
        {/* Mobile brand */}
        <div className="lg:hidden flex items-center justify-center gap-2 mb-10">
          <Logo className="w-10 h-10" />
          <span className="text-[19px] font-semibold tracking-tight">LeanIQA</span>
        </div>

        {/* Form area */}
        <div className="flex-1 flex items-center justify-center">
          <div className="w-full max-w-[420px]">
            {/* Heading */}
            <div className="mb-8">
              <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight mb-2">
                Sign in
              </h1>
              <p className="text-[14px] text-white/55">
                Choose how you&apos;d like to continue.
              </p>
            </div>

            {/* Callback error banner */}
            <AnimatePresence>
              {callbackError && (
                <motion.div
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginBottom: 20 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  className="rounded-2xl border border-[rgba(255,77,28,0.3)] bg-[rgba(255,77,28,0.08)] p-4 text-left"
                  role="alert"
                >
                  <div className="flex gap-3">
                    <AlertTriangle className="w-5 h-5 text-[#FF4D1C] shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-semibold text-white leading-snug mb-1.5">
                        {callbackErrorCode === 'identity_already_exists'
                          ? 'Google account already linked'
                          : callbackErrorCode === 'email_exists'
                          ? 'Email already registered'
                          : 'Sign-in error'}
                      </div>
                      <p className="text-[13px] text-white/70 leading-relaxed">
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
                          className="mt-3 px-4 py-2 rounded-full bg-[#D4FF00] text-black text-[13px] font-semibold transition-opacity hover:opacity-90"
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
                      className="w-6 h-6 rounded-full flex items-center justify-center text-white/50 hover:text-white shrink-0"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Google — first class */}
            <motion.button
              whileHover={hover.subtle}
              whileTap={tap.scale}
              onClick={() => handleOAuthLogin('google')}
              disabled={loading}
              className="w-full h-[48px] rounded-full bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] hover:bg-[rgba(255,255,255,0.06)] text-white font-semibold text-[15px] flex items-center justify-center gap-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <GoogleIcon className="w-5 h-5 shrink-0" />
              Continue with Google
            </motion.button>

            {/* Suggestion banner */}
            <AnimatePresence>
              {showEmailSuggestion && (
                <motion.div
                  initial={{ opacity: 0, height: 0, marginTop: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginTop: 16 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0 }}
                  className="rounded-2xl border border-[rgba(212,255,0,0.25)] bg-[rgba(212,255,0,0.08)] p-3 text-[13px] text-[#D4FF00] text-center font-medium"
                >
                  Having trouble with Google? Try email below.
                </motion.div>
              )}
            </AnimatePresence>

            {/* Divider */}
            <div className="flex items-center gap-3 my-6">
              <div className="flex-1 h-px bg-[rgba(255,255,255,0.08)]" />
              <span className="text-[11px] font-medium text-white/35 uppercase tracking-wider">
                or
              </span>
              <div className="flex-1 h-px bg-[rgba(255,255,255,0.08)]" />
            </div>

            {/* Email form / OTP-sent */}
            {!isOtpSent ? (
              <form onSubmit={handleEmailLogin} className="space-y-3">
                <div>
                  <label
                    htmlFor="email-input"
                    className="block text-[13px] font-medium text-white/70 mb-1.5"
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
                    className="input-apple w-full min-h-[48px]"
                    required
                  />
                </div>
                <motion.button
                  whileHover={hover.glow}
                  whileTap={tap.scale}
                  type="submit"
                  disabled={loading || !email.trim()}
                  className="btn-primary w-full min-h-[48px] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending link…</span>
                    </>
                  ) : (
                    'Continue with email'
                  )}
                </motion.button>
              </form>
            ) : (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="rounded-2xl border border-[rgba(212,255,0,0.2)] bg-[rgba(212,255,0,0.04)] p-6 text-center"
              >
                <div className="w-12 h-12 rounded-full bg-[rgba(212,255,0,0.15)] flex items-center justify-center mx-auto mb-4">
                  <Mail className="w-6 h-6 text-[#D4FF00]" />
                </div>
                <h3 className="text-[18px] font-semibold text-white mb-2 tracking-tight">
                  Check your inbox
                </h3>
                <p className="text-[14px] text-white/60 leading-relaxed mb-5">
                  We sent a sign-in link to
                  <br />
                  <span className="text-white font-medium break-all">{email}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setIsOtpSent(false)}
                  className="text-[14px] text-[#D4FF00] font-semibold hover:opacity-80 transition-opacity px-5 py-2.5 min-h-[44px] rounded-full bg-[rgba(212,255,0,0.1)]"
                >
                  Use a different email
                </button>
              </motion.div>
            )}

            {/* Guest — secondary path */}
            <div className="mt-8 pt-6 border-t border-[rgba(255,255,255,0.06)]">
              <button
                type="button"
                onClick={handleGuestSignIn}
                disabled={!turnstileToken || guestLoading}
                className="w-full h-[44px] rounded-full border border-[rgba(255,255,255,0.1)] text-white/80 hover:text-white hover:border-[rgba(255,255,255,0.2)] text-[14px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {guestLoading ? 'Starting guest session…' : 'Continue as guest'}
              </button>
              <p className="text-[12px] text-white/40 text-center mt-2.5 leading-relaxed">
                No account needed. Progress stays on this device.
                <br />
                Link Google or email anytime to back up your data.
              </p>
              {guestError && (
                <p className="text-center text-[12px] text-red-400 mt-2">{guestError}</p>
              )}
            </div>

            {/* Turnstile — invisible until challenge */}
            <div className="flex justify-center pt-4">
              <Turnstile
                siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY}
                options={{ appearance: 'interaction-only', theme: 'dark' }}
                onSuccess={(token) => setTurnstileToken(token)}
                onError={() => setTurnstileToken(null)}
                onExpire={() => setTurnstileToken(null)}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-10 flex justify-center gap-2 text-[12px] font-medium text-white/35">
          <button
            type="button"
            onClick={() => navigate('/privacy')}
            className="min-h-[44px] flex items-center px-3 hover:text-white/60 transition-colors"
          >
            Privacy Policy
          </button>
          <button
            type="button"
            onClick={() => navigate('/terms')}
            className="min-h-[44px] flex items-center px-3 hover:text-white/60 transition-colors"
          >
            Terms of Service
          </button>
        </div>
      </main>
    </motion.div>
  );
}