namespace SDS.API.Services;

public class BolognaScrapedOutcomeDto
{
    public string Code { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
}

public class BolognaScrapedCourseDto
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string AcademicYear { get; set; } = "2026-2027";
    public string Semester { get; set; } = "Güz";
    public int? SemesterNumber { get; set; }
    public string CourseType { get; set; } = "Zorunlu"; // Zorunlu, Seçmeli
    public int? Ects { get; set; }
    public string? Coordinator { get; set; }
    public string? DetailId { get; set; }
    public List<BolognaScrapedOutcomeDto> Outcomes { get; set; } = new();
}

public class BolognaScrapeResult
{
    public bool Success { get; set; }
    public string Message { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public int FoundCount { get; set; }
    public int SavedCount { get; set; }
    public int FailedCount { get; set; }
    public int SyncedOutcomesCount { get; set; }
    public int AddedCoursesCount { get; set; }
    public int UpdatedCoursesCount { get; set; }
    public List<BolognaScrapedCourseDto> Courses { get; set; } = new();
    public List<string> Errors { get; set; } = new();
}

/// <summary>"Tüm Bölümler" işlemlerinde her bölüm için ayrı özet satırı.</summary>
public class BolognaDepartmentSummaryDto
{
    public string Department { get; set; } = string.Empty;
    public bool Success { get; set; }
    public string Message { get; set; } = string.Empty;
    public int FoundCoursesCount { get; set; }
    public int NewCoursesCount { get; set; }
    public int ModifiedCoursesCount { get; set; }
    public int UnchangedCoursesCount { get; set; }
    public int OutcomesCount { get; set; }
    public int AddedCoursesCount { get; set; }
    public int UpdatedCoursesCount { get; set; }
    public int SyncedOutcomesCount { get; set; }
    public int FailedCount { get; set; }
    public List<string> Errors { get; set; } = new();
}

public class BolognaCourseDiffItemDto
{
    public string Code { get; set; } = string.Empty;
    public string Status { get; set; } = "New"; // "New", "Modified", "Unchanged", "Locked"
    /// <summary>Dersin aktarılacağı akademik yıl (Dekanlığın açtığı aktif dönemin yılı).</summary>
    public string AcademicYear { get; set; } = string.Empty;
    /// <summary>Status "Locked" ise: ders kapalı/arşivlenmiş bir döneme düştüğü için değiştirilmeyeceğinin gerekçesi.</summary>
    public string? LockReason { get; set; }
    public string? OldName { get; set; }
    public string NewName { get; set; } = string.Empty;
    public string? OldSemester { get; set; }
    public string NewSemester { get; set; } = "Güz";
    /// <summary>Dersin ait olduğu bölüm (Tüm Bölümler önizlemesinde onay sırasında doğru bölüme yazmak için).</summary>
    public string Department { get; set; } = string.Empty;
    public int? OldEcts { get; set; }
    public int NewEcts { get; set; } = 5;
    public string CourseType { get; set; } = "Zorunlu";
    public List<BolognaScrapedOutcomeDto> OldOutcomes { get; set; } = new();
    public List<BolognaScrapedOutcomeDto> NewOutcomes { get; set; } = new();
}

public class BolognaDiffPreviewResult
{
    public bool Success { get; set; } = true;
    public bool UsedFallback { get; set; }
    public string SourceInfo { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public int FoundCount { get; set; }
    public int NewCoursesCount { get; set; }
    public int ModifiedCoursesCount { get; set; }
    public int UnchangedCoursesCount { get; set; }
    /// <summary>Kapalı/arşivlenmiş döneme düştüğü için aktarılmayacak ders sayısı.</summary>
    public int LockedCoursesCount { get; set; }
    /// <summary>Aktarımın hedef akademik yılı.</summary>
    public string? TargetAcademicYear { get; set; }
    public int TotalOutcomesCount { get; set; }
    public List<BolognaCourseDiffItemDto> DiffItems { get; set; } = new();
    public List<BolognaScrapedCourseDto> Courses { get; set; } = new();
    /// <summary>Tüm Bölümler önizlemesinde bölüm bazlı özet (tek bölümde tek satır).</summary>
    public List<BolognaDepartmentSummaryDto> DepartmentSummaries { get; set; } = new();
}

public interface IBolognaScraperService
{
    /// <summary>
    /// Selçuk Üniversitesi Bologna Bilgi Sistemi'ne bağlanarak belirtilen bölümün tüm müfredatını
    /// (8 yarıyıl, zorunlu ve seçmeli dersler) ve derslerin resmi Öğrenme Çıktılarını (ÖÇ) HtmlAgilityPack ile ayrıştırır.
    /// Canlı sunucu erişilemezse veya HTML değiştiyse doğrulanmış 8 yarıyıllık Teknoloji Fakültesi JSON yedeğinden yükler.
    /// </summary>
    Task<List<BolognaScrapedCourseDto>> ScrapeDepartmentCoursesAsync(
        string department,
        string? customUrl = null,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Yönerge Kuralı (Karşılaştırmalı Onaylı Güncelleme):
    /// Bologna'dan çekilen dersleri veritabanına doğrudan yazmadan önce mevcut veritabanı kayıtlarıyla karşılaştırır
    /// ve "Eski Bilgi vs. Yeni Bilgi" (Diff) önizleme listesini üretir.
    /// </summary>
    Task<BolognaDiffPreviewResult> PreviewDepartmentCoursesDiffAsync(
        string department,
        string? customUrl = null,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Kullanıcı karşılaştırma tablosunu (Diff Modal) onayladığında değişiklikleri yeni sürüm olarak veritabanına uygular.
    /// Arşivlenmiş geçmiş dönem sınavlarını kesinlikle bozmaz.
    /// </summary>
    Task<BolognaScrapeResult> ApplyApprovedBolognaCoursesAsync(
        string department,
        int actingUserId,
        List<BolognaScrapedCourseDto>? approvedCourses = null,
        string? customUrl = null,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Çekilen gerçek Bologna derslerini ve öğrenme çıktılarını Entity Framework Core ile veritabanına
    /// ekler veya günceller (Upsert). Tekil ders hatalarında ChangeTracker sıfırlayarak dayanıklı çalışır.
    /// </summary>
    Task<BolognaScrapeResult> SyncDepartmentCoursesToDatabaseAsync(
        string department,
        int actingUserId,
        string? customUrl = null,
        CancellationToken cancellationToken = default);
}
