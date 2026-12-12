using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using HtmlAgilityPack;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;

namespace SDS.API.Services;

public interface IBolognaSyncService : IBolognaScraperService
{
}

/// <summary>
/// Selçuk Üniversitesi Teknoloji Fakültesi Resmi Bologna Bilgi Sistemi (https://bologna.selcuk.edu.tr)
/// Canlı Web Scraping, Doğrulanmış 8 Yarıyıllık Teknoloji Fakültesi JSON Yedek (Fallback) ve
/// Yönerge Bölüm 2'ye Uygun Karşılaştırmalı Onaylı Güncelleme (Diff & Snapshot) Servisi.
/// </summary>
public class BolognaSyncService : IBolognaSyncService, IBolognaScraperService
{
    private readonly AppDbContext _context;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger<BolognaSyncService> _logger;

    private const string DefaultBolognaBaseUrl = "https://bologna.selcuk.edu.tr";

    /// <summary>
    /// Bologna sitesinin kök adresi. Barındırma sunucusunun IP adresi üniversite tarafından engellenirse
    /// <c>Bologna:BaseUrl</c> ile yalnızca Bologna sayfalarını ileten bir aktarıcı adresi verilebilir.
    /// </summary>
    private readonly string BolognaBaseUrl;
    private readonly string? _snapshotPath;
    private readonly string? _snapshotRecordPath;
    private BolognaSnapshotHandler? _snapshotHandler;

    // Selçuk Üniversitesi Teknoloji Fakültesi Resmi Lisans Programları
    private static readonly Dictionary<string, string> TeknolojiFakultesiProgramSlugs =
        TechnologyFaculty.Departments.ToDictionary(d => d.Name, d => d.BolognaSlug, StringComparer.OrdinalIgnoreCase);

    private string _lastScrapeSourceInfo = string.Empty;

