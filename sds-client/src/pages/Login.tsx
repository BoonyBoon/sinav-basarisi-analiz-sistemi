import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  GraduationCap,
  Lock,
  Mail,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
  Sun,
  Moon,
  Eye,
  EyeOff,
  ScanLine,
  Target,
  FileSpreadsheet,
  Loader2,
} from 'lucide-react';
import { apiClient } from '../api/client';
import { ForgotPasswordModal } from '../components/ForgotPasswordModal';

const REMEMBERED_EMAIL_KEY = 'sds_remembered_email';

const FEATURES = [
  {
    icon: ScanLine,
    title: 'Optik Form Okuma',
    text: '.txt optik çıktılarını sınıf listesiyle otomatik eşleştirir.',
  },
  {
    icon: Target,
    title: 'Kazanım ve Çeldirici Analizi',
    text: 'Soru bazlı öğrenme çıktısı başarısı ve şık dağılımları.',
  },
  {
    icon: FileSpreadsheet,
    title: 'Resmi Excel Raporu',
    text: 'Selçuk Üniversitesi formatında tek tıkla rapor.',
  },
];

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? '';
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Karanlık Tema (Dark Mode) State & Senkronizasyon
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('sds_theme');
      if (saved) return saved === 'dark';
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('sds_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('sds_theme', 'light');
    }
  }, [isDark]);

  const toggleTheme = () => {
    setIsDark(prev => !prev);
  };

  // Şifremi unuttum modal durumu
  const [showForgotModal, setShowForgotModal] = useState(false);

  const handlePasswordKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState?.('CapsLock') ?? false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const response = await apiClient.post('/api/auth/login', {
        email,
        password,
      });

      const data = response.data;
      localStorage.setItem('sds_token', data.token);
      localStorage.setItem('sds_user', JSON.stringify({
        id: data.userId,
        username: data.username,
        email: email.trim(),
        fullName: data.fullName,
        role: data.role,
        title: data.title,
        department: data.department,
        mustChangePassword: data.mustChangePassword ?? false
      }));

      // "Beni Hatırla": yalnızca e-posta saklanır, şifre asla saklanmaz.
      if (rememberMe) {
        localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim());
      } else {
        localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      }

      // Güvenlik güncelleme olayını tetikle
      window.dispatchEvent(new Event('sds-auth-updated'));

      navigate('/');
    } catch (err: any) {
      // 403 Forbidden: Dekanlık tarafından hesap pasife alınmışsa direkt hata mesajını göster
      if (err.response?.status === 403) {
        setError(err.response?.data?.message || 'Hesabınız dekanlık tarafından pasife alınmıştır. Lütfen sistem yöneticisi ile iletişime geçiniz.');
        return;
      }

      if (err.response?.status === 401 || err.response?.status === 400) {
        setError(err.response?.data?.message || 'Geçersiz e-posta veya şifre.');
        return;
      }

      // Güvenlik: sunucuya ulaşılamadığında demo token ile giriş YAPILMAZ.
      if (!err.response) {
        setError('Sunucuya ulaşılamadı. Lütfen daha sonra tekrar deneyiniz.');
      } else {
        setError(err.response?.data?.message || 'Giriş başarısız. Lütfen bilgilerinizi kontrol ediniz.');
      }
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'w-full pl-11 py-3 rounded-xl border border-gray-200 dark:border-gray-700/80 bg-gray-50 dark:bg-gray-800/60 ' +
    'text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-500 text-sm outline-none ' +
    'transition-all hover:border-gray-300 dark:hover:border-gray-600 ' +
    'focus:bg-white dark:focus:bg-gray-800 focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15';

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 dark:bg-[#05070d] p-4 sm:p-6 lg:p-8 font-sans relative overflow-hidden transition-colors duration-200">

      {/* Arka plan: yumuşak ışık ve ince ızgara deseni */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[900px] h-[600px] rounded-full bg-brand-yellow/20 dark:bg-brand-yellow/10 blur-[140px]" />
        <div
          className="absolute inset-0 opacity-[0.35] dark:opacity-[0.12]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148,163,184,0.25) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.25) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
            WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
          }}
        />
      </div>

      {/* Sağ Üst: Karanlık Tema (Güneş / Ay) Geçiş Butonu */}
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6 z-20">
        <button
          onClick={toggleTheme}
          type="button"
          title={isDark ? 'Açık Temaya Geç' : 'Karanlık Temaya Geç'}
          className="px-3 py-2 rounded-full bg-white/80 dark:bg-gray-900/80 backdrop-blur hover:bg-white dark:hover:bg-gray-800 border border-gray-200 dark:border-gray-800 transition-all cursor-pointer flex items-center gap-2 shadow-sm"
        >
          {isDark ? <Sun className="w-4 h-4 text-brand-yellow" /> : <Moon className="w-4 h-4 text-gray-700" />}
          <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
            {isDark ? 'Açık Mod' : 'Koyu Mod'}
          </span>
        </button>
      </div>

      <div className="relative z-10 max-w-5xl w-full bg-white dark:bg-gray-900/95 rounded-[28px] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.35)] dark:shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] overflow-hidden grid md:grid-cols-[1.05fr_1fr] ring-1 ring-gray-200 dark:ring-white/10 transition-colors">

        {/* Sol Panel: Tanıtım Alanı */}
        <div className="relative overflow-hidden bg-gradient-to-br from-[#FBBF3C] via-brand-yellow to-[#E58A0F] p-8 sm:p-10 lg:p-12 text-brand-dark flex flex-col justify-between min-h-[260px]">
          {/* Dekoratif halkalar */}
          <div aria-hidden className="pointer-events-none absolute -right-24 -bottom-24 w-80 h-80 rounded-full border-[40px] border-white/10" />
          <div aria-hidden className="pointer-events-none absolute -right-6 top-10 w-40 h-40 rounded-full border border-white/25" />
          <div aria-hidden className="pointer-events-none absolute -left-16 -top-16 w-56 h-56 rounded-full bg-white/15 blur-2xl" />

          <div className="relative">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-brand-dark text-brand-yellow flex items-center justify-center shadow-lg shadow-amber-900/30">
                <GraduationCap className="w-7 h-7" />
              </div>
              <span className="text-xs font-bold tracking-[0.18em] uppercase text-amber-950/70">
                Teknoloji Fakültesi
              </span>
            </div>

            <h1 className="mt-8 text-3xl lg:text-[34px] leading-tight font-extrabold tracking-tight text-brand-dark">
              Selçuk Üniversitesi
            </h1>
            <p className="mt-2 text-[15px] font-semibold text-amber-950/80">
              Sınav Değerlendirme Sistemi
              <span className="ml-2 inline-block align-middle rounded-md bg-brand-dark/90 px-1.5 py-0.5 text-[11px] font-bold tracking-wider text-brand-yellow">
                SDS
              </span>
            </p>

            <ul className="mt-10 space-y-5 hidden sm:block">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex items-start gap-4">
                  <div className="w-10 h-10 flex-shrink-0 rounded-xl bg-white/35 ring-1 ring-white/50 backdrop-blur-sm flex items-center justify-center shadow-sm">
                    <Icon className="w-5 h-5 text-brand-dark" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-brand-dark">{title}</p>
                    <p className="text-[13px] leading-snug text-amber-950/75">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="relative mt-10 pt-5 border-t border-amber-950/15 flex items-center justify-between text-xs text-amber-950/80 font-semibold">
            <span>© {new Date().getFullYear()} Selçuk Üniversitesi</span>
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              Güvenli Portal
            </span>
          </div>
        </div>

        {/* Sağ Panel: Giriş Formu */}
        <div className="p-8 sm:p-10 lg:p-14 flex flex-col justify-center bg-white dark:bg-gray-900 transition-colors">
          <div className="mb-8">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-600 dark:text-brand-yellow">Hoş geldiniz</p>
            <h2 className="mt-2 text-[26px] font-bold text-gray-900 dark:text-white tracking-tight">Öğretim Üyesi Girişi</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1.5">
              Kurumsal hesap bilgilerinizle oturum açın.
            </p>
          </div>

          {error && (
            <div role="alert" className="mb-6 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-sm flex items-start gap-3">
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="login-email" className="block text-[13px] font-semibold text-gray-700 dark:text-gray-300 mb-2">
                Kurumsal e-posta veya kullanıcı adı
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400 dark:text-gray-500">
                  <Mail className="w-[18px] h-[18px]" />
                </div>
                <input
                  id="login-email"
                  type="text"
                  required
                  autoComplete="username"
                  autoFocus={!email}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ad.soyad@selcuk.edu.tr"
                  className={`${inputClass} pr-4`}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label htmlFor="login-password" className="block text-[13px] font-semibold text-gray-700 dark:text-gray-300">
                  Şifre
                </label>
                <button
                  type="button"
                  onClick={() => setShowForgotModal(true)}
                  className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 transition-colors cursor-pointer"
                >
                  Şifremi unuttum
                </button>
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400 dark:text-gray-500">
                  <Lock className="w-[18px] h-[18px]" />
                </div>
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  autoFocus={!!email}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={handlePasswordKey}
                  onKeyUp={handlePasswordKey}
                  placeholder="Şifrenizi girin"
                  className={`${inputClass} pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  title={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                  aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-[18px] h-[18px]" /> : <Eye className="w-[18px] h-[18px]" />}
                </button>
              </div>
              {capsLockOn && (
                <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" /> Caps Lock açık
                </p>
              )}
            </div>

            <label className="flex items-center gap-2.5 cursor-pointer select-none w-fit">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 rounded accent-brand-yellow cursor-pointer"
              />
              <span className="text-gray-600 dark:text-gray-400 text-[13px]">Beni hatırla</span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="group w-full py-3.5 px-4 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover disabled:opacity-70 disabled:cursor-wait text-brand-dark font-bold text-sm shadow-lg shadow-amber-500/25 hover:shadow-amber-500/40 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Giriş yapılıyor…</span>
                </>
              ) : (
                <>
                  <span>Giriş Yap</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>
          </form>

          <p className="mt-8 text-center text-xs text-gray-400 dark:text-gray-500 leading-relaxed">
            Hesabınız yoksa veya erişim sorunu yaşıyorsanız<br className="hidden sm:block" /> bölüm başkanlığınıza başvurunuz.
          </p>
        </div>
      </div>

      {/* Modern Şifremi Unuttum Modalı */}
      <ForgotPasswordModal
        isOpen={showForgotModal}
        onClose={() => setShowForgotModal(false)}
      />
    </div>
  );
};
