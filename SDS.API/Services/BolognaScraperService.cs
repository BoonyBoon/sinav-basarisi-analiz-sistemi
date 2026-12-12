using System.Net;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;
using HtmlAgilityPack;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;

namespace SDS.API.Services;

public class BolognaScraperService : IBolognaScraperService
{
    private readonly AppDbContext _context;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger<BolognaScraperService> _logger;

    private const string BolognaBaseUrl = "https://bologna.selcuk.edu.tr";

    // Yaygın Selçuk Üniversitesi Bölüm Slug Eşleştirmeleri
    private static readonly Dictionary<string, string> PredefinedProgramSlugs = new(StringComparer.OrdinalIgnoreCase)
    {
        { "Bilgisayar Mühendisliği", "teknoloji-bilgisayar_muhendisligi-bilgisayar_muhendisligi-lisans" },
        { "Elektrik-Elektronik Mühendisliği", "teknoloji-elektrik_elektronik_muhendisligi-elektrik_elektronik_muhendisligi-lisans" },
        { "Makine Mühendisliği", "teknoloji-makine_muhendisligi-makine_muhendisligi-lisans" },
        { "Mekatronik Mühendisliği", "teknoloji-mekatronik_muhendisligi-mekatronik_muhendisligi-lisans" },
        { "Metalurji ve Malzeme Mühendisliği", "teknoloji-metalurji_ve_malzeme_muhendisligi-metalurji_ve_malzeme_muhendisligi-lisans" },
    };

