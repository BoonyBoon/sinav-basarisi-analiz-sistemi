# Yönerge Uyum Raporu – Sınav Başarısı Analiz ve Değerlendirme Sistemi

Tarih: 07.12.2026 · Kapsam: `SDS.API` (.NET 9) + `sds-client` (React/TS) · Karşılaştırılan belge: Yazılım Geliştirme ve Sistem Gereksinimleri Yönergesi (Bölüm 1–8 ve Kabul Kriterleri)

Durum işaretleri: **[D]** bu çalışmada düzeltildi · **[K]** kısmen düzeltildi · **[Y]** yapılacak (aşağıdaki yol haritasında)

Değiştirilen dosyaların önceki sürümleri `_yedek_yonerge_oncesi_20261207/` klasöründe aynı yol yapısıyla saklandı.

---

## 1. Eksik / yarım / yönergeye aykırı maddeler

### A. Güvenlik ve erişim (Yönerge 2, 6 · Kabul 1–2) — en kritik

| # | Bulgu | Konum | Durum |
|---|---|---|---|
| A1 | Denetleyicilerin çoğunda `[Authorize]` yoktu; yetki kontrolleri `if (currentUser != null && …)` biçimindeydi. Token göndermeyen biri kullanıcı oluşturabiliyor, silebiliyor, not değiştirebiliyor, ders/sınav silebiliyordu. | `AdminController`, `UsersController`, `CoursesController`, `ExamsController`, `ExamWizardController`, `AnalysisController`, `OpticalSettingsController` | **[D]** Varsayılan olarak tüm uç noktalar kimlik ister (`FallbackPolicy`); kontroller "varsayılan ret" mantığına çevrildi. |
| A2 | `GetAuthenticatedUserAsync` her denetleyicide kopyalanmıştı; imzası doğrulanmamış JWT'yi `ReadJwtToken` ile okuyordu. Sahte bir token ile herhangi bir kullanıcı, hatta dekan taklit edilebiliyordu. | Tüm denetleyiciler | **[D]** Tek kaynak: `Services/CurrentUserResolver.cs` (yalnızca doğrulanmış token, aktif kullanıcı, token rolü = veritabanı rolü). |
| A3 | Sabit `demo-token-admin-2026` ile dekan yetkisi alınabiliyordu; giriş ekranı sunucuya ulaşamayınca demo token ile oturum açıyordu. | `AdminController/UsersController.IsCallerAdmin`, `Login.tsx` | **[D]** Kaldırıldı. |
| A4 | Dekanlık devrinden sonra eski dekanın elindeki token hâlâ "Admin" rolü taşıyordu (`IsInRole("Admin")` kabul ediliyordu). | `IsCallerAdmin`, `BolognaController [Authorize(Roles)]` | **[D]** Rol her istekte DB'den doğrulanır; rolü değişen kullanıcıdan yeniden giriş istenir (`ActiveUserAuthorizationFilter`). |
| A5 | `force-change-password` oturum olmadan, yalnızca e-posta ile başkasının şifresini değiştirebiliyordu. `change-password` de e-posta ile başka hesabı hedefleyebiliyordu. | `AuthController` | **[D]** Yalnızca oturumdaki kullanıcı; zorunlu değişiklik yalnızca `MustChangePassword=true` iken. |
| A6 | `forgot-password` sıfırlama token'ını ve bağlantıyı yanıtta döndürüyordu; kayıtlı olmayan e-postada 404 dönerek kullanıcı varlığını ifşa ediyordu. `reset-password-request` kodu yanıtta veriyordu. | `AuthController` | **[D]** Token yanıtta dönmez (yalnızca `Security:ExposeResetLinkInResponse=true` ile geliştirme ortamında); tek tip yanıt. |
| A7 | Şifreler sabit tuzlu tek tur SHA-256 ile tutuluyordu. | `DbSeeder.HashPassword` | **[D]** PBKDF2-SHA256, kullanıcı başına tuz, 100.000 tur (`Services/PasswordHasher.cs`). Eski özetler girişte otomatik yükseltilir. |
| A8 | Tohumlayıcı her açılışta örnek kullanıcıların şifresini tahmin edilebilir `Admin123!` değerine sıfırlıyordu; sahte "onay bekleyen sıfırlama talebi" ekliyordu. | `Data/DbSeeder.cs` | **[D]** Mevcut şifreler sıfırlanmaz; yeni kurulumda rastgele ilk şifre (veya `Seed:InitialPassword`) ve zorunlu değişiklik. |
| A9 | Gemini API anahtarı ve JWT anahtarı `appsettings.json` içinde açık metin; kodda sabit JWT yedek anahtarı vardı. | `appsettings.json` (iki kopya), `Program.cs`, `JwtService.cs` | **[K]** AI anahtarı dosyadan çıkarıldı (user-secrets), kod içi yedek anahtarlar kaldırıldı. JWT anahtarı geliştirme için dosyada duruyor → üretimde ortam değişkenine taşınmalı. |
| A10 | Yardımcı öğretim elemanı sınav analizi, not düzenleme, sınav silme uç noktalarına erişemiyordu (yalnızca `InstructorId` kontrolü). Yönerge aynı yetkileri öngörür. | `ExamsController` | **[D]** `CourseAccess.IsCourseStaff` (sorumlu + yardımcı). Sınav silme yalnızca sorumlu öğretim elemanında. |
| A11 | Yardımcı atama uç noktasında `currentUser == null` iken yetki veriliyordu; derste yardımcı olan bir "Instructor" başka yardımcı atayabiliyordu. | `CoursesController.AssignAssistantInstructor` | **[D]** `CourseAccess.CanManageAssistants`; pasif kullanıcı veya dekan yardımcı yapılamaz. |
| A12 | Bölüm başkanı başka bölümlerin kullanıcılarını listeleyebiliyor, aktif/pasif yapabiliyor, silebiliyordu. | `GET/PUT/DELETE users` (Admin + Users) | **[D]** Bölüm kapsamı zorunlu. |
| A13 | Kullanıcı silindiğinde dersleri ve sınavları da siliniyordu (geçmiş sonuçlar kayboluyordu). Sınavı olan ders, sorumlu hoca tarafından silinebiliyordu. Kullanılan bölüm silinebiliyordu. | `DeleteUser`, `DeleteCourse`, `DeleteDepartment` | **[D]** Geçmişi olan kullanıcı/ders/bölüm silinmez (pasife alınır); ders silme yalnızca dekan/ilgili bölüm başkanı. |
| A14 | Not değişikliği kayıtları, AI önerileri ve arşiv kopyaları herkese açıktı (ders filtresi yoktu). | `ExamWizardController` `score-changes`, `ai-improvements`, `archive-snapshots` | **[D]** Kullanıcının erişebildiği derslerle sınırlı. |
| A15 | Bir derse yalnızca **bir** yardımcı atanabiliyor (`Course.AssistantInstructorId`); yönerge "bir veya birden fazla öğretim elemanı" diyor. | `Entities/Course.cs` | **[Y]** `CourseStaff` ilişki tablosu (çoklu sorumlu/yardımcı, dönem bazlı). |
| A16 | Yedekleme, veri kurtarma, işlem geri alma; KVKK aydınlatma/saklama süreleri tanımlı değil. Çok fakülteli kullanım için `Faculty` alanı yalnızca bölümde var. | Genel | **[Y]** |

