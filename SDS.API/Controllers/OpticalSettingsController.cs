using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/optical-settings")]
public class OpticalSettingsController : ControllerBase
{
    private readonly AppDbContext _context;

    public OpticalSettingsController(AppDbContext context)
    {
        _context = context;
    }

    [HttpGet]
    public async Task<ActionResult<List<OpticalFormatSetting>>> GetSettings()
    {
        // En güncel şablon sürümü ilk sırada (yeni sınavlarda varsayılan olarak kullanılır)
        var settings = await _context.OpticalFormatSettings.AsNoTracking().OrderByDescending(s => s.Id).ToListAsync();
        return Ok(settings);
    }

    [HttpPut("{id?}")]
    public async Task<ActionResult<OpticalFormatSetting>> UpdateSetting([FromBody] OpticalFormatSetting setting, [FromRoute] int? id)
    {
        // Küresel sistem parametrelerini değiştirme yetkisi yalnızca Dekanlık (Admin) rolüne aittir
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null || currentUser.Role != UserRole.Admin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Küresel optik form ve sistem parametrelerini değiştirme yetkisi yalnızca Dekanlık (Admin) rolüne aittir."
            });
        }

        int targetId = id ?? setting.Id;
        var existing = targetId > 0
            ? await _context.OpticalFormatSettings.FirstOrDefaultAsync(s => s.Id == targetId)
            : null;

        if (string.IsNullOrWhiteSpace(setting.Name))
        {
            return BadRequest(new { message = "Şablon adı zorunludur." });
        }
        if (setting.StudentNoLength <= 0 || setting.AnswersStart < 0 || setting.StudentNoStart < 0)
        {
            return BadRequest(new { message = "Öğrenci no uzunluğu ve cevap başlangıç sütunu geçerli olmalıdır." });
        }

        static OpticalFormatSetting CopyOf(OpticalFormatSetting src) => new()
        {
            Name = src.Name.Trim(),
            Description = src.Description,
            StudentNoStart = src.StudentNoStart,
            StudentNoLength = src.StudentNoLength,
            StudentNameStart = src.StudentNameStart,
            StudentNameLength = src.StudentNameLength,
            BookletTypeStart = src.BookletTypeStart,
            BookletTypeLength = src.BookletTypeLength,
            AnswersStart = src.AnswersStart,
            AnswersLength = src.AnswersLength,
            TcNoStart = src.TcNoStart,
            TcNoLength = src.TcNoLength,
            ClassCodeStart = src.ClassCodeStart,
            ClassCodeLength = src.ClassCodeLength,
            CreatedAt = DateTime.UtcNow
        };

        // Yeni şablon tanımı (kod değişikliği gerekmeden) veya sınavlarda kullanılmış şablonun değiştirilmesi:
        // kullanılmış şablon yerinde DEĞİŞTİRİLMEZ, yeni sürüm olarak eklenir (Yönerge 3.3 ve 6 – sürümleme).
        bool usedByExams = existing != null && await _context.Exams.AnyAsync(e => e.OpticalFormatSettingId == existing.Id);
        if (existing == null || usedByExams)
        {
            var created = CopyOf(setting);
            if (usedByExams && existing != null && created.Name == existing.Name)
            {
                created.Name = $"{existing.Name} (v{DateTime.UtcNow:yyyyMMddHHmm})";
            }
            _context.OpticalFormatSettings.Add(created);
            await _context.AddAuditAsync(currentUser, "OpticalTemplateCreated", "OpticalFormatSetting", existing?.Id.ToString(),
                newValue: $"{created.Name}: No {created.StudentNoStart}+{created.StudentNoLength}, Kitapçık {created.BookletTypeStart}, Ad {created.StudentNameStart}+{created.StudentNameLength}, Cevap {created.AnswersStart}+{created.AnswersLength}",
                reason: usedByExams ? "Kullanılmış şablon yeni sürüm olarak kaydedildi" : null);
            await _context.SaveChangesAsync();
            return Ok(created);
        }

        string oldDef = $"{existing.Name}: No {existing.StudentNoStart}+{existing.StudentNoLength}, Kitapçık {existing.BookletTypeStart}, Ad {existing.StudentNameStart}+{existing.StudentNameLength}, Cevap {existing.AnswersStart}+{existing.AnswersLength}";
        existing.Name = setting.Name.Trim();
        existing.Description = setting.Description;
        existing.StudentNoStart = setting.StudentNoStart;
        existing.StudentNoLength = setting.StudentNoLength;
        existing.StudentNameStart = setting.StudentNameStart;
        existing.StudentNameLength = setting.StudentNameLength;
        existing.BookletTypeStart = setting.BookletTypeStart;
        existing.BookletTypeLength = setting.BookletTypeLength;
        existing.AnswersStart = setting.AnswersStart;
        existing.AnswersLength = setting.AnswersLength;
        existing.TcNoStart = setting.TcNoStart;
        existing.TcNoLength = setting.TcNoLength;
        existing.ClassCodeStart = setting.ClassCodeStart;
        existing.ClassCodeLength = setting.ClassCodeLength;

        await _context.AddAuditAsync(currentUser, "OpticalTemplateUpdated", "OpticalFormatSetting", existing.Id.ToString(),
            oldValue: oldDef,
            newValue: $"{existing.Name}: No {existing.StudentNoStart}+{existing.StudentNoLength}, Kitapçık {existing.BookletTypeStart}, Ad {existing.StudentNameStart}+{existing.StudentNameLength}, Cevap {existing.AnswersStart}+{existing.AnswersLength}");
        await _context.SaveChangesAsync();
        return Ok(existing);
    }

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}
