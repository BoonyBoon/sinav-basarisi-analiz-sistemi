using System.Text;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

/// <summary>
/// İşlem kayıtları (Teslim Gereksinimleri 8): görüntüleme, filtreleme ve CSV indirme.
/// Yetki hiyerarşisi:
///  - Dekanlık: fakültedeki tüm kullanıcıların işlemleri,
///  - Bölüm Başkanlığı: kendi bölümündeki kullanıcıların ve derslerin işlemleri,
///  - Öğretim elemanı: kendi işlemleri ve derslerine atadığı yardımcı öğretim elemanlarının o derslerdeki işlemleri,
///  - Yardımcı öğretim elemanı: yalnızca kendi işlemleri.
/// Her kayıt işlemi yapan kullanıcının kendi kimliğiyle tutulur (yardımcının işlemi yardımcı adına yazılır).
/// Genel işlem kayıtları (AuditLogs) ile not değişikliği kayıtları (ScoreChanges) tek listede birleştirilir.
/// </summary>
[ApiController]
[Route("api/audit-logs")]
public class AuditLogsController : ControllerBase
{
    private const int MaxRowsPerSource = 5000;
    private readonly AppDbContext _context;

    public AuditLogsController(AppDbContext context)
    {
        _context = context;
    }

    public class AuditLogRow
    {
        public string Id { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public int? UserId { get; set; }
        public string UserName { get; set; } = string.Empty;
        public string UserRole { get; set; } = string.Empty;
        public string Action { get; set; } = string.Empty;
        public string EntityType { get; set; } = string.Empty;
        public string? EntityId { get; set; }
        public string? CourseCode { get; set; }
        public string? Department { get; set; }
        public string? OldValue { get; set; }
        public string? NewValue { get; set; }
        public string? Reason { get; set; }
        public string? IpAddress { get; set; }
    }

    public class AuditLogQuery
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? UserId { get; set; }
        public string? Action { get; set; }
        public string? CourseCode { get; set; }
        public string? Search { get; set; }
        public int Page { get; set; } = 1;
        public int PageSize { get; set; } = 50;
    }

