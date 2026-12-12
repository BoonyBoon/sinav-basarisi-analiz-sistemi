# Son Kontroller – Yapılan Düzeltmeler

"BMU Proje Son Kontroller ve Teslim Gereksinimleri" belgesindeki her madde için sistem yeniden incelendi.
Her satırda: **Tespit edilen eksiklik – Yapılan düzeltme – Son durum**.

## 1. Kullanıcı rolleri ve yetkilendirme

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Bölüm Başkanı, dönem yönetimi ekranında öğretim elemanı henüz göndermeden derslerin not ortalamalarını ve sınav sonuçlarını görebiliyordu (yalnızca arayüzde gizleniyordu). | Yönetim özetinde (`/api/admin/governance-overview`) ortalama ve sınav listesi `CourseAccess.CanViewTermReport / CanViewExamReport` ile **API'de** süzülüyor. | Tamamlandı |
| Sınav analiz raporu ve Excel/Word dışa aktarımı, dersin öğretim elemanı dışındaki yöneticilere taslak hâlindeyken de açıktı. | Analiz ve tüm dışa aktarımlar `CanViewExamReport` kuralına bağlandı: Bölüm Başkanı ve Dekanlık yalnızca gönderilmiş/onaylanmış raporu görür. | Tamamlandı |
| — | Yardımcı öğretim elemanı yalnızca atandığı derste veri girebilir; yönetim işlemleri sunucuda rol kontrolünden geçer (önceden mevcuttu, yeniden doğrulandı). | Tamamlandı |

## 2. Kullanıcı hesapları ve şifre güvenliği

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| İlk girişte şifre değiştirme zorunluluğu yalnızca istemcide uygulanıyordu; API doğrudan çağrılarak atlanabiliyordu. | `ActiveUserAuthorizationFilter`: şifresini değiştirmesi gereken kullanıcının tüm istekleri, şifre değiştirme uçları dışında `403 PASSWORD_CHANGE_REQUIRED` ile reddediliyor; istemci bu yanıtta zorunlu şifre ekranını açıyor. | Tamamlandı |
| Şifre sıfırlama onayında kullanıcının seçtiği şifre etkinleştiğinde "ilk girişte değiştir" işareti kaldırılıyordu. | Sıfırlamadan sonra `MustChangePassword = true`; kullanıcı ilk girişte yeniden şifre belirliyor. | Tamamlandı |
| Şifre politikası yalnızca uzunluk + harf/rakam denetliyordu; `Sifre123`, `Selcuk2026`, `Ab123456` gibi tahmin edilebilir şifreler kabul ediliyordu. | `PasswordHasher.ValidatePolicy`: yaygın şifre kökleri (Türkçe/İngilizce, kurum/şehir/takım adları), ardışık/tekrarlı karakterler, "birkaç harf + ardışık rakam" kalıpları, kullanıcının adı/kullanıcı adı/e-postasını içeren şifreler ve geçici şifrenin aynen kullanılması reddediliyor. | Tamamlandı |
| Kaynak kodda sabit ilk şifre / deneme kullanıcıları vardı. | İlk şifre rastgele üretilip yalnızca sunucu günlüğüne yazılıyor; deneme kullanıcıları `Seed:CreateDemoUsers=false` ile oluşturulmuyor. | Tamamlandı |
| Giriş denemeleri kayıt altında değildi. | Başarılı/başarısız giriş ve şifre değişiklikleri işlem kayıtlarına yazılıyor. | Tamamlandı |
| Giriş uç noktasında deneme sınırı yoktu; şifre kaba kuvvetle denenebilirdi. | Aynı hesaba 5 hatalı denemede 15 dakikalık geçici kilit; giriş ve şifre uç noktalarında IP başına hız sınırı (`429`). | Tamamlandı (test edildi) |

## 3. Soru kitapçığı ve cevap anahtarı

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Soru kitapçığı (PDF/Word) sisteme yüklenemiyordu. | Sınav sihirbazında her kitapçık (A/B/C…) için dosya seçilebiliyor; sınav kaydedilince dosyalar `ExamDocuments` tablosunda saklanıyor; analiz sayfasındaki "Soru Kitapçıkları" bölümünden listelenip indirilebiliyor, yüklenip silinebiliyor (PDF, DOC/DOCX, ODT, TXT, RTF, görsel; 20 MB). | Tamamlandı |
| Cevap anahtarı soru kitapçığından yapay zeka ile çıkarılamıyordu. | `POST /api/exam-wizard/ai/extract-answer-key`: kitapçıktaki işaretli/belirtilen doğru cevaplar çıkarılıyor; okunamayan sorular tahmin edilmeden boş bırakılıp vurgulanıyor. | Tamamlandı |
| Üç yöntem (AI / elle / optik anahtar satırı) vardı ancak öğretim elemanı onayı yoktu. | Sihirbazda "Cevap anahtarını kontrol ettim, onaylıyorum" onayı olmadan değerlendirmeye geçilemiyor; anahtarda her değişiklik onayı kaldırıyor. Sunucu `AnswerKeyApproved` olmadan sınavı kaydetmiyor; anahtar kaynağı, onaylayan ve onay zamanı sınavda saklanıyor ve raporda gösteriliyor. | Tamamlandı |

