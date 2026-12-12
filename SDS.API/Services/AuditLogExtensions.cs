using SDS.API.Data;
using SDS.API.Entities;

namespace SDS.API.Services;

public static class AuditLogExtensions
{
    /// <summary>Denetim kaydını bağlama ekler; kayıt, çağıranın SaveChangesAsync çağrısıyla aynı işlemde yazılır.</summary>
    public static async Task AddAuditAsync(
        this AppDbContext db,
        User? actor,
        string action,
        string entityType,
        string? entityId,
        string? oldValue = null,
        string? newValue = null,
        string? reason = null,
        string? courseCode = null,
        string? department = null,
        string? ipAddress = null)
    {
        await db.AuditLogs.AddAsync(new AuditLog
        {
            CreatedAt = DateTime.UtcNow,
            UserId = actor?.Id,
            UserName = Cut(actor != null ? $"{actor.Title} {actor.FullName}".Trim() : "Sistem", 150)!,
            UserRole = actor?.Role.ToString() ?? "System",
            Action = Cut(action, 100)!,
            EntityType = Cut(entityType, 100)!,
            EntityId = Cut(entityId, 100),
            CourseCode = Cut(courseCode, 50),
            Department = Cut(department, 150),
            OldValue = Cut(oldValue, 4000),
            NewValue = Cut(newValue, 4000),
            Reason = Cut(reason, 1000),
            IpAddress = Cut(ipAddress, 64)
        });
    }

    private static string? Cut(string? value, int max) =>
        value == null ? null : (value.Length > max ? value[..max] : value);
}
