import React, { useCallback, useEffect, useState } from 'react';
import { Joyride, EVENTS, STATUS, type Step, type EventData } from 'react-joyride';
import { useLocation } from 'react-router-dom';

/**
 * Bağlama duyarlı Hızlı Tur (react-joyride v3)
 * ------------------------------------------------------------
 * - Tur; o anki sayfa (route), aktif sekme / sihirbaz adımı ve kullanıcı rolüne göre seçilir.
 *   Her sayfa kök elemanına `data-tour-context="..."` yazar (örn. `admin_bologna`, `wizard_step3`).
 * - Sayfa kaydırması KİLİTLENMEZ: Joyride hedefe kendisi kaydırır, kullanıcı tur sırasında da kaydırabilir.
 * - Hedef eleman ekranda (DOM'da) yoksa o adım atlanır: başlangıçta filtrelenir, çalışırken kaybolan
 *   hedefler için Joyride'ın TARGET_NOT_FOUND davranışı sonraki adıma geçer.
 * - Tur kapanınca body/html üzerinde `overflow: hidden` kalıntısı bırakılmaz.
 */

export type ContextualTourType =
  | 'dashboard'
  | 'course'
  | 'wizard_step1'
  | 'wizard_step2'
  | 'wizard_step3'
  | 'wizard_step4'
  | 'wizard_step5'
  | 'analysis'
  | 'term_analysis'
  | 'reports'
  | 'logs'
  | 'admin'
  | 'admin_password'
  | 'admin_users'
  | 'admin_departments'
  | 'admin_bologna'
  | 'admin_governance'
  | 'admin_grading'
  | 'admin_optical';

const TOUR_TYPES: ContextualTourType[] = [
  'dashboard', 'course', 'wizard_step1', 'wizard_step2', 'wizard_step3', 'wizard_step4', 'wizard_step5',
  'analysis', 'term_analysis', 'reports', 'logs', 'admin', 'admin_password', 'admin_users', 'admin_departments',
  'admin_bologna', 'admin_governance', 'admin_grading', 'admin_optical'
];

const isTourType = (value: string | null | undefined): value is ContextualTourType =>
  !!value && (TOUR_TYPES as string[]).includes(value);

const getCurrentUserRole = (): string => {
  try {
    const raw = localStorage.getItem('sds_user');
    if (raw) {
      const parsed = JSON.parse(raw);
      return parsed.role || 'Instructor';
    }
  } catch {
    /* yerel depolama okunamadı */
  }
  return 'Instructor';
};

/** Rol başına ayrı "görüldü" anahtarı: aynı tarayıcıda farklı rolle giren kullanıcı kendi turunu görür. */
const storageKeyFor = (tourType: ContextualTourType, role: string) => `sds_tour_done:${tourType}:${role}`;

/** Sayfa otomatik turu: daha önce tamamlanmadıysa başlatır. `force` ile her durumda başlatır. */
export const triggerContextualTour = (tourType: ContextualTourType, force = false) => {
  const key = storageKeyFor(tourType, getCurrentUserRole());
  try {
    if (!force && localStorage.getItem(key) === 'true') return;
  } catch {
    /* yerel depolama yoksa yine de göster */
  }
  window.dispatchEvent(new CustomEvent('sds:trigger-contextual-tour', { detail: { tourType } }));
};

/** Ekranda görünür bir elemanın bağlamını bulur (en içteki / en son eklenen kazanır). */
const detectContextFromDom = (): ContextualTourType | null => {
  if (typeof document === 'undefined') return null;
  const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-tour-context]'));
  for (let i = nodes.length - 1; i >= 0; i--) {
    const value = nodes[i].dataset.tourContext;
    if (isTourType(value)) return value;
  }
  return null;
};

/** Üst bardaki "Turu Tekrar Başlat": bulunulan sayfa + aktif sekme/adım + role göre ilgili turu başlatır. */
export const startGuidedTour = () => {
  const fromDom = detectContextFromDom();
  if (fromDom) {
    triggerContextualTour(fromDom, true);
    return;
  }
  const path = window.location.pathname;
  if (path.startsWith('/admin')) return triggerContextualTour('admin', true);
  if (path.startsWith('/exam-wizard')) return triggerContextualTour('wizard_step1', true);
  if (path.startsWith('/analysis/')) return triggerContextualTour('analysis', true);
  if (path.startsWith('/term-analysis/')) return triggerContextualTour('term_analysis', true);
  if (path.startsWith('/course/')) return triggerContextualTour('course', true);
  if (path.startsWith('/reports')) return triggerContextualTour('reports', true);
  if (path.startsWith('/logs')) return triggerContextualTour('logs', true);
  triggerContextualTour('dashboard', true);
};

// ----------------------------------------------------------------------------
// Adım tanımları
// ----------------------------------------------------------------------------

/** Sayfa içindeki (kaydırılabilir) hedefler için adım. */
const s = (target: string, title: string, content: string, placement: Step['placement'] = 'bottom'): Step => ({
  target,
  title,
  content,
  placement
});

/** Yapışkan üst bardaki (her zaman görünür) hedefler için adım: kaydırma yapılmaz. */
const fixed = (target: string, title: string, content: string, placement: Step['placement'] = 'bottom'): Step => ({
  target,
  title,
  content,
  placement,
  isFixed: true,
  skipScroll: true
});