    public BolognaSyncService(
        AppDbContext context,
        IHttpClientFactory httpClientFactory,
        ILogger<BolognaSyncService> logger,
        IConfiguration? configuration = null)
    {
        var configured = configuration?["Bologna:BaseUrl"];
        BolognaBaseUrl = string.IsNullOrWhiteSpace(configured) ? DefaultBolognaBaseUrl : configured.Trim().TrimEnd('/');
        _snapshotPath = ResolvePath(configuration?["Bologna:SnapshotPath"]);
        _snapshotRecordPath = ResolvePath(configuration?["Bologna:SnapshotRecordPath"]);
        _context = context;
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    public async Task<List<BolognaScrapedCourseDto>> ScrapeDepartmentCoursesAsync(
        string department,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var cleanDept = NormalizeDepartmentName(department);
        _lastScrapeSourceInfo = "bologna.selcuk.edu.tr (Canlı Web Scraping)";
        string? lastHttpDiagnostic = null;

        _logger.LogInformation("Selçuk Üniversitesi Teknoloji Fakültesi Bologna Senkronizasyonu başlatılıyor: Bölüm={Department}", cleanDept);

        try
        {
            using var client = CreateBolognaHttpClient();
            string programSlug = await ResolveTeknolojiProgramSlugAsync(client, cleanDept, customUrl, cancellationToken);

            // Not: Eskiden ikinci aday olarak "/Dersler/{slug}" (başında /tr olmadan) deneniyordu; bu adres
            // Bologna'da her zaman hata sayfasına (/tr/Error) yönlenir. Ana adres zaman aşımına uğrayınca bu hata
            // sayfası "HTTP 200 ama ders tablosu yok" olarak görünüyordu. Artık yalnızca geçerli adres denenir.
            string curriculumUrl = !string.IsNullOrWhiteSpace(customUrl) && customUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase)
                ? customUrl.Trim()
                : $"{BolognaBaseUrl}/tr/Dersler/{programSlug}";

            try
            {
                _logger.LogInformation("Resmi Bologna müfredat sayfası çekiliyor: {Url}", curriculumUrl);
                var page = await FetchHtmlAsync(client, curriculumUrl, CurriculumPageTimeout, MaxAttempts, cancellationToken);

                if (page.FinalUri != null && page.FinalUri.AbsolutePath.Contains("/Error", StringComparison.OrdinalIgnoreCase))
                {
                    lastHttpDiagnostic = $"Bologna program adresi bulunamadı (hata sayfasına yönlendi): {curriculumUrl}";
                }
                else
                {
                    var scrapedCourses = ParseCurriculumHtml(page.Html, cleanDept);
                    if (scrapedCourses.Count > 0)
                    {
                        _logger.LogInformation("Canlı Bologna sayfasından ({Department}) {Count} ders ayrıştırıldı. Öğrenme çıktıları (ÖÇ) çekiliyor...", cleanDept, scrapedCourses.Count);
                        await FetchOutcomesForCoursesAsync(client, scrapedCourses, programSlug, cancellationToken);
                        if (_snapshotHandler?.SnapshotUsedAtUtc is DateTime snapAt)
                        {
                            // Bologna sunucusu bu sunucunun IP adresini reddettiği için kaydedilmiş kopya kullanıldı.
                            _lastScrapeSourceInfo = $"bologna.selcuk.edu.tr (kaydedilmiş kopya, {snapAt.ToLocalTime():dd.MM.yyyy})";
                        }
                        return scrapedCourses;
                    }

                    lastHttpDiagnostic = $"Bologna sayfası alındı ancak ders tablosu okunamadı (sayfa uzunluğu: {page.Html.Length}). Sayfa yapısı değişmiş olabilir.";
                    _logger.LogWarning("Canlı Bologna HTML parse sonucu 0 ders döndü: {Diagnostic}", lastHttpDiagnostic);
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                lastHttpDiagnostic = ex is TaskCanceledException or TimeoutException
                    ? $"Bologna sunucusu {MaxAttempts} denemede de {CurriculumPageTimeout.TotalSeconds:0} saniye içinde yanıt vermedi ({curriculumUrl})."
                    : $"Bağlantı hatası ({curriculumUrl}): {ex.Message}";
                _logger.LogWarning(ex, "Canlı Bologna sunucusuna erişilirken hata oluştu: {Url} - {Message}", curriculumUrl, ex.Message);
            }
        }
        catch (Exception ex)
        {
            lastHttpDiagnostic = $"Bologna istemci/ağ hatası: {ex.Message}";
            _logger.LogWarning(ex, "Bologna bağlantısı kurulurken genel hata oluştu, doğrulanmış JSON yedeğine geçiliyor.");
        }

        // Canlı Bologna'ya ulaşılamadı veya ders tablosu okunamadı: yönerge gereği sahte/yedek veri ÜRETİLMEZ.
        // Hata, hangi bölümde ne olduğunu belirten açık mesajla çağırana iletilir.
        _logger.LogWarning("Bologna'dan {Department} dersleri çekilemedi: {Diagnostic}", cleanDept, lastHttpDiagnostic);
        throw new BolognaSourceUnavailableException(cleanDept,
            $"{cleanDept}: Bologna Bilgi Paketi'nden ders listesi alınamadı. Ayrıntı: {lastHttpDiagnostic ?? "Bologna sunucusu yanıt vermedi"}");
    }

    public async Task<BolognaDiffPreviewResult> PreviewDepartmentCoursesDiffAsync(
        string department,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var cleanDept = NormalizeDepartmentName(department);
        List<BolognaScrapedCourseDto> scrapedCourses;
        try
        {
            scrapedCourses = await ScrapeDepartmentCoursesAsync(cleanDept, customUrl, cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new BolognaDiffPreviewResult
            {
                Success = false,
                UsedFallback = false,
                SourceInfo = _lastScrapeSourceInfo,
                Message = ex is BolognaSourceUnavailableException ? ex.Message : $"{cleanDept}: Bologna verisi okunurken hata oluştu: {ex.Message}",
                Department = cleanDept
            };
        }

        if (scrapedCourses.Count == 0)
        {
            return new BolognaDiffPreviewResult
            {
                Success = false,
                SourceInfo = _lastScrapeSourceInfo,
                Message = $"{cleanDept}: Bologna sayfası açıldı ancak ders bulunamadı (0 ders). Sayfa yapısı değişmiş olabilir.",
                Department = cleanDept
            };
        }

        // Yönerge 2: dönemleri Dekanlık açar; Bologna dersleri açık (aktif) dönemin akademik yılına aktarılır.
        string? targetYear = await TermGuard.GetActiveAcademicYearAsync(_context, cancellationToken);
        if (targetYear == null)
        {
            return new BolognaDiffPreviewResult
            {
                Success = false,
                SourceInfo = _lastScrapeSourceInfo,
                Message = $"{cleanDept}: Aktif bir akademik dönem yok. Dersler açık bir döneme aktarılır; Dekanlığın önce dönemi açması gerekir.",
                Department = cleanDept
            };
        }
        var yearTerms = await _context.AcademicTerms.AsNoTracking()
            .Where(t => t.AcademicYear == targetYear)
            .ToListAsync(cancellationToken);

        // Karşılaştırma yalnızca aynı akademik yılın dersleriyle yapılır; önceki yılların dersleri (ve sınavları) hiç değişmez.
        var existingCourses = await _context.Courses
            .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
            .AsNoTracking()
            .Where(c => c.Department == cleanDept && c.AcademicYear == targetYear)
            .ToListAsync(cancellationToken);

        var existingMap = existingCourses
            .Where(c => !string.IsNullOrWhiteSpace(c.Code))
            .GroupBy(c => c.Code.Trim().ToUpperInvariant(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        var diffItems = new List<BolognaCourseDiffItemDto>();
        int newCount = 0;
        int modifiedCount = 0;
        int unchangedCount = 0;
        int lockedCount = 0;
        int totalOutcomes = 0;

        foreach (var incoming in scrapedCourses)
        {
            string code = incoming.Code.Trim().ToUpperInvariant();
            incoming.AcademicYear = targetYear;
            totalOutcomes += incoming.Outcomes?.Count ?? 0;
            existingMap.TryGetValue(code, out var lockedOld);

            string? lockReason = TermGuard.LockMessage(TermGuard.Match(yearTerms, targetYear, incoming.Semester));
            if (lockReason != null)
            {
                // Kapalı/arşivlenmiş döneme düşen ders eklenmez ve değiştirilmez (Yönerge 6, Kabul 3 ve 7).
                lockedCount++;
                diffItems.Add(new BolognaCourseDiffItemDto
                {
                    Department = cleanDept,
                    Code = code,
                    Status = "Locked",
                    AcademicYear = targetYear,
                    LockReason = lockReason,
                    OldName = lockedOld?.Name,
                    NewName = incoming.Name,
                    OldSemester = lockedOld?.Semester,
                    NewSemester = incoming.Semester,
                    NewEcts = incoming.Ects ?? 5,
                    CourseType = incoming.CourseType,
                    OldOutcomes = lockedOld?.LearningOutcomes.OrderBy(o => o.Code)
                        .Select(o => new BolognaScrapedOutcomeDto { Code = o.Code, Description = o.Description }).ToList()
                        ?? new List<BolognaScrapedOutcomeDto>(),
                    NewOutcomes = incoming.Outcomes ?? new List<BolognaScrapedOutcomeDto>()
                });
                continue;
            }

            if (!existingMap.TryGetValue(code, out var oldCourse))
            {
                newCount++;
                diffItems.Add(new BolognaCourseDiffItemDto
                {
                    Department = cleanDept,
                    Code = code,
                    Status = "New",
                    AcademicYear = targetYear,
                    OldName = null,
                    NewName = incoming.Name,
                    OldSemester = null,
                    NewSemester = incoming.Semester,
                    OldEcts = null,
                    NewEcts = incoming.Ects ?? 5,
                    CourseType = incoming.CourseType,
                    OldOutcomes = new List<BolognaScrapedOutcomeDto>(),
                    NewOutcomes = incoming.Outcomes ?? new List<BolognaScrapedOutcomeDto>()
                });
            }
            else
            {
                var oldOutcomes = oldCourse.LearningOutcomes
                    .OrderBy(o => o.Code)
                    .Select(o => new BolognaScrapedOutcomeDto { Code = o.Code, Description = o.Description })
                    .ToList();
                var newOutcomes = incoming.Outcomes ?? new List<BolognaScrapedOutcomeDto>();

                bool isNameDiff = !string.Equals(oldCourse.Name.Trim(), incoming.Name.Trim(), StringComparison.OrdinalIgnoreCase);
                bool isSemDiff = !string.Equals(oldCourse.Semester.Trim(), incoming.Semester.Trim(), StringComparison.OrdinalIgnoreCase);
                bool isOutcomesDiff = oldOutcomes.Count != newOutcomes.Count ||
                                      oldOutcomes.Zip(newOutcomes).Any(pair =>
                                          !string.Equals(pair.First.Code.Trim(), pair.Second.Code.Trim(), StringComparison.OrdinalIgnoreCase) ||
                                          !string.Equals(pair.First.Description.Trim(), pair.Second.Description.Trim(), StringComparison.OrdinalIgnoreCase));

                string status = (isNameDiff || isSemDiff || isOutcomesDiff) ? "Modified" : "Unchanged";
                if (status == "Modified") modifiedCount++;
                else unchangedCount++;

                diffItems.Add(new BolognaCourseDiffItemDto
                {
                    Department = cleanDept,
                    Code = code,
                    Status = status,
                    AcademicYear = targetYear,
                    OldName = oldCourse.Name,
                    NewName = incoming.Name,
                    OldSemester = oldCourse.Semester,
                    NewSemester = incoming.Semester,
                    OldEcts = 5,
                    NewEcts = incoming.Ects ?? 5,
                    CourseType = incoming.CourseType,
                    OldOutcomes = oldOutcomes,
                    NewOutcomes = newOutcomes
                });
            }
        }

        int noOutcomeCourses = scrapedCourses.Count(c => c.Outcomes == null || c.Outcomes.Count == 0);
        string msg = $"Bologna'dan {cleanDept} için {scrapedCourses.Count} ders ve {totalOutcomes} Öğrenme Çıktısı (ÖÇ) çekildi; hedef akademik yıl {targetYear} ({newCount} yeni, {modifiedCount} güncellenen, {unchangedCount} değişmeyen)." +
                     (lockedCount > 0 ? $" {lockedCount} ders kapalı/arşivlenmiş döneme düştüğü için aktarılmayacak." : "") +
                     (noOutcomeCourses > 0 ? $" {noOutcomeCourses} dersin ÖÇ'si okunamadı (uydurulmadı)." : "") +
                     " Değişiklikleri inceleyip onaylayabilirsiniz.";

        return new BolognaDiffPreviewResult
        {
            Success = true,
            UsedFallback = false,
            SourceInfo = _lastScrapeSourceInfo,
            Message = msg,
            Department = cleanDept,
            FoundCount = scrapedCourses.Count,
            NewCoursesCount = newCount,
            ModifiedCoursesCount = modifiedCount,
            UnchangedCoursesCount = unchangedCount,
            LockedCoursesCount = lockedCount,
            TargetAcademicYear = targetYear,
            TotalOutcomesCount = totalOutcomes,
            DiffItems = diffItems,
            Courses = scrapedCourses
        };
    }

    public async Task<BolognaScrapeResult> ApplyApprovedBolognaCoursesAsync(
        string department,
        int actingUserId,
        List<BolognaScrapedCourseDto>? approvedCourses = null,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var cleanDept = NormalizeDepartmentName(department);
        var coursesToApply = (approvedCourses != null && approvedCourses.Count > 0)
            ? approvedCourses
            : await ScrapeDepartmentCoursesAsync(cleanDept, customUrl, cancellationToken);

        return await PersistCoursesWithVersioningAsync(cleanDept, actingUserId, coursesToApply, cancellationToken);
    }

    public async Task<BolognaScrapeResult> SyncDepartmentCoursesToDatabaseAsync(
        string department,
        int actingUserId,
        string? customUrl = null,
        CancellationToken cancellationToken = default)
    {
        var cleanDept = NormalizeDepartmentName(department);
        List<BolognaScrapedCourseDto> scrapedCourses;
        try
        {
            scrapedCourses = await ScrapeDepartmentCoursesAsync(cleanDept, customUrl, cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var message = ex is BolognaSourceUnavailableException ? ex.Message : $"{cleanDept}: Bologna verisi okunurken hata oluştu: {ex.Message}";
            return new BolognaScrapeResult { Success = false, Department = cleanDept, Message = message, Errors = new List<string> { message } };
        }
        if (scrapedCourses.Count == 0)
        {
            var message = $"{cleanDept}: Bologna sayfası açıldı ancak ders bulunamadı (0 ders).";
            return new BolognaScrapeResult { Success = false, Department = cleanDept, Message = message, Errors = new List<string> { message } };
        }
        return await PersistCoursesWithVersioningAsync(cleanDept, actingUserId, scrapedCourses, cancellationToken);
    }

    private async Task<BolognaScrapeResult> PersistCoursesWithVersioningAsync(
        string cleanDept,
        int actingUserId,
        List<BolognaScrapedCourseDto> scrapedCourses,
        CancellationToken cancellationToken)
    {
        int foundCount = scrapedCourses.Count;
        int savedCount = 0;
        int failedCount = 0;
        int syncedOutcomesCount = 0;
        int addedCoursesCount = 0;
        int updatedCoursesCount = 0;
        var errors = new List<string>();

        // Bölümün varsayılan öğretim üyesini veya bölüm başkanını bul (derslerin doğru hocaya bağlanması için)
        var deptInstructor = await _context.Users
            .AsNoTracking()
            .Where(u => u.Department == cleanDept && u.IsActive && u.Role != UserRole.Admin)
            .OrderByDescending(u => u.Role == UserRole.AdminInstructor)
            .FirstOrDefaultAsync(cancellationToken);

        int defaultInstructorId = deptInstructor?.Id ?? actingUserId;

        // Aktarım yalnızca Dekanlığın açtığı aktif dönemin yılına yapılır (önizlemeyle aynı kural, sunucuda da uygulanır).
        string? targetYear = await TermGuard.GetActiveAcademicYearAsync(_context, cancellationToken);
        if (targetYear == null)
        {
            string noTerm = $"{cleanDept}: Aktif bir akademik dönem yok; Dekanlık dönemi açmadan Bologna dersleri aktarılamaz.";
            return new BolognaScrapeResult { Success = false, Department = cleanDept, Message = noTerm, Errors = new List<string> { noTerm } };
        }
        var yearTerms = await _context.AcademicTerms.AsNoTracking()
            .Where(t => t.AcademicYear == targetYear)
            .ToListAsync(cancellationToken);
        int lockedSkipped = 0;

        foreach (var item in scrapedCourses)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(item.Code) || string.IsNullOrWhiteSpace(item.Name))
                    continue;

                var code = item.Code.Trim().ToUpperInvariant();

                // Kapalı/arşivlenmiş döneme düşen ders eklenmez/değiştirilmez: arşiv yeni ayarlardan etkilenmez.
                if (TermGuard.LockMessage(TermGuard.Match(yearTerms, targetYear, item.Semester)) != null)
                {
                    lockedSkipped++;
                    continue;
                }

                // Ders, yalnızca aynı akademik yıldaki kaydıyla eşleştirilir; önceki yılların dersleri değişmez.
                var existingCourse = await _context.Courses
                    .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
                    .FirstOrDefaultAsync(c => c.Code.ToLower() == code.ToLower() && c.Department == cleanDept && c.AcademicYear == targetYear, cancellationToken);

                if (existingCourse == null)
                {
                    existingCourse = new Course
                    {
                        Code = code,
                        Name = item.Name.Trim(),
                        Department = cleanDept,
                        AcademicYear = targetYear,
                        Semester = string.IsNullOrWhiteSpace(item.Semester) ? "Güz" : item.Semester.Trim(),
                        InstructorId = null,
                        AssistantInstructorId = null,
                        IsInstructorAssigned = false, // Katalog dersi: Bölüm Başkanı/Dekan 'Hocaya Ata' yapana kadar kişisel Dashboard'a düşmez
                        CreatedAt = DateTime.UtcNow
                    };
                    await _context.Courses.AddAsync(existingCourse, cancellationToken);
                    await _context.SaveChangesAsync(cancellationToken);
                    addedCoursesCount++;
                }
                else
                {
                    // YÖNERGE KURALI: Bologna güncellemelerinde eski durum dondurulmuş snapshot olarak saklanır;
                    // arşivlenmiş geçmiş dönem sınavları yeni ÖÇ değişikliklerinden etkilenmez.
                    bool courseChanged = !string.Equals(existingCourse.Name.Trim(), item.Name.Trim(), StringComparison.Ordinal) ||
                                         (!string.IsNullOrWhiteSpace(item.Semester) && !string.Equals(existingCourse.Semester.Trim(), item.Semester.Trim(), StringComparison.Ordinal));
                    if (courseChanged) updatedCoursesCount++;
                    existingCourse.Name = item.Name.Trim();
                    if (!string.IsNullOrWhiteSpace(item.Semester))
                    {
                        existingCourse.Semester = item.Semester.Trim();
                    }
                }

                if (item.Outcomes != null && item.Outcomes.Count > 0)
                {
                    int outcomeIdx = 1;
                    foreach (var oc in item.Outcomes)
                    {
                        if (string.IsNullOrWhiteSpace(oc.Description)) continue;

                        var ocCode = string.IsNullOrWhiteSpace(oc.Code) ? $"ÖÇ{outcomeIdx}" : oc.Code.Trim().ToUpperInvariant();
                        var upsert = await OutcomeVersioning.UpsertAsync(_context, existingCourse.Id, ocCode, oc.Description, cancellationToken);
                        if (upsert != OutcomeUpsertResult.Unchanged) syncedOutcomesCount++;
                        outcomeIdx++;
                    }
                }

                await _context.SaveChangesAsync(cancellationToken);
                savedCount++;
            }
            catch (Exception ex)
            {
                failedCount++;
                errors.Add($"{item.Code} ({item.Name}): {ex.Message}");
                _logger.LogError(ex, "Bologna dersi kaydedilirken hata: {Code} - {Name}", item.Code, item.Name);
                _context.ChangeTracker.Clear();
            }
        }

        // Denetim İzi (Audit Log): Bologna güncellemesini ScoreChanges / Audit tablosuna kaydet
        try
        {
            var actor = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == actingUserId, cancellationToken);
            string actorName = actor != null ? $"{actor.Title} {actor.FullName}".Trim() : "Bölüm Başkanlığı / Dekanlık";
            await _context.ScoreChanges.AddAsync(new ScoreChange
            {
                CourseCode = "BOLOGNA-SYNC",
                ExamTitle = $"{cleanDept} Bologna Müfredat ve ÖÇ Senkronizasyonu",
                StudentNumber = $"SYNC-{DateTime.UtcNow:yyyyMMddHHmm}",
                StudentFullName = cleanDept,
                OldScore = 0,
                NewScore = savedCount,
                OldLetterGrade = "vEski",
                NewLetterGrade = "vYeni",
                Reason = $"Bologna Bilgi Sisteminden {cleanDept} bölümü için {foundCount} ders ve {syncedOutcomesCount} öğrenme çıktısı (ÖÇ) onaylanarak yeni sürüm olarak aktarıldı. Arşivlenmiş geçmiş sınavlar korundu.",
                ChangedByUserId = actingUserId,
                ChangedByUserName = actorName,
                ChangedByRole = actor?.Role.ToString() ?? "AdminInstructor",
                ChangedAt = DateTime.UtcNow
            }, cancellationToken);
            await _context.SaveChangesAsync(cancellationToken);
        }
        catch { }

        string logMsg = $"Bologna'dan {foundCount} ders bulundu, {savedCount} kadarı {targetYear} akademik yılına aktarıldı. (Hatalı: {failedCount}, kapalı/arşiv dönemi nedeniyle atlanan: {lockedSkipped}, Toplam ÖÇ: {syncedOutcomesCount})";
        _logger.LogInformation(logMsg);

        return new BolognaScrapeResult
        {
            Success = savedCount > 0,
            Message = logMsg,
            Department = cleanDept,
            FoundCount = foundCount,
            SavedCount = savedCount,
            FailedCount = failedCount,
            SyncedOutcomesCount = syncedOutcomesCount,
            AddedCoursesCount = addedCoursesCount,
            UpdatedCoursesCount = updatedCoursesCount,
            Courses = scrapedCourses,
            Errors = errors
        };
    }

    /// <summary>
    /// Bologna müfredat sayfasını ayrıştırır. Sayfada her yarıyıl ayrı bir tablodur ve tablo başlığında
    /// "Dönem N" yazar; sütunlar: Dersin Kodu | Ders Adı | AKTS | Tür | Koordinatör.
    /// </summary>
    private List<BolognaScrapedCourseDto> ParseCurriculumHtml(string html, string department)
    {
        var result = new List<BolognaScrapedCourseDto>();
        var seenCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        var doc = new HtmlDocument();
        doc.LoadHtml(html);

        var tables = doc.DocumentNode.SelectNodes("//table");
        if (tables == null) return result;

        foreach (var table in tables)
        {
            // Yarıyıl numarası tablo başlığından ("Dönem 3") okunur; başlık yoksa tablo ders tablosu sayılmaz.
            int? semester = null;
            var headerCells = table.SelectNodes(".//thead//th") ?? table.SelectNodes(".//tr[th]/th");
            if (headerCells != null)
            {
                foreach (var th in headerCells)
                {
                    var text = WebUtility.HtmlDecode(th.InnerText);
                    var m = Regex.Match(text, @"(?:Dönem|Donem|Yarıyıl|Yariyil|Semester)\s*(\d{1,2})", RegexOptions.IgnoreCase);
                    if (m.Success && int.TryParse(m.Groups[1].Value, out int sem) && sem >= 1 && sem <= 12)
                    {
                        semester = sem;
                        break;
                    }
                }
            }
            if (semester == null) continue;

            var rows = table.SelectNodes(".//tr[td]");
            if (rows == null) continue;

            foreach (var row in rows)
            {
                try
                {
                    var cells = row.SelectNodes("./td");
                    if (cells == null || cells.Count < 3) continue;

                    string rawCode = Regex.Replace(WebUtility.HtmlDecode(cells[0].InnerText), @"\s+", "");
                    var codeMatch = Regex.Match(rawCode, @"^([A-ZÇĞİÖŞÜ]{2,5}\d{3,4}|\d{6,8})$", RegexOptions.IgnoreCase);
                    if (!codeMatch.Success) continue;
                    string courseCode = codeMatch.Value.ToUpperInvariant();

                    var nameLink = cells[1].SelectSingleNode(".//a");
                    string courseName = Regex.Replace(WebUtility.HtmlDecode(nameLink?.InnerText ?? cells[1].InnerText), @"\s+", " ").Trim();
                    if (courseName.Length < 2) continue;

                    string? detailId = null;
                    if (nameLink != null)
                    {
                        var onclick = nameLink.GetAttributeValue("onclick", string.Empty);
                        var href = nameLink.GetAttributeValue("href", string.Empty);
                        var idMatch = Regex.Match(onclick + " " + href, @"(?:sDgetir|IDersAyrinti|id=)\s*\(?['""]?(\d{3,9})['""]?\)?", RegexOptions.IgnoreCase);
                        if (idMatch.Success) detailId = idMatch.Groups[1].Value;
                    }

                    // AKTS üçüncü sütundadır; okunamazsa 0 bırakılır (uydurulmaz).
                    int ects = 0;
                    var ectsText = WebUtility.HtmlDecode(cells[2].InnerText).Trim();
                    var ectsMatch = Regex.Match(ectsText, @"\d+");
                    if (ectsMatch.Success && int.TryParse(ectsMatch.Value, out int parsedEcts) && parsedEcts <= 60)
                    {
                        ects = parsedEcts;
                    }

                    string typeText = cells.Count > 3 ? WebUtility.HtmlDecode(cells[3].InnerText) : string.Empty;
                    string courseType = typeText.Contains("Seçmeli", StringComparison.OrdinalIgnoreCase) || typeText.Contains("Secmeli", StringComparison.OrdinalIgnoreCase)
                        ? "Seçmeli"
                        : "Zorunlu";

                    if (!seenCodes.Add(courseCode)) continue;

                    int sem = semester.Value;
                    result.Add(new BolognaScrapedCourseDto
                    {
                        Code = courseCode,
                        Name = courseName,
                        Department = department,
                        AcademicYear = "2026-2027",
                        Semester = (sem % 2 == 1) ? $"Güz ({sem}. Yarıyıl)" : $"Bahar ({sem}. Yarıyıl)",
                        SemesterNumber = sem,
                        CourseType = courseType,
                        Ects = ects,
                        DetailId = detailId
                    });
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("Ders satırı ayrıştırılırken uyarı: {Error}", ex.Message);
                }
            }
        }

        return result;
    }

    /// <summary>
    /// Derslerin öğrenme çıktılarını sınırlı eşzamanlılıkla çeker. Her istek kendi süre sınırına ve yeniden
    /// denemesine sahiptir; bir dersin ÖÇ'si okunamazsa yalnızca o ders boş kalır (ÖÇ uydurulmaz).
    /// </summary>
    private async Task FetchOutcomesForCoursesAsync(
        HttpClient client,
        List<BolognaScrapedCourseDto> courses,
        string programSlug,
        CancellationToken cancellationToken)
    {
        using var semaphore = new SemaphoreSlim(OutcomeConcurrency, OutcomeConcurrency);
        int failed = 0;

        var tasks = courses.Select(async course =>
        {
            course.Outcomes = new List<BolognaScrapedOutcomeDto>();
            if (string.IsNullOrWhiteSpace(course.DetailId)) return;

            await semaphore.WaitAsync(cancellationToken);
            try
            {
                course.Outcomes = await FetchLearningOutcomesAsync(client, course.DetailId!, programSlug, cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                Interlocked.Increment(ref failed);
                _logger.LogWarning("Ders {Code} ({Name}) ÖÇ detayı okunamadı (ÖÇ uydurulmaz, boş bırakıldı): {Error}", course.Code, course.Name, ex.Message);
            }
            finally
            {
                semaphore.Release();
            }
        });

        await Task.WhenAll(tasks);
        if (failed > 0)
        {
            _logger.LogWarning("{Count} dersin öğrenme çıktıları Bologna'dan okunamadı.", failed);
        }
    }

    private async Task<List<BolognaScrapedOutcomeDto>> FetchLearningOutcomesAsync(
        HttpClient client,
        string detailId,
        string programSlug,
        CancellationToken cancellationToken)
    {
        var outcomes = new List<BolognaScrapedOutcomeDto>();
        string url = $"{BolognaBaseUrl}/Home/IDersAyrinti?id={detailId}&lang=tr&programId={programSlug}";

        var page = await FetchHtmlAsync(client, url, OutcomePageTimeout, MaxAttempts, cancellationToken);
        string html = page.Html;
        if (string.IsNullOrWhiteSpace(html))
        {
            return outcomes;
        }

        var doc = new HtmlDocument();
        doc.LoadHtml(html);

        // Yalnızca "DERS ÖĞRENİM ÇIKTILARI" tablosu okunur. Sayfadaki haftalık içerik, yöntem ve
        // ÖÇ–PÇ ilişki tabloları da numaralı satırlar içerdiği için tüm tablolar taranırsa sahte ÖÇ oluşur.
        var outcomeTable = doc.DocumentNode.SelectNodes("//table")?
            .FirstOrDefault(t =>
            {
                string head = WebUtility.HtmlDecode(t.SelectSingleNode(".//tr")?.InnerText ?? string.Empty).ToUpper(new System.Globalization.CultureInfo("tr-TR"));
                return (head.Contains("ÖĞRENİM ÇIKTI") || head.Contains("ÖĞRENME ÇIKTI")) && !head.Contains("PROGRAM");
            });
        var outcomeRows = outcomeTable?.SelectNodes(".//tr[td and count(td) >= 2]");
        if (outcomeRows != null)
        {
            int outcomeIdx = 1;
            foreach (var row in outcomeRows)
            {
                var cells = row.SelectNodes("./td");
                if (cells == null || cells.Count < 2) continue;

                string col0 = WebUtility.HtmlDecode(cells[0].InnerText).Trim();
                string col1 = WebUtility.HtmlDecode(cells[1].InnerText).Trim();

                // Bologna'da çıktı kodları "D.Ö.Ç.1" biçimindedir; bazı derslerde yalnızca sıra numarası bulunur.
                if (Regex.IsMatch(col0, @"(?:D\.?\s*Ö\.?\s*Ç|ÖÇ|^\d{1,2}\.?$)", RegexOptions.IgnoreCase) && col1.Length > 8)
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

    private async Task<string> ResolveTeknolojiProgramSlugAsync(
        HttpClient client,
        string department,
        string? customUrl,
        CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(customUrl))
        {
            var match = Regex.Match(customUrl, @"/Dersler/([^/?&#]+)", RegexOptions.IgnoreCase);
            if (match.Success)
            {
                return match.Groups[1].Value;
            }
        }

        if (TeknolojiFakultesiProgramSlugs.TryGetValue(department, out var slug))
        {
            return slug;
        }

        foreach (var kvp in TeknolojiFakultesiProgramSlugs)
        {
            if (kvp.Key.Contains(department, StringComparison.OrdinalIgnoreCase) ||
                department.Contains(kvp.Key, StringComparison.OrdinalIgnoreCase))
            {
                return kvp.Value;
            }
        }

        try
        {
            string birimUrl = $"{BolognaBaseUrl}/tr/partialBirimListele/?id=lisans";
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(TimeSpan.FromSeconds(10));
            using var response = await client.GetAsync(birimUrl, cts.Token);
            if (response.IsSuccessStatusCode)
            {
                string html = await response.Content.ReadAsStringAsync(cts.Token);
                var doc = new HtmlDocument();
                doc.LoadHtml(html);

                var links = doc.DocumentNode.SelectNodes("//a[@href]");
                if (links != null)
                {
                    foreach (var a in links)
                    {
                        string href = a.GetAttributeValue("href", string.Empty);
                        if (href.Contains("/Dersler/teknoloji-", StringComparison.OrdinalIgnoreCase))
                        {
                            var m = Regex.Match(href, @"/Dersler/(teknoloji-[^/?&#]+)", RegexOptions.IgnoreCase);
                            if (m.Success && m.Groups[1].Value.Contains(NormalizeTurkishSlug(department), StringComparison.OrdinalIgnoreCase))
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
            _logger.LogWarning("Bologna Teknoloji Fakültesi birim listesi sorgulanırken uyarı: {Error}", ex.Message);
        }

        return "teknoloji-bilgisayar_muhendisligi-bilgisayar_muhendisligi-lisans";
    }

    /// <summary>
    /// Tek bir resmi Teknoloji Fakültesi bölümüne çevirir. "Tüm Bölümler" burada kabul edilmez (çağıran taraf
    /// bölümler üzerinde tek tek döner); önceki sürüm bu durumda sessizce "Bilgisayar Mühendisliği"ne düşüyordu.
    /// </summary>
    private static string NormalizeDepartmentName(string? department)
    {
        var official = TechnologyFaculty.ResolveOfficialName(department);
        if (official == null)
        {
            throw new ArgumentException(TechnologyFaculty.IsAllDepartments(department) || string.IsNullOrWhiteSpace(department)
                ? "Bologna işlemi için tek bir bölüm belirtilmelidir (Tüm Bölümler seçimi bölümler üzerinde tek tek işlenir)."
                : $"'{department}' Teknoloji Fakültesi'nin geçerli bir bölümü değildir.");
        }
        return official;
    }

    private static string NormalizeTurkishSlug(string text)
    {
        return text.Trim()
            .Replace("İ", "i").Replace("I", "i").Replace("ı", "i")
            .Replace("Ğ", "g").Replace("ğ", "g")
            .Replace("Ü", "u").Replace("ü", "u")
            .Replace("Ş", "s").Replace("ş", "s")
            .Replace("Ö", "o").Replace("ö", "o")
            .Replace("Ç", "c").Replace("ç", "c")
            .ToLowerInvariant()
            .Split(' ')[0];
    }

    // Bologna sunucusu yavaş ve değişken yanıt veriyor (ölçümde müfredat sayfası 5–25 sn, ders detayı ~3–5 sn).
    private static readonly TimeSpan CurriculumPageTimeout = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan OutcomePageTimeout = TimeSpan.FromSeconds(30);
    private const int MaxAttempts = 2;
    private const int OutcomeConcurrency = 5;

    static BolognaSyncService()
    {
        // Bologna sayfaları başlıkta utf-8 bildirse de içerik windows-1254 (Türkçe) kodlamasıyla gelebiliyor.
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
    }

    private sealed record FetchedPage(string Html, Uri? FinalUri);

    /// <summary>
    /// Sayfayı istek başına süre sınırı ve sınırlı yeniden deneme ile indirir; Türkçe karakterleri doğru çözer.
    /// </summary>
    private async Task<FetchedPage> FetchHtmlAsync(HttpClient client, string url, TimeSpan timeout, int attempts, CancellationToken cancellationToken)
    {
        Exception? last = null;
        for (int attempt = 1; attempt <= attempts; attempt++)
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(timeout);
            try
            {
                using var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cts.Token);
                if ((int)response.StatusCode >= 500 && attempt < attempts)
                {
                    last = new HttpRequestException($"HTTP {(int)response.StatusCode} ({response.ReasonPhrase})");
                    continue;
                }
                if (!response.IsSuccessStatusCode)
                {
                    throw new HttpRequestException($"HTTP {(int)response.StatusCode} ({response.ReasonPhrase}) - {url}");
                }

                var bytes = await response.Content.ReadAsByteArrayAsync(cts.Token);
                return new FetchedPage(DecodeHtml(bytes), response.RequestMessage?.RequestUri);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex) when (ex is TaskCanceledException or HttpRequestException or IOException)
            {
                last = ex is TaskCanceledException ? new TimeoutException($"{timeout.TotalSeconds:0} sn içinde yanıt alınamadı: {url}", ex) : ex;
                _logger.LogInformation("Bologna isteği başarısız ({Attempt}/{Attempts}): {Url} - {Message}", attempt, attempts, url, last.Message);
            }
        }
        throw last ?? new HttpRequestException($"Bologna isteği başarısız: {url}");
    }

    /// <summary>Önce geçerli UTF-8 olarak çözmeyi dener; geçersizse windows-1254 (Türkçe) kullanır.</summary>
    private static string DecodeHtml(byte[] bytes)
    {
        try
        {
            return new UTF8Encoding(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true).GetString(bytes);
        }
        catch (DecoderFallbackException)
        {
            return Encoding.GetEncoding(1254).GetString(bytes);
        }
    }

    /// <summary>
    /// Tarayıcı benzeri başlıklarla HttpClient oluşturur. Sertifika doğrulaması kapatılmaz.
    /// </summary>
    private static string? ResolvePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        return Path.IsPathRooted(path) ? path : Path.Combine(AppContext.BaseDirectory, path);
    }

    private HttpClient CreateBolognaHttpClient()
    {
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = true,
            MaxAutomaticRedirections = 10,
            AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate | DecompressionMethods.Brotli,
            ConnectTimeout = TimeSpan.FromSeconds(20),
            MaxConnectionsPerServer = OutcomeConcurrency + 1,
            PooledConnectionLifetime = TimeSpan.FromMinutes(5)
        };

        HttpMessageHandler pipeline = handler;
        if (_snapshotPath != null || _snapshotRecordPath != null)
        {
            _snapshotHandler = new BolognaSnapshotHandler(handler, _snapshotPath, _snapshotRecordPath);
            pipeline = _snapshotHandler;
        }

        var client = new HttpClient(pipeline)
        {
            // Süre sınırları istek başına FetchHtmlAsync içinde uygulanır.
            Timeout = Timeout.InfiniteTimeSpan
        };

        client.DefaultRequestHeaders.Accept.Clear();
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("text/html"));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/xhtml+xml"));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("*/*", 0.8));
        client.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
        client.DefaultRequestHeaders.TryAddWithoutValidation("Accept-Language", "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7");

        return client;
    }

    /// <summary>
    /// Yönerge 3.2: Okunamayan kısımlar UYDURULMAZ. Bologna'dan öğrenme çıktısı okunamazsa şablon ÖÇ üretilmez;
    /// boş liste döner ve ders önizlemede "ÖÇ okunamadı" olarak bölüm başkanına bildirilir.
    /// </summary>
    private static List<BolognaScrapedOutcomeDto> GenerateVerifiedCourseOutcomes(string code, string name, string department)
    {
        return new List<BolognaScrapedOutcomeDto>();
    }
}
