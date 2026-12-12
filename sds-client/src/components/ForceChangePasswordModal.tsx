import React, { useState, useEffect } from 'react';
import { Lock, ShieldAlert, CheckCircle2, AlertCircle, Eye, EyeOff, KeyRound } from 'lucide-react';
import { apiClient } from '../api/client';

export const ForceChangePasswordModal: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Periyodik veya route geçişlerinde kontrol et
  const checkUserStatus = () => {
    try {
      const stored = localStorage.getItem('sds_user');
      if (stored) {
        const parsed = JSON.parse(stored);
        setUser(parsed);
        if (parsed.mustChangePassword === true) {
          setIsOpen(true);
        } else {
          setIsOpen(false);
        }
      } else {
        setIsOpen(false);
      }
    } catch {
      setIsOpen(false);
    }
  };

  useEffect(() => {
    checkUserStatus();

    // Storage ve özel olay dinleyicisi
    const handleStorageChange = () => checkUserStatus();
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('sds-auth-updated', handleStorageChange);

    // ESC tuşunu engelle (Kapatılamayan modal kuralı)
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('sds-auth-updated', handleStorageChange);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // Güvenlik kuralları kontrolleri
  // Sunucu politikasıyla aynı: en az 8 karakter, en az bir harf ve bir rakam
  const isLengthValid = newPassword.length >= 8 && /[A-Za-zÇĞİÖŞÜçğıöşü]/.test(newPassword) && /\d/.test(newPassword);
  const isMatchValid = newPassword.length > 0 && newPassword === confirmPassword;
  const canSubmit = isLengthValid && isMatchValid && !loading;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setLoading(true);
    setError(null);

    try {
      await apiClient.post('/api/auth/force-change-password', {
        newPassword,
        confirmPassword,
        email: user?.email || user?.username
      });

      // Başarılı: localStorage'daki kullanıcı durumunu güncelle
      const updatedUser = { ...user, mustChangePassword: false };
      localStorage.setItem('sds_user', JSON.stringify(updatedUser));
      setUser(updatedUser);
      setSuccess(true);

      setTimeout(() => {
        setIsOpen(false);
        setSuccess(false);
        window.dispatchEvent(new Event('sds-auth-updated'));
      }, 1500);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Şifre güncellenirken bir hata oluştu.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none"
      onClick={(e) => {
        // Backdrop click kesinlikle modalı kapatamaz
        e.stopPropagation();
      }}
    >
      <div 
        className="w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl shadow-2xl border-2 border-brand-yellow dark:border-amber-500 overflow-hidden text-brand-dark dark:text-gray-100 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Üst Başlık Şeridi */}
        <div className="bg-gradient-to-r from-amber-500 via-brand-yellow to-amber-600 p-6 text-brand-dark flex items-center space-x-3 relative">
          <div className="w-12 h-12 rounded-2xl bg-brand-dark/10 flex items-center justify-center flex-shrink-0 shadow-inner">
            <Lock className="w-6 h-6 text-brand-dark" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight m-0 flex items-center space-x-1.5">
              <span>İlk Giriş: Şifrenizi Belirleyin</span>
            </h2>
            <p className="text-xs font-semibold opacity-90 mt-0.5 m-0">
              Selçuk Üniversitesi SDS Güvenlik Standardı
            </p>
          </div>
        </div>

        {/* Modal İçerik */}
        <div className="p-6 sm:p-7 space-y-5">
          {/* Dekanlık Bilgilendirme Kutusu */}
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start space-x-2.5">
            <ShieldAlert className="w-5 h-5 flex-shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-bold m-0">Zorunlu Güvenlik Prosedürü</p>
              <p className="mt-1 m-0 leading-relaxed opacity-90 text-xs">
                Hesabınız dekanlık tarafından geçici bir şifre ile tanımlanmıştır. 
                Sistemi kullanmaya başlamadan önce lütfen kendinize ait kalıcı yeni bir şifre belirleyiniz.
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-bold flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center space-x-2 animate-bounce">
              <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-600" />
              <span>Şifreniz başarıyla kaydedildi! Yönlendiriliyorsunuz...</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Yeni Şifre */}
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                Yeni Kalıcı Şifre
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="En az 8 karakter, harf ve rakam içeren şifre"
                  className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-gray-300 dark:border-gray-700 dark:bg-gray-800 text-[13px] focus:ring-2 focus:ring-brand-yellow focus:border-brand-yellow outline-none font-medium"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Yeni Şifre Tekrarı */}
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                Yeni Şifre (Tekrar)
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Şifrenizi tekrar yazınız"
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 dark:bg-gray-800 text-[13px] focus:ring-2 focus:ring-brand-yellow focus:border-brand-yellow outline-none font-medium"
              />
            </div>

            {/* Doğrulama İpuçları */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center space-x-2 text-xs">
                {isLengthValid ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                ) : (
                  <div className="w-3.5 h-3.5 rounded-full border border-gray-300 dark:border-gray-600 flex-shrink-0" />
                )}
                <span className={isLengthValid ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-gray-500'}>
                  En az 8 karakter, en az bir harf ve bir rakam içermeli
                </span>
              </div>

              <div className="flex items-center space-x-2 text-xs">
                {isMatchValid ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                ) : (
                  <div className="w-3.5 h-3.5 rounded-full border border-gray-300 dark:border-gray-600 flex-shrink-0" />
                )}
                <span className={isMatchValid ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-gray-500'}>
                  Şifreler birbiriyle eşleşmeli
                </span>
              </div>
            </div>

            {/* Kaydet Butonu */}
            <div className="pt-3">
              <button
                type="submit"
                disabled={!canSubmit}
                className={`w-full py-3 rounded-2xl font-bold text-xs flex items-center justify-center space-x-2 transition-all shadow-lg ${
                  canSubmit
                    ? 'bg-brand-yellow hover:bg-amber-400 text-brand-dark hover:scale-[1.01] active:scale-[0.99] cursor-pointer'
                    : 'bg-gray-200 dark:bg-gray-800 text-gray-400 dark:text-gray-600 cursor-not-allowed shadow-none'
                }`}
              >
                {loading ? (
                  <span className="flex items-center space-x-2">
                    <span className="w-4 h-4 border-2 border-brand-dark border-t-transparent rounded-full animate-spin" />
                    <span>Şifre Kaydediliyor...</span>
                  </span>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>Şifreyi Güncelle ve Başla</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
