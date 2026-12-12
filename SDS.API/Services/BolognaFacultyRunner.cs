using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>
/// "Tüm Bölümler (Teknoloji Fakültesi)" seçildiğinde Bologna işlemlerini fakültenin her geçerli bölümü için
/// SIRAYLA yürütür. Bir bölümde hata olursa (ağ, kaynak, ayrıştırma) sahte veri üretilmez; hata o bölümün
/// özet satırına yazılır ve diğer bölümlerin işlenmesi yarıda kesilmez.
/// </summary>
public static class BolognaFacultyRunner
{
    public const string AllDepartmentsLabel = "Tüm Bölümler (Teknoloji Fakültesi)";

    /// <summary>
    /// İşlenecek bölümleri belirler. Bölüm Başkanı yalnızca kendi bölümü; Dekan için boş veya "Tüm Bölümler" →
    /// fakültenin tüm geçerli bölümleri, aksi halde seçilen tek bölüm.
    /// </summary>
    public static (List<string> Departments, string? Error) ResolveDepartments(User currentUser, string? requested)
    {
        if (currentUser.Role == UserRole.AdminInstructor)
        {
            var own = TechnologyFaculty.ResolveOfficialName(currentUser.Department);
            return own != null
                ? (new List<string> { own }, null)
                : (new List<string>(), $"Bölümünüz ({currentUser.Department}) Teknoloji Fakültesi'nin geçerli bölümleri arasında değil.");
        }

        if (string.IsNullOrWhiteSpace(requested) || TechnologyFaculty.IsAllDepartments(requested))
        {
            return (TechnologyFaculty.DepartmentNames.ToList(), null);
        }

        var official = TechnologyFaculty.ResolveOfficialName(requested);
        return official != null
            ? (new List<string> { official }, null)
            : (new List<string>(), $"'{requested}' Teknoloji Fakültesi'nin geçerli bir bölümü değildir.");
    }

    public static string LabelFor(List<string> departments) =>
        departments.Count == 1 ? departments[0] : AllDepartmentsLabel;