## 4. Yapay zeka entegrasyonu

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| JWT imzalama anahtarı `appsettings.json` içindeydi. | Anahtar depodan çıkarıldı; yerelde user-secrets, canlıda ortam değişkeni. Tanımlı değilse üretim ortamında uygulama başlamıyor. Gemini anahtarı da yalnızca user-secrets/ortam değişkeninde. `.gitignore` eklendi. | Tamamlandı |
| Yapay zeka uç noktalarının kullanım sınırı yoktu; kotalı dış servis kötüye kullanılabilirdi. | Tüm yapay zeka uç noktalarına kullanıcı başına saatlik sınır eklendi; anahtar yalnızca sunucuda. | Tamamlandı |
| Yapay zeka erişilemediğinde bazı ekranlar hata veriyordu. | Tüm AI uçları anahtar yoksa/servis yanıt vermezse `503` ve "elle yapabilirsiniz" mesajı döndürüyor; cevap anahtarı, kitapçık eşleştirme, öğrenme çıktısı eşleştirme ve genel değerlendirme elle yapılabiliyor. | Tamamlandı |
| Sınav sihirbazının 5. adımında (soru–öğrenme çıktısı eşleştirme) dersin Bologna çıktıları yüklenmiyor, "Onayla" düğmesi yalnızca yapay zeka analizinden sonra çıkıyordu; yapay zeka olmadan sınav kaydedilemiyordu. Soru sayısı da 25 olarak sabitti. | Dersin aktif öğrenme çıktıları sihirbaz açılırken yükleniyor; eşleştirme tablosundan elle seçim yapılıp sınav kaydedilebiliyor; yapay zeka hata verirse ders çıktıları korunuyor; tablo sınavın soru sayısına göre oluşuyor. | Tamamlandı (uçtan uca test edildi) |

## 5. Bologna

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| — (önceki teslimde tamamlanmıştı) | Değişiklik yapılmadı; yeniden kontrol edildi. | Tamamlandı |

## 6. Yüksek / orta / düşük başarı örnek kağıtları

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Örnek kağıt seçimi yoktu. | Analiz sayfasına "Örnek Öğrenci Kağıtları" bölümü eklendi: öğrenciler üç başarı grubuna ayrılıyor; öğretim elemanı her gruptan kaç kağıt seçileceğini belirliyor (rapora kaydediliyor). Her kağıtta öğrencinin her soruya verdiği cevap, doğru cevap, doğru/yanlış/boş durumu ve aldığı puan görülüyor. | Tamamlandı |
| Örnek kağıtlar indirilemiyordu. | Excel olarak indirilebiliyor (özet + soru bazlı ayrıntı sayfası); Word analiz raporuna da ekleniyor. | Tamamlandı |
| Örnek kağıtlarda soru başına tam puan 0 görünüyordu. | Soru başına tam puan (sınav puanı / soru sayısı) gönderiliyor. | Tamamlandı |

## 7. Not bileşenleri, ağırlıklar ve bonus

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Bileşen ağırlıkları dönem raporunda gruplanmış olarak görünmüyordu. | Dönem analizinde "Not Bileşenleri ve Ağırlıkları" tablosu: Ara Sınav Grubu ve Final/Bütünleme Grubu; grup içi ağırlıklar (ör. sınav %70, proje %20, quiz %10), grubun dönem notuna katkısı (ör. %40) ve her bileşenin dönem notuna etkin katkısı (%28/%8/%4). Grup içi toplam %100 değilse uyarı veriliyor; sunucu da kaydı reddediyor. | Tamamlandı |
| Bonus için üst sınır yoktu; toplu bonus proje/bileşen notunu yok sayıp ham sınav puanına ekleniyordu. | Bonus öğrenci başına en fazla ±10 puan (sunucu ve arayüzde denetleniyor); temel notun (sınav + bileşenler) üzerine ayrı bir ek puan olarak ekleniyor, sınav notu 100'ü aşamıyor; her bonus gerekçesiyle not değişikliği kaydına yazılıyor. | Tamamlandı |

