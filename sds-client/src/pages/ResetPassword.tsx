import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { 
  GraduationCap, Lock, Mail, ArrowRight, ShieldCheck, 
  AlertCircle, Sun, Moon, Eye, EyeOff, 
  Loader2, Clock, ArrowLeft 
} from 'lucide-react';
import { apiClient } from '../api/client';

export const ResetPassword: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const urlToken = searchParams.get('token') || '';
  const urlEmail = searchParams.get('email') || '';

  const [email, setEmail] = useState(urlEmail);
  const [token, setToken] = useState(urlToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);

  // Tema Senkronizasyonu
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

  useEffect(() => {
    if (urlEmail) setEmail(urlEmail);
    if (urlToken) setToken(urlToken);
  }, [urlEmail, urlToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !token.trim()) {
      setError('Geçersiz sıfırlama bağlantısı. E-posta ve token zorunludur.');
      return;
    }

    if (newPassword.length < 8 || !/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError('Yeni şifreniz en az 8 karakter olmalı ve en az bir harf ile bir rakam içermelidir.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Şifreler birbiriyle eşleşmiyor.');
      return;
    }

    setLoading(true);

    try {
      const response = await apiClient.post('/api/auth/submit-reset-password', {
        email: email.trim(),
        token: token.trim(),
        newPassword: newPassword
      });

      setSubmittedMessage(
        response.data?.message || 
        'Şifre yenileme talebiniz alınmıştır. Güvenlik protokolü gereği Bölüm Başkanlığı veya Dekanlık onayından sonra aktifleşecektir.'
      );
    } catch (err: any) {
      if (err.response?.data?.message) {
        setError(err.response.data.message);
      } else {
        setError('Şifre yenileme talebi iletilirken bir sorun oluştu. Bağlantı süresi dolmuş olabilir.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100 dark:bg-gray-950 p-4 sm:p-6 lg:p-8 font-sans relative transition-colors duration-200">
      
      {/* Sağ Üst Tema Butonu */}
      <div className="absolute top-4 right-4 sm:top-6 sm:right-6 z-20">
        <button
          onClick={() => setIsDark(prev => !prev)}
          type="button"
          title={isDark ? "Açık Temaya Geç" : "Karanlık Temaya Geç"}
          className="p-2 sm:px-3 sm:py-2 rounded-xl bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-800 dark:text-brand-yellow border border-gray-200 dark:border-gray-800 transition-all cursor-pointer flex items-center space-x-2 shadow-sm"
        >
          {isDark ? <Sun className="w-4 h-4 text-brand-yellow" /> : <Moon className="w-4 h-4 text-gray-700" />}
          <span className="text-xs font-bold text-gray-800 dark:text-gray-200">
            {isDark ? 'Açık Mod' : 'Koyu Mod'}
          </span>
        </button>
      </div>

      <div className="max-w-xl w-full bg-white dark:bg-gray-900 rounded-3xl shadow-2xl overflow-hidden border border-gray-200 dark:border-gray-800 transition-colors">
        
        {/* Başlık Alanı */}
        <div className="bg-gradient-to-r from-brand-yellow via-amber-500 to-amber-600 p-6 sm:p-8 text-brand-dark flex items-center justify-between">
          <div className="flex items-center space-x-3.5">
            <div className="w-12 h-12 rounded-2xl bg-brand-dark/15 backdrop-blur-sm flex items-center justify-center border border-brand-dark/20">
              <ShieldCheck className="w-6 h-6 text-brand-dark" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-brand-dark m-0">Yeni Şifre Belirleme</h1>
              <p className="text-xs font-semibold text-brand-dark/80 mt-0.5">
                Selçuk Üniversitesi Sınav Değerlendirme Sistemi (SDS)
              </p>
            </div>
          </div>
          <GraduationCap className="w-10 h-10 text-brand-dark/30 hidden sm:block" />
        </div>

        {/* Gövde */}
        <div className="p-6 sm:p-8">
          
          {submittedMessage ? (
            <div className="space-y-6 text-center animate-in fade-in duration-300">
              <div className="w-16 h-16 rounded-3xl bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 flex items-center justify-center text-amber-600 dark:text-brand-yellow mx-auto">
                <Clock className="w-8 h-8" />
              </div>

              <div>
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800 mb-3">
                  Durum: Yönetim Onayı Bekleniyor (Pending)
                </span>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-2">
                  Talebiniz Başarıyla Alındı
                </h2>
                <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs sm:text-sm text-amber-900 dark:text-amber-200 leading-relaxed font-medium">
                  {submittedMessage}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800 text-xs text-gray-600 dark:text-gray-300 text-left space-y-1.5">
                <div className="flex items-center space-x-2 font-bold text-gray-800 dark:text-gray-200">
                  <ShieldCheck className="w-4 h-4 text-brand-yellow" />
                  <span>Güvenlik Protokolü Süreci:</span>
                </div>
                <p>1. Belirlediğiniz yeni şifre onaylanana kadar eski şifreniz geçerliliğini korur.</p>
                <p>2. Bölüm Başkanı veya Dekanlık talebinizi onayladığında kurumsal e-postanıza aktivasyon bildirimi gönderilecektir.</p>
                <p>3. Onay sonrasında yeni belirlediğiniz şifreyle sisteme giriş yapabilirsiniz.</p>
              </div>

              <div className="pt-2">
                <button
                  onClick={() => navigate('/login')}
                  type="button"
                  className="w-full py-3.5 px-4 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-sm shadow-md hover:shadow-lg transition-all flex items-center justify-center space-x-2 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Giriş Ekranına Dön</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              
              {error && (
                <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-300 text-xs flex items-start space-x-2.5">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span className="font-medium">{error}</span>
                </div>
              )}

              <div className="p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
                Güvenlik gereği yeni şifreniz tanımlandıktan sonra doğrudan aktifleşmez; <strong>Bölüm Başkanlığı</strong> veya <strong>Dekanlık</strong> onayı sonrasında geçerli olacaktır.
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider mb-2">
                  Kurumsal E-Posta
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400 dark:text-gray-500">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    type="email"
                    required
                    readOnly={Boolean(urlEmail)}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="ad.soyad@selcuk.edu.tr"
                    className={`w-full pl-10 pr-4 py-3 rounded-xl border border-gray-300 dark:border-gray-700 text-xs sm:text-sm outline-none transition-all ${
                      urlEmail
                        ? 'bg-gray-100 dark:bg-gray-800/60 text-gray-600 dark:text-gray-400 cursor-not-allowed'
                        : 'bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:border-brand-yellow focus:ring-2 focus:ring-brand-yellow/20'
                    }`}
                  />
                </div>
              </div>

              {!urlToken && (
                <div>
                  <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider mb-2">
                    Sıfırlama Tokenı
                  </label>
                  <input
                    type="text"
                    required
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="E-postanıza gönderilen bağlantıdaki token"
                    className="w-full px-4 py-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-[13px] outline-none focus:border-brand-yellow focus:ring-2 focus:ring-brand-yellow/20"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider mb-2">
                  Yeni Şifre (En az 6 karakter)
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400 dark:text-gray-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Yeni güçlü şifrenizi giriniz"
                    className="w-full pl-10 pr-11 py-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-[13px] sm:text-sm outline-none focus:border-brand-yellow focus:ring-2 focus:ring-brand-yellow/20 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(p => !p)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider mb-2">
                  Yeni Şifre Tekrarı
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400 dark:text-gray-500">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Yeni şifrenizi tekrar giriniz"
                    className="w-full pl-10 pr-4 py-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-[13px] sm:text-sm outline-none focus:border-brand-yellow focus:ring-2 focus:ring-brand-yellow/20 transition-all"
                  />
                </div>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row items-center gap-3">
                <Link
                  to="/login"
                  className="w-full sm:w-auto px-5 py-3 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors text-center no-underline"
                >
                  Girişe Dön
                </Link>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex-1 py-3.5 px-4 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs sm:text-sm shadow-md hover:shadow-lg transition-all flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Talebiniz İletiliyor...</span>
                    </>
                  ) : (
                    <>
                      <span>Yeni Şifreyi Kaydet ve Onaya Gönder</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
