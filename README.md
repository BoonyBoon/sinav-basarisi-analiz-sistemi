# Sınav Başarısı Analiz ve Değerlendirme Sistemi (SDS)

Fakültelerde yapılan sınavların optik okuma sonuçlarını değerlendiren; soru, öğrenme çıktısı (Bologna), kitapçık ve dönem bazında analiz raporu üreten,
raporların Bölüm Başkanlığına gönderilip onaylandığı web uygulaması.

- **Canlı sistem:** https://sds-sinav-analiz.vercel.app
- **Kullanım kılavuzu (ekran görüntülü, rol bazlı):** [SDS_Kullanim_Kilavuzu.pdf](SDS_Kullanim_Kilavuzu.pdf) · [Word](SDS_Kullanim_Kilavuzu.docx)

| Katman | Teknoloji |
| --- | --- |
| Sunucu (API) | ASP.NET Core 9 Web API, Entity Framework Core 9, Microsoft SQL Server, JWT kimlik doğrulama, ClosedXML (Excel), HtmlAgilityPack (Bologna) |
| İstemci | React 19, TypeScript, Vite, Tailwind CSS, Axios, Recharts, lucide-react |
| Yapay zeka | Google Gemini API (cevap anahtarı çıkarma, kitapçık eşleştirme önerisi, soru–öğrenme çıktısı eşleştirme, sınav genel değerlendirmesi). Yapay zeka **isteğe bağlıdır**; anahtar tanımlı değilse bütün işlemler elle yapılabilir. |
| Bologna | Üniversite Bologna Bilgi Paketi sayfalarından ders öğrenme çıktılarının içe aktarılması |

**Canlı sürüm:** https://sds-sinav-analiz.vercel.app (arayüz, Vercel) · API: https://sds-sinav-analiz.runasp.net (MonsterASP.NET, MSSQL, Let's Encrypt HTTPS)

## Klasör yapısı

```
SDS.API/        ASP.NET Core API (Controllers, Services, Entities, Data, DTOs)
sds-client/     React istemci (src/pages, src/components, src/api)
TestFiles/      Örnek optik / sınıf listesi dosyaları (yalnızca deneme amaçlı, sisteme otomatik yüklenmez)
TESLIM_DUZELTMELER.md   "Tespit edilen eksiklik – Yapılan düzeltme – Son durum" tablosu
```

## Roller ve yetkiler

| Rol | Kapsam |
| --- | --- |
| Dekanlık (`Admin`) | Bölüm açma, bölüm başkanı atama, not yönetmeliği ve optik şablon ayarları, akademik dönem yönetimi. Bölüm Başkanlığına **gönderilmiş** raporları ve fakültedeki tüm işlem kayıtlarını görür. |
| Bölüm Başkanı (`AdminInstructor`) | Bölümündeki öğretim elemanı / yardımcı hesapları, ders atamaları ve Bologna aktarımı. Bölümüne **gönderilmiş** sınav raporlarını onaylar veya revizyon ister; bölümünün işlem kayıtlarını görür. Kendi derslerini öğretim elemanı gibi yönetir. |
| Öğretim Elemanı (`Instructor`) | Kendi dersleri: sınav sihirbazı, cevap anahtarı onayı, analiz, genel değerlendirme, örnek kağıtlar, raporu Bölüm Başkanlığına gönderme. Kendi ve yardımcısının işlem kayıtlarını görür. |
| Yardımcı Öğretim Elemanı (`AssistantInstructor`) | Atandığı derslerde öğretim elemanı adına veri girer; her işlemi **kendi kimliğiyle** kayıt altına alınır. |

Yetkiler yalnızca arayüzde değil API katmanında da denetlenir (`CourseAccess`, `CurrentUserResolver`, `ActiveUserAuthorizationFilter`).
Rol bilgisi her istekte veritabanından doğrulanır; pasif hesabın veya şifresini değiştirmesi gereken hesabın isteği sunucuda reddedilir.

## Yerel kurulum

### Gereksinimler
- .NET SDK 9.0+
- Node.js 20+ (npm)
- Microsoft SQL Server (Express / LocalDB / Developer veya bulut MSSQL)

### 1) Sunucu (SDS.API)

Gizli değerler **depoda tutulmaz**; yerelde .NET *user-secrets* ile, canlıda ortam değişkenleriyle verilir.

```powershell
cd SDS.API
dotnet user-secrets set "JwtSettings:Secret" "<en-az-32-karakter-rastgele-bir-anahtar>"
dotnet user-secrets set "AiSettings:GeminiApiKey" "<Google AI Studio API anahtarı>"   # isteğe bağlı
dotnet user-secrets set "ConnectionStrings:DefaultConnection" "Server=localhost;Database=SelcukSDS_DB;Trusted_Connection=True;TrustServerCertificate=True;MultipleActiveResultSets=true"
dotnet run
```

API varsayılan olarak `http://localhost:5062` adresinde çalışır; sağlık kontrolü: `GET /health`.
Veritabanı ilk çalıştırmada otomatik oluşturulur (`EnsureCreated` + Program.cs içindeki sürümlü şema yamaları).

