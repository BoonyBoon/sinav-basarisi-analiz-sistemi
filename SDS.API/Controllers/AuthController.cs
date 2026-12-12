using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.DTOs;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class AuthController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IJwtService _jwtService;
    private readonly IEmailService _emailService;

    private readonly LoginThrottle _loginThrottle;

    public AuthController(AppDbContext context, IJwtService jwtService, IEmailService emailService, LoginThrottle loginThrottle)
    {
        _loginThrottle = loginThrottle;
        _context = context;
        _jwtService = jwtService;
        _emailService = emailService;
    }

    [AllowAnonymous]
    [EnableRateLimiting(SecurityHardening.AuthPolicy)]
    [HttpPost("login")]
    public async Task<ActionResult<LoginResponseDto>> Login([FromBody] LoginRequestDto request)
    {
        if (string.IsNullOrWhiteSpace(request.Email) || string.IsNullOrWhiteSpace(request.Password))
        {
            return BadRequest(new { message = "E-posta ve şifre zorunludur." });
        }

        var account = request.Email.Trim();
        if (_loginThrottle.RemainingLock(account) is { } remaining)
        {
            return StatusCode(StatusCodes.Status429TooManyRequests, new
            {
                message = $"Bu hesap için çok sayıda hatalı giriş denemesi yapıldı. {Math.Max(1, (int)Math.Ceiling(remaining.TotalMinutes))} dakika sonra tekrar deneyin veya şifre sıfırlama talebinde bulunun."
            });
        }

        var user = await _context.Users
            .FirstOrDefaultAsync(u => u.Email.ToLower() == request.Email.Trim().ToLower() ||
                                      u.Username.ToLower() == request.Email.Trim().ToLower());

        if (user == null)
        {
            _loginThrottle.RegisterFailure(account);
            return Unauthorized(new { message = "Geçersiz e-posta veya şifre." });
        }

        bool isPasswordValid = PasswordHasher.Verify(request.Password, user.PasswordHash);
        if (!isPasswordValid)
        {
            var locked = _loginThrottle.RegisterFailure(account);
            await _context.AddAuditAsync(user, "LoginFailed", "User", user.Id.ToString(),
                reason: locked ? $"Hatalı şifre; hesap {LoginThrottle.LockDuration.TotalMinutes:0} dakika geçici olarak kilitlendi" : "Hatalı şifre", department: user.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
            await _context.SaveChangesAsync();
            return Unauthorized(new { message = "Geçersiz e-posta veya şifre." });
        }

        // Eski (sabit tuzlu SHA-256) şifre özetini başarılı girişte PBKDF2'ye yükselt
        if (PasswordHasher.NeedsRehash(user.PasswordHash))
        {
            user.PasswordHash = PasswordHasher.Hash(request.Password);
            await _context.SaveChangesAsync();
        }

        // Dekanlık aktif/pasif hesap kontrolü: Şifre doğru olsa dahi pasif ise 403 Forbidden döner
        if (!user.IsActive)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Hesabınız dekanlık/yönetim tarafından pasife alınmıştır. Lütfen sistem yöneticisi ile iletişime geçiniz." });
        }

        _loginThrottle.Reset(account);
        var (token, expiration) = _jwtService.GenerateToken(user);
        await _context.AddAuditAsync(user, "LoginSucceeded", "User", user.Id.ToString(),
            newValue: user.MustChangePassword ? "Şifre değişikliği bekleniyor" : null,
            department: user.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new LoginResponseDto
        {
            Token = token,
            UserId = user.Id,
            Username = user.Username,
            FullName = user.FullName,
            Role = user.Role.ToString(),
            Title = user.Title,
            Department = user.Department,
            MustChangePassword = user.MustChangePassword,
            Expiration = expiration
        });
    }

    [AllowWhilePasswordChangeRequired]
    [EnableRateLimiting(SecurityHardening.AuthPolicy)]
    [HttpPost("change-password")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordRequestDto request)
    {
        var policyError = PasswordHasher.ValidatePolicy(request.NewPassword);
        if (policyError != null)
        {
            return BadRequest(new { message = policyError });
        }

        if (string.IsNullOrWhiteSpace(request.CurrentPassword))
        {
            return BadRequest(new { message = "Mevcut şifrenizi girmeniz zorunludur." });
        }

        // Yalnızca oturumdaki kullanıcı kendi şifresini değiştirebilir (e-posta ile başka hesabı hedefleme kaldırıldı)
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return Unauthorized(new { message = "Oturum açmanız gerekmektedir." });
        }

        if (!PasswordHasher.Verify(request.CurrentPassword, user.PasswordHash))
        {
            return BadRequest(new { message = "Girdiğiniz mevcut şifre hatalı." });
        }

        var personalPolicyError = PasswordHasher.ValidatePolicy(request.NewPassword, user.Username, user.Email, user.FullName);
        if (personalPolicyError != null)
        {
            return BadRequest(new { message = personalPolicyError });
        }
        if (PasswordHasher.Verify(request.NewPassword, user.PasswordHash))
        {
            return BadRequest(new { message = "Yeni şifre mevcut şifrenizle aynı olamaz." });
        }

        user.PasswordHash = PasswordHasher.Hash(request.NewPassword);
        user.MustChangePassword = false;
        user.UpdatedAt = DateTime.UtcNow;

        await _context.AddAuditAsync(user, "PasswordChanged", "User", user.Id.ToString(),
            department: user.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new { message = "Şifreniz güncellendi." });
    }

    [AllowAnonymous]
    [EnableRateLimiting(SecurityHardening.AuthPolicy)]
    [HttpPost("forgot-password")]
    public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordRequestDto request)
    {
        if (string.IsNullOrWhiteSpace(request.Email))
        {
            return BadRequest(new { message = "E-posta adresi zorunludur." });
        }

        var identifier = request.Email.Trim().ToLower();
        var user = await _context.Users
            .FirstOrDefaultAsync(u => u.Email.ToLower() == identifier || u.Username.ToLower() == identifier);

        const string genericForgotMessage = "Talebiniz alındı. Bu adres sistemde kayıtlıysa şifre sıfırlama bağlantısı e-posta ile gönderilir ve talep Bölüm Başkanlığı / Dekanlık onayına iletilir.";
        if (user == null || !user.IsActive)
        {
            // Kullanıcı varlığını ifşa etmemek için aynı yanıt döner
            return Ok(new { message = genericForgotMessage });
        }

        // 30 dakika geçerli rastgele güvenli bir token üretilir ve talep yönetim onayına (Pending) düşer
        string token = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();

        var resetRequest = new PasswordResetRequest
        {
            UserId = user.Id,
            Token = token,
            Status = "Pending",
            CreatedAt = DateTime.UtcNow,
            ExpiresAt = DateTime.UtcNow.AddMinutes(30)
        };

        await _context.PasswordResetRequests.AddAsync(resetRequest);

        // Otomatik Bildirim: İlgili Bölüm Başkanı ve Dekanlığa Şifre Sıfırlama Talebi Bildirimi
        try
        {
            var approvers = await _context.Users
                .AsNoTracking()
                .Where(u => u.IsActive && (
                    u.Role == UserRole.Admin ||
                    (u.Role == UserRole.AdminInstructor && u.Department != null && user.Department != null && u.Department.ToLower() == user.Department.ToLower())
                ))
                .Select(u => u.Id)
                .Distinct()
                .ToListAsync();

            foreach (var approverId in approvers)
            {
                await _context.Notifications.AddAsync(new Notification
                {
                    UserId = approverId,
                    Title = "Yeni Şifre Sıfırlama Talebi",
                    Message = $"{user.Title} {user.FullName} ({user.Department ?? "Bölüm Belirtilmemiş"}) şifre sıfırlama talebi oluşturdu.",
                    Type = "PasswordReset",
                    IsRead = false,
                    RelatedUrl = "/admin",
                    CreatedAt = DateTime.UtcNow
                });
            }
        }
        catch { }

        await _context.SaveChangesAsync();

        string resetLink = $"http://localhost:5173/reset-password?token={token}&email={Uri.EscapeDataString(user.Email)}";
        await _emailService.SendPasswordResetLinkEmailAsync(user.Email, user.FullName, resetLink);

        // Güvenlik: Token ve bağlantı yanıtta DÖNMEZ (aksi halde herkes başkasının şifresini sıfırlayabilirdi).
        // Yalnızca SMTP'siz geliştirme ortamında açıkça izin verilirse (Security:ExposeResetLinkInResponse=true) döner.
        bool exposeLink = string.Equals(HttpContext.RequestServices.GetRequiredService<IConfiguration>()["Security:ExposeResetLinkInResponse"], "true", StringComparison.OrdinalIgnoreCase);
        return Ok(exposeLink
            ? new { message = genericForgotMessage, resetLink = (string?)resetLink }
            : new { message = genericForgotMessage, resetLink = (string?)null });
    }

    [AllowAnonymous]
    [EnableRateLimiting(SecurityHardening.AuthPolicy)]
    [HttpPost("submit-reset-password")]
    public async Task<IActionResult> SubmitResetPassword([FromBody] SubmitResetPasswordRequestDto request)
    {
        if (string.IsNullOrWhiteSpace(request.Email) || string.IsNullOrWhiteSpace(request.Token) || string.IsNullOrWhiteSpace(request.NewPassword))
        {
            return BadRequest(new { message = "E-posta, token ve yeni şifre gereklidir." });
        }

        var submitPolicyError = PasswordHasher.ValidatePolicy(request.NewPassword);
        if (submitPolicyError != null)
        {
            return BadRequest(new { message = submitPolicyError });
        }

        var user = await _context.Users
            .FirstOrDefaultAsync(u => u.Email.ToLower() == request.Email.Trim().ToLower());

        if (user == null)
        {
            return NotFound(new { message = "Kullanıcı bulunamadı." });
        }

        var resetReq = await _context.PasswordResetRequests
            .Where(r => r.UserId == user.Id && r.Token == request.Token && r.Status == "Pending")
            .OrderByDescending(r => r.CreatedAt)
            .FirstOrDefaultAsync();

        if (resetReq == null || resetReq.ExpiresAt < DateTime.UtcNow)
        {
            return BadRequest(new { message = "Şifre sıfırlama bağlantısının süresi dolmuş veya geçersizdir. Lütfen yeniden talep oluşturunuz." });
        }

        var resetPersonalError = PasswordHasher.ValidatePolicy(request.NewPassword, user.Username, user.Email, user.FullName);
        if (resetPersonalError != null)
        {
            return BadRequest(new { message = resetPersonalError });
        }

        // Şifre anında aktifleşmez! PasswordResetRequest durumu Pending (Onay Bekliyor) olarak kaydedilir
        resetReq.NewPasswordHash = PasswordHasher.Hash(request.NewPassword);
        resetReq.Status = "Pending";
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = "Şifre yenileme talebiniz alınmıştır. Güvenlik protokolü gereği Bölüm Başkanlığı veya Dekanlık onayından sonra aktifleşecektir."
        });
    }

    [AllowAnonymous]
    [HttpPost("reset-password-request")]
    public IActionResult ResetPasswordRequest([FromBody] ResetPasswordRequestDto request)
    {
        // Eski uç nokta: sıfırlama kodunu yanıtta döndürdüğü için kapatıldı. Yeni akış: /api/auth/forgot-password
        return Ok(new ResetPasswordResponseDto
        {
            Success = true,
            Message = "Şifre sıfırlama için 'Şifremi Unuttum' akışını kullanınız. Talebiniz Bölüm Başkanlığı / Dekanlık onayına iletilir."
        });
    }

    [AllowWhilePasswordChangeRequired]
    [EnableRateLimiting(SecurityHardening.AuthPolicy)]
    [HttpPost("force-change-password")]
    public async Task<IActionResult> ForceChangePassword([FromBody] ForceChangePasswordRequestDto request)
    {
        var policyError = PasswordHasher.ValidatePolicy(request.NewPassword);
        if (policyError != null)
        {
            return BadRequest(new { message = policyError });
        }

        if (request.NewPassword != request.ConfirmPassword)
        {
            return BadRequest(new { message = "Yeni şifre ve şifre onayı birbiriyle eşleşmiyor." });
        }

        // Yalnızca oturumdaki kullanıcı; e-posta ile başka bir hesabı hedefleme kaldırıldı
        var user = await GetAuthenticatedUserAsync();
        if (user == null)
        {
            return Unauthorized(new { message = "Yetkilendirme başarısız veya kullanıcı bulunamadı." });
        }

        if (!user.MustChangePassword)
        {
            return BadRequest(new { message = "Zorunlu şifre değişikliği beklenmiyor. Şifrenizi 'Şifre Değiştir' ekranından mevcut şifrenizle değiştirebilirsiniz." });
        }

        var personalPolicyError = PasswordHasher.ValidatePolicy(request.NewPassword, user.Username, user.Email, user.FullName);
        if (personalPolicyError != null)
        {
            return BadRequest(new { message = personalPolicyError });
        }
        if (PasswordHasher.Verify(request.NewPassword, user.PasswordHash))
        {
            return BadRequest(new { message = "Yeni şifre, size verilen geçici şifreden farklı olmalıdır." });
        }

        user.PasswordHash = PasswordHasher.Hash(request.NewPassword);
        user.MustChangePassword = false;
        user.UpdatedAt = DateTime.UtcNow;

        await _context.AddAuditAsync(user, "InitialPasswordChanged", "User", user.Id.ToString(),
            department: user.Department, ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = "Şifreniz başarıyla güncellendi.",
            mustChangePassword = false
        });
    }

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}

