using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>
/// Kapatılmış veya arşivlenmiş dönemlerdeki sınavlarda değişiklik yapılmasını engeller (Yönerge 2 ve 6, Kabul 7).
/// Ders, AcademicYear + Semester ("Güz (3. Yarıyıl)" gibi) ile bir döneme bağlanır.
/// </summary>
public static class TermGuard
{
    /// <summary>Dersin bağlı olduğu dönemi bellekteki dönem listesinden bulur (dönem kaydı yoksa null).</summary>
    public static AcademicTerm? Match(IEnumerable<AcademicTerm> terms, string? academicYear, string? semester)
    {
        if (string.IsNullOrWhiteSpace(academicYear) || string.IsNullOrWhiteSpace(semester)) return null;
        string year = academicYear.Trim();
        string sem = semester.Trim();
        return terms.FirstOrDefault(t =>
            t.AcademicYear == year &&
            sem.StartsWith(t.Semester.Trim(), StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Kilitli dönem için kullanıcıya gösterilecek gerekçe; açık dönemde null.</summary>
    public static string? LockMessage(AcademicTerm? term) => term?.Status switch
    {
        "Archived" => $"{term.AcademicYear} {term.Semester} dönemi arşivlenmiştir; bu dönemin sınav ve notları salt okunurdur.",
        "Closed" => $"{term.AcademicYear} {term.Semester} dönemi Dekanlık tarafından kapatılmıştır; yeni sınav veya not değişikliği yapılamaz.",
        _ => null
    };

    public static async Task<AcademicTerm?> FindTermAsync(AppDbContext db, Course course)
    {
        if (string.IsNullOrWhiteSpace(course.AcademicYear) || string.IsNullOrWhiteSpace(course.Semester)) return null;
        var terms = await db.AcademicTerms.AsNoTracking()
            .Where(t => t.AcademicYear == course.AcademicYear)
            .ToListAsync();
        return Match(terms, course.AcademicYear, course.Semester);
    }

    /// <summary>Dönem kaydı yoksa (eski veriler) kilitli sayılmaz.</summary>
    public static async Task<string?> GetLockReasonAsync(AppDbContext db, Course course) =>
        LockMessage(await FindTermAsync(db, course));

    /// <summary>
    /// Bologna aktarımının hedef akademik yılı: Dekanlığın açtığı en güncel aktif dönemin yılı.
    /// Aktif dönem yoksa null (Yönerge 2: dönemleri Dekanlık açar; ders aktarımı açık bir döneme yapılır).
    /// </summary>
    public static async Task<string?> GetActiveAcademicYearAsync(AppDbContext db, CancellationToken ct = default)
    {
        var active = await db.AcademicTerms.AsNoTracking()
            .Where(t => t.Status == "Active")
            .ToListAsync(ct);
        return active
            .OrderByDescending(t => t.AcademicYear, StringComparer.Ordinal)
            .ThenByDescending(t => t.CreatedAt)
            .FirstOrDefault()?.AcademicYear;
    }
}