const HEADER_STEPS = (role: string): Step[] => [
  fixed('#header-tour-notifications', 'Bildirim Merkezi',
    'Ders ataması, yardımcı öğretim elemanı yetkisi, şifre sıfırlama ve görev devri gibi size yönelik tüm olaylar burada listelenir. Kırmızı rozet okunmamış bildirim sayısını gösterir.'),
  ...(role === 'Admin' || role === 'AdminInstructor'
    ? [fixed('#header-tour-admin-btn', role === 'Admin' ? 'Dekanlık Yönetimi' : 'Bölüm Yönetimi',
        role === 'Admin'
          ? 'Dekanlık portalına geçiş: dönem açma/kapatma/arşivleme, bölüm ve bölüm başkanı yönetimi, yönetmelik ve optik form ayarları, fakülte raporları ve denetim izi.'
          : 'Bölüm Başkanlığı paneline geçiş: Bologna senkronizasyonu, derslere sorumlu/yardımcı öğretim elemanı ataması, kullanıcı ve şifre sıfırlama işlemleri, bölüm raporları.')]
    : []),
  fixed('#header-tour-reports', 'Raporlar',
    role === 'AdminInstructor'
      ? 'Bölümünüzden gönderilen sınav analiz raporları burada toplanır; incelemenizi bekleyenler vurgulanır. Taslak raporlar size görünmez.'
      : role === 'Admin'
        ? 'Bölüm Başkanlığına gönderilmiş ve onaylanmış sınav raporlarını salt okunur izlersiniz.'
        : 'Derslerinizin sınav raporları ve durumları: Taslak, Gönderildi, Revizyon İstendi, Onaylandı.'),
  fixed('#header-tour-logs', 'İşlem Kayıtları',
    role === 'Admin'
      ? 'Fakültedeki tüm kullanıcıların işlemleri: kim, ne zaman, hangi derste, önceki ve yeni değer. Filtreleyip CSV indirebilirsiniz.'
      : role === 'AdminInstructor'
        ? 'Bölümünüzdeki kullanıcıların ve derslerin işlemleri; filtrelenebilir ve indirilebilir.'
        : role === 'AssistantInstructor'
          ? 'Yalnızca kendi işlemleriniz. Yaptığınız her işlem kendi adınızla kaydedilir.'
          : 'Kendi işlemleriniz ve derslerinize atadığınız yardımcı öğretim elemanının işlemleri.'),
  fixed('#header-tour-restart-btn', 'Turu Tekrar Başlat',
    'Bu buton, o an bulunduğunuz sayfanın ve açık sekmenin / sihirbaz adımının turunu yeniden başlatır.')
];

const DASHBOARD_STEPS = (role: string): Step[] => [
  s('#dashboard-tour-term-select', 'Dönem Seçici',
    'Akademik yılı değiştirerek o döneme ait derslerinizi listeleyin. "Tüm Yıllar" ile geçmiş dönemlerinizi de görebilirsiniz; arşivlenmiş dönemler salt okunurdur.'),
  s('#dashboard-tour-summary-cards', 'Hızlı İşlem Özeti',
    'Sınav sürecinin üç ana aşaması: dosya yükleme ve eşleştirme, yapay zekâ destekli ÖÇ eşleştirmesi, raporlar ve denetim izi.'),
  s('#dashboard-tour-first-course', 'Ders Kartları',
    'Yalnızca sorumlu ya da yardımcı öğretim elemanı olarak atandığınız dersler görünür. Kart üzerindeki etiket rolünüzü (Sorumlu / Yardımcı) gösterir; karta tıklayarak ders detayına geçersiniz.', 'top'),
  s('#dashboard-courses-grid', 'Ders Listesi',
    role === 'Admin' || role === 'AdminInstructor'
      ? 'Yönetim rolünüz olsa da burada yalnızca size atanmış dersler listelenir. Bölüm/fakülte dersleri ve atamalar yönetim panelinden izlenir.'
      : 'Derse atanmadıysanız bu alan boş görünür; ders ataması Bölüm Başkanlığı tarafından yapılır.', 'top'),
  ...HEADER_STEPS(role)
];

const COURSE_STEPS = (): Step[] => [
  s('#course-tour-step-1', 'Ders Künyesi',
    'Ders kodu, adı, dönemi ve dersin Sorumlu / Yardımcı öğretim elemanı bilgisi. Bu derse erişiminiz atamanıza dayanır.'),
  s('#course-tour-step-2', 'Yardımcı Öğretim Elemanı Yetkilendirmesi',
    'Yardımcı öğretim elemanı, atandığı derste sınav, puanlama, eşleştirme ve raporlama işlemlerini yapabilir; başka yardımcı atayamaz. Atama ve yetki kaldırma işlemleri denetim kaydına yazılır ve ilgili kişiye bildirim gider.'),
  s('#course-tour-assistant-controls', 'Yardımcı Ata / Yetkiyi Kaldır',
    'Bu kontroller yalnızca dersin sorumlu öğretim elemanında etkindir.'),
  s('#course-tour-step-3', 'Vize, Final, Bütünleme ve Dönem Değerlendirme',
    'Kartlardan sınav sihirbazını başlatırsınız. Bütünleme ve Dönem Değerlendirme, vize ve final girilmeden açılmaz. Dönem notu, sınavların kesinleştiği andaki dondurulmuş yönetmelik kurallarıyla hesaplanır.', 'top'),
  s('#course-tour-extra-components', 'Ek Değerlendirme Bileşenleri',
    'Proje, Ödev, Uygulama ve Kısa Sınav (Quiz) bileşenleri için ayrı değerlendirme başlatabilirsiniz.', 'top'),
  s('#course-tour-step-4', 'Tamamlanan Değerlendirmeler',
    'Kesinleşmiş sınavların analiz raporuna gidebilir, Excel raporunu indirebilirsiniz.', 'top')
];