    public static async Task<BolognaDiffPreviewResult> PreviewAsync(
        IBolognaScraperService service,
        List<string> departments,
        string? customUrl,
        ILogger logger,
        CancellationToken ct)
    {
        var combined = new BolognaDiffPreviewResult { Department = LabelFor(departments) };
        var sources = new List<string>();

        foreach (var dept in departments)
        {
            ct.ThrowIfCancellationRequested();
            BolognaDiffPreviewResult r;
            try
            {
                r = await service.PreviewDepartmentCoursesDiffAsync(dept, departments.Count == 1 ? customUrl : null, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Bologna önizleme hatası: {Department}", dept);
                r = new BolognaDiffPreviewResult { Success = false, Department = dept, Message = $"{dept}: {ex.Message}" };
            }

            combined.DepartmentSummaries.Add(new BolognaDepartmentSummaryDto
            {
                Department = dept,
                Success = r.Success,
                Message = r.Message,
                FoundCoursesCount = r.FoundCount,
                NewCoursesCount = r.NewCoursesCount,
                ModifiedCoursesCount = r.ModifiedCoursesCount,
                UnchangedCoursesCount = r.UnchangedCoursesCount,
                OutcomesCount = r.TotalOutcomesCount,
                Errors = r.Success ? new List<string>() : new List<string> { r.Message }
            });

            if (!r.Success) continue;

            combined.FoundCount += r.FoundCount;
            combined.NewCoursesCount += r.NewCoursesCount;
            combined.ModifiedCoursesCount += r.ModifiedCoursesCount;
            combined.UnchangedCoursesCount += r.UnchangedCoursesCount;
            combined.TotalOutcomesCount += r.TotalOutcomesCount;
            combined.DiffItems.AddRange(r.DiffItems);
            combined.Courses.AddRange(r.Courses.Select(c =>
            {
                if (string.IsNullOrWhiteSpace(c.Department)) c.Department = dept;
                return c;
            }));
            if (!string.IsNullOrWhiteSpace(r.SourceInfo)) sources.Add(r.SourceInfo);
        }

        int ok = combined.DepartmentSummaries.Count(x => x.Success);
        int failed = combined.DepartmentSummaries.Count - ok;
        combined.Success = ok > 0;
        combined.SourceInfo = sources.Distinct().FirstOrDefault() ?? string.Empty;
        combined.Message = departments.Count == 1
            ? combined.DepartmentSummaries[0].Message
            : $"{combined.Department}: {departments.Count} bölümün {ok} tanesinden {combined.FoundCount} ders ve {combined.TotalOutcomesCount} ÖÇ çekildi " +
              $"({combined.NewCoursesCount} yeni, {combined.ModifiedCoursesCount} güncellenen, {combined.UnchangedCoursesCount} değişmeyen)." +
              (failed > 0 ? $" {failed} bölümde hata oluştu: " + string.Join(" | ", combined.DepartmentSummaries.Where(x => !x.Success).Select(x => x.Message)) : "");
        return combined;
    }

    /// <summary>Onaylanan (veya yeniden çekilen) dersleri bölüm bölüm uygular.</summary>
    public static async Task<(List<BolognaDepartmentSummaryDto> Summaries, string Message)> ApplyAsync(
        IBolognaScraperService service,
        List<string> departments,
        int actingUserId,
        List<BolognaScrapedCourseDto>? approvedCourses,
        bool syncWithoutPreview,
        string? customUrl,
        ILogger logger,
        CancellationToken ct)
    {
        var summaries = new List<BolognaDepartmentSummaryDto>();

        foreach (var dept in departments)
        {
            ct.ThrowIfCancellationRequested();
            var summary = new BolognaDepartmentSummaryDto { Department = dept };
            try
            {
                BolognaScrapeResult r;
                if (syncWithoutPreview)
                {
                    r = await service.SyncDepartmentCoursesToDatabaseAsync(dept, actingUserId, departments.Count == 1 ? customUrl : null, ct);
                }
                else
                {
                    List<BolognaScrapedCourseDto>? forDept = null;
                    if (approvedCourses != null)
                    {
                        // Çok bölümlü onayda her ders kendi bölümüne yazılır; bölümü belirtilmemiş ders tek bölümlü işlemde o bölüme aittir
                        forDept = approvedCourses
                            .Where(c => TechnologyFaculty.ResolveOfficialName(c.Department) == dept ||
                                        (departments.Count == 1 && string.IsNullOrWhiteSpace(c.Department)))
                            .ToList();
                        if (forDept.Count == 0)
                        {
                            summary.Success = true;
                            summary.Message = $"{dept}: onaylanan değişiklik yok.";
                            summaries.Add(summary);
                            continue;
                        }
                    }
                    r = await service.ApplyApprovedBolognaCoursesAsync(dept, actingUserId, forDept, departments.Count == 1 ? customUrl : null, ct);
                }

                summary.Success = r.Success || (r.FoundCount > 0 && r.FailedCount == 0);
                summary.Message = r.Message;
                summary.FoundCoursesCount = r.FoundCount;
                summary.AddedCoursesCount = r.AddedCoursesCount;
                summary.UpdatedCoursesCount = r.UpdatedCoursesCount;
                summary.SyncedOutcomesCount = r.SyncedOutcomesCount;
                summary.FailedCount = r.FailedCount;
                summary.Errors = r.Errors;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Bologna uygulama hatası: {Department}", dept);
                summary.Success = false;
                summary.Message = ex is BolognaSourceUnavailableException ? ex.Message : $"{dept}: {ex.Message}";
                summary.Errors = new List<string> { summary.Message };
            }
            summaries.Add(summary);
        }

        string message = string.Join(" ", summaries.Select(x => x.Success
            ? $"{x.Department}: {x.FoundCoursesCount} ders işlendi ({x.AddedCoursesCount} eklendi, {x.UpdatedCoursesCount} güncellendi), {x.SyncedOutcomesCount} ÖÇ eklendi/güncellendi{(x.FailedCount > 0 ? $", {x.FailedCount} ders hatalı" : "")}."
            : $"{x.Department}: HATA – {x.Message}"));
        return (summaries, message);
    }
}
