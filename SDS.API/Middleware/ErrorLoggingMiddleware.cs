using System.Security.Claims;
using SDS.API.Data;
using SDS.API.Entities;

namespace SDS.API.Middleware;

/// <summary>
/// Yönerge (Dekanlık): "Fakülte/bölüm raporlarını, işlem ve hata kayıtlarını izler."
/// Yakalanmamış hatalar AuditLogs tablosuna "SystemError" olarak yazılır ve
/// Dönem & Raporlar ekranındaki denetim izinde Dekanlık tarafından görülür.
/// </summary>
public class ErrorLoggingMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<ErrorLoggingMiddleware> _logger;

    public ErrorLoggingMiddleware(RequestDelegate next, ILogger<ErrorLoggingMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context, IServiceScopeFactory scopeFactory)
    {
        try
        {
            await _next(context);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "İşlenmeyen hata: {Method} {Path}", context.Request.Method, context.Request.Path);
            try
            {
                using var scope = scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var idClaim = context.User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                int? userId = int.TryParse(idClaim, out var uid) ? uid : null;
                db.AuditLogs.Add(new AuditLog
                {
                    CreatedAt = DateTime.UtcNow,
                    UserId = userId,
                    UserName = Cut(context.User?.Identity?.Name ?? (userId.HasValue ? $"Kullanıcı #{userId}" : "Anonim"), 150)!,
                    UserRole = Cut(context.User?.FindFirst(ClaimTypes.Role)?.Value ?? "System", 50)!,
                    Action = "SystemError",
                    EntityType = "Request",
                    EntityId = Cut($"{context.Request.Method} {context.Request.Path}", 100),
                    NewValue = Cut($"{ex.GetType().Name}: {ex.Message}", 4000),
                    IpAddress = Cut(context.Connection.RemoteIpAddress?.ToString(), 64)
                });
                await db.SaveChangesAsync();
            }
            catch (Exception logEx)
            {
                _logger.LogWarning(logEx, "Hata kaydı veritabanına yazılamadı.");
            }

            if (!context.Response.HasStarted)
            {
                context.Response.Clear();
                context.Response.StatusCode = StatusCodes.Status500InternalServerError;
                await context.Response.WriteAsJsonAsync(new { message = "Beklenmeyen bir sunucu hatası oluştu. Hata kaydı Dekanlık için kaydedildi." });
            }
        }
    }

    private static string? Cut(string? value, int max) =>
        value == null ? null : (value.Length > max ? value[..max] : value);
}
