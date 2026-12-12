import React, { useState, useEffect } from 'react';
import { CheckCircle2, AlertCircle, ShieldAlert, X } from 'lucide-react';

export interface SdsToastItem {
  id: number;
  type: 'success' | 'error';
  title: string;
  message: string;
}

export interface SdsConfirmOptions {
  title?: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'warning' | 'danger';
}

export const toast = {
  success: (message: string, title = 'İşlem Başarılı') => {
    window.dispatchEvent(
      new CustomEvent('sds:show-toast', {
        detail: { type: 'success', title, message }
      })
    );
  },
  info: (message: string, title = 'Bilgilendirme') => {
    window.dispatchEvent(
      new CustomEvent('sds:show-toast', {
        detail: { type: 'success', title, message }
      })
    );
  },
  error: (message: string, title = 'Hata / Uyarı') => {
    window.dispatchEvent(
      new CustomEvent('sds:show-toast', {
        detail: { type: 'error', title, message }
      })
    );
  }
};

export const sdsConfirm = (
  messageOrOptions: string | SdsConfirmOptions,
  extraOptions?: Omit<SdsConfirmOptions, 'message'>
): Promise<boolean> => {
  const normalized: SdsConfirmOptions =
    typeof messageOrOptions === 'string'
      ? {
          title: extraOptions?.title || 'İşlem Onayı',
          message: messageOrOptions,
          confirmText: extraOptions?.confirmText || extraOptions?.confirmLabel || 'Evet, Onayla',
          cancelText: extraOptions?.cancelText || extraOptions?.cancelLabel || 'Vazgeç',
          variant: extraOptions?.variant || 'warning'
        }
      : {
          title: messageOrOptions.title || 'İşlem Onayı',
          message: messageOrOptions.message || '',
          confirmText: messageOrOptions.confirmText || messageOrOptions.confirmLabel || 'Evet, Onayla',
          cancelText: messageOrOptions.cancelText || messageOrOptions.cancelLabel || 'Vazgeç',
          variant: messageOrOptions.variant || 'warning'
        };

  return new Promise((resolve) => {
    window.dispatchEvent(
      new CustomEvent('sds:show-confirm', {
        detail: { ...normalized, resolve }
      })
    );
  });
};

export const SdsToastContainer: React.FC = () => {
  const [toasts, setToasts] = useState<SdsToastItem[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<(SdsConfirmOptions & { resolve: (val: boolean) => void }) | null>(null);

  useEffect(() => {
    const handleToast = (e: Event) => {
      const custom = e as CustomEvent<{ type: 'success' | 'error'; title: string; message: string }>;
      if (!custom.detail) return;
      const newToast: SdsToastItem = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        type: custom.detail.type,
        title: custom.detail.title,
        message: custom.detail.message
      };
      setToasts((prev) => [newToast, ...prev].slice(0, 4));

      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== newToast.id));
      }, 4500);
    };

    const handleConfirm = (e: Event) => {
      const custom = e as CustomEvent<SdsConfirmOptions & { resolve: (val: boolean) => void }>;
      if (!custom.detail) return;
      setConfirmDialog(custom.detail);
    };

    window.addEventListener('sds:show-toast', handleToast);
    window.addEventListener('sds:show-confirm', handleConfirm);
    return () => {
      window.removeEventListener('sds:show-toast', handleToast);
      window.removeEventListener('sds:show-confirm', handleConfirm);
    };
  }, []);

  const handleCloseToast = (id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const handleConfirmResult = (accepted: boolean) => {
    if (confirmDialog) {
      confirmDialog.resolve(accepted);
      setConfirmDialog(null);
    }
  };

  return (
    <>
      {/* Sağ Üst Modern Toast Bildirimleri (Karanlık / Sarı-Yeşil-Kırmızı SDS Teması) */}
      <div className="fixed top-20 right-4 sm:right-6 z-[9999] flex flex-col gap-3 max-w-md w-full pointer-events-none">
        {toasts.map((item) => {
          const isSuccess = item.type === 'success';
          return (
            <div
              key={item.id}
              className={`pointer-events-auto rounded-2xl p-4 shadow-2xl border-2 backdrop-blur-md transition-all animate-in fade-in slide-in-from-top-2 flex items-start space-x-3.5 ${
                isSuccess
                  ? 'bg-gray-900/95 border-emerald-500 text-white'
                  : 'bg-gray-900/95 border-red-500 text-white'
              }`}
            >
              <div
                className={`p-2 rounded-xl flex-shrink-0 ${
                  isSuccess
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                    : 'bg-red-500/20 text-red-400 border border-red-500/40'
                }`}
              >
                {isSuccess ? <CheckCircle2 className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center space-x-2">
                  <span
                    className={`text-xs font-bold tracking-wide uppercase ${
                      isSuccess ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {item.title}
                  </span>
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-brand-yellow text-brand-dark font-bold">
                    SDS
                  </span>
                </div>
                <p className="text-xs text-gray-200 font-medium mt-1 m-0 leading-relaxed break-words">
                  {item.message}
                </p>
              </div>

              <button
                type="button"
                onClick={() => handleCloseToast(item.id)}
                className="text-gray-400 hover:text-white p-1 rounded-lg hover:bg-gray-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Şık Onay Modalı (window.confirm yerine kullanılan SDS Karanlık/Sarı Temalı Modal) */}
      {confirmDialog && (
        <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div role="alertdialog" aria-modal="true" aria-labelledby="sds-confirm-title" className={`bg-gray-900 text-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border-2 relative ${confirmDialog.variant === 'danger' ? 'border-red-500/70' : 'border-brand-yellow'}`}>
            <div className="flex items-start space-x-3.5 mb-4">
              <div className={`p-3 rounded-2xl shadow-md flex-shrink-0 ${confirmDialog.variant === 'danger' ? 'bg-red-600 text-white' : 'bg-brand-yellow text-brand-dark'}`}>
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div>
                <h3 id="sds-confirm-title" className={`text-base font-bold m-0 ${confirmDialog.variant === 'danger' ? 'text-red-300' : 'text-brand-yellow'}`}>
                  {confirmDialog.title}
                </h3>
                <p className="text-[13px] text-gray-300 mt-2 m-0 leading-relaxed whitespace-pre-line">
                  {confirmDialog.message}
                </p>
              </div>
            </div>

            <div className="flex justify-end space-x-2.5 pt-3 border-t border-gray-800">
              <button
                type="button"
                onClick={() => handleConfirmResult(false)}
                className="px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 font-bold text-xs cursor-pointer transition-colors"
              >
                {confirmDialog.cancelText || 'Vazgeç'}
              </button>
              <button
                type="button"
                onClick={() => handleConfirmResult(true)}
                className={`px-5 py-2.5 rounded-xl font-bold text-xs shadow-md cursor-pointer transition-all ${
                  confirmDialog.variant === 'danger'
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark'
                }`}
              >
                {confirmDialog.confirmText || 'Onayla & Uygula'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default SdsToastContainer;
