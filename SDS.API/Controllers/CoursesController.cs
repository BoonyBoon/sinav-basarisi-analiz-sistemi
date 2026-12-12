using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.DTOs;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class CoursesController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IExcelService _excelService;
    private readonly ILogger<CoursesController> _logger;

    public CoursesController(AppDbContext context, IExcelService excelService, ILogger<CoursesController> logger)
    {
        _context = context;
        _excelService = excelService;
        _logger = logger;
    }

    [HttpGet]
    [HttpGet("my-courses")]
    public async Task<ActionResult<List<CourseSummaryDto>>> GetCourses(
        [FromQuery] string? academicYear,
        [FromQuery] bool? all = false)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        // Yönerge Kuralı (Rol & Ders Erişim İzolasyonu):
        // Oturumsuz erişimde kesinlikle tüm dersler döndürülmez.
        if (currentUser == null)
        {
            return Ok(new List<CourseSummaryDto>());
        }

        var query = _context.Courses
            .Include(c => c.Instructor)
            .Include(c => c.AssistantInstructor)
            .Include(c => c.Exams)
            .AsNoTracking();

        // Her kullanıcı (Dekan, Bölüm Başkanı, Öğretim Elemanı, Yardımcı Öğretim Elemanı)
        // Ana Sayfa'da (Dashboard) yalnızca sorumlu olduğu (IsInstructorAssigned = true) veya yardımcı olarak atandığı dersleri görür.
        // Bölüm/fakülte katalogu ve öğretim elemanı atamaları Yönetim Paneli üzerinden yönetilir.
        query = query.Where(c =>
            (c.InstructorId == currentUser.Id && c.IsInstructorAssigned) ||
            c.AssistantInstructorId == currentUser.Id);

        if (!string.IsNullOrWhiteSpace(academicYear) && academicYear != "all")
        {
            query = query.Where(c => c.AcademicYear == academicYear);
        }

        var courses = await query
            .OrderByDescending(c => c.CreatedAt)
            .Select(c => new CourseSummaryDto
            {
                Id = c.Id,
                Code = c.Code,
                Name = c.Name,
                Department = c.Department,
                AcademicYear = c.AcademicYear,
                Semester = c.Semester,
                ExamCount = c.Exams.Count,
                InstructorId = c.InstructorId,
                InstructorName = c.Instructor != null ? $"{c.Instructor.Title} {c.Instructor.FullName}".Trim() : "Öğretim Üyesi",
                AssistantInstructorId = c.AssistantInstructorId,
                AssistantInstructorName = c.AssistantInstructor != null ? $"{c.AssistantInstructor.Title} {c.AssistantInstructor.FullName}".Trim() : null,
                IsOwner = (c.InstructorId == currentUser.Id && c.IsInstructorAssigned) || c.AssistantInstructorId == currentUser.Id,
                IsAssistant = c.AssistantInstructorId == currentUser.Id && c.InstructorId != currentUser.Id,
                CanManageAssistants = c.InstructorId == currentUser.Id && c.IsInstructorAssigned && currentUser.Role != UserRole.AssistantInstructor
            })
            .ToListAsync();

        var terms = await _context.AcademicTerms.AsNoTracking().ToListAsync();
        foreach (var c in courses)
        {
            var term = TermGuard.Match(terms, c.AcademicYear, c.Semester);
            c.TermStatus = term?.Status;
            c.TermLockReason = TermGuard.LockMessage(term);
        }

        return Ok(courses);
    }

    [HttpPost]
    public async Task<ActionResult<CourseSummaryDto>> CreateCourse([FromBody] CreateCourseDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null)
        {
            return Unauthorized(new { message = "Oturum açmanız gerekmektedir." });
        }

        // Yönerge Kuralı: Dersler Bologna Bilgi Paketi'nden aktarılır; manuel ders oluşturma yalnızca Dekan veya Bölüm Başkanı yetkisindedir.
        if (currentUser.Role != UserRole.Admin && currentUser.Role != UserRole.AdminInstructor)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Yeni ders oluşturma yetkiniz bulunmamaktadır. Dersler Bologna entegrasyonu ile Bölüm Başkanlığı veya Dekanlık tarafından tanımlanır ve atanır."
            });
        }

        if (string.IsNullOrWhiteSpace(request.Code) || string.IsNullOrWhiteSpace(request.Name))
        {
            return BadRequest(new { message = "Ders kodu ve adı zorunludur." });
        }

        int instructorId = currentUser.Id;

        var course = new Course
        {
            Code = request.Code.Trim().ToUpperInvariant(),
            Name = request.Name.Trim(),
            Department = string.IsNullOrWhiteSpace(request.Department) ? (currentUser.Department ?? string.Empty) : request.Department.Trim(),
            AcademicYear = string.IsNullOrWhiteSpace(request.AcademicYear) ? "2026-2027" : request.AcademicYear.Trim(),
            Semester = string.IsNullOrWhiteSpace(request.Semester) ? "Güz" : request.Semester.Trim(),
            InstructorId = instructorId,
            IsInstructorAssigned = true,
            CreatedAt = DateTime.UtcNow
        };

        await _context.Courses.AddAsync(course);
        await _context.SaveChangesAsync();

        return CreatedAtAction(nameof(GetCourseById), new { id = course.Id }, new CourseSummaryDto
        {
            Id = course.Id,
            Code = course.Code,
            Name = course.Name,
            Department = course.Department,
            AcademicYear = course.AcademicYear,
            Semester = course.Semester,
            ExamCount = 0,
            InstructorId = course.InstructorId,
            InstructorName = $"{currentUser.Title} {currentUser.FullName}".Trim(),
            IsOwner = true
        });
    }

    [HttpGet("{id}")]
    public async Task<ActionResult<CourseDetailDto>> GetCourseById(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var course = await _context.Courses
            .Include(c => c.Instructor)
            .Include(c => c.AssistantInstructor)
            .Include(c => c.Exams)
                .ThenInclude(e => e.StudentExamResults)
            .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.Id == id);

        if (course == null)
        {
            return NotFound(new { message = "Ders bulunamadı." });
        }

        // Erişim Kontrolü (Yönerge Rol & Ders İzolasyonu):
        // Oturumsuz erişim engellenir; yalnızca sorumlu (atanmış) veya yardımcı öğretim elemanı derse erişebilir.
        if (currentUser == null)
        {
            return Unauthorized(new { message = "Bu derse erişmek için oturum açmanız gerekmektedir." });
        }

        bool isAssignedInstructor = course.InstructorId == currentUser.Id && course.IsInstructorAssigned;
        bool isAssignedAssistant = course.AssistantInstructorId == currentUser.Id;
        if (!isAssignedInstructor && !isAssignedAssistant)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu derse erişim yetkiniz bulunmamaktadır. Yalnızca dersin sorumlu öğretim elemanı veya atanan yardımcı öğretim elemanı erişebilir." });
        }

        var isOwner = isAssignedInstructor || isAssignedAssistant;
        var isAssistant = isAssignedAssistant && !isAssignedInstructor;
        var canManageAssistants = isAssignedInstructor && currentUser.Role != UserRole.AssistantInstructor;

        var detail = new CourseDetailDto
        {
            Id = course.Id,
            Code = course.Code,
            Name = course.Name,
            Department = course.Department,
            AcademicYear = course.AcademicYear,
            Semester = course.Semester,
            InstructorId = course.InstructorId,
            InstructorName = course.Instructor != null
                ? $"{course.Instructor.Title} {course.Instructor.FullName}".Trim()
                : "Öğretim Üyesi",
            AssistantInstructorId = course.AssistantInstructorId,
            AssistantInstructorName = course.AssistantInstructor != null
                ? $"{course.AssistantInstructor.Title} {course.AssistantInstructor.FullName}".Trim()
                : null,
            IsOwner = isOwner,
            IsAssistant = isAssistant,
            CanManageAssistants = canManageAssistants,
            Exams = course.Exams
                .OrderBy(e => e.ExamDate)
                .Select(e => new ExamDetailSummaryDto
                {
                    Id = e.Id,
                    Title = e.Title,
                    ExamType = e.ExamType,
                    ExamFormat = e.ExamFormat,
                    ExamDate = e.ExamDate,
                    TotalQuestions = e.TotalQuestions,
                    MaxScore = e.MaxScore,
                    EvaluatedStudentsCount = e.StudentExamResults.Count(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0),
                    AverageScore = e.StudentExamResults.Any(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0)
                        ? Math.Round(e.StudentExamResults.Where(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0).Average(r => r.FinalScore), 2)
                        : null
                })
                .ToList(),
            LearningOutcomes = course.LearningOutcomes
                .Select(lo => new LearningOutcomeSummaryDto
                {
                    Id = lo.Id,
                    Code = lo.Code,
                    Description = lo.Description
                })
                .ToList()
        };

        var courseTerm = await TermGuard.FindTermAsync(_context, course);
        detail.TermStatus = courseTerm?.Status;
        detail.TermLockReason = TermGuard.LockMessage(courseTerm);

        return Ok(detail);
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> DeleteCourse(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        var course = await _context.Courses
            .Include(c => c.Exams)
            .FirstOrDefaultAsync(c => c.Id == id);

        if (course == null) return NotFound(new { message = "Ders bulunamadı." });

        // Dersler Bologna'dan bölüm yönetimince aktarılır: silme yalnızca Dekan veya ilgili Bölüm Başkanı yetkisindedir.
        bool isAdmin = currentUser?.Role == UserRole.Admin;
        bool isDeptHead = currentUser?.Role == UserRole.AdminInstructor && CourseAccess.IsSameDepartment(course.Department, currentUser.Department);
        if (!isAdmin && !isDeptHead)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Ders silme yetkisi yalnızca Dekanlık veya ilgili Bölüm Başkanlığına aittir."
            });
        }

        // Veri bütünlüğü: sınavı olan ders silinemez (geçmiş sonuçlar ve snapshot'lar korunur)
        if (course.Exams.Count > 0)
        {
            return BadRequest(new
            {
                message = $"{course.Code} dersine ait {course.Exams.Count} sınav kaydı bulunduğu için ders silinemez. Geçmiş sınav sonuçları korunur."
            });
        }

        _context.Courses.Remove(course);
        await _context.AddAuditAsync(currentUser, "CourseDeleted", "Course", course.Id.ToString(),
            oldValue: $"{course.Code} - {course.Name} ({course.Department})", newValue: null, reason: null, courseCode: course.Code);
        await _context.SaveChangesAsync();
        return Ok(new { message = "Ders başarıyla silindi." });
    }

    [HttpGet("available-assistants")]
    public async Task<IActionResult> GetAvailableAssistants()
    {
        var currentUser = await GetAuthenticatedUserAsync();
        var query = _context.Users
            .AsNoTracking()
            .Where(u => u.IsActive && (u.Role == UserRole.AssistantInstructor || u.Role == UserRole.Instructor));

        if (currentUser != null)
        {
            query = query.Where(u => u.Id != currentUser.Id);
        }

        var assistants = await query
            .OrderBy(u => u.Role == UserRole.AssistantInstructor ? 0 : 1)
            .ThenBy(u => u.FullName)
            .Select(u => new
            {
                id = u.Id,
                fullName = $"{u.Title} {u.FullName}".Trim(),
                email = u.Email,
                department = u.Department ?? "Bilgisayar Mühendisliği",
                role = u.Role.ToString()
            })
            .ToListAsync();

        return Ok(assistants);
    }

    [HttpPut("{id}/assistant")]
    public async Task<IActionResult> AssignAssistantInstructor(int id, [FromBody] AssignAssistantRequestDto request)
    {
        try
        {
            var currentUser = await GetAuthenticatedUserAsync();
            if (currentUser == null || currentUser.Role == UserRole.AssistantInstructor)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Yönerge Kuralı: Yardımcı Öğretim Elemanı (AssistantInstructor) başka bir yardımcı atayamaz veya yetkisini kaldıramaz."
                });
            }

            var course = await _context.Courses
                .Include(c => c.AssistantInstructor)
                .FirstOrDefaultAsync(c => c.Id == id);

            if (course == null)
            {
                return NotFound(new { message = "Ders bulunamadı." });
            }

            // Dersin sorumlu öğretim elemanı, kendi bölümünün Bölüm Başkanı (AdminInstructor) veya Dekan (Admin) atama yapabilir.
            // Atandığı derste yardımcı olan bir öğretim elemanı (rolü Instructor olsa bile) başka yardımcı atayamaz.
            if (!CourseAccess.CanManageAssistants(course, currentUser) || CourseAccess.IsAssistant(course, currentUser))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Yalnızca dersin sorumlu öğretim elemanı veya ilgili Bölüm Başkanı bu derse yardımcı öğretim elemanı atayabilir."
                });
            }

            // Yardımcı yetkisi "atandığı ders ve dönem" içindir (Yönerge 2); kapalı/arşivlenmiş dönemde atama değiştirilemez.
            var assistantLock = await TermGuard.GetLockReasonAsync(_context, course);
            if (assistantLock != null)
            {
                return BadRequest(new { message = assistantLock });
            }

            string oldAssistantName = course.AssistantInstructor != null
                ? $"{course.AssistantInstructor.Title} {course.AssistantInstructor.FullName}".Trim()
                : "Yok";

            if (request != null && request.AssistantInstructorId.HasValue && request.AssistantInstructorId.Value > 0)
            {
                var targetAssistant = await _context.Users.FindAsync(request.AssistantInstructorId.Value);
                if (targetAssistant == null || !targetAssistant.IsActive)
                {
                    return BadRequest(new { message = "Seçilen yardımcı öğretim elemanı sistemde bulunamadı veya pasif durumda." });
                }

                if (targetAssistant.Id == course.InstructorId || targetAssistant.Role == UserRole.Admin)
                {
                    return BadRequest(new { message = "Dersin sorumlu öğretim elemanı veya Dekan yardımcı olarak atanamaz." });
                }

                var newAssistantName = $"{targetAssistant.Title} {targetAssistant.FullName}".Trim();

                // Aynı kişi zaten atanmışsa hata fırlatmak yerine bilgilendirici 200 OK yanıtı dön
                if (course.AssistantInstructorId == targetAssistant.Id)
                {
                    return Ok(new
                    {
                        success = true,
                        courseId = course.Id,
                        assistantInstructorId = targetAssistant.Id,
                        assistantName = newAssistantName,
                        assistantInstructorName = newAssistantName,
                        alreadyAssigned = true,
                        message = $"{newAssistantName} zaten {course.Code} dersinin yardımcı öğretim elemanı olarak atanmıştır."
                    });
                }

                course.AssistantInstructorId = targetAssistant.Id;
                await _context.SaveChangesAsync();

                // Denetim kaydı: yalnızca genel işlem kaydına (AuditLogs) yazılır; not değişikliği tablosu öğrenci notları içindir.
                try
                {
                    await _context.AddAuditAsync(currentUser, "AssistantAssigned", "Course", course.Id.ToString(),
                        oldValue: oldAssistantName, newValue: newAssistantName,
                        courseCode: course.Code, department: course.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

                    // Otomatik Bildirim: Atanan Yardımcı Öğretim Elemanına
                    await _context.Notifications.AddAsync(new Notification
                    {
                        UserId = targetAssistant.Id,
                        Title = "Yeni Ders Ataması (Yardımcı Öğretim Elemanı)",
                        Message = $"{course.Code} - {course.Name} ({course.Semester} {course.AcademicYear}) dersine Yardımcı Öğretim Elemanı olarak atandınız.",
                        Type = "CourseAssignment",
                        IsRead = false,
                        RelatedUrl = $"/course/{course.Id}",
                        CreatedAt = DateTime.UtcNow
                    });
                    await _context.SaveChangesAsync();
                }
                catch (Exception auditEx)
                {
                    _logger.LogWarning(auditEx, "Yardımcı öğretim elemanı atama denetim kaydı yazılırken uyarı oluştu (CourseId={CourseId}).", course.Id);
                }

                return Ok(new
                {
                    success = true,
                    courseId = course.Id,
                    assistantInstructorId = targetAssistant.Id,
                    assistantName = newAssistantName,
                    assistantInstructorName = newAssistantName,
                    message = $"{course.Code} dersine {newAssistantName} Yardımcı Öğretim Elemanı olarak başarıyla atandı."
                });
            }
            else
            {
                if (!course.AssistantInstructorId.HasValue)
                {
                    return Ok(new
                    {
                        success = true,
                        courseId = course.Id,
                        assistantInstructorId = (int?)null,
                        assistantName = (string?)null,
                        assistantInstructorName = (string?)null,
                        message = $"{course.Code} dersinde zaten atanmış bir yardımcı öğretim elemanı bulunmamaktadır."
                    });
                }

                int? removedAssistantId = course.AssistantInstructorId;
                course.AssistantInstructorId = null;
                await _context.SaveChangesAsync();

                try
                {
                    await _context.AddAuditAsync(currentUser, "AssistantRemoved", "Course", course.Id.ToString(),
                        oldValue: oldAssistantName, newValue: null,
                        courseCode: course.Code, department: course.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

                    if (removedAssistantId.HasValue && removedAssistantId.Value > 0)
                    {
                        await _context.Notifications.AddAsync(new Notification
                        {
                            UserId = removedAssistantId.Value,
                            Title = "Yardımcı Öğretim Elemanı Yetkisi Kaldırıldı",
                            Message = $"{course.Code} - {course.Name} ({course.Semester} {course.AcademicYear}) dersindeki Yardımcı Öğretim Elemanı yetkiniz kaldırıldı.",
                            Type = "AssistantRemoved",
                            IsRead = false,
                            RelatedUrl = "/",
                            CreatedAt = DateTime.UtcNow
                        });
                    }
                    await _context.SaveChangesAsync();
                }
                catch (Exception auditEx)
                {
                    _logger.LogWarning(auditEx, "Yardımcı öğretim elemanı kaldırma denetim kaydı yazılırken uyarı oluştu (CourseId={CourseId}).", course.Id);
                }

                return Ok(new
                {
                    success = true,
                    courseId = course.Id,
                    assistantInstructorId = (int?)null,
                    assistantName = (string?)null,
                    assistantInstructorName = (string?)null,
                    message = $"{course.Code} dersindeki yardımcı öğretim elemanı yetkisi kaldırıldı."
                });
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Yardımcı öğretim elemanı atama/kaldırma sırasında hata oluştu (CourseId={CourseId}).", id);
            return StatusCode(StatusCodes.Status500InternalServerError, new
            {
                success = false,
                message = "Yardımcı öğretim elemanı atanırken sunucu hatası oluştu. Ayrıntı sunucu hata kaydına yazıldı."
            });
        }
    }

    [HttpGet("{id}/term-analysis")]
    public async Task<ActionResult<TermAnalysisDto>> GetTermAnalysis(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var course = await _context.Courses
            .Include(c => c.Instructor)
            .Include(c => c.Exams)
                .ThenInclude(e => e.StudentExamResults)
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.Id == id);

        if (course == null) return NotFound(new { message = "Ders bulunamadı." });

        if (!CourseAccess.CanViewTermReport(course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = currentUser?.Role is UserRole.Admin or UserRole.AdminInstructor
                    ? "Bu dersin dönem raporu henüz dersin öğretim elemanı tarafından Bölüm Başkanlığına gönderilmedi."
                    : "Bu derse erişim yetkiniz bulunmamaktadır. Yalnızca sorumlu öğretim elemanı ve yardımcı öğretim elemanı dönem notlarını görüntüleyebilir."
            });
        }

        var isOwner = CourseAccess.IsCourseStaff(course, currentUser);

        // Vize (1), Final (2) ve Bütünleme (3) sınavlarını bul
        var midtermExam = course.Exams.FirstOrDefault(e => e.ExamType == ExamType.Midterm);
        var finalExam = course.Exams.FirstOrDefault(e => e.ExamType == ExamType.Final);
        var resitExam = course.Exams.FirstOrDefault(e => e.ExamType == ExamType.Resit);

        // Dönem notu, finalin (yoksa vizenin) kesinleştiği andaki dondurulmuş kurallarla hesaplanır;
        // Dekanlık yönetmeliği sonradan değişse de kesinleşmiş dönemler etkilenmez.
        var regulation = RegulationSnapshot.For(finalExam ?? midtermExam);
        int midtermWeight = regulation.MidtermWeight;
        int finalWeight = regulation.FinalWeight;

        var studentGrades = CalculateTermGrades(midtermExam, finalExam, resitExam, regulation);

        var vizeAttended = studentGrades.Where(s => s.MidtermScore >= 0).ToList();
        var finalAttended = studentGrades.Where(s => s.FinalScore >= 0).ToList();
        var generalAttended = studentGrades.Where(s => s.TermAverage >= 0).ToList();

        var vizeAvg = vizeAttended.Any() ? Math.Round(vizeAttended.Average(s => s.MidtermScore), 1) : 0m;
        var finalAvg = finalAttended.Any() ? Math.Round(finalAttended.Average(s => s.FinalScore), 1) : 0m;
        var generalAvg = generalAttended.Any() ? Math.Round(generalAttended.Average(s => s.TermAverage), 1) : 0m;
        var passRate = generalAttended.Any() ? (int)Math.Round((double)generalAttended.Count(s => s.IsPassed) / generalAttended.Count * 100) : 0;

        var result = new TermAnalysisDto
        {
            CourseId = course.Id,
            CourseCode = course.Code,
            CourseName = course.Name,
            Department = course.Department,
            InstructorName = course.Instructor != null ? $"{course.Instructor.Title} {course.Instructor.FullName}".Trim() : "Öğretim Üyesi",
            IsOwner = isOwner,
            MidtermWeight = midtermWeight,
            FinalWeight = finalWeight,
            VizeAverage = vizeAvg,
            FinalAverage = finalAvg,
            GeneralAverage = generalAvg,
            PassRate = passRate,
            Students = studentGrades,
            TermReportSentToDeanAt = course.TermReportSentToDeanAt,
            TermReportSentByUserName = course.TermReportSentByUserName,
            CanSendToDean = CourseAccess.IsResponsibleInstructor(course, currentUser),
            IsDeanView = !isOwner,
            EvaluationPlan = new List<EvaluationGroupDto>
            {
                BuildGroup("Ara Sınav Grubu", midtermWeight, midtermExam, "Vize sınavı"),
                BuildGroup(regulation.ResitPolicy == "Max" ? "Final / Bütünleme Grubu (yüksek olan)" : "Final / Bütünleme Grubu (bütünleme finalin yerine geçer)",
                    finalWeight, resitExam ?? finalExam, resitExam != null ? "Bütünleme sınavı" : "Final sınavı")
            },
            BonusPolicy = "Bonus puan, grup puanı (sınav + bileşenler) hesaplandıktan sonra ilgili sınavın notuna ayrı bir ek puan olarak eklenir; " +
                          $"bir sınavda öğrenci başına en fazla {GradeComponents.MaxBonusPoints:0.##} puandır, " +
                          "sınav notu 100'ü aşamaz ve sınava girmeyen öğrenciye bonus uygulanmaz. Her bonus gerekçesiyle not değişikliği kaydına yazılır. Bonus, ara sınav/final temel dağılımını (%" +
                          $"{midtermWeight}/%{finalWeight}) değiştirmez."
        };

        return Ok(result);
    }

    private static EvaluationGroupDto BuildGroup(string label, int termWeight, Exam? exam, string examLabel)
    {
        var group = new EvaluationGroupDto { Group = label, TermWeight = termWeight, ExamTitle = exam?.Title, IsDefined = exam != null };
        if (exam == null)
        {
            group.Components.Add(new EvaluationComponentDto { Name = examLabel, GroupWeight = 100, EffectiveTermWeight = termWeight });
            group.ComponentWeightTotal = 100;
            return group;
        }
        var components = GradeComponents.Parse(exam.ComponentsJson, exam.ProjectWeight);
        int examShare = 100 - components.Sum(c => c.Weight);
        group.Components.Add(new EvaluationComponentDto { Name = examLabel, GroupWeight = examShare, EffectiveTermWeight = Math.Round(termWeight * examShare / 100m, 2) });
        foreach (var c in components)
        {
            group.Components.Add(new EvaluationComponentDto { Name = c.Name, GroupWeight = c.Weight, EffectiveTermWeight = Math.Round(termWeight * c.Weight / 100m, 2) });
        }
        group.ComponentWeightTotal = group.Components.Sum(c => c.GroupWeight);
        return group;
    }

    /// <summary>
    /// Sorumlu öğretim elemanı dersin dönem raporunu Dekanlığa gönderir; o andan itibaren Dekanlık raporu görebilir.
    /// Tekrar gönderim gönderim zamanını günceller (rapor her zaman güncel notları gösterir).
    /// </summary>
    [HttpPost("{id}/send-term-report")]
    [HttpPost("{id}/send-term-report-to-dean")]
    public async Task<IActionResult> SendTermReportToDean(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null)
        {
            return Unauthorized(new { message = "Oturum açmanız gerekmektedir." });
        }

        var course = await _context.Courses
            .Include(c => c.Exams)
                .ThenInclude(e => e.StudentExamResults)
            .FirstOrDefaultAsync(c => c.Id == id);
        if (course == null) return NotFound(new { message = "Ders bulunamadı." });

        if (!CourseAccess.IsResponsibleInstructor(course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Dönem raporunu Bölüm Başkanlığına yalnızca dersin sorumlu öğretim elemanı gönderebilir." });
        }

        bool anyEvaluated = course.Exams.Any(e => e.StudentExamResults.Any(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0));
        if (!anyEvaluated)
        {
            return BadRequest(new { message = "Gönderilecek dönem raporu yok: derste kesinleşmiş sınav bulunmuyor." });
        }

        bool resend = course.TermReportSentToDeanAt != null;
        string senderName = $"{currentUser.Title} {currentUser.FullName}".Trim();
        course.TermReportSentToDeanAt = DateTime.UtcNow;
        course.TermReportSentByUserName = senderName;

        // Teslim Gereksinimleri 11: rapor Bölüm Başkanlığına gönderilir (Dekanlık da gönderilmiş raporları salt okunur görür).
        var recipientIds = await _context.Users
            .Where(u => u.IsActive && (u.Role == UserRole.Admin ||
                        (u.Role == UserRole.AdminInstructor && u.Department != null && u.Department == course.Department)))
            .Select(u => u.Id)
            .ToListAsync();
        foreach (var recipientId in recipientIds.Where(rid => rid != currentUser.Id))
        {
            await _context.Notifications.AddAsync(new Notification
            {
                UserId = recipientId,
                Title = resend ? "Dönem Raporu Güncellendi" : "Yeni Dönem Raporu",
                Message = $"{senderName}, {course.Code} - {course.Name} ({course.AcademicYear} {course.Semester}) dersinin dönem raporunu Bölüm Başkanlığına {(resend ? "yeniden " : "")}gönderdi.",
                Type = "Info",
                IsRead = false,
                RelatedUrl = $"/term-analysis/{course.Id}",
                CreatedAt = DateTime.UtcNow
            });
        }

        await _context.AddAuditAsync(currentUser, "TermReportSubmitted", "Course", course.Id.ToString(),
            newValue: $"{course.Code} dönem raporu Bölüm Başkanlığına {(resend ? "yeniden " : "")}gönderildi",
            courseCode: course.Code, department: course.Department,
            ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());

        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = resend ? "Dönem raporu Bölüm Başkanlığına yeniden gönderildi." : "Dönem raporu Bölüm Başkanlığına gönderildi.",
            termReportSentToDeanAt = course.TermReportSentToDeanAt,
            termReportSentByUserName = course.TermReportSentByUserName
        });
    }

    [HttpGet("{id}/export-term-excel")]
    public async Task<IActionResult> ExportTermExcel(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var course = await _context.Courses
            .Include(c => c.Instructor)
            .Include(c => c.Exams)
                .ThenInclude(e => e.StudentExamResults)
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.Id == id);

        if (course == null) return NotFound(new { message = "Ders bulunamadı." });

        // Ders Görünürlüğü İzolasyonu: dersin öğretim elemanları; Dekanlık yalnızca rapor kendisine gönderildiyse indirebilir
        if (!CourseAccess.CanViewTermReport(course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu dersin dönem notlarını indirme yetkiniz bulunmamaktadır." });
        }

        var midtermExam = course.Exams.FirstOrDefault(e => e.ExamType == ExamType.Midterm);
        var finalExam = course.Exams.FirstOrDefault(e => e.ExamType == ExamType.Final);
        var resitExam = course.Exams.FirstOrDefault(e => e.ExamType == ExamType.Resit);

        // Dönem notu, finalin (yoksa vizenin) kesinleştiği andaki dondurulmuş kurallarla hesaplanır;
        // Dekanlık yönetmeliği sonradan değişse de kesinleşmiş dönemler etkilenmez.
        var regulation = RegulationSnapshot.For(finalExam ?? midtermExam);
        int midtermWeight = regulation.MidtermWeight;
        int finalWeight = regulation.FinalWeight;

        var studentGrades = CalculateTermGrades(midtermExam, finalExam, resitExam, regulation);

        var excelBytes = await _excelService.GenerateTermGradeReportExcelAsync(
            course,
            studentGrades,
            midtermWeight,
            finalWeight);

        string fileName = $"Dönem_Sonu_Harf_Notlari_{course.Code}.xlsx";
        return File(excelBytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName);
    }

    private static List<StudentTermGradeDto> CalculateTermGrades(
        Exam? midterm,
        Exam? final,
        Exam? resit,
        RegulationSnapshot regulation)
    {
        int midtermWeight = regulation.MidtermWeight;
        int finalWeight = regulation.FinalWeight;
        // Bütünleme notunun nasıl kullanılacağı bütünleme sınavının kesinleştiği andaki kurala göre belirlenir.
        string resitPolicy = resit != null ? RegulationSnapshot.For(resit).ResitPolicy : regulation.ResitPolicy;
        var studentDict = new Dictionary<string, StudentTermGradeDto>(StringComparer.OrdinalIgnoreCase);

        if (midterm != null)
        {
            foreach (var r in midterm.StudentExamResults)
            {
                if (!studentDict.TryGetValue(r.StudentNumber, out var item))
                {
                    item = new StudentTermGradeDto
                    {
                        StudentNo = r.StudentNumber,
                        FullName = r.StudentFullName
                    };
                    studentDict[r.StudentNumber] = item;
                }
                item.MidtermScore = r.FinalScore;
            }
        }

        if (final != null)
        {
            foreach (var r in final.StudentExamResults)
            {
                if (!studentDict.TryGetValue(r.StudentNumber, out var item))
                {
                    item = new StudentTermGradeDto
                    {
                        StudentNo = r.StudentNumber,
                        FullName = r.StudentFullName
                    };
                    studentDict[r.StudentNumber] = item;
                }
                item.FinalScore = r.FinalScore;
            }
        }

        if (resit != null)
        {
            foreach (var r in resit.StudentExamResults)
            {
                if (!studentDict.TryGetValue(r.StudentNumber, out var item))
                {
                    item = new StudentTermGradeDto
                    {
                        StudentNo = r.StudentNumber,
                        FullName = r.StudentFullName
                    };
                    studentDict[r.StudentNumber] = item;
                }

                // Öğrenci bütünleme sınavına girmişse (r.FinalScore >= 0 ve aktifse) bütünleme notunu kaydet
                if (r.IsAttended && r.IsEnabled && r.FinalScore >= 0m)
                {
                    item.ResitScore = r.FinalScore;
                }
            }
        }

        // Veri yoksa boş liste döner (önceki sürümdeki uydurma demo öğrenciler kaldırıldı).

        foreach (var s in studentDict.Values)
        {
            // Bütünleme kuralı (varsayılan "Replace"): öğrenci bütünlemeye girdiyse bütünleme notu finalin yerine geçer;
            // final notu silinmez, tabloda ayrıca gösterilir. Kural, bütünleme sınavı kesinleştiği andaki dondurulmuş kuraldır.
            decimal effectiveFinal = ExamEvaluationService.CalculateEffectiveFinalScore(s.FinalScore, s.ResitScore, resitPolicy);
            s.EffectiveFinalScore = effectiveFinal;

            if (s.MidtermScore < 0m && effectiveFinal < 0m)
            {
                s.TermAverage = -1m;
                s.LetterGrade = "G";
                s.IsPassed = false;
            }
            else
            {
                s.TermAverage = ExamEvaluationService.CalculateTermAverage(
                    s.MidtermScore,
                    s.FinalScore,
                    s.ResitScore,
                    midtermWeight,
                    finalWeight,
                    resitPolicy);
                s.LetterGrade = ExamEvaluationService.CalculateLetterGrade(s.TermAverage, regulation.Scales);
                s.IsPassed = ExamEvaluationService.IsPassingGrade(s.LetterGrade, s.TermAverage, effectiveFinal, regulation.Scales);
            }
        }

        return studentDict.Values.OrderBy(s => s.StudentNo).ToList();
    }

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}
