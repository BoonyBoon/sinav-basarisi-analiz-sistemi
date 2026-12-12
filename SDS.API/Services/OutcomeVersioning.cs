using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;

namespace SDS.API.Services;

public enum OutcomeUpsertResult
{
    Unchanged,
    Added,
    UpdatedInPlace,
    NewVersion
}

/// <summary>
/// Bologna öğrenme çıktısı güncellemelerini eski kayıtları bozmadan uygular (Yönerge 2 & 6, Kabul 3).
/// - Aynı kodlu aktif çıktı yoksa eklenir.
/// - Tanım aynıysa değişiklik yapılmaz.
/// - Tanım değiştiyse ve çıktı hiçbir sınavda eşleştirilmemişse yerinde güncellenir.
/// - Tanım değiştiyse ve çıktı sınavlarda kullanılmışsa eski sürüm pasifleştirilir, yeni sürüm eklenir.
/// </summary>
public static class OutcomeVersioning
{
    public static async Task<OutcomeUpsertResult> UpsertAsync(
        AppDbContext db,
        int courseId,
        string code,
        string description,
        CancellationToken cancellationToken = default)
    {
        var cleanCode = code.Trim().ToUpperInvariant();
        var cleanDesc = description.Trim();

        var candidates = await db.LearningOutcomes
            .Where(l => l.CourseId == courseId && l.IsActive)
            .ToListAsync(cancellationToken);
        var active = candidates.FirstOrDefault(l => l.Code.Equals(cleanCode, StringComparison.OrdinalIgnoreCase));

        // Aynı istekte daha önce eklenmiş (henüz kaydedilmemiş) kayıtları da dikkate al
        active ??= db.ChangeTracker.Entries<LearningOutcome>()
            .Where(e => e.State == EntityState.Added && e.Entity.CourseId == courseId && e.Entity.IsActive)
            .Select(e => e.Entity)
            .FirstOrDefault(l => l.Code.Equals(cleanCode, StringComparison.OrdinalIgnoreCase));

        if (active == null)
        {
            await db.LearningOutcomes.AddAsync(new LearningOutcome
            {
                CourseId = courseId,
                Code = cleanCode,
                Description = cleanDesc,
                Version = 1,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            }, cancellationToken);
            return OutcomeUpsertResult.Added;
        }

        if (string.Equals(active.Description.Trim(), cleanDesc, StringComparison.Ordinal))
        {
            return OutcomeUpsertResult.Unchanged;
        }

        bool isUsedInExams = active.Id > 0 && await db.OutcomeQuestionMappings
            .AnyAsync(m => m.LearningOutcomeId == active.Id, cancellationToken);

        if (!isUsedInExams)
        {
            active.Description = cleanDesc;
            return OutcomeUpsertResult.UpdatedInPlace;
        }

        active.IsActive = false;
        active.SupersededAt = DateTime.UtcNow;
        await db.LearningOutcomes.AddAsync(new LearningOutcome
        {
            CourseId = courseId,
            Code = active.Code,
            Description = cleanDesc,
            Version = active.Version + 1,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        }, cancellationToken);
        return OutcomeUpsertResult.NewVersion;
    }
}