### 2) İstemci (sds-client)

```powershell
cd sds-client
npm install
npm run dev
```

İstemci `http://localhost:5173` adresinde açılır. API adresi `VITE_API_URL` ile değiştirilebilir (varsayılan `http://localhost:5062/api`; örnek: `sds-client/.env.example`).

## Yapılandırma

| Ayar (appsettings anahtarı / ortam değişkeni) | Açıklama |
| --- | --- |
| `ConnectionStrings:DefaultConnection` / `ConnectionStrings__DefaultConnection` | SQL Server bağlantı dizesi |
| `JwtSettings:Secret` / `JwtSettings__Secret` | JWT imzalama anahtarı (zorunlu, ≥32 karakter). Geliştirme ortamında tanımlı değilse her açılışta geçici anahtar üretilir. |
| `AiSettings:GeminiApiKey` / `AiSettings__GeminiApiKey` | Gemini API anahtarı (isteğe bağlı) |
| `AiSettings:GeminiModel` | Kullanılacak model; erişilemezse yedek modeller denenir |
| `Cors:AllowedOrigins` / `Cors__AllowedOrigins__0` | İstemcinin yayınlandığı adres(ler) |
| `Database:AutoDetectLocalSqlServer` / `Database__AutoDetectLocalSqlServer` | Yerelde SQL Server örneğini otomatik bulma. Canlıda `false` olmalıdır. |
| `Bologna:SnapshotPath` / `Bologna__SnapshotPath` | İsteğe bağlı. Bologna sunucusuna bağlanılamazsa okunacak kaydedilmiş sayfa klasörü (aşağıdaki nota bakın). |
| `Bologna:BaseUrl` | İsteğe bağlı. Bologna kök adresi (varsayılan `https://bologna.selcuk.edu.tr`). |
| `Seed:InitialPassword` | Boş bırakılırsa ilk hesaplar için rastgele geçici şifre üretilip **yalnızca sunucu günlüğüne** bir kez yazılır |
| `Seed:CreateDemoUsers` | `false` (varsayılan): deneme kullanıcıları oluşturulmaz |
| `EmailSettings:*` | Şifre sıfırlama e-postası için SMTP (isteğe bağlı) |
| `RateLimiting:AuthPermitPer5Min` | IP başına 5 dakikada izin verilen giriş/şifre isteği (varsayılan 10) |
| `RateLimiting:AiPermitPerHour` | Kullanıcı başına saatlik yapay zeka isteği (varsayılan 40) |
| `RateLimiting:GlobalPermitPerMinute` | Kullanıcı/IP başına dakikalık genel API isteği (varsayılan 600) |
| `Proxy:TrustForwardedHeaders` / `Proxy__TrustForwardedHeaders` | Render/Koyeb gibi bir vekil arkasında `true` (Dockerfile'da açık): gerçek istemci IP'si hız sınırında kullanılır |
| `VITE_API_URL` (istemci, derleme sırasında) | API adresi, sonunda `/api` ile |

## İlk hesaplar ve şifre politikası

Temiz kurulumda yalnızca iki hesap oluşturulur, başka hiçbir kullanıcı, ders veya sınav verisi yüklenmez:

| Hesap | Rol |
| --- | --- |
| `dekanlik` (Dekanlık Yöneticisi) | Dekanlık; yalnızca sistemde hiç dekan yoksa oluşturulur |
| `ahmet.yilmaz` | Bölüm Başkanı (Bilgisayar Mühendisliği) |

- İlk geçici şifreler sunucu günlüğünde `[SDS Seed] ... ilk geçici şifre` satırında görünür (veya `Seed:InitialPassword` ile verilir).
- İlk girişte ve her şifre sıfırlamasından sonra **şifre değişikliği zorunludur**; değiştirilene kadar API diğer istekleri `403 PASSWORD_CHANGE_REQUIRED` ile reddeder.
- Yaygın / tahmin edilebilir şifreler (ör. `123456`, `Sifre123`, kullanıcı adını içeren şifreler) kabul edilmez.
- Diğer kullanıcılar (öğretim elemanı, yardımcı) Bölüm Başkanı tarafından geçici şifreyle oluşturulur.
- `dekanlik` kişisel olmayan bir başlangıç hesabıdır: kurulumdan sonra gerçek dekan için hesap açılıp **Dekanlık Yetkisini Devret** ile yetki devredilmelidir. Devirden sonra hesap Öğretim Elemanı rolüne geçer ve pasife alınabilir.

## Canlıya alma (örnek)

API ve SQL Server için: Azure App Service + Azure SQL (ücretsiz katman), MonsterASP.NET (ASP.NET + MSSQL ücretsiz) veya Docker destekli Render / Koyeb + bulut MSSQL.
İstemci için: Vercel / Netlify / Render Static Site.

1. **Veritabanı:** Bulut MSSQL oluşturun, bağlantı dizesini alın.
2. **API:** `SDS.API/Dockerfile` ile (Render/Koyeb "Docker" servis türü, kök dizin `SDS.API`) veya `dotnet publish -c Release` çıktısıyla yayınlayın. Ortam değişkenleri:
   `ConnectionStrings__DefaultConnection`, `JwtSettings__Secret`, `AiSettings__GeminiApiKey` (isteğe bağlı), `Cors__AllowedOrigins__0=https://<istemci-adresi>`, `Database__AutoDetectLocalSqlServer=false`.
3. **İstemci:** Vercel'de kök dizin `sds-client`, derleme komutu `npm run build`, çıktı `dist`, ortam değişkeni `VITE_API_URL=https://<api-adresi>/api`. `vercel.json` sayfa yenilemede yönlendirmeyi sağlar.
4. API günlüğünden ilk geçici şifreleri alın (veya `Seed__InitialPassword` ile verin), Dekanlık ve Bölüm Başkanı hesaplarıyla giriş yapıp şifreleri değiştirin.

Mevcut canlı kurulum: API MonsterASP.NET ücretsiz planında (`dotnet publish -c Release -r win-x86 --self-contained false`, ortam değişkenleri sunucudaki `web.config` içinde, HTTPS yönlendirmesi açık); arayüz Vercel'de (`VITE_API_URL=https://sds-sinav-analiz.runasp.net/api`).

**Bologna erişimi hakkında not:** `bologna.selcuk.edu.tr` yurt dışındaki ve bulut barındırma IP adreslerinden (MonsterASP, Vercel Frankfurt ve ABD bölgeleri denendi) gelen bağlantıları reddediyor. Bu yüzden canlı sunucu Bologna'yı önce doğrudan dener; bağlantı kurulamazsa Türkiye'den kaydedilmiş sayfa kopyasını (`Bologna:SnapshotPath`) kullanır. Eski/yeni karşılaştırma ve Bölüm Başkanı onayı aynen çalışır; önizlemede kaynak "kaydedilmiş kopya, <tarih>" olarak gösterilir. Kopyayı yenilemek için Türkiye'deki bir bilgisayarda `python tools/bologna_kopya_kaydet.py bologna_kopya` çalıştırılıp klasör sunucudaki uygulama klasörüne yüklenir.

## Temel iş akışı

1. Dekanlık bölümleri ve bölüm başkanlarını, Bölüm Başkanı öğretim elemanlarını ve dersleri tanımlar; ders öğrenme çıktıları Bologna'dan aktarılır.
2. Öğretim elemanı sınav sihirbazında optik dosyayı ve sınıf listesini yükler, soru kitapçığını (PDF/Word) ekler.
3. Cevap anahtarı yapay zeka ile kitapçıktan, elle veya optikteki anahtar satırından girilir; A/B/C kitapçıklarının soru ve şık sırası eşleştirilir. Öğretim elemanı **onaylamadan değerlendirme yapılmaz**.
4. Not bileşenleri (ör. ara sınav grubu: sınav %70, proje %20, quiz %10 → dönem notunun %40'ı) tanımlanır; toplamlar denetlenir, bonus puan ayrı tutulur ve üst sınırla sınırlanır.
5. Analiz sayfasında soru/çıktı/kitapçık analizleri, yapay zeka destekli ve düzenlenebilir **genel değerlendirme**, yüksek/orta/düşük başarı **örnek kağıtları** (Excel indirilebilir) bulunur.
6. Rapor **Bölüm Başkanlığına Gönder** ile gönderilir (Taslak → Gönderildi → Onaylandı / Revizyon İstendi). Taslak raporlar Bölüm Başkanı ve Dekanlık tarafından görülemez.
7. Tüm kritik işlemler **İşlem Kayıtları** sayfasında kullanıcı, işlem, ders, tarih, önceki/yeni değer ile listelenir, filtrelenir ve CSV olarak indirilir.

## Güvenlik notları

- API anahtarları, JWT anahtarı ve bağlantı dizeleri depoda yoktur (`.gitignore`, user-secrets, ortam değişkenleri).
- Şifreler PBKDF2 ile özetlenir; yanlış giriş denemeleri kayıt altına alınır.
- Aynı hesaba 15 dakikada 5 hatalı şifre girilirse hesap 15 dakika kilitlenir; giriş ve şifre uç noktalarında IP başına hız sınırı vardır (aşılırsa `429` ve `Retry-After`).
- Yapay zeka uç noktaları kullanıcı başına saatlik sınırlıdır; Gemini anahtarı yalnızca sunucuda tutulur, istemciye hiçbir zaman gönderilmez.
- Tüm uç noktalar varsayılan olarak kimlik doğrulaması ister; roller ve ders atamaları her istekte veritabanından kontrol edilir.
- CORS yalnızca `Cors:AllowedOrigins` içindeki adreslere izin verir. Yanıtlarda `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, CSP ve canlıda HSTS başlıkları bulunur; sunucu sürüm bilgisi gizlenir.
- Beklenmeyen hatalarda istemciye ayrıntı gösterilmez; hata işlem kayıtlarına yazılır.
- Yapay zekaya gönderilen metinlerde öğrenci kimlik bilgileri anonimleştirilir.
