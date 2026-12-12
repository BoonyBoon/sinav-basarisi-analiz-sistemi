using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using SDS.API.Data;

namespace SDS.API.Services;

/// <summary>
/// Kimliği doğrulanmış her istekte kullanıcının hâlâ aktif olduğunu ve token rolünün güncel rolle aynı olduğunu denetler.
/// Bu filtre sayesinde denetleyicilerdeki currentUser hiçbir yetkili uç noktada null olamaz.
/// </summary>
public class ActiveUserAuthorizationFilter : IAsyncAuthorizationFilter
{
    public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
    {
        if (context.ActionDescriptor.EndpointMetadata.OfType<IAllowAnonymous>().Any())
        {
            return;
        }

        var http = context.HttpContext;
        if (http.User?.Identity?.IsAuthenticated != true)
        {
            context.Result = new UnauthorizedObjectResult(new { message = "Bu işlem için oturum açmanız gerekmektedir." });
            return;
        }

        var db = http.RequestServices.GetRequiredService<AppDbContext>();
        var user = await CurrentUserResolver.ResolveAsync(http, db);
        if (user == null)
        {
            context.Result = new UnauthorizedObjectResult(new
            {
                message = "Oturumunuz artık geçerli değil (hesap pasif veya rolünüz değişti). Lütfen yeniden giriş yapınız."
            });
            return;
        }

        // Teslim Gereksinimleri 2: ilk girişte / şifre sıfırlama sonrasında şifre değiştirilmeden hiçbir işlem yapılamaz.
        // Kural yalnızca ekranda değil API düzeyinde uygulanır; yalnızca şifre değiştirme uçları açıktır.
        if (user.MustChangePassword &&
            !context.ActionDescriptor.EndpointMetadata.OfType<AllowWhilePasswordChangeRequiredAttribute>().Any())
        {
            context.Result = new ObjectResult(new
            {
                code = "PASSWORD_CHANGE_REQUIRED",
                message = "İlk girişte veya şifre sıfırlandıktan sonra şifrenizi değiştirmeniz zorunludur."
            })
            { StatusCode = StatusCodes.Status403Forbidden };
        }
    }
}

/// <summary>Şifre değişikliği beklenen kullanıcının da çağırabileceği uç noktalar (şifre değiştirme, oturum bilgisi).</summary>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Class)]
public sealed class AllowWhilePasswordChangeRequiredAttribute : Attribute { }