const WIZARD_STEP1 = (): Step[] => [
  s('#sds-tour-step-1', '6 Adımlı Sınav Sihirbazı',
    '1) Dosyalar  2) Cevap anahtarı  3) Veri eşleştirme  4) Not düzenleme  5) Öğrenme çıktıları  6) Analiz ve raporlar. Her adımda "Turu Tekrar Başlat" o adımı anlatır.'),
  s('#wizard-tour-exam-type', 'Sınav Türü / Bileşeni',
    'Ders sayfasında seçtiğiniz bileşen (Vize, Final, Bütünleme, Proje, Ödev, Uygulama, Quiz) ve format (çoktan seçmeli, açık uçlu, karma).'),
  s('#wizard-step1-optical-box', 'Adım 1: Optik Dosya (.txt)',
    'Sabit genişlikli şablon: 0–9 öğrenci no, 20–21 kitapçık, 21–42 ad soyad, 42+ cevaplar. Numarası 000000000 olan isimsiz satırlar cevap anahtarı olarak algılanır.'),
  s('#wizard-step1-roster-box', 'Adım 1: Sınıf Listesi (.xlsx)',
    'İlk satırda OGRENCINO, ADSOYAD, SINAVNOTU başlıkları beklenir. Listede olup optikte olmayan öğrenciler "girmedi" (-1 / G) olarak işaretlenir.'),
  s('#wizard-step1-format-info', 'Dosya Biçimi Bilgisi',
    'Şablon ayrıntıları burada. Soru dosyası (PDF / Word) Adım 5\'te yapay zekâ ile ÖÇ eşleştirmesi için yüklenir.', 'top'),
  s('#wizard-step1-next-btn', 'Yükle ve Devam Et',
    'Dosyalar okunamazsa sistem örnek veriyle devam etmez; hatayı gösterir.', 'top')
];

const WIZARD_STEP2 = (): Step[] => [
  s('#wizard-step2-settings', 'Adım 2: Puanlama Ayarları',
    'Soru sayısı, toplam puan ve soru başına puan. "Birden fazla şıkkı doğru kabul et" ile çoklu doğru şık tanımlanabilir.'),
  s('#wizard-step2-ai-panel', 'Soru Kitapçığı ve Cevap Anahtarının 3 Yolu',
    'Her kitapçığın soru dosyasını (PDF/Word) seçin. Anahtar: (1) "AI ile çıkar" ile kitapçıktan, (2) şıkları elle işaretleyerek, (3) optikteki 000000000 satırından veya bir optik satırı seçerek girilir. Yapay zekanın okuyamadığı sorular sarı işaretlenir, tahmin yapılmaz. Kitapçık dosyaları sınavla birlikte saklanır.'),
  s('#wizard-step2-booklets', 'Kitapçıklar (A / B / C…)',
    'A ana kitapçıktır. B, C… sekmesinde her sorunun A\'daki karşılığı ve şık sırası eşleştirilir; böylece analizlerde aynı soru tek soru sayılır.'),
  s('#wizard-step2-no-booklet-file', 'Eşleştirme Yolları',
    'Üç yol var: sorular aynı sıradaysa "Optikten otomatik doldur"; iki soru kâğıdı da elinizdeyse yapay zekâ önerisi; hiç bilmiyorsanız "Eşleştirmeyi bilmiyorum". Notlar her durumda optikteki kendi anahtarıyla hesaplanır.'),
  s('#wizard-step2-grid', 'Cevap Anahtarı / Eşleştirme Tablosu',
    'A sekmesinde şıkları işaretleyin ("İptal" seçilen soruda herkes tam puan alır). B, C… sekmesinde her sorunun A\'daki karşılığını seçin; şıklar da karışıksa "Şık sırası" alanına yazın (ör. CADBE). Kırmızı kart, optikteki anahtarla uyuşmayan sorudur.', 'top'),
  s('#wizard-step2-approval', 'Değerlendirme Öncesi Onay',
    'Cevap anahtarını ve (birden fazla kitapçık varsa) kitapçık eşleştirmesini onaylamadan değerlendirmeye geçilemez. Anahtarda yapılan her değişiklik onayı kaldırır.', 'top'),
  s('#wizard-step2-next-btn', 'Veri Eşleştirmeye Geç', 'Onaylanan anahtar sınav kesinleşirken onaylayanın adıyla kaydedilir.', 'top')
];

const WIZARD_STEP3 = (): Step[] => [
  s('#wizard-step3-container', 'Adım 3: Optik – Sınıf Listesi Eşleştirmesi',
    'Optik kayıtlar öğrenci numarası ve kitapçık türüne göre sınıf listesiyle eşleştirilir.'),
  s('#wizard-step3-suspicious-panel', 'Şüpheli Eşleşmeler',
    'Numarası birebir tutmayan, ad/numara benzerliğiyle önerilen eşleşmeler onayınız olmadan birleştirilmez. Yanlışsa "Ayır" ile ayırın; doğruysa onay kutusunu işaretleyin.'),
  s('#wizard-step3-status-panel', 'Eşleşme Durumu',
    'Eşleşmeyen optik kayıtlarını listedeki öğrencilerle elle eşleştirebilirsiniz. Listede olmayan optik kayıtları değerlendirmeye alınmaz.', 'top'),
  s('#wizard-step3-absent-list', 'Sınava Girmeyenler',
    'Optikte bulunmayan öğrencilerin notu -1, harf notu G olarak kilitlenir; ortalamaya katılmaz.', 'top'),
  s('#wizard-step3-next-btn', 'Puanlamaya Geç', 'Şüpheli eşleşmeler onaylanmadan puanlama başlamaz.', 'top')
];

