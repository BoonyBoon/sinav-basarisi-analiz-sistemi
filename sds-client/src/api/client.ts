import axios from 'axios';

// Canlı ortamda VITE_API_URL ile (örn. https://sds-api.example.com/api) arka uç adresi verilir.
export const API_BASE_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || 'http://localhost:5062/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('sds_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // URL Düzeltmesi: baseURL /api ile bittiği için istekler /api/courses ise /courses haline getirilir
  if (config.url?.startsWith('/api/')) {
    config.url = config.url.substring(4);
  } else if (config.url?.startsWith('api/')) {
    config.url = config.url.substring(3);
  }
  return config;
});

// Oturum geçersizse (token süresi doldu, hesap pasife alındı veya rol değişti — örn. dekanlık devri)
// yerel oturum temizlenir ve kullanıcı giriş ekranına yönlendirilir. Sahte/demo veriyle devam edilmez.
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const url: string = error?.config?.url || '';
    const isAuthCall = url.includes('auth/login') || url.includes('auth/forgot-password') || url.includes('auth/submit-reset-password');
    // Sunucu, şifre değişikliği beklenen kullanıcının tüm işlemlerini reddeder (ilk giriş / sıfırlama sonrası).
    // Yerel oturum bilgisini güncelleyip zorunlu şifre değiştirme penceresini açar.
    if (status === 403 && error?.response?.data?.code === 'PASSWORD_CHANGE_REQUIRED') {
      try {
        const stored = JSON.parse(localStorage.getItem('sds_user') || '{}');
        if (stored && stored.mustChangePassword !== true) {
          localStorage.setItem('sds_user', JSON.stringify({ ...stored, mustChangePassword: true }));
          window.dispatchEvent(new Event('sds-auth-updated'));
        }
      } catch { /* yoksay */ }
    }
    if (status === 401 && !isAuthCall) {
      localStorage.removeItem('sds_token');
      localStorage.removeItem('sds_user');
      window.dispatchEvent(new Event('sds-auth-updated'));
      if (window.location.pathname !== '/login') {
        window.location.assign('/login');
      }
    }
    return Promise.reject(error);
  }
);

/** API hatasından kullanıcıya gösterilecek mesajı çıkarır. */
export function getApiErrorMessage(err: unknown, fallback: string): string {
  const anyErr = err as { response?: { status?: number; data?: { message?: string; errors?: string[] } }; message?: string };
  const status = anyErr?.response?.status;
  const data = anyErr?.response?.data;
  if (status === 403) {
    return data?.message || 'Bu kayda erişim yetkiniz bulunmamaktadır.';
  }
  if (data?.message) {
    const details = Array.isArray(data.errors) && data.errors.length > 0 ? ` (${data.errors.slice(0, 3).join('; ')})` : '';
    return data.message + details;
  }
  if (!anyErr?.response) {
    return 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyiniz.';
  }
  return fallback;
}

/**
 * Kimlik doğrulamalı dosya indirme. Raporlar artık oturum gerektirdiği için düz <a href> bağlantıları
 * (token göndermediğinden) 401 alır; indirme apiClient üzerinden Blob olarak yapılır.
 */
export async function downloadAuthenticatedFile(url: string, fallbackFileName: string): Promise<void> {
  const res = await apiClient.get(url, { responseType: 'blob' });
  const disposition: string = res.headers?.['content-disposition'] || '';
  const utfMatch = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plainMatch = /filename="?([^";]+)"?/i.exec(disposition);
  const fileName = utfMatch ? decodeURIComponent(utfMatch[1]) : (plainMatch ? plainMatch[1] : fallbackFileName);
  const blobUrl = window.URL.createObjectURL(res.data as Blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  link.parentNode?.removeChild(link);
  window.URL.revokeObjectURL(blobUrl);
}
