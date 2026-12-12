using System.Security.Claims;
using SDS.API.Data;
using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>
/// Oturumdaki kullanıcıyı tek ve güvenli bir yoldan çözer.
/// - Yalnızca JwtBearer middleware'inin İMZASINI DOĞRULADIĞI token kabul edilir (imzasız/elle okunmuş JWT ve demo token yoktur).
/// - Kullanıcı veritabanından okunur; pasif kullanıcı oturum açamaz.
/// - Token'daki rol, veritabanındaki güncel rolle eşleşmelidir. Böylece dekanlık devri veya bölüm başkanı
///   değişikliğinden sonra eski token ile yönetim yetkisi kullanılamaz (yeniden giriş gerekir).
/// </summary>
public static class CurrentUserResolver
{
    public const string HttpContextItemKey = "SDS.CurrentUser";

    public static async Task<User?> ResolveAsync(HttpContext httpContext, AppDbContext db)
    {
        if (httpContext.Items.TryGetValue(HttpContextItemKey, out var cached) && cached is User cachedUser)
        {
            return cachedUser;
        }

        var principal = httpContext.User;
        if (principal?.Identity?.IsAuthenticated != true)
        {
            return null;
        }

        var idClaim = principal.FindFirstValue(ClaimTypes.NameIdentifier) ?? principal.FindFirst("sub")?.Value;
        if (!int.TryParse(idClaim, out var userId))
        {
            return null;
        }

        var user = await db.Users.FindAsync(userId);
        if (user == null || !user.IsActive)
        {
            return null;
        }

        var roleClaim = principal.FindFirstValue(ClaimTypes.Role);
        if (!string.Equals(roleClaim, user.Role.ToString(), StringComparison.Ordinal))
        {
            return null;
        }

        httpContext.Items[HttpContextItemKey] = user;
        return user;
    }
}