const WIZARD_STEP4 = (): Step[] => [
  s('#wizard-step4-bonus-btn', 'Adım 4: Bonus Puan',
    'Bonus, sınav ve bileşen notlarından ayrı bir ek puandır: yalnızca sınava girenlere, öğrenci başına en fazla 10 puan uygulanır; sınav notu 100\'ü aşmaz.'),
  s('#wizard-step4-composition', 'Not Bileşenleri',
    'Sınava proje, ödev, uygulama, quiz gibi bileşenler ekleyin. Grup içi ağırlıkların toplamı %100 olmalıdır (ör. sınav %70, proje %20, quiz %10); grup, dönem notuna yönetmelikteki oranla (ör. %40) katılır.'),
  s('#wizard-step4-grades-table', 'Not Tablosu',
    'Ham not soru puanlarından hesaplanır. Tablo genişse yatay kaydırın; sağdaki işlem sütunu sabit kalır. Kalem simgesi puan düzenler (gerekçe zorunlu), göz simgesi öğrenci karnesini açar. Açık uçlu/karma sınavda "Soru Puanı" ile soru soru puan girilir.', 'top'),
  s('#wizard-step4-stats-bar', 'Canlı İstatistikler',
    'Ortalama, medyan, standart sapma, en düşük/en yüksek puan anlık güncellenir; girmeyenler (-1) hesaba katılmaz.', 'top'),
  s('#wizard-step4-audit-card', 'Gerekçeli Not Değişikliği Kaydı',
    'Her değişiklikte eski/yeni değer, kullanıcı, tarih ve gerekçe saklanır. Kayıt yazılamazsa değişiklik uygulanmaz.', 'top')
];

const WIZARD_STEP5 = (): Step[] => [
  s('#wizard-step5-upload-panel', 'Adım 5: Soru Dosyası (isteğe bağlı)',
    'Yapay zeka önerisi almak için soru kâğıdını yükleyin veya metni yapıştırın. Yapay zekaya öğrenci kimliği gönderilmez. Bu adım zorunlu değildir.'),
  s('#wizard-step5-ai-btn', 'Yapay Zeka ile Eşleştir',
    'Yapay zeka soruları dersin Bologna öğrenme çıktılarıyla eşleştirmeyi önerir. Servis kullanılamazsa eşleştirmeyi aşağıdaki tablodan elle yaparsınız.'),
  s('#wizard-step5-ai-report', 'Soru Bazlı Gerekçeler', 'Önerilen eşleştirmelerin soru bazında kısa gerekçeleri.', 'top'),
  s('#wizard-step5-matrix-table', 'Soru – Öğrenme Çıktısı Matrisi',
    'Satırlar dersin Bologna\'dan gelen öğrenme çıktılarıdır. Kutucuğa tıklayarak soruyu çıktıyla eşleştirin veya kaldırın; bir soru birden fazla çıktıya bağlanabilir.', 'top'),
  s('#wizard-step5-legend', 'Puan Paylaşımı',
    'Bir soru birden fazla çıktıyla eşleşirse puanı çıktılar arasında eşit paylaştırılır; toplam her zaman %100\'dür, çift sayım yapılmaz.', 'top'),
  s('#wizard-step5-approve-btn', 'Son Karar: Onayla ve Kaydet',
    'Nihai karar öğretim elemanınındır. Onayladığınızda sınav kesinleşir, not kuralları ve çıktı sürümleri dondurulur, rapor "Taslak" olarak oluşur ve analiz sayfası açılır.', 'top')
];

const ANALYSIS_STEPS = (): Step[] => [
  s('#analysis-tour-export-actions', 'Adım 6: Raporlar',
    'PDF (yazdır), Excel ve Word raporları. KVKK maskeleme açıkken öğrenci kimlikleri gizlenir. Rapordaki değerler ekrandakilerle aynıdır.'),
  s('#analysis-report-status', 'Rapor Durumu',
    'Taslak → Bölüm Başkanlığına Gönderildi → Onaylandı / Revizyon İstendi. Taslak rapor yalnızca dersin öğretim elemanlarınca görülür. Gönderilmiş raporda notlar değiştirilemez; gerekirse "Geri Çek" kullanılır. Bölüm Başkanı burada onaylar veya gerekçeyle revizyon ister.'),
  s('#analysis-tour-metrics', 'Sınıf Geneli',
    'Ortalama, medyan, standart sapma, en düşük/en yüksek puan, katılım ve geçme oranı.'),
  s('#analysis-tour-charts', 'Soru Bazlı Analiz',
    'Doğru/yanlış/boş oranları, şık tercihleri (çeldirici analizi), madde güçlük ve ayırt edicilik. Farklı kitapçıklardaki aynı soru tek soru olarak gösterilir.', 'top'),
  s('#analysis-tour-ai-improvements', 'Soru Bazlı İyileştirme Önerileri',
    'Öneriler gerçek başarı oranları ve şık tercihlerinden üretilir. Kabul edebilir, düzenleyebilir veya kendi değerlendirmenizi yazabilirsiniz.', 'top'),
  s('#analysis-tour-outcomes', 'Öğrenme Çıktısı Analizi',
    'Her öğrenme çıktısı için ölçen sorular, toplam puan ve başarı oranı. Ölçülmeyen çıktılar ayrıca işaretlenir.', 'top'),
  s('#analysis-general-evaluation', 'Sınavın Genel Değerlendirmesi',
    'Yapay zeka sınavın bütünü için taslak hazırlar; metni düzenleyip veya tamamen kendiniz yazıp kaydedin. Rapor, genel değerlendirme kaydedilmeden gönderilemez.', 'top'),
  s('#analysis-sample-papers', 'Örnek Öğrenci Kağıtları',
    'Yüksek, orta ve düşük başarı gruplarından kaç kağıt seçileceğini belirleyin, "Rapora Kaydet" deyin. Her kağıtta cevaplar, doğru cevap, doğru/yanlış ve puan yer alır; Excel olarak indirilebilir.', 'top'),
  s('#analysis-question-booklets', 'Soru Kitapçıkları',
    'Sınavın soru kitapçığı dosyaları (A, B…). Buradan indirebilir, yenisini yükleyebilir veya silebilirsiniz.', 'top'),
  s('#analysis-tour-students', 'Öğrenci Bazlı Analiz',
    'Öğrenci notları ve karneleri. Tablo genişse yatay kaydırın; karne düğmesi sağda sabit kalır.', 'top')
];

