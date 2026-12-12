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
public class AdminController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IEmailService _emailService;
    private readonly IBolognaScraperService _bolognaScraperService;
    private readonly IJwtService _jwtService;
    private readonly ILogger<AdminController> _logger;

    public AdminController(
        AppDbContext context,
        IEmailService emailService,
        IBolognaScraperService bolognaScraperService,
        IJwtService jwtService,
        ILogger<AdminController> logger)
    {
        _context = context;
        _emailService = emailService;
        _bolognaScraperService = bolognaScraperService;
        _jwtService = jwtService;
        _logger = logger;
    }

    // --- KULLANICI İŞLEMLERİ ---
    [HttpGet("users")]
    public async Task<ActionResult<IEnumerable<UserDto>>> GetUsers()
    {
        var requester = await GetAuthenticatedUserAsync();
        if (requester == null || (requester.Role != UserRole.Admin && requester.Role != UserRole.AdminInstructor))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Kullanıcı listesi yalnızca Dekanlık ve Bölüm Başkanlığına açıktır." });
        }
        // Bölüm Başkanı yalnızca kendi bölümünün kullanıcılarını görür (Kabul 1)
        string? requesterDept = requester.Role == UserRole.AdminInstructor ? requester.Department?.Trim() : null;
        // SQL Server ilişkisel tablolarda JSON Cycle hatasını önlemek için doğrudan UserDto projeksiyonu kullanılır
        var users = await _context.Users
            .AsNoTracking()
            .Where(u => u.Username != "admin" && u.Email != "admin@selcuk.edu.tr")
            .Where(u => requesterDept == null || u.Department == requesterDept)
            .OrderByDescending(u => u.CreatedAt)
            .Select(u => new UserDto
            {
                Id = u.Id,
                Username = u.Username,
                Email = u.Email,
                FullName = u.FullName,
                Title = u.Title,
                Department = u.Department ?? "Bilgisayar Mühendisliği",
                Role = u.Role.ToString(),
                IsActive = u.IsActive,
                IsProtected = u.IsProtected,
                MustChangePassword = u.MustChangePassword,
                CreatedAt = u.CreatedAt
            })
            .ToListAsync();

        return Ok(users);
    }

    [HttpPost("users")]
    public async Task<IActionResult> CreateUser([FromBody] CreateUserAdminDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlem için dekanlık veya bölüm başkanlığı yetkisi gereklidir." });
        }

        if (string.IsNullOrWhiteSpace(request.Email) || string.IsNullOrWhiteSpace(request.FullName))
        {
            return BadRequest(new { message = "E-posta ve ad-soyad zorunludur." });
        }

        var existing = await _context.Users.AnyAsync(u => u.Email.ToLower() == request.Email.Trim().ToLower());
        if (existing)
        {
            return BadRequest(new { message = "Bu e-posta adresiyle kayıtlı bir kullanıcı zaten mevcut." });
        }

        string username = !string.IsNullOrWhiteSpace(request.Username)
            ? request.Username.Trim()
            : request.Email.Split('@')[0].Trim();

        // 8 karakterlik güçlü geçici şifre (OTP formatında)
        string temporaryPassword = GenerateTemporaryPassword();

        // KURAL 1: Sistemde aynı anda sadece BİR TANE Role.Admin (Dekan) olabilir.
        // 'Yeni Kullanıcı Ekle' kısmından yeni birine doğrudan Admin (Dekan) rolü atanması KESİNLİKLE YASAKTIR.
        if (request.Role == UserRole.Admin)
        {
            return BadRequest(new
            {
                message = "Sistemde aynı anda yalnızca BİR TANE Dekan (Admin) bulunabilir. 'Yeni Kullanıcı Ekle' üzerinden doğrudan Dekan (Admin) rolü atanamaz; yetki yalnızca 'Dekanlık Yetkisini Devret' butonu ile mevcut bir öğretim üyesine devredilebilir."
            });
        }

        string department;
        UserRole assignedRole = request.Role;

        if (currentUser != null && currentUser.Role == UserRole.AdminInstructor)
        {
            if (request.Role == UserRole.AdminInstructor || request.Role == UserRole.Admin)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Bölüm Başkanı (AdminInstructor), sistemde yeni bir kullanıcıyı Bölüm Başkanı veya Dekan olarak atayamaz. Bölüm Başkanını yalnızca Dekan (Admin) atayabilir."
                });
            }

            department = !string.IsNullOrWhiteSpace(currentUser.Department)
                ? currentUser.Department.Trim()
                : "Bilgisayar Mühendisliği";

            assignedRole = request.Role == UserRole.AssistantInstructor
                ? UserRole.AssistantInstructor
                : UserRole.Instructor;
        }
        else
        {
            // Yönerge (Görev ve yetkiler – Dekanlık): "Bölümleri tanımlar, bölüm başkanı atar."
            // Öğretim elemanı/yardımcı hesapları Bölüm Başkanlığının işidir ("hesap ve şifre sıfırlamayı yönetir").
            if (request.Role != UserRole.AdminInstructor)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Yönerge gereği Dekanlık yalnızca Bölüm Başkanı hesabı tanımlar. Öğretim elemanı ve yardımcı hesaplarını ilgili bölümün başkanı açar."
                });
            }
            var officialDept = TechnologyFaculty.ResolveOfficialName(request.Department);
            if (officialDept == null)
            {
                return BadRequest(new { message = $"Bölüm, Teknoloji Fakültesi'nin geçerli bölümlerinden biri olmalıdır: {string.Join(", ", TechnologyFaculty.DepartmentNames)}." });
            }
            department = officialDept;
        }

        // KURAL 2: Bir bölümün yalnızca BİR başkanı (AdminInstructor) olur.
        // Eğer bu bölüme yeni bir Bölüm Başkanı atanıyorsa, o bölümün eski başkanının rolü otomatik olarak Instructor'a düşer.
        bool callerDemoted = false;
        string? updatedCallerToken = null;
        if (assignedRole == UserRole.AdminInstructor)
        {
            var existingHeads = await _context.Users
                .Where(u => u.Role == UserRole.AdminInstructor && u.Department != null && u.Department.ToLower() == department.ToLower())
                .ToListAsync();

            foreach (var oldHead in existingHeads)
            {
                oldHead.Role = UserRole.Instructor;
                oldHead.UpdatedAt = DateTime.UtcNow;
                if (currentUser != null && oldHead.Id == currentUser.Id)
                {
                    callerDemoted = true;
                }
            }
        }

        var user = new User
        {
            Username = username,
            Email = request.Email.Trim(),
            FullName = request.FullName.Trim(),
            Title = request.Title?.Trim(),
            Department = department,
            Role = assignedRole,
            PasswordHash = DbSeeder.HashPassword(temporaryPassword),
            MustChangePassword = true,
            IsActive = true,
            IsProtected = false,
            CreatedAt = DateTime.UtcNow
        };

        await _context.Users.AddAsync(user);
        await _context.SaveChangesAsync();
        await _context.AddAuditAsync(currentUser, "UserCreated", "User", user.Id.ToString(),
            newValue: $"{user.FullName} <{user.Email}> ({user.Role}, {user.Department})",
            department: user.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        if (callerDemoted && currentUser != null)
        {
            currentUser.Role = UserRole.Instructor;
            updatedCallerToken = _jwtService.GenerateToken(currentUser).Token;
        }

        // E-posta bildirim servisine ilet (Terminal ASCII kurumsal çıktısı ve log)
        await _emailService.SendTemporaryPasswordEmailAsync(user.Email, user.FullName, temporaryPassword);

        return Ok(new
        {
            message = assignedRole == UserRole.AdminInstructor
                ? $"Yeni Bölüm Başkanı tanımlandı. {department} bölümünün önceki başkanının rolü otomatik olarak 'Öğretim Üyesi' (Instructor) rolüne düşürüldü."
                : "Yeni kullanıcı başarıyla oluşturuldu.",
            user = new
            {
                user.Id,
                user.Username,
                user.Email,
                user.FullName,
                user.Title,
                user.Department,
                Role = user.Role.ToString(),
                user.IsActive,
                user.IsProtected,
                user.MustChangePassword
            },
            temporaryPassword,
            generatedPassword = temporaryPassword,
            callerDemoted,
            updatedToken = updatedCallerToken
        });
    }

    [HttpPut("users/{id}/toggle-status")]
    [HttpPatch("users/{id}/toggle-status")]
    public async Task<IActionResult> ToggleUserStatus(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlem yalnızca Admin ve AdminInstructor rollerine açıktır." });
        }

        var user = await _context.Users.FindAsync(id);
        if (user == null) return NotFound(new { message = "Kullanıcı bulunamadı." });

        // Dekanlık (Sistem Yöneticisi) hesap koruması: IsProtected == true ise pasife alınamaz veya silinemez
        if (user.IsProtected)
        {
            return BadRequest(new { message = "Dekanlık (Sistem Yöneticisi) hesabı pasife alınamaz veya silinemez." });
        }

        // Bölüm Başkanı (AdminInstructor) sadece Instructor ve AssistantInstructor rolündeki öğretim elemanlarını aktif/pasif yapabilir
        if (currentUser != null && currentUser.Role == UserRole.AdminInstructor && user.Role != UserRole.Instructor && user.Role != UserRole.AssistantInstructor)
        {
            return BadRequest(new { message = "Bölüm Başkanı yalnızca öğretim elemanlarının (Instructor / AssistantInstructor) durumunu değiştirebilir." });
        }

        if (currentUser!.Role == UserRole.AdminInstructor && !CourseAccess.IsSameDepartment(user.Department, currentUser.Department))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bölüm Başkanı yalnızca kendi bölümündeki öğretim elemanlarının durumunu değiştirebilir." });
        }

        if (currentUser.Role == UserRole.Admin && user.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yönerge gereği Dekanlık yalnızca Bölüm Başkanı hesaplarını yönetir; öğretim elemanı hesapları bölüm başkanınca yönetilir." });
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

    [HttpDelete("users/{id}")]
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

        if (currentUser.Role == UserRole.Admin && user.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yönerge gereği Dekanlık yalnızca Bölüm Başkanı hesaplarını yönetir; öğretim elemanı hesapları bölüm başkanınca yönetilir." });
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

        await _context.AddAuditAsync(currentUser, "DeanRoleTransferred", "User", targetUser.Id.ToString(),
            oldValue: $"Dekan: {oldDeanName} (#{currentUser.Id})", newValue: $"Dekan: {newDeanName} (#{targetUser.Id}); eski dekan Instructor rolüne düştü",
            reason: request.Reason, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

        await _context.SaveChangesAsync();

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

    [HttpPost("assign-department-head")]
    [HttpPost("transfer-department-head")]
    [HttpPut("transfer-department-head")]
    public async Task<IActionResult> TransferDepartmentHeadRole([FromBody] TransferDepartmentHeadRequestDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        bool isAdminRole = IsCallerAdmin(currentUser);

        if (!isAdminRole)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Bölüm Başkanını yalnızca Dekan (Admin) atayabilir veya değiştirebilir."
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
                return BadRequest(new { message = "Yetki devredilecek aktif öğretim üyesi bulunamadı." });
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

            var demotedNames = new List<string>();
            foreach (var oldHead in existingDeptHeads)
            {
                if (oldHead.Id != targetUser.Id)
                {
                    oldHead.Role = UserRole.Instructor;
                    oldHead.UpdatedAt = DateTime.UtcNow;
                    demotedNames.Add($"{oldHead.Title} {oldHead.FullName}".Trim());
                }
            }

            // 2. YENİ seçilen hocanın rolünü AdminInstructor yap
            targetUser.Department = targetDepartment;
            targetUser.Role = UserRole.AdminInstructor;
            targetUser.UpdatedAt = DateTime.UtcNow;

            string newHeadName = $"{targetUser.Title} {targetUser.FullName}".Trim();
            string actorName = currentUser != null ? $"{currentUser.Title} {currentUser.FullName}".Trim() : "Teknoloji Fakültesi Dekanı";
            string oldHeadsInfo = demotedNames.Count > 0 ? string.Join(", ", demotedNames) : "Önceki Başkan Yok";

            // 3. Değişiklikleri SaveChanges ve Transaction Commit ile kaydet
            await _context.AddAuditAsync(currentUser, "DepartmentHeadAssigned", "User", targetUser.Id.ToString(),
                oldValue: oldHeadsInfo, newValue: $"{targetDepartment} Bölüm Başkanı: {newHeadName}",
                reason: request.Reason, department: targetDepartment, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return Ok(new
            {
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
                callerDemoted = false
            });
        }
        catch (Exception ex)
        {
            await transaction.RollbackAsync();
            _logger.LogError(ex, "Bölüm Başkanı atama işlemi sırasında veritabanı hatası oluştu.");
            return StatusCode(StatusCodes.Status500InternalServerError, new
            {
                message = "Bölüm Başkanı atanırken veritabanı hatası oluştu. Ayrıntı sunucu hata kaydına yazıldı."
            });
        }
    }

    // Dekan yetkisi yalnızca veritabanındaki güncel role göre verilir (eski dekanın token'ı geçersizdir)
    private static bool IsCallerAdmin(User? currentUser) => currentUser != null && currentUser.Role == UserRole.Admin;

    // --- ŞİFRE SIFIRLAMA TALEPLERİ ---
    [HttpGet("reset-requests")]
    [HttpGet("password-reset-requests")]
    public async Task<ActionResult<IEnumerable<object>>> GetResetRequests()
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlem yetkisi gereklidir." });
        }

        var query = _context.PasswordResetRequests
            .Include(r => r.User)
            .AsNoTracking()
            .OrderByDescending(r => r.CreatedAt);

        IQueryable<PasswordResetRequest> filteredQuery = query;

        // Yetki Filtresi:
        // Eğer giriş yapan kullanıcı Bölüm Başkanı (AdminInstructor) ise, yalnızca kendi bölümündeki (r.User.Department == currentUser.Department) hocaların taleplerini görsün.
        // Başka bölümlerin hocaları asla listelenmesin.
        // Eğer giriş yapan Dekan (Admin) ise, tüm fakültedeki onay bekleyen talepleri görsün.
        if (currentUser != null && currentUser.Role == UserRole.AdminInstructor)
        {
            var dept = currentUser.Department?.Trim();
            if (!string.IsNullOrWhiteSpace(dept))
            {
                filteredQuery = query.Where(r => r.User != null && 
                                                 r.User.Department == dept && 
                                                 (r.User.Role == UserRole.Instructor || r.User.Role == UserRole.AssistantInstructor));
            }
            else
            {
                filteredQuery = query.Where(r => false);
            }
        }
        else
        {
            // Dekanlık yalnızca bölüm başkanlarının taleplerini görür (yönerge: hesapları bölüm başkanlığı yönetir).
            filteredQuery = query.Where(r => r.User != null && r.User.Role == UserRole.AdminInstructor);
        }

        var requests = await filteredQuery
            .Select(r => new
            {
                r.Id,
                r.UserId,
                FullName = r.User != null ? r.User.FullName : "Bilinmeyen Kullanıcı",
                Email = r.User != null ? r.User.Email : "",
                Department = r.User != null ? (r.User.Department ?? "Belirtilmemiş") : "",
                Title = r.User != null ? r.User.Title : "",
                r.CreatedAt,
                RequestedAt = r.CreatedAt,
                r.ExpiresAt,
                r.Status,
                r.DecisionDate,
                r.ApprovedByUserId,
                HasNewPassword = !string.IsNullOrEmpty(r.NewPasswordHash)
            })
            .ToListAsync();

        return Ok(requests);
    }

    [HttpPost("reset-requests/{id}/approve")]
    [HttpPost("password-reset-requests/{id}/approve")]
    public async Task<IActionResult> ApproveResetRequest(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlem yetkisi gereklidir." });
        }

        var resetRequest = await _context.PasswordResetRequests
            .Include(r => r.User)
            .FirstOrDefaultAsync(r => r.Id == id);

        if (resetRequest == null)
        {
            return NotFound(new { message = "Şifre sıfırlama talebi bulunamadı." });
        }

        if (resetRequest.User == null)
        {
            return BadRequest(new { message = "Talebe bağlı kullanıcı bulunamadı." });
        }

        // Yetki Kontrolü: Bölüm Başkanı (AdminInstructor) yalnızca kendi bölümündeki hocanın talebini onaylayabilir
        if (currentUser != null && currentUser.Role == UserRole.AdminInstructor)
        {
            if (resetRequest.User.Department != currentUser.Department ||
                (resetRequest.User.Role != UserRole.Instructor && resetRequest.User.Role != UserRole.AssistantInstructor))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yalnızca kendi bölümünüzdeki öğretim elemanlarının şifre taleplerini onaylayabilirsiniz." });
            }
        }
        else if (resetRequest.User.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Dekanlık yalnızca bölüm başkanlarının şifre taleplerini onaylar; öğretim elemanı talepleri bölüm başkanına aittir." });
        }

        // Şifre güncelleme işlemi:
        // Giriş ekranından 'Şifremi Unuttum' talebi oluşturulduğunda onay sonrası geçici şifre üretilir ve verilir
        string? assignedTemporaryPassword = null;
        if (!string.IsNullOrEmpty(resetRequest.NewPasswordHash))
        {
            resetRequest.User.PasswordHash = resetRequest.NewPasswordHash;
            // Teslim Gereksinimleri 2: şifre sıfırlama sonrasında da ilk girişte şifre değiştirme kuralı uygulanır.
            resetRequest.User.MustChangePassword = true;
        }
        else
        {
            assignedTemporaryPassword = GenerateTemporaryPassword();
            resetRequest.User.PasswordHash = DbSeeder.HashPassword(assignedTemporaryPassword);
            resetRequest.User.MustChangePassword = true;
        }

        resetRequest.User.UpdatedAt = DateTime.UtcNow;

        resetRequest.Status = "Approved";
        resetRequest.DecisionDate = DateTime.UtcNow;
        resetRequest.ApprovedByUserId = currentUser?.Id;

        await _context.SaveChangesAsync();

        if (!string.IsNullOrEmpty(assignedTemporaryPassword))
        {
            await _emailService.SendTemporaryPasswordEmailAsync(resetRequest.User.Email, resetRequest.User.FullName, assignedTemporaryPassword);
        }
        else
        {
            await _emailService.SendPasswordResetApprovedEmailAsync(resetRequest.User.Email, resetRequest.User.FullName);
        }

        return Ok(new
        {
            message = !string.IsNullOrEmpty(assignedTemporaryPassword)
                ? $"Şifre sıfırlama talebi onaylandı. Geçici şifre ({assignedTemporaryPassword}) oluşturuldu ve kullanıcıya iletildi."
                : "Şifre yenileme talebi onaylandı. Kullanıcının yeni şifresi aktif edildi ve bilgilendirme e-postası gönderildi.",
            status = "Approved",
            temporaryPassword = assignedTemporaryPassword
        });
    }

    [HttpPost("reset-requests/{id}/reject")]
    [HttpPost("password-reset-requests/{id}/reject")]
    public async Task<IActionResult> RejectResetRequest(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlem yetkisi gereklidir." });
        }

        var resetRequest = await _context.PasswordResetRequests
            .Include(r => r.User)
            .FirstOrDefaultAsync(r => r.Id == id);

        if (resetRequest == null)
        {
            return NotFound(new { message = "Şifre sıfırlama talebi bulunamadı." });
        }

        if (currentUser != null && currentUser.Role == UserRole.AdminInstructor)
        {
            if (resetRequest.User != null && (resetRequest.User.Department != currentUser.Department ||
                (resetRequest.User.Role != UserRole.Instructor && resetRequest.User.Role != UserRole.AssistantInstructor)))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yalnızca kendi bölümünüzdeki öğretim elemanlarının şifre taleplerini reddedebilirsiniz." });
            }
        }
        else if (resetRequest.User != null && resetRequest.User.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Dekanlık yalnızca bölüm başkanlarının şifre taleplerini reddeder." });
        }

        resetRequest.Status = "Rejected";
        resetRequest.DecisionDate = DateTime.UtcNow;
        resetRequest.ApprovedByUserId = currentUser?.Id;

        await _context.SaveChangesAsync();

        return Ok(new 
        { 
            message = "Şifre sıfırlama talebi reddedildi.",
            status = "Rejected"
        });
    }

    // --- NOTLANDIRMA YÖNETMELİĞİ & SINAV AĞIRLIKLARI (DİNAMİK DEKANLIK YÖNETMELİĞİ) ---
    [HttpGet("grading-regulation")]
    [HttpGet("grading-rules")]
    public async Task<IActionResult> GetGradingRegulation()
    {
        var defaultScales = ExamEvaluationService.GetDefaultSelcukScales();
        var reg = await _context.GradingRegulations.FirstOrDefaultAsync();

        if (reg == null)
        {
            reg = new GradingRegulationEntity
            {
                Name = "Selçuk Üniversitesi Resmi Notlandırma Yönetmeliği",
                MidtermWeight = 40,
                FinalWeight = 60,
                ScalesJson = System.Text.Json.JsonSerializer.Serialize(defaultScales),
                UpdatedAt = DateTime.UtcNow
            };
            await _context.GradingRegulations.AddAsync(reg);
            await _context.SaveChangesAsync();
        }

        List<GradeScaleItemModel> scales;
        try
        {
            scales = System.Text.Json.JsonSerializer.Deserialize<List<GradeScaleItemModel>>(
                reg.ScalesJson,
                new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? defaultScales;
        }
        catch
        {
            scales = defaultScales;
        }

        if (scales.Count == 0) scales = defaultScales;
        scales = scales.OrderByDescending(s => s.Min).ToList();

        ExamEvaluationService.SetActiveGradingRegulation(reg.MidtermWeight, reg.FinalWeight, scales);
        ExamEvaluationService.SetResitPolicy(reg.ResitPolicy);

        var ranges = new Dictionary<string, decimal[]>();
        foreach (var s in scales)
        {
            ranges[s.Grade] = new[] { s.Min, s.Max };
        }

        return Ok(new
        {
            MidtermWeight = reg.MidtermWeight,
            FinalWeight = reg.FinalWeight,
            IsTotalValid = (reg.MidtermWeight + reg.FinalWeight) == 100,
            ResitPolicy = reg.ResitPolicy,
            Ranges = ranges,
            Scales = scales.Select(s => new
            {
                s.Grade,
                s.Min,
                s.Max,
                s.Coefficient,
                s.Description
            }).ToList()
        });
    }

    [HttpPut("grading-regulation")]
    [HttpPut("grading-rules")]
    public async Task<IActionResult> UpdateGradingRegulation([FromBody] GradingRegulationDto request)
    {
        // Yalnızca Dekan (Admin) yetkilendirme kuralı
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new 
            { 
                message = "Yalnızca Dekanlık (Admin) notlandırma yönetmeliğini ve harf baremlerini değiştirebilir." 
            });
        }

        if (request.MidtermWeight + request.FinalWeight != 100)
        {
            return BadRequest(new { message = "Vize ve Final ağırlıklarının toplamı %100 olmalıdır." });
        }

        var defaultScales = ExamEvaluationService.GetDefaultSelcukScales();
        List<GradeScaleItemModel> updatedScales = new();

        if (request.Scales != null && request.Scales.Count > 0)
        {
            updatedScales = request.Scales
                .Where(s => !string.IsNullOrWhiteSpace(s.Grade))
                .Select(s => new GradeScaleItemModel
                {
                    Grade = s.Grade.Trim().ToUpperInvariant(),
                    Min = s.Min,
                    Max = s.Max,
                    Coefficient = s.Coefficient,
                    Description = s.Description?.Trim() ?? ""
                })
                .OrderByDescending(s => s.Min)
                .ToList();
        }
        else if (request.Ranges != null && request.Ranges.Count > 0)
        {
            foreach (var kvp in request.Ranges)
            {
                if (kvp.Value != null && kvp.Value.Length >= 2)
                {
                    var def = defaultScales.FirstOrDefault(d => d.Grade.Equals(kvp.Key, StringComparison.OrdinalIgnoreCase));
                    updatedScales.Add(new GradeScaleItemModel
                    {
                        Grade = kvp.Key.Trim().ToUpperInvariant(),
                        Min = kvp.Value[0],
                        Max = kvp.Value[1],
                        Coefficient = def?.Coefficient ?? 1.00m,
                        Description = def?.Description ?? "Geçer"
                    });
                }
            }
            updatedScales = updatedScales.OrderByDescending(s => s.Min).ToList();
        }
        else
        {
            // Boş istek yönetmeliği sessizce varsayılana döndürmesin; varsayılana dönmek için reset uç noktası kullanılır.
            return BadRequest(new { message = "Harf notu aralıkları gönderilmelidir. Varsayılana dönmek için 'Varsayılana Dön' işlemini kullanın." });
        }

        if (updatedScales.Count == 0 ||
            updatedScales.Any(sc => sc.Min < 0 || sc.Max > 100 || sc.Min > sc.Max) ||
            updatedScales.Select(sc => sc.Grade).Distinct().Count() != updatedScales.Count ||
            updatedScales.Zip(updatedScales.Skip(1), (hi, lo) => lo.Max >= hi.Min).Any(overlap => overlap))
        {
            return BadRequest(new { message = "Harf notu aralıkları geçersiz: her aralık 0–100 içinde olmalı, alt sınır üst sınırı geçmemeli, harfler tekrar etmemeli ve aralıklar çakışmamalıdır." });
        }

        var reg = await _context.GradingRegulations.FirstOrDefaultAsync();
        // Gönderilmezse mevcut kural korunur (eski arayüz kaydı bütünleme kuralını sessizce değiştirmesin).
        string resitPolicy = ExamEvaluationService.NormalizeResitPolicy(request.ResitPolicy ?? reg?.ResitPolicy);
        string oldJson = reg == null ? "(yok)" : System.Text.Json.JsonSerializer.Serialize(new { reg.MidtermWeight, reg.FinalWeight, reg.ResitPolicy, Scales = reg.ScalesJson });
        if (reg == null)
        {
            reg = new GradingRegulationEntity
            {
                Name = "Selçuk Üniversitesi Dinamik Notlandırma Yönetmeliği",
                MidtermWeight = request.MidtermWeight,
                FinalWeight = request.FinalWeight,
                ResitPolicy = resitPolicy,
                ScalesJson = System.Text.Json.JsonSerializer.Serialize(updatedScales),
                UpdatedAt = DateTime.UtcNow
            };
            await _context.GradingRegulations.AddAsync(reg);
        }
        else
        {
            reg.MidtermWeight = request.MidtermWeight;
            reg.FinalWeight = request.FinalWeight;
            reg.ResitPolicy = resitPolicy;
            reg.ScalesJson = System.Text.Json.JsonSerializer.Serialize(updatedScales);
            reg.UpdatedAt = DateTime.UtcNow;
        }

        // Canlı hesaplama servisini güncelle (yalnızca BUNDAN SONRA kesinleşecek sınavlar için)
        ExamEvaluationService.SetActiveGradingRegulation(request.MidtermWeight, request.FinalWeight, updatedScales);
        ExamEvaluationService.SetResitPolicy(resitPolicy);

        // Yönerge 2 & 6 / Kabul 7: Kesinleşmiş sınavların harf notları YENİDEN HESAPLANMAZ. Her sınav kesinleştiği andaki
        // kuralları (Exam.RegulationSnapshotJson) kullanır. Değişiklik sürümlü olarak denetim kaydına yazılır.
        string effectiveFrom = string.IsNullOrWhiteSpace(request.EffectiveFrom) ? DateTime.UtcNow.ToString("yyyy-MM-dd") : request.EffectiveFrom.Trim();
        await _context.AddAuditAsync(currentUser, "GradingRegulationChanged", "GradingRegulation", reg.Id.ToString(),
            oldValue: oldJson,
            newValue: System.Text.Json.JsonSerializer.Serialize(new { request.MidtermWeight, request.FinalWeight, ResitPolicy = resitPolicy, Scales = updatedScales, EffectiveFrom = effectiveFrom, Term = request.Term }),
            reason: request.Reason, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = $"Notlandırma yönetmeliği güncellendi (yürürlük: {effectiveFrom}). Kesinleşmiş geçmiş sınav sonuçları etkilenmez; yeni kurallar bundan sonra kesinleşecek sınavlara uygulanır.",
            MidtermWeight = reg.MidtermWeight,
            FinalWeight = reg.FinalWeight,
            ResitPolicy = reg.ResitPolicy,
            Scales = updatedScales
        });
    }

    [HttpPost("grading-regulation/reset")]
    [HttpPost("grading-rules/reset")]
    public async Task<IActionResult> ResetGradingRegulationToDefault()
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Yalnızca Dekanlık (Admin) notlandırma yönetmeliğini varsayılana sıfırlayabilir."
            });
        }

        var defaultScales = ExamEvaluationService.GetDefaultSelcukScales();
        var reg = await _context.GradingRegulations.FirstOrDefaultAsync();
        if (reg == null)
        {
            reg = new GradingRegulationEntity
            {
                Name = "Selçuk Üniversitesi Resmi Notlandırma Yönetmeliği (7'li Harf Sistemi)",
                MidtermWeight = 40,
                FinalWeight = 60,
                ScalesJson = System.Text.Json.JsonSerializer.Serialize(defaultScales),
                UpdatedAt = DateTime.UtcNow
            };
            await _context.GradingRegulations.AddAsync(reg);
        }
        else
        {
            reg.MidtermWeight = 40;
            reg.FinalWeight = 60;
            reg.ScalesJson = System.Text.Json.JsonSerializer.Serialize(defaultScales);
            reg.UpdatedAt = DateTime.UtcNow;
        }

        reg.ResitPolicy = "Replace";
        ExamEvaluationService.SetActiveGradingRegulation(40, 60, defaultScales);
        ExamEvaluationService.SetResitPolicy("Replace");

        // Kesinleşmiş sınavlar dondurulmuş kurallarını korur; geriye dönük yeniden hesaplama yapılmaz.
        await _context.AddAuditAsync(currentUser, "GradingRegulationReset", "GradingRegulation", reg.Id.ToString(),
            newValue: "Varsayılan Selçuk 7'li harf sistemi, Vize %40 / Final %60, bütünleme finalin yerine geçer",
            ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = "Notlandırma yönetmeliği varsayılan Selçuk Üniversitesi 7'li harf baremine (AA-FF, Vize %40 / Final %60) sıfırlandı.",
            MidtermWeight = 40,
            FinalWeight = 60,
            Scales = defaultScales
        });
    }

    // --- BÖLÜM YÖNETİMİ (YALNIZCA DEKANLIK - ADMIN) ---
    [HttpGet("departments")]
    public async Task<ActionResult<IEnumerable<object>>> GetDepartments()
    {
        // Yalnızca Teknoloji Fakültesi'nin geçerli ve aktif bölümleri (pasife alınmış / fakülte dışı bölümler listelenmez)
        var officialOrder = TechnologyFaculty.DepartmentNames.ToList();
        var departments = (await _context.Departments
                .AsNoTracking()
                .Where(d => d.IsActive)
                .ToListAsync())
            .Where(d => officialOrder.Contains(d.Name))
            .OrderBy(d => officialOrder.IndexOf(d.Name))
            .ToList();

        var allUsers = await _context.Users.AsNoTracking().ToListAsync();
        var allCourses = await _context.Courses.AsNoTracking().ToListAsync();

        var result = departments.Select(d =>
        {
            var deptUsers = allUsers.Where(u => string.Equals(u.Department?.Trim(), d.Name.Trim(), StringComparison.OrdinalIgnoreCase)).ToList();
            var chair = deptUsers.FirstOrDefault(u => u.Role == UserRole.AdminInstructor);
            var courseCount = allCourses.Count(c => string.Equals(c.Department?.Trim(), d.Name.Trim(), StringComparison.OrdinalIgnoreCase));

            return new
            {
                d.Id,
                d.Code,
                d.Name,
                d.Faculty,
                d.IsActive,
                d.CreatedAt,
                InstructorCount = deptUsers.Count,
                CourseCount = courseCount,
                DepartmentChair = chair != null ? $"{chair.Title} {chair.FullName}".Trim() : "Atanmadı"
            };
        });

        return Ok(result);
    }

    [HttpPost("departments")]
    public async Task<IActionResult> CreateDepartment([FromBody] CreateDepartmentDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Sisteme yeni bölüm/program açma yetkisi yalnızca Dekanlık (Admin) rolüne aittir."
            });
        }

        if (string.IsNullOrWhiteSpace(request.Name))
        {
            return BadRequest(new { message = "Bölüm / Program adı zorunludur." });
        }

        // Yönerge / fakülte yapısı: yalnızca Selçuk Üniversitesi Teknoloji Fakültesi'nin geçerli bölümleri tanımlanabilir
        string? officialName = TechnologyFaculty.ResolveOfficialName(request.Name) ?? TechnologyFaculty.ResolveOfficialName(request.Code);
        if (officialName == null)
        {
            return BadRequest(new
            {
                message = $"\"{request.Name.Trim()}\" Teknoloji Fakültesi'nin bölümleri arasında değil. Geçerli bölümler: {string.Join(", ", TechnologyFaculty.DepartmentNames)}."
            });
        }
        var officialInfo = TechnologyFaculty.Departments.First(d => d.Name == officialName);

        var existingDept = await _context.Departments.FirstOrDefaultAsync(d => d.Name == officialName);
        if (existingDept != null)
        {
            if (existingDept.IsActive)
            {
                return BadRequest(new { message = $"\"{officialName}\" bölümü zaten tanımlı." });
            }
            existingDept.IsActive = true;
            existingDept.Code = officialInfo.Code;
            existingDept.Faculty = TechnologyFaculty.FacultyName;
            await _context.AddAuditAsync(currentUser, "DepartmentReactivated", "Department", existingDept.Id.ToString(), newValue: $"{existingDept.Code} - {existingDept.Name}");
            await _context.SaveChangesAsync();
            return Ok(new { message = $"\"{officialName}\" bölümü yeniden etkinleştirildi.", department = existingDept });
        }

        var dept = new DepartmentEntity
        {
            Code = officialInfo.Code,
            Name = officialInfo.Name,
            Faculty = TechnologyFaculty.FacultyName,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        };

        await _context.Departments.AddAsync(dept);
        await _context.AddAuditAsync(currentUser, "DepartmentCreated", "Department", null, newValue: $"{dept.Code} - {dept.Name} ({dept.Faculty})");
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = $"\"{dept.Name}\" bölümü Dekanlık tarafından başarıyla açıldı.",
            department = dept
        });
    }

    [HttpDelete("departments/{id}")]
    public async Task<IActionResult> DeleteDepartment(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Bölüm silme yetkisi yalnızca Dekanlık (Admin) rolüne aittir."
            });
        }

        var dept = await _context.Departments.FindAsync(id);
        if (dept == null)
        {
            return NotFound(new { message = "Bölüm bulunamadı." });
        }

        if (TechnologyFaculty.IsOfficial(dept.Name))
        {
            return BadRequest(new { message = $"\"{dept.Name}\" Teknoloji Fakültesi'nin resmi bölümüdür ve silinemez." });
        }

        bool deptInUse = await _context.Courses.AnyAsync(c => c.Department == dept.Name)
                         || await _context.Users.AnyAsync(u => u.Department == dept.Name);
        if (deptInUse)
        {
            return BadRequest(new { message = $"\"{dept.Name}\" bölümüne bağlı ders veya kullanıcı bulunduğu için silinemez. Bölümü pasife alınız." });
        }

        _context.Departments.Remove(dept);
        await _context.AddAuditAsync(currentUser, "DepartmentDeleted", "Department", dept.Id.ToString(), oldValue: $"{dept.Code} - {dept.Name}");
        await _context.SaveChangesAsync();

        return Ok(new { message = $"\"{dept.Name}\" bölümü sistemden kaldırıldı." });
    }

    // --- BÖLÜM BAŞKANLIĞI (ADMININSTRUCTOR) VE DEKANLIK (ADMIN) İÇİN BOLOGNA SİSTEMİ GÜNCELLEME & DERS ATAMA MODÜLÜ ---
    [HttpGet("bologna/courses")]
    public async Task<ActionResult<IEnumerable<object>>> GetBolognaDepartmentCourses([FromQuery] string? department)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yönerge gereği Bologna ders ve öğrenme çıktısı aktarımı yalnızca Bölüm Başkanlığı tarafından yapılır." });
        }

        string targetDept = currentUser.Role == UserRole.AdminInstructor
            ? (currentUser.Department?.Trim() ?? "Bilgisayar Mühendisliği")
            : (!string.IsNullOrWhiteSpace(department) ? department.Trim() : "");

        var query = _context.Courses
            .Include(c => c.Instructor)
            .Include(c => c.AssistantInstructor)
            .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
            .AsNoTracking();

        if (!string.IsNullOrWhiteSpace(targetDept) && targetDept != "Dekanlık / Sistem Yönetimi" && !TechnologyFaculty.IsAllDepartments(targetDept))
        {
            query = query.Where(c => c.Department == targetDept);
        }
        else
        {
            // "Tüm Bölümler (Teknoloji Fakültesi)": yalnızca fakültenin geçerli bölümlerinin dersleri
            var facultyDepartments = TechnologyFaculty.DepartmentNames.ToList();
            query = query.Where(c => facultyDepartments.Contains(c.Department));
        }

        var catalogCourses = await query
            .OrderBy(c => c.Code)
            .Select(c => new
            {
                c.Id,
                c.Code,
                c.Name,
                c.Department,
                c.AcademicYear,
                c.Semester,
                InstructorId = c.IsInstructorAssigned ? c.InstructorId : null,
                InstructorName = (c.IsInstructorAssigned && c.Instructor != null) ? $"{c.Instructor.Title} {c.Instructor.FullName}".Trim() : "Atanmadı",
                c.AssistantInstructorId,
                AssistantInstructorName = c.AssistantInstructor != null ? $"{c.AssistantInstructor.Title} {c.AssistantInstructor.FullName}".Trim() : null,
                LearningOutcomes = c.LearningOutcomes
                    .OrderBy(lo => lo.Code)
                    .Select(lo => new
                    {
                        lo.Id,
                        lo.Code,
                        lo.Description
                    })
                    .ToList()
            })
            .ToListAsync();

        return Ok(catalogCourses);
    }

    [HttpPost("bologna/preview-sync")]
    public async Task<IActionResult> PreviewBolognaSync([FromBody] BolognaSyncRequestDto? request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yönerge gereği Bologna'dan ders aktarımı yalnızca Bölüm Başkanlığı tarafından yapılır." });
        }

        var (departments, deptError) = BolognaFacultyRunner.ResolveDepartments(currentUser, request?.Department);
        if (deptError != null)
        {
            return BadRequest(new { message = deptError });
        }

        // "Tüm Bölümler (Teknoloji Fakültesi)": fakültenin her geçerli bölümü sırayla çekilip karşılaştırılır.
        // Bir bölümdeki hata diğerlerini durdurmaz; bölüm bazlı özet DepartmentSummaries içinde döner.
        var preview = await BolognaFacultyRunner.PreviewAsync(
            _bolognaScraperService, departments, request?.BolognaEndpoint, _logger, HttpContext.RequestAborted);
        return Ok(preview);
    }

    [HttpPost("bologna/apply-sync")]
    public async Task<IActionResult> ApplyApprovedBolognaSync([FromBody] BolognaApplySyncRequestDto? request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yönerge gereği Bologna'dan ders aktarımı yalnızca Bölüm Başkanlığı tarafından yapılır." });
        }

        var (departments, deptError) = BolognaFacultyRunner.ResolveDepartments(currentUser, request?.Department);
        if (deptError != null)
        {
            return BadRequest(new { message = deptError });
        }

        var (summaries, message) = await BolognaFacultyRunner.ApplyAsync(
            _bolognaScraperService, departments, currentUser.Id, request?.ResolveCourses(),
            syncWithoutPreview: false, request?.BolognaEndpoint, _logger, HttpContext.RequestAborted);
        await _context.AddAuditAsync(currentUser, "BolognaSyncApplied", "Department", BolognaFacultyRunner.LabelFor(departments),
            newValue: $"{summaries.Sum(x => x.AddedCoursesCount)} ders eklendi, {summaries.Sum(x => x.UpdatedCoursesCount)} ders güncellendi, " +
                      $"{summaries.Sum(x => x.SyncedOutcomesCount)} öğrenme çıktısı; hata: {summaries.Sum(x => x.FailedCount) + summaries.Count(x => !x.Success)}",
            department: currentUser.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();
        return Ok(BuildApplyResponse(departments, summaries, message));
    }

    private static object BuildApplyResponse(List<string> departments, List<BolognaDepartmentSummaryDto> summaries, string message) => new
    {
        message,
        success = summaries.Any(x => x.Success),
        department = BolognaFacultyRunner.LabelFor(departments),
        foundCoursesCount = summaries.Sum(x => x.FoundCoursesCount),
        syncedCoursesCount = summaries.Sum(x => x.AddedCoursesCount + x.UpdatedCoursesCount),
        addedCoursesCount = summaries.Sum(x => x.AddedCoursesCount),
        updatedCoursesCount = summaries.Sum(x => x.UpdatedCoursesCount),
        syncedOutcomesCount = summaries.Sum(x => x.SyncedOutcomesCount),
        failedCount = summaries.Sum(x => x.FailedCount) + summaries.Count(x => !x.Success),
        errors = summaries.SelectMany(x => x.Errors).ToList(),
        departmentSummaries = summaries
    };

    [HttpPost("bologna/import")]
    public async Task<IActionResult> ImportBolognaCourses([FromBody] BolognaBulkImportDto request)
    {
        // Yönerge 2: Bologna güncellemesinde eski ve yeni bilgiler karşılaştırılır, değişiklikler onayla uygulanır.
        // Doğrudan JSON aktarımı bu karşılaştırmayı ve dönem kilidini atladığı için kapatılmıştır.
        await Task.CompletedTask;
        return BadRequest(new
        {
            message = "Doğrudan JSON aktarımı yönerge gereği kapalıdır. Dersler 'Bologna'dan Dersleri Getir' ile eski/yeni karşılaştırması onaylanarak aktarılır.",
            requestedCount = request?.Courses?.Count ?? 0
        });
    }

    [HttpPut("bologna/courses/{courseId}/assign-instructor")]
    public async Task<IActionResult> AssignCourseInstructor(int courseId, [FromBody] AssignCourseInstructorDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        // Yönerge Bölüm 2: Derslere sorumlu/yardımcı öğretim elemanı atama BÖLÜM BAŞKANLIĞI yetkisindedir.
        // Dekanlık Bologna sekmesinde yalnızca fakülte/bölüm bazlı senkronizasyon ve izleme yapar.
        if (currentUser == null || currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Derslere öğretim elemanı ataması yalnızca ilgili Bölüm Başkanlığı tarafından yapılır." });
        }

        var course = await _context.Courses.FindAsync(courseId);
        if (course == null)
        {
            return NotFound(new { message = "Ders bulunamadı." });
        }

        if (currentUser.Role == UserRole.AdminInstructor &&
            !string.Equals(course.Department?.Trim(), currentUser.Department?.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bölüm Başkanı yalnızca kendi bölümündeki derslere öğretim elemanı atayabilir." });
        }

        var instructor = await _context.Users.FindAsync(request.InstructorId);
        if (instructor == null || !instructor.IsActive)
        {
            return NotFound(new { message = "Atanacak aktif öğretim üyesi bulunamadı." });
        }

        if (instructor.Role == UserRole.AssistantInstructor)
        {
            return BadRequest(new { message = "Yardımcı öğretim elemanı dersin sorumlusu olarak atanamaz; yardımcı olarak atanabilir." });
        }

        if (!CourseAccess.IsSameDepartment(instructor.Department, course.Department))
        {
            return BadRequest(new { message = "Sorumlu öğretim elemanı dersin bölümünden seçilmelidir." });
        }

        if (request.AssistantInstructorId.HasValue && request.AssistantInstructorId.Value > 0)
        {
            var assistantCandidate = await _context.Users.FindAsync(request.AssistantInstructorId.Value);
            if (assistantCandidate == null || !assistantCandidate.IsActive || assistantCandidate.Role == UserRole.Admin ||
                !CourseAccess.IsSameDepartment(assistantCandidate.Department, course.Department))
            {
                return BadRequest(new { message = "Yardımcı öğretim elemanı bölümünüzdeki aktif bir öğretim elemanı olmalıdır." });
            }
        }

        int? previousInstructorId = course.IsInstructorAssigned ? course.InstructorId : null;
        int? previousAssistantId = course.AssistantInstructorId;

        course.InstructorId = instructor.Id;
        course.IsInstructorAssigned = true;
        if (request.AssistantInstructorId.HasValue)
        {
            int? nextAssistantId = request.AssistantInstructorId.Value > 0 ? request.AssistantInstructorId.Value : null;
            if (nextAssistantId == instructor.Id) nextAssistantId = null;
            course.AssistantInstructorId = nextAssistantId;
        }
        await _context.AddAuditAsync(currentUser, "CourseInstructorAssigned", "Course", course.Id.ToString(),
            oldValue: $"Sorumlu: {previousInstructorId?.ToString() ?? "-"}, Yardımcı: {previousAssistantId?.ToString() ?? "-"}",
            newValue: $"Sorumlu: {instructor.Id} ({instructor.FullName}), Yardımcı: {course.AssistantInstructorId?.ToString() ?? "-"}",
            courseCode: course.Code, department: course.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        // Otomatik Bildirimler (Notifications Entegrasyonu)
        try
        {
            string termInfo = $"{course.Semester} {course.AcademicYear}".Trim();
            var notificationsToAdd = new List<Notification>();

            if (previousInstructorId != instructor.Id)
            {
                notificationsToAdd.Add(new Notification
                {
                    UserId = instructor.Id,
                    Title = "Yeni Ders Ataması (Sorumlu Öğretim Elemanı)",
                    Message = $"{course.Code} - {course.Name} ({termInfo}) dersine Sorumlu Öğretim Elemanı olarak atandınız.",
                    Type = "CourseAssignment",
                    IsRead = false,
                    RelatedUrl = $"/course/{course.Id}",
                    CreatedAt = DateTime.UtcNow
                });

                if (previousInstructorId.HasValue && previousInstructorId.Value != instructor.Id)
                {
                    notificationsToAdd.Add(new Notification
                    {
                        UserId = previousInstructorId.Value,
                        Title = "Ders Ataması Güncellendi",
                        Message = $"{course.Code} - {course.Name} ({termInfo}) dersindeki Sorumlu Öğretim Elemanı atamanız kaldırıldı.",
                        Type = "Warning",
                        IsRead = false,
                        RelatedUrl = "/",
                        CreatedAt = DateTime.UtcNow
                    });
                }
            }

            if (previousAssistantId != course.AssistantInstructorId)
            {
                if (course.AssistantInstructorId.HasValue)
                {
                    notificationsToAdd.Add(new Notification
                    {
                        UserId = course.AssistantInstructorId.Value,
                        Title = "Yeni Ders Ataması (Yardımcı Öğretim Elemanı)",
                        Message = $"{course.Code} - {course.Name} ({termInfo}) dersine Yardımcı Öğretim Elemanı olarak atandınız.",
                        Type = "CourseAssignment",
                        IsRead = false,
                        RelatedUrl = $"/course/{course.Id}",
                        CreatedAt = DateTime.UtcNow
                    });
                }

                if (previousAssistantId.HasValue && previousAssistantId != course.AssistantInstructorId)
                {
                    notificationsToAdd.Add(new Notification
                    {
                        UserId = previousAssistantId.Value,
                        Title = "Yardımcı Öğretim Elemanı Yetkisi Kaldırıldı",
                        Message = $"{course.Code} - {course.Name} ({termInfo}) dersindeki Yardımcı Öğretim Elemanı atamanız kaldırıldı.",
                        Type = "Warning",
                        IsRead = false,
                        RelatedUrl = "/",
                        CreatedAt = DateTime.UtcNow
                    });
                }
            }

            if (notificationsToAdd.Count > 0)
            {
                await _context.Notifications.AddRangeAsync(notificationsToAdd);
                await _context.SaveChangesAsync();
            }
        }
        catch (Exception notifEx)
        {
            _logger.LogWarning(notifEx, "Ders atama bildirimi oluşturulurken uyarı oluştu (CourseId={CourseId}).", course.Id);
        }

        User? assistant = null;
        if (course.AssistantInstructorId.HasValue)
        {
            assistant = await _context.Users.FindAsync(course.AssistantInstructorId.Value);
        }

        return Ok(new
        {
            message = assistant != null
                ? $"{course.Code} - {course.Name} dersi sorumlu öğretim üyesi {instructor.Title} {instructor.FullName} ve yardımcı öğretim elemanı {assistant.Title} {assistant.FullName} olarak güncellendi."
                : $"{course.Code} - {course.Name} dersi başarıyla {instructor.Title} {instructor.FullName} hocaya atandı.",
            courseId = course.Id,
            instructorId = instructor.Id,
            instructorName = $"{instructor.Title} {instructor.FullName}".Trim(),
            assistantInstructorId = course.AssistantInstructorId,
            assistantInstructorName = assistant != null ? $"{assistant.Title} {assistant.FullName}".Trim() : null
        });
    }

    [HttpPut("bologna/courses/{courseId}/outcomes")]
    public async Task<IActionResult> UpdateCourseBolognaOutcomes(int courseId, [FromBody] UpdateBolognaOutcomesDto request)
    {
        // Yönerge: Öğrenme çıktıları yalnızca Bologna'dan çekilir ve karşılaştırmalı onay (preview-sync → apply-sync)
        // ile güncellenir. Elle ÖÇ ekleme/düzenleme kapatıldı.
        await Task.CompletedTask;
        return BadRequest(new
        {
            message = "Öğrenme çıktıları elle eklenemez veya düzenlenemez. 'Bologna'dan Dersleri Getir' ile Eski/Yeni karşılaştırmasını onaylayınız.",
            courseId,
            requestedCount = request?.Outcomes?.Count ?? 0
        });
    }

    // --- DEKANLIK AKADEMİK YIL VE DÖNEM (GÜZ/BAHAR) AÇMA, KAPATMA, ARŞİVLEME & FAKÜLTE/BÖLÜM RAPORLARI ---
    // Akademik dönemler artık veritabanında (AcademicTerms) tutulur; sunucu yeniden başladığında kaybolmaz.
    private async Task<List<AcademicTerm>> LoadTermsAsync() =>
        await _context.AcademicTerms.AsNoTracking()
            .OrderByDescending(t => t.AcademicYear)
            .ThenBy(t => t.Semester)
            .ToListAsync();

    [HttpGet("academic-terms")]
    public async Task<IActionResult> GetAcademicTerms()
    {
        var snapshotsCount = await _context.ExamArchiveSnapshots.CountAsync();
        return Ok(new
        {
            terms = await LoadTermsAsync(),
            archivedSnapshotsCount = snapshotsCount
        });
    }

    [HttpPost("academic-terms")]
    public async Task<IActionResult> CreateOrOpenAcademicTerm([FromBody] CreateAcademicTermDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (!IsCallerAdmin(currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Akademik yıl ve güz/bahar dönemlerini açma yetkisi yalnızca Dekanlık (Admin) rolüne aittir." });
        }

        if (string.IsNullOrWhiteSpace(request?.AcademicYear) || !System.Text.RegularExpressions.Regex.IsMatch(request.AcademicYear.Trim(), @"^\d{4}-\d{4}$"))
        {
            return BadRequest(new { message = "Akademik yıl 'YYYY-YYYY' biçiminde girilmelidir." });
        }
        var allowedSemesters = new[] { "Güz", "Bahar", "Yaz" };
        string sem = (request.Semester ?? string.Empty).Trim();
        if (!allowedSemesters.Contains(sem, StringComparer.OrdinalIgnoreCase))
        {
            return BadRequest(new { message = "Dönem 'Güz', 'Bahar' veya 'Yaz' olmalıdır." });
        }
        sem = allowedSemesters.First(x => x.Equals(sem, StringComparison.OrdinalIgnoreCase));
        string year = request.AcademicYear.Trim();

        var existing = await _context.AcademicTerms.FirstOrDefaultAsync(t => t.AcademicYear == year && t.Semester == sem);
        if (existing != null && existing.Status == "Archived")
        {
            return BadRequest(new { message = $"{year} {sem} dönemi arşivlenmiştir ve yeniden açılamaz (arşivdeki dönemler değiştirilemez)." });
        }

        string oldStatus = existing?.Status ?? "Yok";
        if (existing != null)
        {
            existing.Status = "Active";
            existing.ClosedAt = null;
            existing.EffectiveDate = request.EffectiveDate ?? DateTime.UtcNow.ToString("yyyy-MM-dd");
        }
        else
        {
            existing = new AcademicTerm
            {
                AcademicYear = year,
                Semester = sem,
                Status = "Active",
                EffectiveDate = request.EffectiveDate ?? DateTime.UtcNow.ToString("yyyy-MM-dd"),
                VersionTag = $"v{year}-{sem}",
                CreatedAt = DateTime.UtcNow
            };
            await _context.AcademicTerms.AddAsync(existing);
        }

        await _context.AddAuditAsync(currentUser, "AcademicTermOpened", "AcademicTerm", $"{year} {sem}",
            oldValue: oldStatus, newValue: $"Active (yürürlük {existing.EffectiveDate})",
            ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = $"{year} {sem} akademik dönemi Dekanlık tarafından açıldı.",
            term = existing,
            terms = await LoadTermsAsync()
        });
    }

    [HttpPut("academic-terms/{id}/status")]
    public async Task<IActionResult> UpdateAcademicTermStatus(int id, [FromBody] UpdateAcademicTermStatusDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (!IsCallerAdmin(currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Akademik dönemleri kapatma ve arşivleme yetkisi yalnızca Dekanlık (Admin) rolüne aittir." });
        }

        var term = await _context.AcademicTerms.FirstOrDefaultAsync(t => t.Id == id);
        if (term == null)
        {
            return NotFound(new { message = "Akademik dönem bulunamadı." });
        }

        string oldStatus = term.Status;
        string newStatus = (request?.Status ?? string.Empty).Trim();
        if (newStatus is not ("Active" or "Closed" or "Archived"))
        {
            return BadRequest(new { message = "Geçersiz dönem durumu. 'Active', 'Closed' veya 'Archived' olmalıdır." });
        }
        if (oldStatus == "Archived")
        {
            return BadRequest(new { message = "Arşivlenmiş dönemin durumu değiştirilemez." });
        }

        term.Status = newStatus;
        if (newStatus == "Closed") term.ClosedAt = DateTime.UtcNow;

        if (newStatus == "Archived")
        {
            term.ArchivedAt = DateTime.UtcNow;
            term.ClosedAt ??= DateTime.UtcNow;
            term.VersionTag = $"v{term.AcademicYear}-{term.Semester} (Dondurulmuş Arşiv - {DateTime.UtcNow:dd.MM.yyyy})";

            // Dönem arşivlendiğinde o döneme ait sınavlar, her birinin kendi dondurulmuş kurallarıyla Snapshot olarak saklanır
            var termExams = await _context.Exams
                .Include(e => e.Course)
                .Include(e => e.OutcomeQuestionMappings)
                    .ThenInclude(m => m.LearningOutcome)
                .Include(e => e.StudentExamResults)
                .Where(e => e.Course.AcademicYear == term.AcademicYear && e.Course.Semester.StartsWith(term.Semester))
                .ToListAsync();

            foreach (var exam in termExams)
            {
                bool hasSnap = await _context.ExamArchiveSnapshots.AnyAsync(s => s.ExamId == exam.Id);
                if (hasSnap) continue;

                var outcomes = exam.OutcomeQuestionMappings
                    .Where(m => m.LearningOutcome != null)
                    .Select(m => m.LearningOutcome)
                    .GroupBy(l => l.Id)
                    .Select(g => new { g.First().Id, g.First().Code, g.First().Version, g.First().Description })
                    .ToList();
                var attended = exam.StudentExamResults.Where(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0).ToList();
                decimal avg = attended.Any() ? Math.Round(attended.Average(r => r.FinalScore), 2) : 0m;

                await _context.ExamArchiveSnapshots.AddAsync(new ExamArchiveSnapshot
                {
                    ExamId = exam.Id,
                    CourseCode = exam.Course.Code,
                    CourseName = exam.Course.Name,
                    Department = exam.Course.Department,
                    AcademicYear = term.AcademicYear,
                    Semester = term.Semester,
                    ExamType = exam.ExamType.ToString(),
                    VersionTag = term.VersionTag,
                    FrozenOutcomesJson = System.Text.Json.JsonSerializer.Serialize(outcomes),
                    FrozenGradingScalesJson = System.Text.Json.JsonSerializer.Serialize(RegulationSnapshot.ScalesFor(exam)),
                    FrozenStatsJson = System.Text.Json.JsonSerializer.Serialize(new { examTitle = exam.Title, evaluatedStudents = attended.Count, classAverage = avg }),
                    IsLocked = true,
                    ArchivedByUserName = currentUser != null ? $"{currentUser.Title} {currentUser.FullName}".Trim() : "Dekanlık Yönetimi",
                    ArchivedAt = DateTime.UtcNow
                });
            }
        }

        await _context.AddAuditAsync(currentUser, "AcademicTermStatusChanged", "AcademicTerm", term.Id.ToString(),
            oldValue: oldStatus, newValue: newStatus,
            reason: $"{term.AcademicYear} {term.Semester}", ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = $"{term.AcademicYear} {term.Semester} akademik dönemi '{(newStatus == "Archived" ? "Arşivlendi (Donduruldu)" : newStatus == "Closed" ? "Kapatıldı" : "Aktif")}' olarak güncellendi.",
            term,
            terms = await LoadTermsAsync()
        });
    }

    // --- FAKÜLTE / BÖLÜM DEĞERLENDİRME TAMAMLANMA RAPORLARI VE DENETİM (AUDIT LOG) İZLEME ---
    [HttpGet("governance-overview")]
    public async Task<IActionResult> GetGovernanceOverview([FromQuery] string? department, [FromQuery] int? termId)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || (currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Yönetim ve denetim raporlarına yalnızca Dekanlık ve Bölüm Başkanlığı erişebilir." });
        }

        // Yönerge 2: Bölüm Başkanlığı kendi bölümünü, Dekanlık fakülteyi izler.
        string? deptFilter = currentUser.Role == UserRole.AdminInstructor
            ? (currentUser.Department?.Trim() ?? string.Empty)
            : (!string.IsNullOrWhiteSpace(department) && !TechnologyFaculty.IsAllDepartments(department) ? department.Trim() : null);

        var terms = await LoadTermsAsync();
        // Seçilen dönem; verilmezse en güncel aktif dönem, o da yoksa en güncel dönem.
        var selectedTerm = termId.HasValue
            ? terms.FirstOrDefault(t => t.Id == termId.Value)
            : terms.Where(t => t.Status == "Active").OrderByDescending(t => t.AcademicYear, StringComparer.Ordinal).ThenByDescending(t => t.CreatedAt).FirstOrDefault()
              ?? terms.OrderByDescending(t => t.AcademicYear, StringComparer.Ordinal).ThenByDescending(t => t.CreatedAt).FirstOrDefault();

        var coursesQuery = _context.Courses
            .Include(c => c.Instructor)
            .Include(c => c.AssistantInstructor)
            .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
            .Include(c => c.Exams)
                .ThenInclude(e => e.StudentExamResults)
            .AsNoTracking();

        if (!string.IsNullOrWhiteSpace(deptFilter))
        {
            coursesQuery = coursesQuery.Where(c => c.Department == deptFilter);
        }
        if (selectedTerm != null)
        {
            string year = selectedTerm.AcademicYear;
            string sem = selectedTerm.Semester;
            coursesQuery = coursesQuery.Where(c => c.AcademicYear == year && c.Semester.StartsWith(sem));
        }

        var courses = await coursesQuery.OrderBy(c => c.Department).ThenBy(c => c.Code).ToListAsync();

        static bool Evaluated(Exam e) => e.StudentExamResults.Any(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0);

        var courseReports = courses.Select(c =>
        {
            bool assigned = c.IsInstructorAssigned && c.InstructorId != null;
            bool hasMidterm = c.Exams.Any(e => e.ExamType == ExamType.Midterm && Evaluated(e));
            bool hasFinal = c.Exams.Any(e => e.ExamType == ExamType.Final && Evaluated(e));
            bool hasResit = c.Exams.Any(e => e.ExamType == ExamType.Resit && Evaluated(e));
            bool hasProject = c.Exams.Any(e => e.ExamType == ExamType.Project && Evaluated(e));
            int evaluatedExams = c.Exams.Count(Evaluated);
            // Ders bazlı değerlendirme planı henüz tanımlanamadığı için dönem sonu bileşeni (final ya da proje) kesinleşmişse tamamlanmış sayılır.
            bool completed = hasFinal || hasProject;
            // Değerlendirme sayfası yalnızca dersin sorumlu/yardımcı öğretim elemanına açılır (Kural 3).
            bool canOpenExams = CourseAccess.IsCourseStaff(c, currentUser);
            string status = !assigned ? "Öğretim elemanı atanmadı"
                : completed ? "Tamamlandı"
                : evaluatedExams > 0 ? "Devam ediyor"
                : "Başlanmadı";
            var attendedResults = c.Exams.SelectMany(e => e.StudentExamResults).Where(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0).ToList();
            // Teslim Gereksinimleri 11: Bölüm Başkanlığı ve Dekanlık dersin sonuçlarını yalnızca öğretim elemanı raporu
            // gönderdikten sonra görür. Dönem raporu gönderildiyse tüm sınavlar, aksi halde yalnızca raporu gönderilmiş sınavlar.
            bool termVisible = CourseAccess.CanViewTermReport(c, currentUser);
            var visibleExams = c.Exams.Where(e => termVisible || CourseAccess.CanViewExamReport(e, c, currentUser)).ToList();
            bool resultsVisible = termVisible || visibleExams.Count > 0;

            return new
            {
                courseId = c.Id,
                code = c.Code,
                name = c.Name,
                department = c.Department,
                academicYear = c.AcademicYear,
                semester = c.Semester,
                instructorName = assigned && c.Instructor != null ? $"{c.Instructor.Title} {c.Instructor.FullName}".Trim() : "Atanmadı",
                assistantInstructorName = c.AssistantInstructor != null ? $"{c.AssistantInstructor.Title} {c.AssistantInstructor.FullName}".Trim() : null,
                isAssigned = assigned,
                outcomesCount = c.LearningOutcomes.Count,
                examsCount = c.Exams.Count,
                evaluatedExamsCount = evaluatedExams,
                hasMidterm,
                hasFinal,
                hasResit,
                hasProject,
                isEvaluationCompleted = assigned && completed,
                evaluationCompletionStatus = status,
                averageScore = termVisible && attendedResults.Any() ? Math.Round(attendedResults.Average(r => r.FinalScore), 1) : (decimal?)null,
                resultsVisible,
                termReportSentToDeanAt = c.TermReportSentToDeanAt,
                termReportSentByUserName = c.TermReportSentByUserName,
                exams = visibleExams.OrderBy(e => e.ExamDate).Select(e => new
                {
                    e.Id,
                    e.Title,
                    examType = e.ExamType.ToString(),
                    reportStatus = e.ReportStatus,
                    canOpen = canOpenExams || CourseAccess.CanViewExamReport(e, c, currentUser),
                    evaluatedStudents = e.StudentExamResults.Count(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0),
                    average = Evaluated(e)
                        ? Math.Round(e.StudentExamResults.Where(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0).Average(r => r.FinalScore), 1)
                        : (decimal?)null
                }).ToList()
            };
        }).ToList();

        // İşlem kayıtları seçili döneme göre süzülür:
        //  - derse/sınava bağlı kayıt → o ders/sınav bu dönemdeyse,
        //  - dönem kaydı → bu dönemin kendisiyse,
        //  - ders dışı kayıt (rol devri, Bologna aktarımı, yönetmelik) → dönemin tarih aralığındaysa
        //    (dönem açıldığı andan bir sonraki dönem açılana kadar; ilk dönemin alt sınırı yoktur).
        var termCourseIds = courses.Select(c => c.Id).ToHashSet();
        var termExamIds = courses.SelectMany(c => c.Exams).Select(e => e.Id).ToHashSet();
        var termCourseCodes = courses.Select(c => c.Code).ToHashSet();
        DateTime windowStart = DateTime.MinValue, windowEnd = DateTime.MaxValue;
        if (selectedTerm != null)
        {
            var ordered = terms.OrderBy(t => t.CreatedAt).ToList();
            int idx = ordered.FindIndex(t => t.Id == selectedTerm.Id);
            if (idx > 0) windowStart = selectedTerm.CreatedAt;
            if (idx >= 0 && idx < ordered.Count - 1) windowEnd = ordered[idx + 1].CreatedAt;
        }
        bool InWindow(DateTime at) => selectedTerm == null || (at >= windowStart && at < windowEnd);

        var scoreChanges = (await _context.ScoreChanges
                .AsNoTracking()
                .OrderByDescending(s => s.ChangedAt)
                .Take(500)
                .ToListAsync())
            .Where(s =>
            {
                if (s.ExamId.HasValue) return termExamIds.Contains(s.ExamId.Value);
                bool special = s.CourseCode is "DEKANLIK" or "BOLUM-BSK" or "BOLOGNA-SYNC";
                if (!special) return termCourseCodes.Contains(s.CourseCode);
                // Bölüm Başkanlığı yalnızca kendi bölümünün başkanlık devrini görür; Dekanlık hepsini.
                if (deptFilter != null && !(s.CourseCode == "BOLUM-BSK" && s.ExamTitle.StartsWith(deptFilter))) return false;
                return InWindow(s.ChangedAt);
            })
            .Take(100)
            .ToList();

        var snapshotsQuery = _context.ExamArchiveSnapshots.AsNoTracking()
            .Where(s => deptFilter == null || s.Department == deptFilter);
        if (selectedTerm != null)
        {
            string year = selectedTerm.AcademicYear;
            string sem = selectedTerm.Semester;
            snapshotsQuery = snapshotsQuery.Where(s => s.AcademicYear == year && s.Semester == sem);
        }
        var snapshotRows = await snapshotsQuery.OrderByDescending(s => s.ArchivedAt).Take(100).ToListAsync();

        // Dekanlık, arşiv istatistiklerini (ortalamalar) yalnızca dönem raporu kendisine gönderilmiş derslerde görür.
        // Varsayılan gizli: ders silinmiş ya da dönem adı eşleşmiyorsa da istatistik açılmaz.
        // Bölüm Başkanlığı da arşiv istatistiklerini yalnızca raporu gönderilmiş derslerde görür (Teslim Gereksinimleri 11).
        bool isDean = currentUser.Role == UserRole.Admin || currentUser.Role == UserRole.AdminInstructor;
        var sentCourses = await _context.Courses.AsNoTracking()
            .Where(c => isDean && c.TermReportSentToDeanAt != null)
            .Select(c => new { c.Id, c.Code, c.AcademicYear, c.Semester })
            .ToListAsync();
        var sentCourseKeys = sentCourses
            .Select(c => $"{c.Code}|{c.AcademicYear}|{c.Semester}")
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var sentCourseIds = sentCourses.Select(c => c.Id).ToHashSet();
        var snapshotExamIdList = snapshotRows.Where(s => s.ExamId.HasValue).Select(s => s.ExamId!.Value).Distinct().ToList();
        var snapshotExamCourseIds = isDean && snapshotExamIdList.Count > 0
            ? await _context.Exams.AsNoTracking()
                .Where(e => snapshotExamIdList.Contains(e.Id))
                .ToDictionaryAsync(e => e.Id, e => e.CourseId)
            : new Dictionary<int, int>();
        bool StatsHidden(ExamArchiveSnapshot s)
        {
            if (!isDean) return false;
            if (s.ExamId.HasValue && snapshotExamCourseIds.TryGetValue(s.ExamId.Value, out int courseId))
                return !sentCourseIds.Contains(courseId);
            return !sentCourseKeys.Contains($"{s.CourseCode}|{s.AcademicYear}|{s.Semester}");
        }

        // Arşiv kopyasından sınavın değerlendirme sayfasına geçiş: yalnızca dersin öğretim elemanı açabilir.
        var snapshotExamIds = snapshotRows.Where(s => s.ExamId.HasValue).Select(s => s.ExamId!.Value).Distinct().ToList();
        var openableExamIds = snapshotExamIds.Count == 0
            ? new HashSet<int>()
            : (await _context.Exams.AsNoTracking().Include(e => e.Course)
                    .Where(e => snapshotExamIds.Contains(e.Id)).ToListAsync())
                .Where(e => e.Course != null && CourseAccess.IsCourseStaff(e.Course, currentUser))
                .Select(e => e.Id)
                .ToHashSet();
        var snapshots = snapshotRows.Select(s => new
        {
            s.Id,
            s.ExamId,
            s.CourseCode,
            s.CourseName,
            s.Department,
            s.AcademicYear,
            s.Semester,
            s.ExamType,
            s.VersionTag,
            FrozenStatsJson = StatsHidden(s) ? null : s.FrozenStatsJson,
            statsHidden = StatsHidden(s),
            s.ArchivedByUserName,
            s.ArchivedAt,
            canOpen = s.ExamId.HasValue && openableExamIds.Contains(s.ExamId.Value)
        }).ToList();

        // Genel denetim kaydı (kritik işlemler, yardımcı atamaları, yönetmelik/dönem değişiklikleri)
        var auditRows = (await _context.AuditLogs
                .AsNoTracking()
                .Where(a => deptFilter == null || a.Department == deptFilter)
                .OrderByDescending(a => a.CreatedAt)
                .Take(500)
                .ToListAsync())
            .Where(a =>
            {
                if (selectedTerm == null) return true;
                bool hasId = int.TryParse(a.EntityId, out int entityId);
                // Silinen ders/sınav artık listede olmadığından tarihine göre değerlendirilir.
                if (a.Action == "CourseDeleted") return InWindow(a.CreatedAt);
                if (a.EntityType == "Course" && hasId) return termCourseIds.Contains(entityId);
                if (a.EntityType == "Exam" && hasId && a.Action != "ExamDeleted") return termExamIds.Contains(entityId);
                if (a.EntityType == "AcademicTerm" && hasId) return entityId == selectedTerm.Id;
                if (!string.IsNullOrEmpty(a.CourseCode)) return termCourseCodes.Contains(a.CourseCode);
                return InWindow(a.CreatedAt);
            })
            .Take(100)
            .ToList();

        // Okunabilirlik: eski kayıtlardaki "Sorumlu: 1, Yardımcı: 5" gibi kullanıcı numaraları isimle gösterilir; ders adı eklenir.
        var staffIdPattern = new System.Text.RegularExpressions.Regex(@"(Sorumlu|Yardımcı): (\d+)(?: \([^)]*\))?");
        var referencedUserIds = auditRows
            .SelectMany(a => new[] { a.OldValue, a.NewValue })
            .Where(v => !string.IsNullOrEmpty(v))
            .SelectMany(v => staffIdPattern.Matches(v!).Select(m => int.Parse(m.Groups[2].Value)))
            .Distinct()
            .ToList();
        var staffNames = referencedUserIds.Count == 0
            ? new Dictionary<int, string>()
            : await _context.Users.AsNoTracking()
                .Where(u => referencedUserIds.Contains(u.Id))
                .ToDictionaryAsync(u => u.Id, u => $"{u.Title} {u.FullName}".Trim());
        string? HumanizeStaff(string? value) => string.IsNullOrEmpty(value)
            ? value
            : staffIdPattern.Replace(value, m =>
            {
                int id = int.Parse(m.Groups[2].Value);
                return $"{m.Groups[1].Value}: {(staffNames.TryGetValue(id, out var n) ? n : $"#{id}")}";
            });

        var auditCourseCodes = auditRows.Where(a => !string.IsNullOrEmpty(a.CourseCode)).Select(a => a.CourseCode!).Distinct().ToList();
        var courseNamesByCode = (await _context.Courses.AsNoTracking()
                .Where(c => auditCourseCodes.Contains(c.Code))
                .Select(c => new { c.Code, c.Name })
                .ToListAsync())
            .GroupBy(c => c.Code)
            .ToDictionary(g => g.Key, g => g.First().Name);

        var systemAuditLogs = auditRows.Select(a => new
        {
            a.Id,
            a.CreatedAt,
            a.UserName,
            a.UserRole,
            a.Action,
            a.EntityType,
            a.EntityId,
            a.CourseCode,
            courseName = a.CourseCode != null && courseNamesByCode.TryGetValue(a.CourseCode, out var cn) ? cn : null,
            a.Department,
            oldValue = HumanizeStaff(a.OldValue),
            newValue = HumanizeStaff(a.NewValue),
            a.Reason
        }).ToList();

        return Ok(new
        {
            departmentFilter = deptFilter ?? "Tüm Bölümler (Teknoloji Fakültesi)",
            selectedTerm,
            totalCourses = courseReports.Count,
            completedCoursesCount = courseReports.Count(c => c.isEvaluationCompleted),
            pendingCoursesCount = courseReports.Count(c => c.isAssigned && !c.isEvaluationCompleted),
            unassignedCoursesCount = courseReports.Count(c => !c.isAssigned),
            courseReports,
            scoreChanges,
            snapshots,
            systemAuditLogs,
            academicTerms = terms
        });
    }

    // Kriptografik olarak güvenli, tahmin edilemez geçici şifre (System.Random yerine RandomNumberGenerator)
    private static string GenerateTemporaryPassword() => PasswordHasher.GenerateTemporaryPassword();

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}

