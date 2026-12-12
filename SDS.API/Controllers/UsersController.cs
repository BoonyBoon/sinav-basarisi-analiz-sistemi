using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class UsersController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IEmailService _emailService;
    private readonly IJwtService _jwtService;
    private readonly ILogger<UsersController> _logger;

    public UsersController(
        AppDbContext context,
        IEmailService emailService,
        IJwtService jwtService,
        ILogger<UsersController> logger)
    {
        _context = context;
        _emailService = emailService;
        _jwtService = jwtService;
        _logger = logger;
    }

    [HttpGet]
    public async Task<ActionResult<IEnumerable<object>>> GetUsers()
    {
        var requester = await GetAuthenticatedUserAsync();
        if (requester == null || (requester.Role != UserRole.Admin && requester.Role != UserRole.AdminInstructor))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Kullanıcı listesi yalnızca Dekanlık ve Bölüm Başkanlığına açıktır." });
        }
        // Bölüm Başkanı yalnızca kendi bölümünün kullanıcılarını görür (Kabul 1)
        string? requesterDept = requester.Role == UserRole.AdminInstructor ? requester.Department?.Trim() : null;
        // Veritabanındaki (MS SQL Server - Users tablosu) gerçek kullanıcı kayıtlarını birebir döner
        var users = await _context.Users
            .AsNoTracking()
            .Where(u => u.Username != "admin" && u.Email != "admin@selcuk.edu.tr")
            .Where(u => requesterDept == null || u.Department == requesterDept)
            .OrderByDescending(u => u.CreatedAt)
            .Select(u => new
            {
                u.Id,
                u.Username,
                u.Email,
                u.FullName,
                u.Title,
                u.Department,
                Role = u.Role.ToString(),
                u.IsActive,
                u.IsProtected,
                u.MustChangePassword,
                u.CreatedAt
            })
            .ToListAsync();

        return Ok(users);
    }

    [HttpPut("{id}/toggle-status")]
    [HttpPatch("{id}/toggle-status")]
    public async Task<IActionResult> ToggleUserStatus(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlem yalnızca Admin ve AdminInstructor rollerine açıktır." });
        }

        var user = await _context.Users.FindAsync(id);
        if (user == null) return NotFound(new { message = "Kullanıcı bulunamadı." });

        if (user.IsProtected)
        {
            return BadRequest(new { message = "Dekanlık (Sistem Yöneticisi) hesabı pasife alınamaz veya silinemez." });
        }

        if (currentUser != null && currentUser.Role == UserRole.AdminInstructor && user.Role != UserRole.Instructor)
        {
            return BadRequest(new { message = "Bölüm Başkanı yalnızca öğretim üyelerinin (Instructor) durumunu değiştirebilir." });
        }

        if (currentUser!.Role == UserRole.AdminInstructor && !CourseAccess.IsSameDepartment(user.Department, currentUser.Department))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bölüm Başkanı yalnızca kendi bölümündeki öğretim elemanlarının durumunu değiştirebilir." });
        }

        user.IsActive = !user.IsActive;
        user.UpdatedAt = DateTime.UtcNow;
        await _context.AddAuditAsync(currentUser, user.IsActive ? "UserActivated" : "UserDeactivated", "User", user.Id.ToString(),
            oldValue: user.IsActive ? "Pasif" : "Aktif", newValue: user.IsActive ? "Aktif" : "Pasif",
            department: user.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new 
        { 
            message = $"Kullanıcı durumu başarıyla {(user.IsActive ? "aktif" : "pasif")} yapıldı.", 
            id = user.Id, 
            isActive = user.IsActive 
        });
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> DeleteUser(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || (currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Kullanıcı silme yetkisi Dekanlık ve Bölüm Başkanlığına aittir." });
        }

        var user = await _context.Users.FindAsync(id);
        if (user == null) return NotFound(new { message = "Kullanıcı bulunamadı." });

        if (user.IsProtected || user.Role == UserRole.Admin)
        {
            return BadRequest(new { message = "Dekanlık hesabı silinemez." });
        }

        if (currentUser.Role == UserRole.AdminInstructor &&
            (!CourseAccess.IsSameDepartment(user.Department, currentUser.Department) ||
             (user.Role != UserRole.Instructor && user.Role != UserRole.AssistantInstructor)))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bölüm Başkanı yalnızca kendi bölümündeki öğretim elemanlarını silebilir." });
        }

        // Veri bütünlüğü: ders, sınav veya not geçmişi olan kullanıcı silinmez (dersleri/sınavları ile birlikte silinmesi
        // geçmiş sonuçları yok ediyordu). Bu durumda hesap pasife alınmalıdır.
        bool hasHistory = await _context.Courses.AnyAsync(c => c.InstructorId == user.Id || c.AssistantInstructorId == user.Id)
                          || await _context.Exams.AnyAsync(e => e.CreatedById == user.Id)
                          || await _context.ScoreChanges.AnyAsync(s => s.ChangedByUserId == user.Id);
        if (hasHistory)
        {
            return BadRequest(new
            {
                message = $"{user.FullName} adına kayıtlı ders, sınav veya not değişikliği geçmişi bulunduğu için hesap silinemez. Geçmiş kayıtları korumak için hesabı pasife alınız."
            });
        }

        var resetRequests = _context.PasswordResetRequests
            .Where(r => r.UserId == user.Id || r.ApprovedByUserId == user.Id);
        _context.PasswordResetRequests.RemoveRange(resetRequests);

        _context.Users.Remove(user);
        await _context.AddAuditAsync(currentUser, "UserDeleted", "User", user.Id.ToString(),
            oldValue: $"{user.FullName} <{user.Email}> ({user.Role}, {user.Department})",
            department: user.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new { message = "Kullanıcı başarıyla silindi." });
    }

    /// <summary>
    /// Dekanlık Yetkisini Devret (Transfer Admin Role):
    /// Mevcut Dekan (Role.Admin), sistemdeki başka bir öğretim üyesine (Instructor) dekanlık yetkisini devreder.
    /// Yetki devredildiği anda eski dekanın hesabı standart 'Öğretim Üyesi' (Instructor) rolüne düşer.
    /// </summary>
    [HttpPost("transfer-dean-role")]
    [HttpPut("transfer-admin")]
    public async Task<IActionResult> TransferDeanRole([FromBody] TransferDeanRoleRequestDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (!IsCallerAdmin(currentUser) || currentUser == null)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Yalnızca mevcut Dekan (Admin) dekanlık yetkisini başka bir öğretim üyesine devredebilir."
            });
        }

        if (request == null || request.TargetUserId <= 0)
        {
            return BadRequest(new { message = "Devredilecek öğretim üyesi seçilmelidir." });
        }

        if (request.TargetUserId == currentUser.Id)
        {
            return BadRequest(new { message = "Dekanlık yetkisi zaten sizin hesabınızda bulunmaktadır." });
        }

        var targetUser = await _context.Users.FindAsync(request.TargetUserId);
        if (targetUser == null || !targetUser.IsActive)
        {
            return BadRequest(new { message = "Yetki devredilecek aktif öğretim üyesi sistemde bulunamadı." });
        }

        var allAdmins = await _context.Users.Where(u => u.Role == UserRole.Admin).ToListAsync();
        foreach (var adminUser in allAdmins)
        {
            adminUser.Role = UserRole.Instructor;
            adminUser.IsProtected = false;
            adminUser.UpdatedAt = DateTime.UtcNow;
        }

        currentUser.Role = UserRole.Instructor;
        currentUser.IsProtected = false;
        currentUser.UpdatedAt = DateTime.UtcNow;

        targetUser.Role = UserRole.Admin;
        targetUser.IsProtected = true;
        targetUser.UpdatedAt = DateTime.UtcNow;

        string oldDeanName = $"{currentUser.Title} {currentUser.FullName}".Trim();
        string newDeanName = $"{targetUser.Title} {targetUser.FullName}".Trim();

        // Otomatik Bildirimler (Yeni Dekan & Eski Dekan)
        await _context.Notifications.AddRangeAsync(
            new Notification
            {
                UserId = targetUser.Id,
                Title = "Dekanlık Yetkisi Size Devredildi",
                Message = $"Teknoloji Fakültesi Dekanlık (Admin) yetkisi {oldDeanName} tarafından tarafınıza devredildi.",
                Type = "DeanTransfer",
                IsRead = false,
                RelatedUrl = "/admin",
                CreatedAt = DateTime.UtcNow
            },
            new Notification
            {
                UserId = currentUser.Id,
                Title = "Dekanlık Yetki Devri Tamamlandı",
                Message = $"Dekanlık yetkiniz {newDeanName} hocamıza devredildi. Hesabınız Öğretim Üyesi (Instructor) rolüne güncellendi.",
                Type = "DeanTransfer",
                IsRead = false,
                RelatedUrl = "/",
                CreatedAt = DateTime.UtcNow
            }
        );

        await _context.AddAuditAsync(currentUser, "DeanRoleTransferred", "User", targetUser.Id.ToString(),
            oldValue: $"Dekan: {oldDeanName} (#{currentUser.Id})", newValue: $"Dekan: {newDeanName} (#{targetUser.Id}); eski dekan Instructor rolüne düştü",
            reason: request.Reason, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

        await _context.SaveChangesAsync();

        // Eski dekanın yeni (Instructor) rolüyle güncel JWT token'ını üret
        var updatedToken = _jwtService.GenerateToken(currentUser).Token;

        return Ok(new
        {
            message = $"Dekanlık yetkisi başarıyla {newDeanName} ({targetUser.Email}) hocamıza devredildi. Hesabınız standart 'Öğretim Üyesi' (Instructor) rolüne güncellendi.",
            newDean = new
            {
                id = targetUser.Id,
                fullName = newDeanName,
                email = targetUser.Email,
                role = targetUser.Role.ToString()
            },
            formerDean = new
            {
                id = currentUser.Id,
                username = currentUser.Username,
                email = currentUser.Email,
                fullName = currentUser.FullName,
                title = currentUser.Title,
                department = currentUser.Department,
                role = currentUser.Role.ToString()
            },
            updatedToken
        });
    }

    /// <summary>
    /// Bölüm Başkanlığı Yetkisini Ata / Devret (Transfer Department Head Role - AdminInstructor):
    /// Bir bölümün yalnızca BİR başkanı olabilir. Dekan bir bölüme yeni Bölüm Başkanı atadığında veya
    /// mevcut Bölüm Başkanı yetkisini devrettiğinde, o bölümün eski başkanının rolü otomatik olarak Instructor'a düşer.
    /// </summary>
    [HttpPost("assign-department-head")]
    [HttpPost("transfer-department-head")]
    [HttpPut("transfer-department-head")]
    public async Task<IActionResult> TransferDepartmentHeadRole([FromBody] TransferDepartmentHeadRequestDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        bool isAdminRole = IsCallerAdmin(currentUser);

        // Yönerge Kuralı: Bölüm Başkanı atama ve değiştirme yetkisi YALNIZCA Dekan (Admin) rolüne aittir.
        if (!isAdminRole)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Yönerge Kuralı: Bölüm Başkanını yalnızca Dekan (Admin) atayabilir veya değiştirebilir."
            });
        }

        if (request == null || request.TargetUserId <= 0)
        {
            return BadRequest(new { message = "Bölüm Başkanı olarak atanacak öğretim üyesi seçilmelidir." });
        }

        await using var transaction = await _context.Database.BeginTransactionAsync();
        try
        {
            var targetUser = await _context.Users.FindAsync(request.TargetUserId);
            if (targetUser == null || !targetUser.IsActive)
            {
                return BadRequest(new { message = "Bölüm Başkanı olarak atanacak aktif öğretim üyesi bulunamadı." });
            }

            if (targetUser.Role == UserRole.Admin)
            {
                return BadRequest(new { message = "Dekan (Admin) rolündeki kullanıcıya Bölüm Başkanlığı atanamaz." });
            }

            string? requestedHeadDept = !string.IsNullOrWhiteSpace(request.Department) ? request.Department : targetUser.Department;
            string? officialHeadDept = TechnologyFaculty.ResolveOfficialName(requestedHeadDept);
            if (officialHeadDept == null)
            {
                return BadRequest(new { message = "Bölüm Başkanı yalnızca Teknoloji Fakültesi'nin geçerli bir bölümüne atanabilir." });
            }
            string targetDepartment = officialHeadDept;

            // 1. Seçilen bölümün ESKİ başkanını bul ve rolünü Instructor yap
            var existingDeptHeads = await _context.Users
                .Where(u => u.Role == UserRole.AdminInstructor && u.Department != null && u.Department.ToLower() == targetDepartment.ToLower())
                .ToListAsync();

            var demotedUsers = new List<User>();
            var demotedNames = new List<string>();
            bool callerDemoted = false;
            foreach (var oldHead in existingDeptHeads)
            {
                if (oldHead.Id != targetUser.Id)
                {
                    oldHead.Role = UserRole.Instructor;
                    oldHead.UpdatedAt = DateTime.UtcNow;
                    demotedUsers.Add(oldHead);
                    demotedNames.Add($"{oldHead.Title} {oldHead.FullName}".Trim());
                    if (currentUser != null && oldHead.Id == currentUser.Id)
                    {
                        callerDemoted = true;
                    }
                }
            }

            // 2. YENİ seçilen hocanın rolünü AdminInstructor ve bölümünü seçilen bölüm yap
            targetUser.Department = targetDepartment;
            targetUser.Role = UserRole.AdminInstructor;
            targetUser.UpdatedAt = DateTime.UtcNow;

            string newHeadName = $"{targetUser.Title} {targetUser.FullName}".Trim();
            string actorName = currentUser != null ? $"{currentUser.Title} {currentUser.FullName}".Trim() : "Teknoloji Fakültesi Dekanı";
            if (string.IsNullOrWhiteSpace(actorName)) actorName = "Teknoloji Fakültesi Dekanı";
            string oldHeadsInfo = demotedNames.Count > 0 ? string.Join(", ", demotedNames) : "Önceki Başkan Yok";

            // Audit Log kaydı (OldLetterGrade / NewLetterGrade <= 10 karakter sınırı korunur)
            // Otomatik Bildirimler (Yeni Bölüm Başkanı & Eski Bölüm Başkanı)
            await _context.Notifications.AddAsync(new Notification
            {
                UserId = targetUser.Id,
                Title = "Bölüm Başkanlığı Görevine Atandınız",
                Message = $"{targetDepartment} Bölüm Başkanlığı görevine {actorName} tarafından atandınız. Bölüm Yönetimi paneline erişebilirsiniz.",
                Type = "DepartmentHeadAssigned",
                IsRead = false,
                RelatedUrl = "/admin",
                CreatedAt = DateTime.UtcNow
            });

            foreach (var oldHead in demotedUsers)
            {
                await _context.Notifications.AddAsync(new Notification
                {
                    UserId = oldHead.Id,
                    Title = "Bölüm Başkanlığı Görevi Güncellendi",
                    Message = $"{targetDepartment} Bölüm Başkanlığı görevine {newHeadName} atandı. Hesabınız standart Öğretim Üyesi (Instructor) rolüne güncellendi.",
                    Type = "DepartmentHeadAssigned",
                    IsRead = false,
                    RelatedUrl = "/",
                    CreatedAt = DateTime.UtcNow
                });
            }

            // 3. Değişiklikleri SaveChanges ve Transaction Commit ile kaydet
            await _context.AddAuditAsync(currentUser, "DepartmentHeadAssigned", "User", targetUser.Id.ToString(),
                oldValue: oldHeadsInfo, newValue: $"{targetDepartment} Bölüm Başkanı: {newHeadName}",
                reason: request.Reason, department: targetDepartment, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            string? updatedToken = (callerDemoted && currentUser != null)
                ? _jwtService.GenerateToken(currentUser).Token
                : null;

            return Ok(new
            {
                success = true,
                message = $"{targetDepartment} Bölüm Başkanlığı görevine {newHeadName} başarıyla atandı. {(demotedNames.Count > 0 ? $"Önceki başkan ({oldHeadsInfo}) standart 'Öğretim Üyesi' (Instructor) rolüne düşürüldü." : "")}".Trim(),
                department = targetDepartment,
                newDepartmentHead = new
                {
                    id = targetUser.Id,
                    fullName = newHeadName,
                    email = targetUser.Email,
                    department = targetUser.Department,
                    role = targetUser.Role.ToString()
                },
                callerDemoted,
                updatedToken
            });
        }
        catch (Exception ex)
        {
            await transaction.RollbackAsync();
            _logger.LogError(ex, "Bölüm Başkanı atama işlemi sırasında veritabanı hatası oluştu.");
            return StatusCode(StatusCodes.Status500InternalServerError, new
            {
                success = false,
                message = "Bölüm Başkanı atanırken veritabanı hatası oluştu. Ayrıntı sunucu hata kaydına yazıldı."
            });
        }
    }

    // Dekan yetkisi yalnızca veritabanındaki güncel role göre verilir (eski dekanın token'ı geçersizdir)
    private static bool IsCallerAdmin(User? currentUser) => currentUser != null && currentUser.Role == UserRole.Admin;

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}

public class TransferDeanRoleRequestDto
{
    public int TargetUserId { get; set; }
    public string? Reason { get; set; }
}

public class TransferDepartmentHeadRequestDto
{
    public int TargetUserId { get; set; }
    public string? Department { get; set; }
    public string? Reason { get; set; }
}