const TERM_ANALYSIS_STEPS = (): Step[] => [
  s('#term-tour-export-actions', 'Dönem Sonu Raporu',
    'Dönem notlarını Excel olarak indirin veya yazdırın.'),
  s('#term-tour-metrics', 'Dönem Ortalamaları',
    'Vize, final ve dönem ortalaması ile geçme oranı. Ağırlıklar ve bütünleme kuralı sınavın kesinleştiği andaki yönetmelikten alınır.'),
  s('#term-tour-send-status', 'Bölüm Başkanlığına Gönderim',
    'Dönem raporu siz "Bölüm Başkanlığına Gönder" diyene kadar Bölüm Başkanlığı ve Dekanlık tarafından görülmez.'),
  s('#term-tour-eval-plan', 'Not Bileşenleri ve Ağırlıkları',
    'Bileşenler gruplar hâlinde hesaplanır: grup içi ağırlıklar (toplam %100) ve grubun dönem notuna katkısı. Bonus kuralı tablonun altında açıklanır.', 'top'),
  s('#term-tour-chart', 'Harf Notu Dağılımı', 'Sınıfın harf notlarına göre dağılımı.', 'top'),
  s('#term-tour-table', 'Öğrenci Dönem Notları', 'Ortalama, harf notu ve geçti/kaldı/girmedi durumu.', 'top')
];

const REPORTS_STEPS = (role: string): Step[] => [
  s('#reports-tour-filter', 'Durum Filtresi', 'Raporları durumuna göre süzün: Taslak, Gönderildi, Revizyon İstendi, Onaylandı.'),
  s('#reports-tour-table', 'Sınav Analiz Raporları',
    role === 'AdminInstructor'
      ? 'Mavi satırlar incelemenizi bekler. "İncele" ile raporu açıp üstteki durum çubuğundan onaylayın veya gerekçe yazarak revizyon isteyin; öğretim elemanına bildirim gider.'
      : role === 'Admin'
        ? 'Bölüm Başkanlığına gönderilmiş ve onaylanmış raporlar. Gönderim ve inceleme bilgileri, varsa revizyon notu görünür.'
        : 'Derslerinizin raporları. Revizyon istenen raporda Bölüm Başkanının notunu okuyup düzeltin ve yeniden gönderin.', 'top')
];

const LOGS_STEPS = (): Step[] => [
  s('#logs-tour-scope', 'Görüntüleme Kapsamı',
    'Dekanlık tüm fakülteyi, Bölüm Başkanı kendi bölümünü, öğretim elemanı kendi ve yardımcısının işlemlerini, yardımcı yalnızca kendi işlemlerini görür.'),
  s('#logs-tour-filters', 'Filtreler', 'Tarih aralığı, kullanıcı, işlem türü, ders ve metin araması ile süzün.'),
  s('#logs-tour-export', 'CSV İndir', 'Filtrelenmiş kayıtları Excel\'de açılabilen CSV olarak indirin; indirme işlemi de kayda geçer.', 'left'),
  s('#logs-tour-table', 'Kayıt Listesi',
    'Tarih, işlemi yapan kullanıcı ve rolü, işlem, ders/kayıt ve önceki → yeni değer. Uzun ayrıntıyı açmak için değere tıklayın.', 'top')
];

// --- Yönetim panelleri (rol bazlı) ---