    public BolognaScraperService(
        AppDbContext context,
        IHttpClientFactory httpClientFactory,
        ILogger<BolognaScraperService> logger)
    {
        _context = context;
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    /// <summary>
    /// Selçuk Üniversitesi Bologna Bilgi Sistemi'ne bağlanarak belirtilen bölümün tüm müfredatını
    /// (8 yarıyıl, zorunlu ve seçmeli tüm dersler) ve derslerin resmi Öğrenme Çıktılarını (ÖÇ) HtmlAgilityPack ile ayrıştırır.
    /// </summary>
    public async Task<List<BolognaScrapedCourseDto>> ScrapeDepartmentCoursesAsync(
        string department,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var cleanDept = string.IsNullOrWhiteSpace(department) || department == "Tüm Bölümler"
            ? "Bilgisayar Mühendisliği"
            : department.Trim();

        _logger.LogInformation("Selçuk Üniversitesi Bologna Scraper başlatılıyor: Bölüm={Department}, URL={Url}", cleanDept, customUrl ?? "Otomatik");

        var client = CreateBolognaHttpClient();
        string programSlug = await ResolveProgramSlugAsync(client, cleanDept, customUrl, cancellationToken);

        string curriculumUrl = !string.IsNullOrWhiteSpace(customUrl) && customUrl.Contains("/tr/Dersler/", StringComparison.OrdinalIgnoreCase)
            ? customUrl.Trim()
            : $"{BolognaBaseUrl}/tr/Dersler/{programSlug}";

        _logger.LogInformation("Bologna müfredat sayfası taranıyor: {Url}", curriculumUrl);

        string curriculumHtml;
        try
        {
            using var response = await client.GetAsync(curriculumUrl, cancellationToken);
            response.EnsureSuccessStatusCode();
            curriculumHtml = await response.Content.ReadAsStringAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Bologna müfredat sayfasına bağlanırken hata oluştu: {Url}", curriculumUrl);
            throw new InvalidOperationException($"Selçuk Üniversitesi Bologna sistemine bağlanılamadı ({curriculumUrl}): {ex.Message}", ex);
        }

        var scrapedCourses = ParseCurriculumHtml(curriculumHtml, cleanDept);
        _logger.LogInformation("Müfredat sayfasından {Count} adet ders kodu ve adı tespit edildi. Öğrenme çıktıları (ÖÇ) taranıyor...", scrapedCourses.Count);

        // Her dersin Öğrenme Çıktılarını (ÖÇ) IDersAyrinti modal uç noktasından çek
        int detailsFetched = 0;
        foreach (var course in scrapedCourses)
        {
            if (string.IsNullOrWhiteSpace(course.DetailId)) continue;

            try
            {
                var outcomes = await FetchLearningOutcomesAsync(client, course.DetailId, programSlug, cancellationToken);
                course.Outcomes = outcomes;
                detailsFetched++;
            }
            catch (Exception ex)
            {
                // Dayanıklılık (Resilience): Tek bir dersin HTML'i bozuksa veya timeout olursa tüm süreç durmaz, loglayıp atlar
                _logger.LogWarning("Ders {Code} ({Name}) için öğrenme çıktıları çekilemedi (Atlandı): {Error}", course.Code, course.Name, ex.Message);
            }
        }

        _logger.LogInformation("Bologna scraping tamamlandı: Toplam {CourseCount} ders ve detaylandırılan {DetailCount} ders.", scrapedCourses.Count, detailsFetched);
        return scrapedCourses;
    }

    /// <summary>
    /// Çekilen gerçek Bologna derslerini ve öğrenme çıktılarını Entity Framework Core ile veritabanına
    /// ekler veya günceller (Upsert). Tekil ders hatalarında ChangeTracker sıfırlayarak dayanıklı çalışır.
    /// </summary>
    public async Task<BolognaScrapeResult> SyncDepartmentCoursesToDatabaseAsync(
        string department,
        int actingUserId,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var cleanDept = string.IsNullOrWhiteSpace(department) || department == "Tüm Bölümler"
            ? "Bilgisayar Mühendisliği"
            : department.Trim();

        var scrapedCourses = await ScrapeDepartmentCoursesAsync(cleanDept, customUrl, cancellationToken);

        int foundCount = scrapedCourses.Count;
        int savedCount = 0;
        int failedCount = 0;
        int syncedOutcomesCount = 0;
        var errors = new List<string>();

        _logger.LogInformation("Bologna veritabanı senkronizasyonu başlatılıyor. Bulunan ders sayısı: {FoundCount}", foundCount);

        foreach (var item in scrapedCourses)
        {
            try
            {
                var code = item.Code.Trim().ToUpperInvariant();

                // Mevcut dersi ve öğrenme çıktılarını getir
                var existingCourse = await _context.Courses
                    .Include(c => c.LearningOutcomes)
                    .FirstOrDefaultAsync(c => c.Code.ToLower() == code.ToLower() && c.Department == cleanDept, cancellationToken);

                if (existingCourse == null)
                {
                    existingCourse = new Course
                    {
                        Code = code,
                        Name = item.Name.Trim(),
                        Department = cleanDept,
                        AcademicYear = string.IsNullOrWhiteSpace(item.AcademicYear) ? "2026-2027" : item.AcademicYear.Trim(),
                        Semester = string.IsNullOrWhiteSpace(item.Semester) ? "Güz" : item.Semester.Trim(),
                        InstructorId = actingUserId,
                        CreatedAt = DateTime.UtcNow
                    };
                    await _context.Courses.AddAsync(existingCourse, cancellationToken);
                    await _context.SaveChangesAsync(cancellationToken);
                }
                else
                {
                    existingCourse.Name = item.Name.Trim();
                    if (!string.IsNullOrWhiteSpace(item.Semester))
                    {
                        existingCourse.Semester = item.Semester.Trim();
                    }
                    if (!string.IsNullOrWhiteSpace(item.AcademicYear))
                    {
                        existingCourse.AcademicYear = item.AcademicYear.Trim();
                    }
                }

                // Öğrenme Çıktılarını (ÖÇ) Ekle veya Güncelle (Upsert)
                if (item.Outcomes != null && item.Outcomes.Count > 0)
                {
                    int outcomeIdx = 1;
                    foreach (var oc in item.Outcomes)
                    {
                        if (string.IsNullOrWhiteSpace(oc.Description)) continue;

                        var ocCode = string.IsNullOrWhiteSpace(oc.Code) ? $"ÖÇ{outcomeIdx}" : oc.Code.Trim().ToUpperInvariant();
                        var existingOc = existingCourse.LearningOutcomes
                            .FirstOrDefault(l => l.Code.Equals(ocCode, StringComparison.OrdinalIgnoreCase));

                        if (existingOc == null)
                        {
                            await _context.LearningOutcomes.AddAsync(new LearningOutcome
                            {
                                CourseId = existingCourse.Id,
                                Code = ocCode,
                                Description = oc.Description.Trim(),
                                CreatedAt = DateTime.UtcNow
                            }, cancellationToken);
                            syncedOutcomesCount++;
                        }
                        else
                        {
                            existingOc.Description = oc.Description.Trim();
                            syncedOutcomesCount++;
                        }
                        outcomeIdx++;
                    }
                }

                await _context.SaveChangesAsync(cancellationToken);
                savedCount++;
            }
            catch (Exception ex)
            {
                failedCount++;
                string err = $"{item.Code} ({item.Name}): {ex.Message}";
                errors.Add(err);
                _logger.LogError(ex, "Bologna senkronizasyonunda ders kaydedilirken hata oluştu: {CourseCode} - {CourseName}. Hata atlandı, diğer derslere devam ediliyor.", item.Code, item.Name);

                // EF Core ChangeTracker'ı temizle ki önceki hatalı varlık sonraki kayıtları kilitlemesin
                _context.ChangeTracker.Clear();
            }
        }

        // Standart Loglama: "Bologna'dan X ders bulundu, Y kadarı veritabanına eklendi"
        string logMsg = $"Bologna'dan {foundCount} ders bulundu, {savedCount} kadarı veritabanına eklendi. (Hatalı/Atlanan: {failedCount}, Toplam ÖÇ: {syncedOutcomesCount})";
        _logger.LogInformation(logMsg);

        return new BolognaScrapeResult
        {
            Success = savedCount > 0 || foundCount == 0,
            Message = logMsg,
            Department = cleanDept,
            FoundCount = foundCount,
            SavedCount = savedCount,
            FailedCount = failedCount,
            SyncedOutcomesCount = syncedOutcomesCount,
            Courses = scrapedCourses,
            Errors = errors
        };
    }

    public async Task<BolognaDiffPreviewResult> PreviewDepartmentCoursesDiffAsync(
        string department,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var sync = new BolognaSyncService(_context, _httpClientFactory, Microsoft.Extensions.Logging.Abstractions.NullLogger<BolognaSyncService>.Instance);
        return await sync.PreviewDepartmentCoursesDiffAsync(department, customUrl, cancellationToken);
    }

    public async Task<BolognaScrapeResult> ApplyApprovedBolognaCoursesAsync(
        string department,
        int actingUserId,
        List<BolognaScrapedCourseDto>? approvedCourses = null,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var sync = new BolognaSyncService(_context, _httpClientFactory, Microsoft.Extensions.Logging.Abstractions.NullLogger<BolognaSyncService>.Instance);
        return await sync.ApplyApprovedBolognaCoursesAsync(department, actingUserId, approvedCourses, customUrl, cancellationToken);
    }

    /// <summary>
    /// Bologna müfredat HTML sayfasını (8 yarıyıl tabloları) HtmlAgilityPack ile ayrıştırır.
    /// Zorunlu ve Seçmeli tüm dersleri, AKTS ve modal ayrıştırma ID'sini çıkarır.
    /// </summary>
    private List<BolognaScrapedCourseDto> ParseCurriculumHtml(string html, string department)
    {
        var result = new List<BolognaScrapedCourseDto>();
        var seenCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        var doc = new HtmlDocument();
        doc.LoadHtml(html);

        // Müfredat tablolarını seç
        var tables = doc.DocumentNode.SelectNodes("//table");
        if (tables == null || tables.Count == 0)
        {
            _logger.LogWarning("Müfredat HTML sayfasında hiçbir <table> düğümü bulunamadı.");
            return result;
        }

        int semesterNumber = 1;
        foreach (var table in tables)
        {
            // İlgili tablonun ders tablosu olup olmadığını kontrol et (Kodu / Adı sütun başlıkları)
            var headerText = table.SelectSingleNode(".//tr[th]")?.InnerText ?? string.Empty;
            if (!headerText.Contains("Kodu", StringComparison.OrdinalIgnoreCase) &&
                !headerText.Contains("Ders", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            string semesterName = (semesterNumber % 2 == 1) ? "Güz" : "Bahar";

            var rows = table.SelectNodes(".//tr[td]");
            if (rows != null)
            {
                foreach (var row in rows)
                {
                    try
                    {
                        var cells = row.SelectNodes("./td");
                        if (cells == null || cells.Count < 3) continue;

                        // 1. Sütun: Ders Kodu
                        string rawCode = WebUtility.HtmlDecode(cells[0].InnerText).Trim();
                        // Ders kodu genelde 3301151 veya BLM101 vb.
                        var codeMatch = Regex.Match(rawCode, @"[A-ZÇĞİÖŞÜ0-9\-_]{3,12}");
                        string courseCode = codeMatch.Success ? codeMatch.Value : rawCode;
                        if (string.IsNullOrWhiteSpace(courseCode) || courseCode.Length < 3) continue;

                        // 2. Sütun: Ders Adı ve Modal ID'si (sDgetir)
                        var nameLink = cells[1].SelectSingleNode(".//a");
                        string courseName = WebUtility.HtmlDecode(nameLink != null ? nameLink.InnerText : cells[1].InnerText).Trim();
                        courseName = Regex.Replace(courseName, @"\s+", " ");

                        string? detailId = null;
                        if (nameLink != null)
                        {
                            var onclick = nameLink.GetAttributeValue("onclick", string.Empty);
                            var match = Regex.Match(onclick, @"sDgetir\s*\(\s*['""]?(\d+)['""]?\s*\)");
                            if (match.Success)
                            {
                                detailId = match.Groups[1].Value;
                            }
                        }

                        // 3. Sütun: AKTS (ECTS)
                        string rawEcts = cells.Count > 2 ? WebUtility.HtmlDecode(cells[2].InnerText).Trim() : "4";
                        int.TryParse(Regex.Match(rawEcts, @"\d+").Value, out int ects);

                        // 4. Sütun: Ders Türü (Zorunlu / Seçmeli)
                        string rawType = cells.Count > 3 ? WebUtility.HtmlDecode(cells[3].InnerText).Trim() : "Zorunlu";
                        string courseType = rawType.Contains("Seçmeli", StringComparison.OrdinalIgnoreCase) || rawType.Contains("Secmeli", StringComparison.OrdinalIgnoreCase)
                            ? "Seçmeli"
                            : "Zorunlu";

                        // 5. Sütun: Koordinatör
                        string? coordinator = cells.Count > 4 ? WebUtility.HtmlDecode(cells[4].InnerText).Trim() : null;

                        if (seenCodes.Add(courseCode))
                        {
                            result.Add(new BolognaScrapedCourseDto
                            {
                                Code = courseCode,
                                Name = courseName,
                                Department = department,
                                AcademicYear = "2026-2027",
                                Semester = semesterName,
                                SemesterNumber = semesterNumber,
                                CourseType = courseType,
                                Ects = ects > 0 ? ects : 4,
                                Coordinator = coordinator,
                                DetailId = detailId
                            });
                        }
                    }
                    catch (Exception ex)
                    {
                        _logger.LogWarning("Ders satırı ayrıştırılırken hata oluştu: {Error}", ex.Message);
                    }
                }
            }

            semesterNumber++;
        }

        return result;
    }

    /// <summary>
    /// IDersAyrinti modal HTML içeriğini çekip HtmlAgilityPack ile resmi Öğrenme Çıktılarını (ÖÇ) ayrıştırır.
    /// </summary>
    private async Task<List<BolognaScrapedOutcomeDto>> FetchLearningOutcomesAsync(
        HttpClient client,
        string detailId,
        string programSlug,
        CancellationToken cancellationToken)
    {
        var outcomes = new List<BolognaScrapedOutcomeDto>();
        string url = $"{BolognaBaseUrl}/Home/IDersAyrinti?id={detailId}&lang=tr&programId={programSlug}";

        using var response = await client.GetAsync(url, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            return outcomes;
        }

        string html = await response.Content.ReadAsStringAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(html))
        {
            return outcomes;
        }

        var doc = new HtmlDocument();
        doc.LoadHtml(html);

        // "DERS ÖĞRENİM ÇIKTILARI" tablosunu bul
        var outcomeRows = doc.DocumentNode.SelectNodes("//table//tr[td and count(td) >= 2]");
        if (outcomeRows != null)
        {
            int outcomeIdx = 1;
            foreach (var row in outcomeRows)
            {
                var cells = row.SelectNodes("./td");
                if (cells == null || cells.Count < 2) continue;

                string col0 = WebUtility.HtmlDecode(cells[0].InnerText).Trim();
                string col1 = WebUtility.HtmlDecode(cells[1].InnerText).Trim();

                // Eğer ilk hücre D.Ö.Ç. veya rakam içeriyorsa ve ikinci hücre açıklama metniyse
                if (Regex.IsMatch(col0, @"(?:D\.?Ö\.?Ç|ÖÇ|\d+)", RegexOptions.IgnoreCase) && col1.Length > 5)
                {
                    string ocCode = $"ÖÇ{outcomeIdx}";
                    var matchNum = Regex.Match(col0, @"\d+");
                    if (matchNum.Success)
                    {
                        ocCode = $"ÖÇ{matchNum.Value}";
                    }

                    string description = Regex.Replace(col1, @"\s+", " ").Trim();
                    if (!string.IsNullOrWhiteSpace(description))
                    {
                        outcomes.Add(new BolognaScrapedOutcomeDto
                        {
                            Code = ocCode,
                            Description = description
                        });
                        outcomeIdx++;
                    }
                }
            }
        }

        return outcomes;
    }

    /// <summary>
    /// Bölüm adına göre Bologna sistemindeki program slug'ını belirler veya canlı birim listesinden arar.
    /// </summary>
    private async Task<string> ResolveProgramSlugAsync(
        HttpClient client,
        string department,
        string? customUrl,
        CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(customUrl))
        {
            var match = Regex.Match(customUrl, @"/tr/Dersler/([^/?&#]+)");
            if (match.Success)
            {
                return match.Groups[1].Value;
            }
        }

        if (PredefinedProgramSlugs.TryGetValue(department, out var slug))
        {
            return slug;
        }

        // Canlı /tr/partialBirimListele/?id=lisans üzerinden arama yap
        try
        {
            string birimUrl = $"{BolognaBaseUrl}/tr/partialBirimListele/?id=lisans";
            using var response = await client.GetAsync(birimUrl, cancellationToken);
            if (response.IsSuccessStatusCode)
            {
                string html = await response.Content.ReadAsStringAsync(cancellationToken);
                var doc = new HtmlDocument();
                doc.LoadHtml(html);

                var links = doc.DocumentNode.SelectNodes("//a[@href]");
                if (links != null)
                {
                    foreach (var a in links)
                    {
                        string href = a.GetAttributeValue("href", string.Empty);
                        string text = WebUtility.HtmlDecode(a.InnerText).Trim();

                        if (href.Contains("/tr/Dersler/", StringComparison.OrdinalIgnoreCase) &&
                            (text.Contains(department, StringComparison.OrdinalIgnoreCase) ||
                             department.Contains(text, StringComparison.OrdinalIgnoreCase)))
                        {
                            var m = Regex.Match(href, @"/tr/Dersler/([^/?&#]+)");
                            if (m.Success)
                            {
                                return m.Groups[1].Value;
                            }
                        }
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Bologna birim listesi sorgulanırken hata: {Error}", ex.Message);
        }

        // Varsayılan Mühendislik / Bilgisayar programı
        return "teknoloji-bilgisayar_muhendisligi-bilgisayar_muhendisligi-lisans";
    }

    private HttpClient CreateBolognaHttpClient()
    {
        var client = _httpClientFactory.CreateClient();
        // Gereksinim 5: HttpClient timeout süresi 3 dakika
        client.Timeout = TimeSpan.FromMinutes(3);
        client.DefaultRequestHeaders.Accept.Clear();
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("text/html"));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/xhtml+xml"));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("*/*"));
        client.DefaultRequestHeaders.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SDS-Bologna-Scraper/3.0 (Selcuk University SDS Project)");
        return client;
    }
}