### B. Veri bütünlüğü ve uydurma veri (Yönerge 3.2, 3.3, 3.4 · Kabul 4, 7, 9)

| # | Bulgu | Konum | Durum |
|---|---|---|---|
| B1 | Optik veya sınıf listesi eksik/okunamaz olduğunda **sahte öğrenci verisi** (seed) gerçek veriye karıştırılıyordu. | `ExamWizardController.UploadFiles`, `StudentMatchingService.MatchStudents` | **[D]** Kaldırıldı; okunamazsa hata bildirilir. |
| B2 | Sihirbazda yükleme, puanlama veya kaydetme hata verince **uydurma öğrenci/puan** üretilip devam ediliyor, kaydetme hatasında sahte analiz sayfasına (`/analysis/101`) gidiliyordu. | `ExamWizard.tsx` | **[D]** Hata kullanıcıya gösterilir; sahte veri yok. |
| B3 | Ders detayı, sınav analizi ve dönem analizi sayfaları API hatasında (403 dahil) **örnek ders/öğrenci/istatistik** gösteriyordu; sunucu da dönem analizinde veri yoksa sahte öğrenci listesi döndürüyordu. | `CourseDetail.tsx`, `ExamAnalysis.tsx`, `TermAnalysis.tsx`, `CoursesController.CalculateTermGrades` | **[D]** Kaldırıldı; yetkisiz kullanıcı yalnızca hata mesajı görür. |
| B4 | Benzerlik skoru ≥%70 olan optik–liste eşleşmeleri **kullanıcı onayı olmadan** birleştiriliyordu (yönerge 3.3'e aykırı). | `StudentMatchingService.MatchStudents` | **[D]** "Şüpheli" olarak işaretlenir; Adım 3'te liste, "Ayır" düğmesi ve onay kutusu. Onaysız kesinleştirme sunucuda reddedilir. |
| B5 | Kesinleştirme (`finalize`) istemciden gelen puanları denetimsiz kaydediyordu; işlem transaction içinde değildi; oturum yoksa sınav ilk kullanıcı adına yazılıyordu. | `ExamWizardController.FinalizeExam` | **[D]** Aralık, tekrar eden numara ve "ham not = soru puanları toplamı" doğrulaması; transaction; oluşturan = oturumdaki kullanıcı. |
| B6 | Soru–çıktı eşleştirmesinde çıktı Id'si **ders filtresi olmadan** aranıyordu (başka dersin çıktısına bağlanabiliyordu); bulunamayınca "Öğrenme Çıktısı N" adlı **uydurma ÖÇ** oluşturuluyordu. | `FinalizeExam` | **[D]** Yalnızca dersin aktif Bologna çıktıları (Id/kod); bulunamazsa reddedilir. Bir sorunun toplam ağırlığı %100'ü aşamaz. |
| B7 | Not değişikliği kaydı (`score-change`) yetki/ders kontrolü yapmıyor, ham puanı da eziyordu; toplu bonus ve tekil not düzenleme gerekçe istemiyor ve iz bırakmıyordu. Sihirbaz, kayıt başarısız olsa bile yerelde "kaydedildi" gösteriyordu. | `ExamWizardController.RecordScoreChange`, `ExamsController` bonus/score, `ExamWizard.tsx` | **[D]** Erişim + dönem kilidi + zorunlu gerekçe; ham puan korunur, soru bazlı değişiklikte yeniden hesaplanır; kayıt yazılamazsa değişiklik uygulanmaz. |
| B8 | Dekanlık yönetmeliği değişince **tüm geçmiş sonuçların harf notu yeniden hesaplanıyordu**; ekran ve Excel de harfi güncel yönetmelikten yeniden üretiyordu. Yönetmelik statik bellekte tutuluyor, her istekte DB'den yeniden yazılıyordu. | `AdminController.UpdateGradingRegulation/Reset`, `AnalysisController`, `ExamsController`, `ExcelService`, `ExamAnalysis.tsx`, `TermAnalysis.tsx` | **[D]** Her sınav kesinleştiği andaki kuralları `Exam.RegulationSnapshotJson` içinde dondurur; harf notları ve dönem notu bu kopyadan hesaplanır; yönetmelik değişikliği sürümlü olarak denetim kaydına yazılır. Mevcut sınavlar ilk açılışta bir kez dondurulur. |
| B9 | Bilinmeyen kitapçık türü sessizce A anahtarıyla puanlanıyordu; çift işaretlemeler bildirilmiyordu. | `ExamEvaluationService.EvaluateExam` | **[K]** Öğrenci bazında uyarı (`Warnings`) üretiliyor; arayüzde gösterimi **[Y]**. |
| B10 | Birden fazla doğru şık desteği fiilen çalışmıyor (anahtar tek karakter olarak okunuyor, `,`/`/` ayrımı hiç tetiklenmiyor). Farklı kitapçıklarda soru sırası eşlemesi yalnızca istemcide. | `ExamEvaluationService`, `ExamWizard.tsx` | **[Y]** Anahtar biçimini JSON'a taşıyıp sunucuda puanlama. |
| B11 | Yapay zekânın ayrıştırdığı cevap anahtarının "onaylandı" durumu ayrı tutulmuyor; okunamayan kısımlar için ayrı uyarı alanı yok. | `AnswerKey`, `GeminiService` | **[K]** Kesinleştirmede anahtar kaynağı ve AI model sürümü denetim kaydına yazılıyor; ayrı onay akışı **[Y]**. |

### C. Dönem, Bologna ve sürümleme (Yönerge 2, 6 · Aşama 1–2 · Kabul 3, 7)

| # | Bulgu | Konum | Durum |
|---|---|---|---|
| C1 | Akademik dönemler **bellekte statik listede** tutuluyordu; sunucu yeniden başlayınca kayboluyordu. Dönem kapatma/arşivleme notları kilitlemiyordu. | `AdminController._academicTerms` | **[D]** `AcademicTerms` tablosu; `Closed`/`Archived` dönemde sınav kaydı, not değişikliği ve sınav silme engellenir (`TermGuard`); arşiv geri açılamaz. |
| C2 | Bologna güncellemesi ÖÇ açıklamalarını **yerinde eziyordu** (eski sınavlar yeni tanımı gösteriyordu). | `AdminController` import/outcomes, `BolognaController`, `BolognaSyncService` | **[D]** `OutcomeVersioning`: sınavda kullanılmış çıktı değişirse eski sürüm pasifleşir, yeni sürüm eklenir; eski sınavlar eski tanımı gösterir. |
| C3 | Bologna'dan ÖÇ okunamayınca **şablon ÖÇ uyduruluyordu** ("Doğrulanmış" etiketiyle); bilinmeyen bölüm için Bilgisayar Müh. dersleri döndürülüyordu. | `BolognaSyncService.GenerateVerifiedCourseOutcomes` ve yedek katalog | **[D]** ÖÇ uydurulmaz; çevrimdışı yedek liste "doğrulanmamış" olarak etiketlenir; bilinmeyen bölümde boş liste. |
| C4 | Ders kaydında kredi/AKTS, yarıyıl numarası, ders türü tutulmuyor (kazınıyor ama kaydedilmiyor). | `Entities/Course.cs` | **[Y]** |
| C5 | Optik şablon tekti ve yerinde değiştiriliyordu (eski sınavların okuma koordinatı değişiyordu). | `OpticalSettingsController` | **[D]** Sınavlarda kullanılmış şablon değişince yeni sürüm eklenir; yeni şablon tanımlanabilir. Varsayılan sabit genişlikli şablon korunur. |
| C6 | Bütünleme kuralı sabitti (`Max(final, bütünleme)`); ayarlanamıyordu. Proje/ödev ağırlıklı veya tek finalli dersler için değerlendirme planı yok. | `ExamEvaluationService`, `GradingRegulationEntity` | **[K]** `ResitPolicy` ("Max"/"Replace") eklendi, dondurulan kurallara girer; ders bazlı değerlendirme planı **[Y]**. |
| C7 | Sınav bileşenlerinde proje, ödev, uygulama yoktu. | `Entities/Enums.cs` | **[K]** Enum'a eklendi; arayüzde sınav açma butonları **[Y]**. |
| C8 | Dekanlık da Bologna'dan ders çekip "Tüm Bölümler" aktarımı yapabiliyordu; yönergede Bologna aktarımı ve ders–öğretim elemanı eşleştirmesi yalnızca **Bölüm Başkanlığı** görevidir. Onaysız toplu aktarım (`bologna/sync`) ve karşılaştırmasız JSON aktarımı vardı. | `AdminController`, `BolognaController`, `AdminPanel.tsx` | **[D]** Bologna uçları yalnızca Bölüm Başkanı; `bologna/sync` kaldırıldı, JSON aktarımı kapatıldı; dekan panelinde Bologna sekmesi yok. Düğme adı yönergedeki gibi "Bologna'dan Dersleri Getir". |
| C9 | Bologna dersleri sabit "2026-2027" yılına yazılıyor, aynı kodlu ders hangi dönemde olursa olsun güncelleniyordu (arşivlenmiş dönemdeki ders de değişebiliyordu). | `BolognaSyncService` | **[D]** Hedef yıl Dekanlığın açtığı aktif dönemin yılı; ders yalnızca aynı yıldaki kaydıyla eşleşir; kapalı/arşiv dönemine düşen ders eklenmez/değiştirilmez ("DÖNEM KİLİTLİ"). Not: düzeltmeden önce yapılan bir aktarımla 2026-2027 Güz (arşiv) dönemine sınavsız 81 katalog dersi düşmüştür. |
| C10 | Kapalı/arşiv dönemde yeni sınav sihirbazı açılıyor, engel ancak son adımda (kesinleştirme) geliyordu; optik ayar ve yardımcı ataması kilitli dönemde değişebiliyordu. | `CourseDetail.tsx`, `ExamWizard.tsx`, `ExamsController`, `CoursesController` | **[D]** Ders yanıtında `termStatus`/`termLockReason`; sınav kartları ve sihirbaz girişte kapanır; optik ayar ve yardımcı ataması sunucuda da engellenir. |
| C11 | Tamamlanma raporu, denetim izi ve arşiv listesi arayüzde **hiç veri göstermiyordu** (arayüz `courseEvaluations/recentAuditLogs/recentSnapshots` okuyordu, sunucu farklı adla gönderiyordu). Arşivlenen dönem verisine erişim yolu yoktu. | `AdminPanel.tsx`, `GetGovernanceOverview` | **[D]** Dönem seçilebilir rapor (aktif/kapalı/arşiv), ders bazlı sınav ayrıntısı, dönemin dondurulmuş kopyaları, işlem ve not değişikliği denetim izi. Öğretim elemanının ana sayfasında "Arşivlenmiş dönemler" bölümü. |
| C12 | Bütünleme, final ile bütünlemeden yüksek olanı alıyordu (Max); Excel çıktısı ekrandan farklı hesaplıyordu. | `ExamEvaluationService`, `CoursesController`, `ExcelService`, `TermAnalysis.tsx` | **[D]** Varsayılan kural "bütünleme finalin yerine geçer": dönem notu = vize %40 + bütünleme %60, final notu silinmeden saklanır. Kural Dekanlıkça ayarlanabilir; kesinleşmiş/arşivlenmiş sınavlar kendi dondurulmuş kuralıyla kalır. Excel ekranla aynı değeri kullanır. |
| C13 | Dekanlık her rolde hesap açıp silebiliyor, öğretim elemanı şifre taleplerini onaylayabiliyordu; bölüm başkanı yardımcıların şifre taleplerini göremiyor, hesap silemiyordu. | `AdminController`, `AdminPanel.tsx` | **[D]** Dekanlık yalnızca bölüm başkanı hesaplarını açar/pasifleştirir/siler ve onların şifre taleplerini yönetir; öğretim elemanı ve yardımcı hesapları ile şifre talepleri kendi bölümünün başkanına aittir. |
| C14 | Dekanlığın izlemesi gereken "hata kayıtları" tutulmuyordu. | `ErrorLoggingMiddleware`, `Program.cs` | **[D]** Yakalanmamış sunucu hataları `SystemError` olarak işlem kayıtlarına yazılır; Dönem & Raporlar → İşlem kayıtları'nda Dekanlık görür. |
| C15 | "Dönem, Denetim İzi & Raporlar" ekranı tek sayfada dört ayrı kart ve iki dönem listesiyle karışıktı. | `AdminPanel.tsx`, `GuidedTour.tsx` | **[D]** "Dönem & Raporlar": tek dönem seçici + sekmeler (Değerlendirme durumu / Arşiv kopyaları / İşlem kayıtları / Dönemler). |

### D. Denetim kaydı (Yönerge 6)

| # | Bulgu | Durum |
|---|---|---|
| D1 | Genel denetim tablosu yoktu; dekan devri, dönem açma gibi işlemler `ScoreChanges` (not değişikliği) tablosuna sahte alanlarla yazılıyordu. Kullanıcı oluşturma/silme/pasifleştirme, ders ataması, yönetmelik değişikliği hiç kaydedilmiyordu. | **[D]** `AuditLogs` tablosu (kullanıcı, rol, eylem, eski/yeni değer, gerekçe, IP). Dekan devri, bölüm başkanı ataması, yardımcı atama/kaldırma, ders ataması, kullanıcı ve bölüm işlemleri, yönetmelik, dönem, optik şablon, sınav kesinleştirme/silme kaydedilir. `governance-overview` yanıtında `systemAuditLogs` olarak döner (yönetim panelinde gösterimi **[Y]**). |

### E. Yapay zekâ ve analiz (Yönerge 4–5 · Kabul 6, 8, 9)

| # | Bulgu | Konum | Durum |
|---|---|---|---|
| E1 | Çıktı analizi: dersin ÖÇ'si yoksa 5 adet **uydurma ÖÇ** üretiliyor, eşleştirme yoksa sorular ilk 4 ÖÇ'ye sırayla **dağıtılıyordu**; başarı ağırlıksız ortalamaydı (çift sayım). | `AnalysisController.BuildOutcomeAnalysisForExam` | **[D]** Yalnızca gerçek eşleştirmeler; yoksa "Ölçülmedi / Yetersiz veri"; 1°/2° ağırlıkla (MaxPoint × %) hesap, iptal sorular hariç, açık uçlu kısmi puanlar dahil; hesap formülü gösterilir. |
| E2 | AI eşleştirme önerisi kaydedilirken birincil/ikincil ilişki ve gerekçe kalıcı tutulmuyor; kullanılan model/sürüm yalnızca iyileştirme önerilerinde var. | `OutcomeQuestionMapping`, `ExamWizardController` | **[K]** Model sürümü kesinleştirme kaydında; mapping tablosuna `RelationType/Rationale/AiModel` **[Y]**. |
| E3 | AI iyileştirme önerisi düzenleme/kabul yetki kontrolü yoktu. | `UpdateAiImprovement` | **[D]** Yalnızca dersin öğretim elemanları. |
| E4 | AI önerilerinin gerçek istatistiklerle tutarlılığı sunucuda denetlenmiyor (oran istemciden geliyor). | `GenerateAiImprovements` | **[Y]** İstatistiklerin sunucuda sınavdan hesaplanıp AI'ya gönderilmesi. |
| E5 | PDF rapor yok (Excel ve HTML-tabanlı `.doc` var); bölüm/fakülte raporları, MÜDEK sürekli iyileştirme etkisi, soru bankası, önceki dönemlerle karşılaştırma eksik. Toplu raporlarda kimlik maskeleme isteğe bağlı (varsayılan kapalı). | `AnalysisController`, `ExcelService` | **[Y]** |

---

## 2. Korunan mevcut kurallar (değiştirilmedi / güçlendirildi)

- **Tek dekan:** "Yeni Kullanıcı Ekle" ile dekan oluşturulamaz; devirde eski dekan Instructor'a düşer, koruması kalkar. Eski dekanın token'ı artık yönetim yetkisi vermez (A4). Geçmiş sınavlar ve snapshot'lara dokunulmaz.
- **Bölüm başkanı ataması yalnızca dekanda;** Bölüm Başkanı ekranına görev devri eklenmedi.
- **Ana sayfa yalnızca atanmış/yardımcı olunan dersleri** gösterir (`GET /api/courses` değişmedi); ders açma butonu eklenmedi.
- **Optik şablon** (`000000000` anahtar satırı, `0-9` no, `20-21` kitapçık, `21-42` ad soyad, `42+` cevaplar), **sınıf listesi** başlıkları (`OGRENCINO`/`ADSOYAD`/`SINAVNOTU`), **sınava girmeyenlerin** `-1/G` işlenmesi, çoktan seçmelide **"Soru Puanı" butonunun gizlenmesi**, **1° (%100/%70) – 2° (%30)** dağılımı ve **bildirim merkezi** aynen korunur. Ayrıştırıcıya dokunulmadı.

---

## 3. Doğrulama

| Adım | Sonuç |
|---|---|
| `tsc -p tsconfig.app.json --noEmit` (npm run build'in ilk aşaması) | Geçti (0 hata) |
| `vite build` | Bu ortamda çalıştırılamadı: `node_modules` Windows yerel derleyicisiyle (rolldown win32) kurulu. Windows'ta `npm run build` ile doğrulanmalı. |
| `dotnet build` | Bu ortamda .NET SDK yok. Windows'ta `dotnet build` ile doğrulanmalı. Değişikliklerin parantez/blok dengesi orijinalle karşılaştırılarak kontrol edildi. |

Windows'ta çalıştırılacak komutlar:

```powershell
cd SDS_Project\SDS.API
dotnet user-secrets set "AiSettings:GeminiApiKey" "<YENİ-ANAHTAR>"   # eski anahtar dosyada açık kaldığı için yenilenmeli
dotnet build
dotnet run                                  # ilk açılışta şema güncellemeleri ve eski sınavların kural dondurması uygulanır

cd ..\sds-client
npm run build
```

Kabul testleri için hızlı kontrol listesi:
1. Token olmadan `GET /api/admin/users` → 401. Bir öğretim elemanıyla başka hocanın `GET /api/exams/{id}` → 403.
2. Yardımcı ata → yardımcı ile analiz/not düzenleme çalışır; yardımcı başka yardımcı atamaya çalışınca 403. Yetkiyi kaldır → 403.
3. Sınavda kullanılmış bir ÖÇ'nün açıklamasını Bologna ekranından değiştir → eski sınav analizi eski tanımı ("sürüm 1") gösterir.
4. Yönetmelikte harf aralığını değiştir → eski sınavın harf notları ve Excel raporu değişmez.
5. Dönemi "Closed" yap → o dönemin sınavında not değişikliği reddedilir.

---

## 4. Yol haritası (öncelik sırasıyla)

1. **Çoklu öğretim elemanı/yardımcı** (`CourseStaff` tablosu, dönem bazlı) – A15.
2. **Sunucu tarafı puanlama**: cevap anahtarını JSON'a taşı (çoklu doğru şık, kitapçık soru eşlemesi), `finalize` puanları sunucuda yeniden hesaplasın – B10.
3. **AI cevap anahtarı onay akışı** (okunamayan kısımlar listesi, onay bayrağı) ve eşleştirme tablosunda birincil/ikincil + gerekçe + model sürümü – B11, E2.
4. **Değerlendirme planı** (ders bazlı bileşen ağırlıkları; proje/ödev/uygulama; tek final) ve arayüzde yeni bileşenler – C6, C7.
5. **Raporlar**: PDF, bölüm/fakülte raporu, MÜDEK iyileştirme takibi, dönemler arası karşılaştırma, soru bankası; toplu raporlarda varsayılan kimlik maskeleme – E5.
6. **Yönetim paneli**: `systemAuditLogs` görünümü, yönetmelikte yürürlük tarihi/`ResitPolicy` alanları, öğrenci uyarılarının (`Warnings`) sihirbazda gösterimi – D1, B9.
7. **Ders verisi**: kredi/AKTS, yarıyıl no, ders türü alanları – C4.
8. **Altyapı**: EF Core migration'larına geçiş (şu an `EnsureCreated` + elle SQL yamaları), yedekleme/geri alma, KVKK saklama politikası, çok fakülteli model – A16.