const ADMIN_OVERVIEW = (role: string): Step[] => [
  s('#admin-tour-step-password', role === 'Admin' ? 'Dekanlık & Sistem Yönetim Portalı' : 'Bölüm Başkanlığı Paneli',
    'Sol menüdeki her sekmenin kendi turu vardır: sekmeyi açıp üst bardaki "Turu Tekrar Başlat" ile o sekmenin turunu izleyebilirsiniz.', 'right'),
  s('#admin-tour-step-2', 'Kullanıcı İşlemleri', role === 'Admin'
    ? 'Dekanlık yetki devri, bölüm başkanı atama/değiştirme ve kullanıcı tanımlama.'
    : 'Bölümünüze öğretim elemanı tanımlama ve mevcut kullanıcıları yönetme.', 'right'),
  s('#admin-tour-step-3', 'Bölüm Yönetimi', 'Fakülteye bölüm tanımlama (yalnızca Dekanlık).', 'right'),
  // Yönerge 2: Bologna aktarımı ve ders–öğretim elemanı eşleştirmesi yalnızca Bölüm Başkanlığının görevidir.
  ...(role === 'Admin' ? [] : [
    s('#admin-tour-step-4', "Bologna'dan Dersleri Getir",
      "Bologna'dan ders ve ÖÇ aktarma, eski/yeni karşılaştırmasıyla onay ve derslere öğretim elemanı atama.", 'right')
  ]),
  s('#admin-tour-step-governance', 'Dönem & Raporlar', 'Dönem seçip değerlendirme durumu, arşiv kopyaları ve işlem kayıtlarını görün.', 'right'),
  s('#admin-tour-step-5', 'Notlandırma Yönetmeliği', role === 'Admin' ? 'Harf aralıkları, ağırlıklar ve bütünleme kuralı.' : 'Fakülte yönetmeliği (salt okunur).', 'right'),
  s('#admin-tour-step-6', 'Optik Form Ayarları', role === 'Admin' ? 'Optik şablon koordinatları.' : 'Optik şablon (salt okunur).', 'right')
];

const ADMIN_PASSWORD = (): Step[] => [
  s('#admin-tour-step-password', 'Şifre Sıfırlama Talepleri',
    'Kurumsal kimlik servisi olmadığında şifre sıfırlama talepleri buradan onaylanır.', 'right'),
  s('#admin-password-subtabs', 'Bekleyen / Geçmiş Talepler', 'Onay bekleyen talepler ile sonuçlanmış talepler arasında geçiş yapın.'),
  s('#admin-password-table-card', 'Talep Tablosu',
    'Onayladığınızda tahmin edilemez bir geçici şifre üretilir ve kullanıcı ilk girişte şifresini değiştirmek zorundadır. Bölüm Başkanı yalnızca kendi bölümünün taleplerini görür.', 'top')
];

const ADMIN_USERS = (role: string): Step[] => role === 'Admin'
  ? [
      s('#dean-transfer-card', 'Dekanlık Yetkisini Devret',
        'Sistemde tek dekan vardır, yeni dekan hesabı oluşturulamaz. Devirde eski dekanın yönetim yetkisi hemen düşer (eski oturumu geçersizleşir); geçmiş sınavlar ve arşiv kopyaları etkilenmez.'),
      s('#dept-head-transfer-card', 'Bölüm Başkanı Ata / Değiştir',
        'Bölüm başkanını yalnızca Dekanlık atar. Yeni başkan atandığında eski başkan öğretim üyesi rolüne döner; işlem denetim kaydına yazılır.'),
      s('#admin-create-user-card', 'Yeni Kullanıcı Tanımla',
        'Öğretim üyesi veya yardımcı öğretim elemanı tanımlayın; sistem güçlü bir geçici şifre üretir.', 'top'),
      s('#admin-users-list-card', 'Kullanıcı Listesi',
        'Ders, sınav veya not geçmişi olan kullanıcı silinmez; pasife alınır.', 'top')
    ]
  : [
      s('#admin-create-user-card', 'Yeni Öğretim Üyesi Tanımla',
        'Bölümünüze öğretim üyesi veya yardımcı öğretim elemanı tanımlayın. Bölüm başkanı ataması Dekanlık yetkisindedir.', 'top'),
      s('#admin-users-list-card', 'Bölüm Kullanıcıları',
        'Yalnızca kendi bölümünüzdeki kullanıcıları görür ve aktif/pasif yapabilirsiniz. Geçmişi olan kullanıcı silinmez.', 'top')
    ];

const ADMIN_DEPARTMENTS = (): Step[] => [
  s('#admin-dept-create-card', 'Bölüm Tanımlama', 'Fakülteye yeni bölüm/program ekleyin (yalnızca Dekanlık).'),
  s('#admin-dept-list-card', 'Bölüm Listesi',
    'Bölüm başkanı, öğretim elemanı ve ders sayıları. Dersi veya kullanıcısı olan bölüm silinemez.', 'top')
];

const ADMIN_BOLOGNA = (role: string): Step[] => [
  s('#bologna-tour-dept-select', 'Bölüm', role === 'Admin'
    ? 'İzlemek veya senkronize etmek istediğiniz bölümü seçin.'
    : 'Bölümünüz sabittir; yalnızca kendi bölümünüzün dersleriyle çalışırsınız.'),
  s('#bologna-tour-sync-btn', 'Bologna\'dan Çek & Karşılaştır',
    'Dersler ve öğrenme çıktıları Bologna\'dan çekilir; önce Eski / Yeni karşılaştırma tablosu açılır. Değişiklikler yalnızca onayınızla uygulanır. Sınavlarda kullanılmış bir çıktı değişirse yeni sürüm oluşturulur, eski sınavlar eski tanımı korur.'),
  s('#bologna-tour-diff-modal', 'Eski / Yeni Karşılaştırma Onayı', 'Uygulanacak değişiklikleri seçip onaylayın.', 'center'),
  s('#bologna-tour-course-list', 'Dersler ve Öğrenme Çıktıları',
    'ÖÇ\'ler yalnızca Bologna\'dan gelir; elle ÖÇ eklenmez.', 'top'),
  s('#bologna-tour-assign-box', role === 'AdminInstructor' ? 'Sorumlu / Yardımcı Öğretim Elemanı Ata' : 'Öğretim Elemanı Atamaları (İzleme)',
    role === 'AdminInstructor'
      ? 'Derse sorumlu ve isteğe bağlı yardımcı öğretim elemanı seçip "Hocaya Ata" deyin. Atanan kişilere otomatik bildirim gider ve ders yalnızca onların ana sayfasında görünür.'
      : 'Ders bazlı atama Bölüm Başkanlığı tarafından yapılır; Dekanlık bu ekranda atamaları izler.', 'left')
];

