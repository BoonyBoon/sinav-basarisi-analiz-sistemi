using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize(Roles = "AdminInstructor")] // Yönerge 2: Bologna aktarımı ve ders–öğretim elemanı eşleştirmesi Bölüm Başkanlığının görevidir
public class BolognaController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IBolognaScraperService _bolognaScraperService;
    private readonly ILogger<BolognaController> _logger;

    public BolognaController(
        AppDbContext context,
        IBolognaScraperService bolognaScraperService,
        ILogger<BolognaController> logger)
    {
        _context = context;
        _bolognaScraperService = bolognaScraperService;
        _logger = logger;
    }

    /// <summary>
    /// Yönerge Bölüm 2 Kuralı:
    /// Bölüm Başkanlığı (AdminInstructor) kendi bölümünün Bologna derslerini ve ÖÇ'lerini yönetir, öğretim elemanı atar.
    /// Yalnızca Bölüm Başkanlığı kendi bölümünün Bologna derslerini görür ve yönetir (Yönerge 2).
    /// </summary>
    [HttpGet("courses")]
    public async Task<IActionResult> GetBolognaCourses([FromQuery] string? department)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Bologna modülüne yalnızca Bölüm Başkanlığı erişebilir (Yönerge 2)."
            });
        }

        var query = _context.Courses
            .Include(c => c.Instructor)
            .Include(c => c.AssistantInstructor)
            .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
            .AsNoTracking();

        // Bölüm Başkanı yalnızca kendi bölümünün derslerini görür ve yönetir
        if (currentUser.Role == UserRole.AdminInstructor)
        {
            string ownDept = currentUser.Department?.Trim() ?? "Bilgisayar Mühendisliği";
            query = query.Where(c => c.Department == ownDept);
        }
        else if (!string.IsNullOrWhiteSpace(department) && !TechnologyFaculty.IsAllDepartments(department))
        {
            query = query.Where(c => c.Department == department.Trim());
        }
        else
        {
            var facultyDepartments = TechnologyFaculty.DepartmentNames.ToList();
            query = query.Where(c => facultyDepartments.Contains(c.Department));
        }

        var catalogCourses = await query
            .OrderBy(c => c.Code)
            .Select(c => new
            {
                id = c.Id,
                code = c.Code,
                name = c.Name,
                department = c.Department,
                academicYear = c.AcademicYear,
                semester = c.Semester,
                instructorId = c.IsInstructorAssigned ? c.InstructorId : null,
                instructorName = (c.IsInstructorAssigned && c.Instructor != null) ? $"{c.Instructor.Title} {c.Instructor.FullName}".Trim() : "Atanmadı",
                assistantInstructorId = c.AssistantInstructorId,
                assistantInstructorName = c.AssistantInstructor != null ? $"{c.AssistantInstructor.Title} {c.AssistantInstructor.FullName}".Trim() : null,
                learningOutcomes = c.LearningOutcomes
                    .OrderBy(lo => lo.Code)
                    .Select(lo => new
                    {
                        id = lo.Id,
                        code = lo.Code,
                        description = lo.Description
                    })
                    .ToList()
            })
            .ToListAsync();

        return Ok(catalogCourses);
    }

    /// <summary>
    /// Yönerge Kuralı (Karşılaştırmalı Onaylı Güncelleme):
    /// Bologna'dan dersleri ve ÖÇ'leri çeker, veritabanına doğrudan yazmadan önce
    /// "Eski Bilgi vs. Yeni Bilgi" karşılaştırma (Diff) listesini döner.
    /// </summary>
    [HttpPost("preview-sync")]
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

    /// <summary>
    /// Kullanıcı karşılaştırma tablosunu (Diff Modal) onayladığında değişiklikleri yeni sürüm olarak veritabanına uygular.
    /// </summary>
    [HttpPost("apply-sync")]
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

    [HttpPut("courses/{courseId}/assign-instructor")]
    public async Task<IActionResult> AssignCourseInstructor(int courseId, [FromBody] AssignCourseInstructorDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        // Yönerge Bölüm 2: Derslere sorumlu/yardımcı öğretim elemanı atama BÖLÜM BAŞKANLIĞI yetkisindedir.
        // Dekanlık Bologna aktarımı yapmaz; bölümlerin durumunu Dönem & Raporlar ekranından izler.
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
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Bölüm Başkanı yalnızca kendi bölümündeki derslere öğretim elemanı atayabilir."
            });
        }

        var targetUser = await _context.Users.FindAsync(request.InstructorId);
        if (targetUser == null || !targetUser.IsActive || targetUser.Role == UserRole.AssistantInstructor)
        {
            return BadRequest(new { message = "Atanacak aktif öğretim üyesi bulunamadı (yardımcı öğretim elemanı sorumlu olarak atanamaz)." });
        }

        if (!CourseAccess.IsSameDepartment(targetUser.Department, course.Department))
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

        course.InstructorId = targetUser.Id;
        course.IsInstructorAssigned = true;
        if (request.AssistantInstructorId.HasValue)
        {
            int? nextAssistantId = request.AssistantInstructorId.Value > 0 ? request.AssistantInstructorId.Value : null;
            if (nextAssistantId == targetUser.Id) nextAssistantId = null;
            course.AssistantInstructorId = nextAssistantId;
        }
        await _context.AddAuditAsync(currentUser, "CourseInstructorAssigned", "Course", course.Id.ToString(),
            oldValue: $"Sorumlu: {previousInstructorId?.ToString() ?? "-"}, Yardımcı: {previousAssistantId?.ToString() ?? "-"}",
            newValue: $"Sorumlu: {targetUser.Id} ({targetUser.FullName}), Yardımcı: {course.AssistantInstructorId?.ToString() ?? "-"}",
            courseCode: course.Code, department: course.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        // Otomatik Bildirimler (Notifications Entegrasyonu)
        try
        {
            string termInfo = $"{course.Semester} {course.AcademicYear}".Trim();
            var notificationsToAdd = new List<Notification>();

            if (previousInstructorId != targetUser.Id)
            {
                notificationsToAdd.Add(new Notification
                {
                    UserId = targetUser.Id,
                    Title = "Yeni Ders Ataması (Sorumlu Öğretim Elemanı)",
                    Message = $"{course.Code} - {course.Name} ({termInfo}) dersine Sorumlu Öğretim Elemanı olarak atandınız.",
                    Type = "CourseAssignment",
                    IsRead = false,
                    RelatedUrl = $"/course/{course.Id}",
                    CreatedAt = DateTime.UtcNow
                });

                if (previousInstructorId.HasValue && previousInstructorId.Value != targetUser.Id)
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
            _logger.LogWarning(notifEx, "Bologna ders atama bildirimi oluşturulurken uyarı oluştu (CourseId={CourseId}).", course.Id);
        }

        return Ok(new
        {
            message = $"{course.Code} - {course.Name} dersi {targetUser.Title} {targetUser.FullName} hocamıza başarıyla atandı.",
            courseId = course.Id,
            instructorId = targetUser.Id,
            instructorName = $"{targetUser.Title} {targetUser.FullName}".Trim()
        });
    }

    [HttpPut("courses/{courseId}/outcomes")]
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

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}

public class BolognaApplySyncRequestDto
{
    public string? Department { get; set; }
    public string? BolognaEndpoint { get; set; }
    public List<BolognaScrapedCourseDto>? Courses { get; set; }
    public List<BolognaCourseDiffItemDto>? ApprovedCourses { get; set; }

    public List<BolognaScrapedCourseDto>? ResolveCourses()
    {
        if (Courses != null && Courses.Count > 0)
            return Courses;

        if (ApprovedCourses != null && ApprovedCourses.Count > 0)
        {
            return ApprovedCourses.Select(d => new BolognaScrapedCourseDto
            {
                Code = d.Code,
                Name = d.NewName,
                Department = !string.IsNullOrWhiteSpace(d.Department) ? d.Department : (Department ?? string.Empty),
                Semester = d.NewSemester,
                Ects = d.NewEcts,
                CourseType = d.CourseType,
                Outcomes = d.NewOutcomes ?? new List<BolognaScrapedOutcomeDto>()
            }).ToList();
        }

        return null;
    }
}