## 8. İşlem kayıtları (log)

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Kayıtlar tutuluyordu ancak görüntüleme, filtreleme ve indirme ekranı yoktu. | "İşlem Kayıtları" sayfası: tarih aralığı, kullanıcı, işlem türü, ders ve metin araması ile filtreleme, sayfalama, önceki → yeni değer ayrıntısı, CSV indirme (indirme işlemi de kayda geçiyor). Not değişiklikleri de aynı listede. | Tamamlandı |
| Görünürlük hiyerarşisi yoktu. | API'de: Dekanlık tüm kayıtları, Bölüm Başkanı kendi bölümünün kullanıcı ve derslerine ait kayıtları, öğretim elemanı kendi işlemleriyle derslerine atadığı yardımcının işlemlerini, yardımcı yalnızca kendi işlemlerini görüyor. | Tamamlandı |
| Bazı kritik işlemler (rapor gönderme/onay, kitapçık yükleme, genel değerlendirme, giriş) kayda geçmiyordu. | Bu işlemlerin tamamı işlemi yapan kullanıcının kendi kimliğiyle kaydediliyor. | Tamamlandı |

## 9. Birden fazla kitapçık (A/B/C)

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Yalnızca soru sırası eşleştiriliyordu; şık sırası farklı kitapçıklar desteklenmiyordu. | Her soru için şık eşlemesi (ör. `CADBE`) eklendi; kitapçığın doğru şıkkı ana kitapçıktan otomatik türetiliyor. | Tamamlandı |
| Eşleştirme için yapay zeka önerisi yoktu. | `POST /api/exam-wizard/ai/suggest-booklet-mapping`: A ve diğer kitapçık dosyalarından soru ve şık eşleştirmesi öneriliyor; emin olunmayan sorular vurgulanıyor. | Tamamlandı |
| Eşleştirme için son onay ve tutarlılık denetimi yoktu. | Aynı A sorusunun iki kez eşlenmesi, geçersiz şık eşlemesi veya optikteki kitapçık anahtarıyla uyuşmazlık varsa onay verilemiyor; onaysız sınav kaydedilmiyor. | Tamamlandı |
| Analizlerde B kitapçığının 3. sorusu ile A kitapçığının 3. sorusu aynı soru sayılıyordu. | Öğrenci cevapları puanlamadan sonra ana kitapçığa (soru no + şık harfi) çevrilerek saklanıyor; soru, çeldirici ve öğrenme çıktısı analizleri aynı soruyu tek soru olarak değerlendiriyor. | Tamamlandı |
| Optikte her kitapçığın kendi anahtarı olduğunda ve kitapçık dosyası bulunmadığında eşleştirme tamamlanamıyordu; şık eşlemesi alanına tek harf yazılması geçersiz sayılıyordu. | Tek harf "bu kitapçıkta doğru şık" anlamında kabul ediliyor; "Optikten otomatik doldur" düğmesi eklendi (sorular aynı sırada, yalnızca şıklar karışıksa; optikte yalnızca doğru şık bulunduğundan diğer şıkların yeri için beş harflik şık sırası elle veya yapay zekâ ile girilir); soru sırası bilinmiyorsa öğretim elemanı bunu açıkça işaretleyebiliyor (kitapçık kendi anahtarıyla puanlanır, raporda ve işlem kaydında "eşleştirme bilinmiyor" uyarısı yer alır). | Tamamlandı (örnek optik dosyasıyla test edildi: 25 sorunun başarı oranları elle hesaplananla aynı) |

## 10. Sınavın genel değerlendirmesi

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Sınavın bütünü için genel değerlendirme yoktu. | Analiz sayfasında "Sınavın Genel Değerlendirmesi": yapay zeka taslak üretiyor (sınav istatistikleri, soru ve öğrenme çıktısı sonuçlarından); öğretim elemanı düzenleyebiliyor veya tamamen kendisi yazabiliyor. Kaynak (AI / AI + düzenlendi / elle), son düzenleyen ve zaman saklanıyor; Word raporunda yer alıyor. Değerlendirme yazılmadan rapor gönderilemiyor. | Tamamlandı |

## 11. Rapor gönderme ve görünürlük

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Rapor durumu (taslak / gönderildi / revizyon) yoktu; dönem raporu "Dekanlığa gönder" olarak çalışıyordu. | Sınav raporlarına durum akışı eklendi: **Taslak → Bölüm Başkanlığına Gönderildi → Onaylandı / Revizyon İstendi**. Bölüm Başkanı gönderilmiş raporu onaylıyor veya gerekçe yazarak revizyon istiyor; öğretim elemanı revizyon sonrası yeniden gönderiyor. Gönderilmiş/onaylanmış raporda notlar değiştirilemiyor (önce geri çekilmeli). Dönem raporu da "Bölüm Başkanlığına Gönder" oldu. | Tamamlandı |
| Bölüm Başkanının gelen raporları göreceği bir ekran yoktu. | Üst menüde "Raporlar" sayfası: Bölüm Başkanı incelemesini bekleyen raporları, Dekanlık gönderilmiş raporları, öğretim elemanı kendi raporlarının durumunu görüyor. Gönderim/onay/revizyon bildirimleri gönderiliyor. | Tamamlandı |