const ADMIN_GOVERNANCE = (role: string): Step[] => [
  s('#governance-tour-tabs', 'Dönem & Raporlar',
    'Sağ üstten bir dönem seçin; sekmeler o dönemi gösterir: Değerlendirme durumu, Arşiv kopyaları, İşlem kayıtları' + (role === 'Admin' ? ' ve dönem açma/kapatma/arşivleme için Dönemler.' : '. Dönem yönetimi Dekanlık yetkisindedir.')),
  s('#governance-tour-terms', 'Akademik Dönem Durumu',
    'Aktif, kapalı ve arşivlenmiş dönemler. Kapalı veya arşivlenmiş dönemde sınav kaydı ve not değişikliği yapılamaz.'),
  ...(role === 'Admin'
    ? [s('#governance-tour-term-form', 'Yeni Dönem Aç', 'Akademik yıl (YYYY-YYYY) ve güz/bahar/yaz dönemi açın.')]
    : []),
  s('#governance-tour-term-list', role === 'Admin' ? 'Kapat / Arşivle' : 'Dönemler',
    role === 'Admin'
      ? 'Dönemi kapatabilir veya arşivleyebilirsiniz. Arşivlemede o dönemin sınavları kendi kurallarıyla kopyalanarak saklanır ve yeni ayarlardan etkilenmez.'
      : 'Dönem açma, kapatma ve arşivleme Dekanlık yetkisindedir.', 'top'),
  s('#governance-tour-completion', role === 'Admin' ? 'Fakülte Değerlendirme Tamamlanma Raporu' : 'Bölüm Ders Değerlendirme Tamamlanma',
    'Seçili dönemde hangi derslerin sınavlarının kesinleştiğini gösterir. Satıra tıklayınca dersin sınavları açılır.', 'top'),
  s('#governance-tour-snapshots', 'Arşiv Kopyaları', 'Seçilen dönem arşivlenince her sınavın o anki çıktıları, not kuralları ve istatistiği değiştirilemez kopya olarak burada listelenir. Kendi dersinizin sınavına tıklayınca değerlendirme sayfası açılır.', 'top'),
  s('#governance-tour-audit', 'İşlem Kayıtları',
    'Son işlemler gün gün, en yenisi üstte: not değişiklikleri, sınav kesinleştirmeleri, ders atamaları' + (role === 'Admin' ? ', sistem hataları' : '') + '. Türe göre süzün, ders veya kişi arayın; ayrıntı için kayda tıklayın.', 'top')
];

const ADMIN_GRADING = (role: string): Step[] => [
  s('#admin-grading-weights-card', 'Sınav Ağırlıkları',
    role === 'Admin' ? 'Vize/final ağırlıkları (toplam %100).' : 'Fakülte ağırlıkları (salt okunur).'),
  s('#admin-grading-scales-card', 'Harf Notu Aralıkları',
    'Değişiklik yalnızca bundan sonra kesinleşecek sınavlara uygulanır; kesinleşmiş sonuçlar kendiliğinden değişmez.', 'top'),
  s('#admin-grading-actions-card', 'Kaydet / Varsayılana Dön',
    role === 'Admin' ? 'Her değişiklik sürümlü olarak denetim kaydına yazılır.' : 'Yalnızca Dekanlık değiştirebilir.', 'top')
];

const ADMIN_OPTICAL = (role: string): Step[] => [
  s('#admin-optical-ranges-card', 'Optik Şablon Koordinatları',
    'Öğrenci no, kitapçık, ad soyad ve cevap alanlarının sütun aralıkları (varsayılan: 0–9, 20–21, 21–42, 42+).'),
  s('#admin-optical-actions-card', 'Kaydet',
    role === 'Admin'
      ? 'Sınavlarda kullanılmış bir şablon değiştirilirse yeni sürüm olarak eklenir; geçmiş sınavların okuması değişmez.'
      : 'Yalnızca Dekanlık değiştirebilir.', 'top')
];

const buildSteps = (tour: ContextualTourType, role: string): Step[] => {
  switch (tour) {
    case 'dashboard': return DASHBOARD_STEPS(role);
    case 'course': return COURSE_STEPS();
    case 'wizard_step1': return WIZARD_STEP1();
    case 'wizard_step2': return WIZARD_STEP2();
    case 'wizard_step3': return WIZARD_STEP3();
    case 'wizard_step4': return WIZARD_STEP4();
    case 'wizard_step5': return WIZARD_STEP5();
    case 'analysis': return ANALYSIS_STEPS();
    case 'term_analysis': return TERM_ANALYSIS_STEPS();
    case 'reports': return REPORTS_STEPS(role);
    case 'logs': return LOGS_STEPS();
    case 'admin': return ADMIN_OVERVIEW(role);
    case 'admin_password': return ADMIN_PASSWORD();
    case 'admin_users': return ADMIN_USERS(role);
    case 'admin_departments': return ADMIN_DEPARTMENTS();
    case 'admin_bologna': return ADMIN_BOLOGNA(role);
    case 'admin_governance': return ADMIN_GOVERNANCE(role);
    case 'admin_grading': return ADMIN_GRADING(role);
    case 'admin_optical': return ADMIN_OPTICAL(role);
    default: return [];
  }
};