public class UserDto
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string? Title { get; set; }
    public string Department { get; set; } = string.Empty;
    public string Role { get; set; } = string.Empty;
    public bool IsActive { get; set; }
    public bool IsProtected { get; set; }
    public bool MustChangePassword { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class CreateUserAdminDto
{
    public string? Username { get; set; }
    public string Email { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string? Title { get; set; }
    public string? Department { get; set; }
    public UserRole Role { get; set; } = UserRole.Instructor;
}

public class GradingRegulationDto
{
    public int MidtermWeight { get; set; } = 40;
    public int FinalWeight { get; set; } = 60;
    /// <summary>"Max" (varsayılan) veya "Replace" — bütünlemenin finalin yerine geçmesi</summary>
    public string? ResitPolicy { get; set; }
    /// <summary>Yürürlük tarihi (yyyy-MM-dd) ve dönem bilgisi — sürüm kaydı için</summary>
    public string? EffectiveFrom { get; set; }
    public string? Term { get; set; }
    public string? Reason { get; set; }
    public Dictionary<string, decimal[]>? Ranges { get; set; }
    public List<GradeScaleItemModel>? Scales { get; set; }
}

public class CreateDepartmentDto
{
    public string? Code { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Faculty { get; set; }
}

public class BolognaSyncRequestDto
{
    public string? Department { get; set; }
    public string? BolognaEndpoint { get; set; }
}

public class BolognaOutcomeDto
{
    public string Code { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
}

public class BolognaCourseImportItemDto
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string? Semester { get; set; }
    public string? AcademicYear { get; set; }
    public int? InstructorId { get; set; }
    public List<BolognaOutcomeDto> Outcomes { get; set; } = new();
}

public class BolognaBulkImportDto
{
    public string? Department { get; set; }
    public List<BolognaCourseImportItemDto> Courses { get; set; } = new();
}

public class AssignCourseInstructorDto
{
    public int InstructorId { get; set; }
    public int? AssistantInstructorId { get; set; }
}

public class UpdateBolognaOutcomesDto
{
    public List<BolognaOutcomeDto> Outcomes { get; set; } = new();
}

public class AcademicTermModel
{
    public int Id { get; set; }
    public string AcademicYear { get; set; } = "2026-2027";
    public string Semester { get; set; } = "Güz";
    public string Status { get; set; } = "Active"; // Active, Closed, Archived
    public string EffectiveDate { get; set; } = "2026-09-15";
    public string VersionTag { get; set; } = "v2026.1-Güz";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class CreateAcademicTermDto
{
    public string? AcademicYear { get; set; }
    public string? Semester { get; set; }
    public string? EffectiveDate { get; set; }
}

public class UpdateAcademicTermStatusDto
{
    public string Status { get; set; } = "Archived";
}