    [HttpGet]
    public async Task<IActionResult> Get([FromQuery] AuditLogQuery query)
    {
        var user = await CurrentUserResolver.ResolveAsync(HttpContext, _context);
        if (user == null) return Unauthorized();

        var (rows, scopeLabel) = await LoadScopedAsync(user, query);
        int pageSize = Math.Clamp(query.PageSize, 10, 200);
        int page = Math.Max(1, query.Page);

        return Ok(new
        {
            scope = scopeLabel,
            total = rows.Count,
            page,
            pageSize,
            items = rows.Skip((page - 1) * pageSize).Take(pageSize).ToList(),
            // Filtre listeleri yalnızca kullanıcının görebildiği kayıtlardan üretilir
            actions = rows.Select(r => r.Action).Distinct().OrderBy(a => a).ToList(),
            users = rows.Where(r => r.UserId.HasValue)
                .GroupBy(r => r.UserId!.Value)
                .Select(g => new { id = g.Key, name = g.First().UserName, role = g.First().UserRole })
                .OrderBy(u => u.name)
                .ToList(),
            courses = rows.Where(r => !string.IsNullOrWhiteSpace(r.CourseCode)).Select(r => r.CourseCode!).Distinct().OrderBy(c => c).ToList()
        });
    }

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] AuditLogQuery query)
    {
        var user = await CurrentUserResolver.ResolveAsync(HttpContext, _context);
        if (user == null) return Unauthorized();

        var (rows, _) = await LoadScopedAsync(user, query);

        static string Csv(string? v)
        {
            if (string.IsNullOrEmpty(v)) return string.Empty;
            // CSV/Excel formül enjeksiyonuna karşı (=, +, -, @ ile başlayan hücreler)
            if ("=+-@".Contains(v[0])) v = "'" + v;
            return v.Contains(';') || v.Contains('"') || v.Contains('\n') || v.Contains('\r')
                ? "\"" + v.Replace("\"", "\"\"") + "\""
                : v;
        }

        var sb = new StringBuilder();
        sb.AppendLine("Tarih;Kullanıcı;Rol;İşlem;Kayıt Türü;Kayıt No;Ders;Bölüm;Önceki Değer;Yeni Değer;Gerekçe;IP");
        foreach (var r in rows)
        {
            sb.AppendLine(string.Join(";", new[]
            {
                r.CreatedAt.ToLocalTime().ToString("dd.MM.yyyy HH:mm:ss"),
                Csv(r.UserName), Csv(r.UserRole), Csv(r.Action), Csv(r.EntityType), Csv(r.EntityId),
                Csv(r.CourseCode), Csv(r.Department), Csv(r.OldValue), Csv(r.NewValue), Csv(r.Reason), Csv(r.IpAddress)
            }));
        }

        // Excel'in Türkçe karakterleri doğru açması için UTF-8 BOM
        var bytes = Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
        await _context.AddAuditAsync(user, "AuditLogExported", "AuditLog", null,
            newValue: $"{rows.Count} kayıt indirildi", department: user.Department,
            ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return File(bytes, "text/csv; charset=utf-8", $"islem_kayitlari_{DateTime.Now:yyyyMMdd_HHmm}.csv");
    }

    private async Task<(List<AuditLogRow> Rows, string ScopeLabel)> LoadScopedAsync(User user, AuditLogQuery q)
    {
        DateTime? fromUtc = q.From?.ToUniversalTime();
        // "Bitiş" günü dahil olsun
        DateTime? toUtc = q.To.HasValue ? q.To.Value.Date.AddDays(1).ToUniversalTime() : null;

        var auditQuery = _context.AuditLogs.AsNoTracking().AsQueryable();
        var scoreQuery = _context.ScoreChanges.AsNoTracking().AsQueryable();
        if (fromUtc.HasValue)
        {
            auditQuery = auditQuery.Where(a => a.CreatedAt >= fromUtc.Value);
            scoreQuery = scoreQuery.Where(s => s.ChangedAt >= fromUtc.Value);
        }
        if (toUtc.HasValue)
        {
            auditQuery = auditQuery.Where(a => a.CreatedAt < toUtc.Value);
            scoreQuery = scoreQuery.Where(s => s.ChangedAt < toUtc.Value);
        }

        // Ders kodu → bölüm (not değişikliği kayıtlarında bölüm alanı yoktur)
        var courseDepartments = (await _context.Courses.AsNoTracking()
                .Select(c => new { c.Code, c.Department })
                .ToListAsync())
            .GroupBy(c => c.Code, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First().Department, StringComparer.OrdinalIgnoreCase);

        string scopeLabel;
        // Kapsam filtreleri (önce veritabanında daraltılır, sonra bellekte kesinleştirilir)
        Func<AuditLogRow, bool> inScope;
        switch (user.Role)
        {
            case UserRole.Admin:
                scopeLabel = "Fakültedeki tüm kullanıcıların işlemleri";
                inScope = _ => true;
                break;

            case UserRole.AdminInstructor:
            {
                string dept = (user.Department ?? string.Empty).Trim();
                var deptUserIds = (await _context.Users.AsNoTracking()
                        .Where(u => u.Department == dept)
                        .Select(u => u.Id)
                        .ToListAsync())
                    .ToHashSet();
                deptUserIds.Add(user.Id);
                var deptCourseCodes = courseDepartments.Where(kv => CourseAccess.IsSameDepartment(kv.Value, dept)).Select(kv => kv.Key)
                    .ToHashSet(StringComparer.OrdinalIgnoreCase);
                scopeLabel = $"{dept} bölümündeki kullanıcıların ve derslerin işlemleri";
                inScope = r =>
                    (r.UserId.HasValue && deptUserIds.Contains(r.UserId.Value)) ||
                    CourseAccess.IsSameDepartment(r.Department, dept) ||
                    (!string.IsNullOrWhiteSpace(r.CourseCode) && deptCourseCodes.Contains(r.CourseCode));
                break;
            }

            case UserRole.Instructor:
            {
                var myCourses = await _context.Courses.AsNoTracking()
                    .Where(c => c.IsInstructorAssigned && c.InstructorId == user.Id)
                    .Select(c => new { c.Code, c.AssistantInstructorId })
                    .ToListAsync();
                var myCourseCodes = myCourses.Select(c => c.Code).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var myAssistantIds = myCourses.Where(c => c.AssistantInstructorId.HasValue).Select(c => c.AssistantInstructorId!.Value).ToHashSet();
                scopeLabel = "Kendi işlemleriniz ve derslerinize atadığınız yardımcı öğretim elemanlarının işlemleri";
                auditQuery = auditQuery.Where(a => a.UserId == user.Id || (a.UserId != null && myAssistantIds.Contains(a.UserId.Value)));
                scoreQuery = scoreQuery.Where(s => s.ChangedByUserId == user.Id || myAssistantIds.Contains(s.ChangedByUserId));
                inScope = r =>
                    r.UserId == user.Id ||
                    (r.UserId.HasValue && myAssistantIds.Contains(r.UserId.Value) &&
                     !string.IsNullOrWhiteSpace(r.CourseCode) && myCourseCodes.Contains(r.CourseCode));
                break;
            }

            default:
                scopeLabel = "Kendi işlemleriniz";
                auditQuery = auditQuery.Where(a => a.UserId == user.Id);
                scoreQuery = scoreQuery.Where(s => s.ChangedByUserId == user.Id);
                inScope = r => r.UserId == user.Id;
                break;
        }

        var audits = await auditQuery.OrderByDescending(a => a.CreatedAt).Take(MaxRowsPerSource).ToListAsync();
        var scores = await scoreQuery.OrderByDescending(s => s.ChangedAt).Take(MaxRowsPerSource).ToListAsync();

        var rows = audits.Select(a => new AuditLogRow
        {
            Id = "A" + a.Id,
            CreatedAt = DateTime.SpecifyKind(a.CreatedAt, DateTimeKind.Utc),
            UserId = a.UserId,
            UserName = a.UserName,
            UserRole = a.UserRole,
            Action = a.Action,
            EntityType = a.EntityType,
            EntityId = a.EntityId,
            CourseCode = a.CourseCode,
            Department = a.Department ?? (a.CourseCode != null && courseDepartments.TryGetValue(a.CourseCode, out var d) ? d : null),
            OldValue = a.OldValue,
            NewValue = a.NewValue,
            Reason = a.Reason,
            IpAddress = a.IpAddress
        }).Concat(scores
            // Eski sürümde dekan devri vb. işlemler not tablosuna sahte ders koduyla yazılıyordu; onlar AuditLogs'ta da var
            .Where(s => s.CourseCode is not ("DEKANLIK" or "BOLUM-BSK" or "BOLOGNA-SYNC"))
            .Select(s => new AuditLogRow
            {
                Id = "S" + s.Id,
                CreatedAt = DateTime.SpecifyKind(s.ChangedAt, DateTimeKind.Utc),
                UserId = s.ChangedByUserId == 0 ? null : s.ChangedByUserId,
                UserName = s.ChangedByUserName,
                UserRole = s.ChangedByRole,
                Action = "GradeChanged",
                EntityType = "StudentExamResult",
                EntityId = $"{s.StudentNumber}{(s.QuestionNumber.HasValue ? $" / S{s.QuestionNumber}" : "")}",
                CourseCode = s.CourseCode,
                Department = courseDepartments.TryGetValue(s.CourseCode, out var d) ? d : null,
                OldValue = $"{s.OldScore:0.##}{(string.IsNullOrEmpty(s.OldLetterGrade) ? "" : $" ({s.OldLetterGrade})")}",
                NewValue = $"{s.NewScore:0.##}{(string.IsNullOrEmpty(s.NewLetterGrade) ? "" : $" ({s.NewLetterGrade})")} — {s.ExamTitle}, {s.StudentFullName}",
                Reason = s.Reason
            }))
            .Where(inScope);

        if (q.UserId.HasValue) rows = rows.Where(r => r.UserId == q.UserId);
        if (!string.IsNullOrWhiteSpace(q.Action)) rows = rows.Where(r => string.Equals(r.Action, q.Action, StringComparison.OrdinalIgnoreCase));
        if (!string.IsNullOrWhiteSpace(q.CourseCode)) rows = rows.Where(r => string.Equals(r.CourseCode, q.CourseCode.Trim(), StringComparison.OrdinalIgnoreCase));
        if (!string.IsNullOrWhiteSpace(q.Search))
        {
            var term = q.Search.Trim();
            rows = rows.Where(r =>
                (r.UserName?.Contains(term, StringComparison.OrdinalIgnoreCase) ?? false) ||
                (r.OldValue?.Contains(term, StringComparison.OrdinalIgnoreCase) ?? false) ||
                (r.NewValue?.Contains(term, StringComparison.OrdinalIgnoreCase) ?? false) ||
                (r.Reason?.Contains(term, StringComparison.OrdinalIgnoreCase) ?? false) ||
                (r.EntityId?.Contains(term, StringComparison.OrdinalIgnoreCase) ?? false) ||
                (r.CourseCode?.Contains(term, StringComparison.OrdinalIgnoreCase) ?? false));
        }

        return (rows.OrderByDescending(r => r.CreatedAt).ToList(), scopeLabel);
    }
}