/** Görünür (DOM'da olan ve boyutu olan) hedefler. */
const isTargetPresent = (target: Step['target']): boolean => {
  if (typeof target !== 'string') return true;
  const el = document.querySelector<HTMLElement>(target);
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
};

/** Tur sonrası kaydırma kilidi kalıntısını temizler. */
const restorePageScroll = () => {
  if (typeof document === 'undefined') return;
  for (const el of [document.body, document.documentElement]) {
    if (el.style.overflow === 'hidden') el.style.overflow = '';
    if (el.style.overflowY === 'hidden') el.style.overflowY = '';
  }
};

export const GuidedTour: React.FC = () => {
  const location = useLocation();
  const [activeTour, setActiveTour] = useState<ContextualTourType | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [run, setRun] = useState(false);
  const [runKey, setRunKey] = useState(0);
  // Turun başlatıldığı sayfa: kullanıcı başka sayfaya geçerse tur otomatik olarak gizlenir
  const [tourPath, setTourPath] = useState<string | null>(null);

  const isAuthPage = location.pathname === '/login' || location.pathname === '/reset-password';

  const stopTour = useCallback((markDone: boolean, tour: ContextualTourType | null) => {
    if (markDone && tour) {
      try {
        localStorage.setItem(storageKeyFor(tour, getCurrentUserRole()), 'true');
      } catch {
        /* yok say */
      }
    }
    setRun(false);
    setActiveTour(null);
    setSteps([]);
    restorePageScroll();
  }, []);

  // Sayfa değişince olası kaydırma kilidi kalıntısını temizle (tur, tourPath eşleşmediği için zaten gizlenir)
  useEffect(() => {
    restorePageScroll();
  }, [location.pathname]);

  useEffect(() => {
    const handleTrigger = (e: Event) => {
      const tourType = (e as CustomEvent<{ tourType: ContextualTourType }>).detail?.tourType;
      if (!tourType || isAuthPage) return;

      setRun(false);
      restorePageScroll();
      // Hedeflerin çizilmesi için kısa bir gecikme; ardından yalnızca ekranda olan hedeflerle başlat
      window.setTimeout(() => {
        const available = buildSteps(tourType, getCurrentUserRole()).filter(st => isTargetPresent(st.target));
        if (available.length === 0) {
          return; // Bu bağlamda gösterilecek öğe yok: tur sessizce başlatılmaz
        }
        setActiveTour(tourType);
        setTourPath(window.location.pathname);
        setSteps(available);
        setRunKey(k => k + 1);
        setRun(true);
      }, 300);
    };

    window.addEventListener('sds:trigger-contextual-tour', handleTrigger);
    return () => window.removeEventListener('sds:trigger-contextual-tour', handleTrigger);
  }, [isAuthPage]);

  useEffect(() => () => restorePageScroll(), []);

  const handleEvent = (data: EventData) => {
    const { status, type } = data;
    if (status === STATUS.FINISHED || status === STATUS.SKIPPED || type === EVENTS.TOUR_END) {
      stopTour(status === STATUS.FINISHED || status === STATUS.SKIPPED, activeTour);
    }
  };

  if (isAuthPage || !activeTour || steps.length === 0 || tourPath !== location.pathname) return null;

  return (
    <Joyride
      key={runKey}
      steps={steps}
      run={run}
      continuous
      scrollToFirstStep
      onEvent={handleEvent}
      options={{
        primaryColor: '#eab308',
        backgroundColor: '#111827',
        textColor: '#f9fafb',
        arrowColor: '#111827',
        overlayColor: 'rgba(0, 0, 0, 0.6)',
        zIndex: 10000,
        showProgress: true,
        skipBeacon: true,
        // Kaydırma serbest: Joyride hedefe kaydırır, sticky üst bar (≈80px) için pay bırakılır
        skipScroll: false,
        scrollOffset: 110,
        scrollDuration: 250,
        targetWaitTimeout: 800,
        buttons: ['back', 'close', 'primary', 'skip'],
        closeButtonAction: 'skip',
        spotlightRadius: 14,
        spotlightPadding: 8,
        width: 400
      }}
      locale={{
        back: '← Geri',
        close: 'Kapat',
        last: 'Anladım ✓',
        next: 'İleri →',
        nextWithProgress: 'İleri ({current}/{total}) →',
        skip: 'Turu Kapat'
      }}
      styles={{
        tooltip: {
          borderRadius: '18px',
          padding: '20px',
          border: '2px solid #eab308',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.65)'
        },
        tooltipTitle: {
          fontSize: '15px',
          fontWeight: 900,
          color: '#facc15',
          marginBottom: '6px'
        },
        tooltipContent: {
          fontSize: '13.5px',
          lineHeight: '1.55',
          color: '#f3f4f6',
          padding: '8px 0'
        },
        buttonPrimary: {
          backgroundColor: '#facc15',
          color: '#111827',
          fontWeight: 800,
          fontSize: '12px',
          borderRadius: '10px',
          padding: '8px 16px'
        },
        buttonBack: {
          color: '#d1d5db',
          fontWeight: 700,
          fontSize: '12px'
        },
        buttonSkip: {
          color: '#9ca3af',
          fontSize: '11px',
          fontWeight: 600
        }
      }}
    />
  );
};
