import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  GraduationCap, LogOut, User as UserIcon, ShieldCheck,
  Sun, Moon, KeyRound, X, Eye, EyeOff, CheckCircle2, AlertCircle, Compass, Bell, CheckCheck, ChevronDown, ClipboardCheck, History
} from 'lucide-react';
import { apiClient } from '../api/client';
import { startGuidedTour } from './GuidedTour';
import { roleLabel } from '../utils/roles';

interface NotificationItem {
  id: number;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  relatedUrl?: string | null;
  createdAt: string;
}

interface HeaderProps {
  userName?: string;
  userTitle?: string;
  userRole?: string;
}

export const Header: React.FC<HeaderProps> = ({
  userName = '',
  userTitle = '',
  userRole
}) => {
  const navigate = useNavigate();

  // Karanlık Tema (Dark Mode) State & LocalStorage Senkronizasyonu
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('sds_theme');
      if (saved) return saved === 'dark';
      return document.documentElement.classList.contains('dark');
    }
    return false;
  });

  // Kendi Şifresini Değiştirme (Onaysız - Anında) Modal State
  const [showChangePassModal, setShowChangePassModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [passLoading, setPassLoading] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [passSuccess, setPassSuccess] = useState<string | null>(null);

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

  const [authTick, setAuthTick] = useState(0);

  // Uygulama İçi Bildirim Merkezi State
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);
  const notifDropdownRef = useRef<HTMLDivElement | null>(null);

  // Kullanıcı (hesap) menüsü
  const [showUserMenu, setShowUserMenu] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showUserMenu) return;
    const onDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) setShowUserMenu(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowUserMenu(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showUserMenu]);

  const fetchNotifications = async () => {
    const token = localStorage.getItem('sds_token');
    if (!token) return;
    try {
      const res = await apiClient.get<{ unreadCount: number; notifications: NotificationItem[] }>('/api/notifications');
      if (res.data) {
        setNotifications(Array.isArray(res.data.notifications) ? res.data.notifications : []);
        setUnreadCount(Number(res.data.unreadCount || 0));
      }
    } catch {
      // Ağ kesintisinde sessiz geç
    }
  };

  useEffect(() => {
    const onAuthUpdated = () => {
      setAuthTick(t => t + 1);
      fetchNotifications();
    };
    const onNotificationsUpdated = () => {
      fetchNotifications();
    };
    window.addEventListener('sds-auth-updated', onAuthUpdated);
    window.addEventListener('sds-notifications-updated', onNotificationsUpdated);
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 30000);
    return () => {
      window.removeEventListener('sds-auth-updated', onAuthUpdated);
      window.removeEventListener('sds-notifications-updated', onNotificationsUpdated);
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifDropdownRef.current && !notifDropdownRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    if (showNotifications) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showNotifications]);

  const handleNotificationClick = async (item: NotificationItem) => {
    if (!item.isRead) {
      setNotifications(prev => prev.map(n => n.id === item.id ? { ...n, isRead: true } : n));
      setUnreadCount(prev => Math.max(0, prev - 1));
      try {
        await apiClient.put(`/api/notifications/${item.id}/read`);
      } catch {}
    }
    setShowNotifications(false);
    if (item.relatedUrl) {
      navigate(item.relatedUrl);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (unreadCount === 0) return;
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    setUnreadCount(0);
    try {
      await apiClient.put('/api/notifications/mark-all-read');
    } catch {}
  };

  // LocalStorage üzerinden kullanıcı bilgileri ve rolü kontrolü
  let currentRole = userRole;
  let displayName = userName;
  let displayTitle = userTitle;
  let currentEmail = '';
  void authTick;

  try {
    const stored = localStorage.getItem('sds_user');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (!currentRole) currentRole = parsed.role;
      if (parsed.fullName) {
        displayName = (parsed.title ? `${parsed.title} ` : '') + parsed.fullName;
      }
      if (parsed.department) {
        displayTitle = parsed.department;
      }
      if (parsed.email || parsed.username) {
        currentEmail = parsed.email || parsed.username;
      }
    }
  } catch {
    // Hata yok
  }

  // Instructor ise Admin Yönetimi butonu KESİNLİKLE render edilmez.
  // Yalnızca Admin veya AdminInstructor rolüne sahip kullanıcılar görebilir.
  const canAccessAdmin = currentRole === 'Admin' || currentRole === 'AdminInstructor';

  const currentRoleLabel = roleLabel(currentRole);

  const initials = (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('sds_user') || '{}');
      const parts = String(stored.fullName || '').trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return '';
      const first = parts[0][0] ?? '';
      const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
      return (first + last).toLocaleUpperCase('tr-TR');
    } catch {
      return '';
    }
  })();

  const iconBtn =
    'w-9 h-9 rounded-lg flex items-center justify-center text-gray-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer';

  const handleLogout = () => {
    localStorage.removeItem('sds_token');
    localStorage.removeItem('sds_user');
    navigate('/login');
  };

  const handleClosePassModal = () => {
    setShowChangePassModal(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPassError(null);
    setPassSuccess(null);
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    setPassSuccess(null);

    if (!currentPassword.trim()) {
      setPassError('Lütfen mevcut şifrenizi giriniz.');
      return;
    }

    if (newPassword.length < 8 || !/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(newPassword) || !/\d/.test(newPassword)) {
      setPassError('Yeni şifreniz en az 8 karakter olmalı ve en az bir harf ile bir rakam içermelidir.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setPassError('Yeni şifre ve şifre tekrarı birbiriyle eşleşmiyor.');
      return;
    }

    setPassLoading(true);
    try {
      const res = await apiClient.post('/api/auth/change-password', {
        email: currentEmail,
        currentPassword,
        newPassword
      });

      setPassSuccess(res.data?.message || 'Şifreniz hiçbir yönetici onayına düşmeden anında güncellendi.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        handleClosePassModal();
      }, 2000);
    } catch (err: any) {
      setPassError(err.response?.data?.message || 'Şifre değiştirilirken bir hata oluştu. Mevcut şifrenizi kontrol ediniz.');
    } finally {
      setPassLoading(false);
    }
  };

  return (
    <>
      <header id="admin-tour-step-1" className="sticky top-0 z-40 bg-[#111827]/95 supports-[backdrop-filter]:bg-[#111827]/85 backdrop-blur-md text-white border-b border-white/10 shadow-[0_1px_0_0_rgba(245,166,35,0.55)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Sol: Logo & Başlık */}
          <Link to="/" className="flex items-center gap-3 min-w-0 group text-white no-underline">
            <div className="w-10 h-10 flex-shrink-0 rounded-xl bg-brand-yellow text-brand-dark flex items-center justify-center shadow-md shadow-amber-500/20 transition-transform group-hover:-rotate-3">
              <GraduationCap className="w-6 h-6" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[15px] text-white whitespace-nowrap">Selçuk Üniversitesi</span>
                <span className="text-[11px] bg-brand-yellow/15 text-brand-yellow ring-1 ring-brand-yellow/40 font-bold px-1.5 py-px rounded-md">SDS</span>
              </div>
              <p className="hidden sm:block text-xs text-gray-400 whitespace-nowrap truncate">Sınav Değerlendirme ve Analiz Sistemi</p>
            </div>
          </Link>

          {/* Sağ: Yönetim, Tur, Bildirim, Tema, Kullanıcı Menüsü */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {canAccessAdmin && (
              <Link
                id="header-tour-admin-btn"
                to="/admin"
                className="inline-flex items-center gap-2 h-9 px-3 rounded-lg bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-semibold text-[13px] shadow-sm transition-colors no-underline whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4" />
                <span className="hidden md:inline">{currentRole === 'Admin' ? 'Dekanlık Yönetimi' : 'Bölüm Yönetimi'}</span>
              </Link>
            )}

            <Link
              id="header-tour-reports"
              to="/reports"
              title="Sınav analiz raporları"
              className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-white/85 hover:text-white hover:bg-white/10 font-semibold text-[13px] transition-colors no-underline whitespace-nowrap"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span className="hidden lg:inline">Raporlar</span>
            </Link>
            <Link
              id="header-tour-logs"
              to="/logs"
              title="İşlem kayıtları"
              className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-white/85 hover:text-white hover:bg-white/10 font-semibold text-[13px] transition-colors no-underline whitespace-nowrap"
            >
              <History className="w-4 h-4" />
              <span className="hidden lg:inline">İşlem Kayıtları</span>
            </Link>

            <div className="hidden sm:block w-px h-6 bg-white/10 mx-1" />

            {/* Rehber turu */}
            <button
              id="header-tour-restart-btn"
              onClick={startGuidedTour}
              type="button"
              title="Yönerge rehberini ve eğitim turunu yeniden başlat"
              aria-label="Turu tekrar başlat"
              className={iconBtn}
            >
              <Compass className="w-[18px] h-[18px]" />
            </button>

            {/* Bildirim Merkezi */}
            <div id="header-tour-notifications" className="relative" ref={notifDropdownRef}>
              <button
                type="button"
                onClick={() => {
                  const next = !showNotifications;
                  setShowNotifications(next);
                  setShowUserMenu(false);
                  if (next) fetchNotifications();
                }}
                title="Bildirim Merkezi"
                aria-label="Bildirim Merkezi"
                className={`${iconBtn} relative ${showNotifications ? 'bg-white/10 text-white' : ''}`}
              >
                <Bell className="w-[18px] h-[18px]" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-[#111827]">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-gray-900 text-brand-dark dark:text-gray-100 rounded-2xl shadow-2xl ring-1 ring-black/5 dark:ring-white/10 overflow-hidden z-50 animate-in">
                  <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-gray-900 dark:text-white">Bildirimler</span>
                      {unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] font-bold">
                          {unreadCount} yeni
                        </span>
                      )}
                    </div>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllNotificationsRead}
                        className="text-xs font-semibold text-amber-700 dark:text-brand-yellow hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Tümünü okundu işaretle</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-96 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800">
                    {notifications.length === 0 ? (
                      <div className="py-12 px-4 text-center text-sm text-gray-500 dark:text-gray-400">
                        <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
                          <Bell className="w-5 h-5 text-gray-400 dark:text-gray-500" />
                        </div>
                        <p className="m-0 font-medium">Henüz bildiriminiz yok.</p>
                      </div>
                    ) : (
                      notifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNotificationClick(item)}
                          className={`w-full text-left px-4 py-3 transition-colors cursor-pointer flex items-start gap-3 ${
                            item.isRead
                              ? 'hover:bg-gray-50 dark:hover:bg-gray-800/60'
                              : 'bg-amber-50/70 dark:bg-amber-500/[0.06] hover:bg-amber-50 dark:hover:bg-amber-500/10'
                          }`}
                        >
                          <div className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${item.isRead ? 'bg-gray-300 dark:bg-gray-700' : 'bg-brand-yellow'}`} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-[13px] truncate ${item.isRead ? 'font-medium text-gray-700 dark:text-gray-300' : 'font-semibold text-gray-900 dark:text-white'}`}>
                                {item.title}
                              </span>
                              <span className="text-[11px] text-gray-400 whitespace-nowrap">
                                {new Date(item.createdAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                            <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5 m-0 leading-snug">
                              {item.message}
                            </p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Tema */}
            <button
              onClick={toggleTheme}
              type="button"
              title={isDark ? 'Açık temaya geç' : 'Koyu temaya geç'}
              aria-label={isDark ? 'Açık temaya geç' : 'Koyu temaya geç'}
              className={iconBtn}
            >
              {isDark ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
            </button>

            {/* Kullanıcı Menüsü */}
            <div className="relative ml-1" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => { setShowUserMenu(v => !v); setShowNotifications(false); }}
                aria-haspopup="menu"
                aria-expanded={showUserMenu}
                title="Hesap menüsü"
                className={`flex items-center gap-2.5 h-10 pl-1 pr-2 rounded-xl transition-colors cursor-pointer ${showUserMenu ? 'bg-white/10' : 'hover:bg-white/5'}`}
              >
                <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-300 to-brand-yellow text-brand-dark text-xs font-bold flex items-center justify-center">
                  {initials || <UserIcon className="w-4 h-4" />}
                </span>
                <span className="hidden lg:block text-left leading-tight max-w-[200px]">
                  <span className="block text-[13px] font-semibold text-white truncate">{displayName}</span>
                  <span className="block text-[11px] text-gray-400 truncate">{displayTitle}</span>
                </span>
                <ChevronDown className={`hidden lg:block w-4 h-4 text-gray-400 transition-transform ${showUserMenu ? 'rotate-180' : ''}`} />
              </button>

              {showUserMenu && (
                <div role="menu" className="absolute right-0 mt-2 w-64 bg-white dark:bg-gray-900 rounded-2xl shadow-2xl ring-1 ring-black/5 dark:ring-white/10 overflow-hidden z-50 animate-in">
                  <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800">
                    <p className="m-0 text-sm font-semibold text-gray-900 dark:text-white truncate">{displayName}</p>
                    <p className="m-0 text-xs text-gray-500 dark:text-gray-400 truncate">{displayTitle}</p>
                    {currentRoleLabel && (
                      <span className="mt-2 inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                        {currentRoleLabel}
                      </span>
                    )}
                  </div>
                  <div className="p-1.5">
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => { setShowUserMenu(false); setShowChangePassModal(true); }}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4 text-gray-400" />
                      Şifre Değiştir
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      Çıkış Yap
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Şifre Değiştir Modalı (Onaysız - Anında Değişim) */}
      {showChangePassModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200"
          onClick={handleClosePassModal}
        >
          <div
            className="bg-white dark:bg-gray-900 rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-gray-200 dark:border-gray-800 relative text-brand-dark dark:text-gray-100"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={handleClosePassModal}
              className="absolute top-5 right-5 p-1.5 rounded-xl text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center space-x-3 mb-4">
              <div className="w-11 h-11 rounded-2xl bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700/60 flex items-center justify-center text-amber-700 dark:text-brand-yellow flex-shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-brand-dark dark:text-white m-0">
                  Şifre Değiştir
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Mevcut şifrenizi girerek şifrenizi anında güncelleyebilirsiniz
                </p>
              </div>
            </div>

            <div className="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 font-medium">
              ✓ Profiliniz üzerinden yaptığınız şifre değişiklikleri yönetici onayına düşmeden <strong>anında</strong> aktifleşir.
            </div>

            {passError && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{passError}</span>
              </div>
            )}

            {passSuccess && (
              <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-600" />
                <span>{passSuccess}</span>
              </div>
            )}

            <form onSubmit={handleChangePasswordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Mevcut Şifreniz
                </label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Mevcut şifrenizi giriniz"
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Yeni Şifre (en az 8 karakter, harf ve rakam)
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Yeni şifrenizi giriniz"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Yeni Şifre (Tekrar)
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Yeni şifrenizi tekrar giriniz"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={handleClosePassModal}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={passLoading}
                  className="px-5 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {passLoading ? 'Güncelleniyor...' : 'Şifremi Anında Güncelle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