## 12. Sistem yöneticisi rolü (isteğe bağlı)

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Ayrı bir sistem yöneticisi rolü yok. | İsteğe bağlı olduğu için eklenmedi; kullanıcı ve yetki yönetimi Dekanlık ve Bölüm Başkanlığı rolleriyle yapılıyor. | Kapsam dışı (isteğe bağlı) |

## Ek düzeltmeler (son kontrol testleri)

| Tespit edilen eksiklik | Yapılan düzeltme | Son durum |
| --- | --- | --- |
| Not bileşenleri eklenince sınav sihirbazı not tablosu ve analiz sayfası öğrenci tablosu ekrana sığmıyor, işlem düğmeleri kesiliyordu. | Sütun başlıkları kısaltıldı (bileşen adı ve yüzdesi iki satır), hücre boşlukları azaltıldı; tablo dar ekranda yatay kayıyor, işlem/karne sütunu sağda sabit kalıyor. | Tamamlandı (1280 px'te tam sığıyor) |
| Hızlı tur yeni sayfa ve bölümleri kapsamıyordu. | Raporlar ve İşlem Kayıtları sayfalarına tur eklendi; sihirbaz (kitapçık/anahtar yolları, eşleştirme onayı, bileşenler, bonus sınırı), analiz (rapor durumu, genel değerlendirme, örnek kağıtlar, soru kitapçıkları) ve dönem analizi (gönderim, ağırlıklar) turları güncellendi. | Tamamlandı |
| Bazı hata yanıtlarında veritabanı hata ayrıntısı istemciye gönderiliyordu. | Ayrıntı yalnızca sunucu günlüğüne yazılıyor; istemciye genel mesaj dönüyor. | Tamamlandı |
| Boş gövdeli istekle notlandırma yönetmeliği varsayılana dönebiliyordu; harf aralıkları doğrulanmıyordu. | Aralık gönderilmeyen istek reddediliyor; aralıklar 0–100, çakışmasız ve tekrarsız olmalı. | Tamamlandı (test edildi) |
| API yanıtlarında güvenlik başlıkları yoktu. | `nosniff`, `X-Frame-Options`, `Referrer-Policy`, CSP, canlıda HSTS; sunucu başlığı gizlendi. | Tamamlandı |
| Canlı sunucuda Bologna'dan ders çekilemiyordu (üniversite sunucusu barındırma IP adresini reddediyor). | Sunucu önce canlı Bologna'yı dener; erişilemezse Türkiye'den kaydedilmiş sayfa kopyasını kullanır (5 bölüm, 450 sayfa). Karşılaştırma ve onay akışı değişmedi; kaynak önizlemede belirtilir. Kopya `tools/bologna_kopya_kaydet.py` ile yenilenir. | Tamamlandı |

## Teslim kapsamı

| Madde | Durum |
| --- | --- |
| GitHub deposu ve README (kurulum, teknolojiler, yapılandırma, entegrasyonlar) | https://github.com/BoonyBoon/sinav-basarisi-analiz-sistemi (herkese açık; gizli anahtar, şifre veya öğrenci verisi içermez). |
| Canlı ortam | Arayüz: https://sds-sinav-analiz.vercel.app · API: https://sds-sinav-analiz.runasp.net (HTTPS zorunlu, CORS yalnızca arayüz adresine açık, gizli değerler sunucu ortam değişkenlerinde). |
| Temiz sistem | Kurulumda deneme kullanıcısı ve örnek veri oluşturulmuyor; yalnızca Dekanlık ve Bölüm Başkanı hesapları geçici şifreyle açılıyor. Canlı ortamın uçtan uca testinde kullanılan deneme sınavı, sentetik öğrenci kayıtları ve test amaçlı ders ataması teslimden önce kaldırıldı. Kılavuzdaki ekran görüntüleri canlı sistemden değil, ayrı bir yerel deneme veritabanından alındı. |
| Rol bazlı kullanım kılavuzları | `SDS_Kullanim_Kilavuzu.docx` ve `.pdf` (45 sayfa, 52 ekran görüntülü; Dekanlık, Bölüm Başkanı, Öğretim Elemanı ve Yardımcı Öğretim Elemanı için adım adım), kısa özet `KULLANIM_KILAVUZU.md` |
| Tanıtım videosu, teslim e-postası | Öğrenci tarafından hazırlanacak. |
