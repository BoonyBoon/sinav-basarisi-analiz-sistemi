using System.Collections.Concurrent;
using System.Net;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;

namespace SDS.API.Services;

/// <summary>
/// Canlı ortam için API güvenlik sıkılaştırmaları:
/// - İstek hız sınırları: giriş/şifre uç noktaları (IP başına), yapay zeka uç noktaları (kullanıcı başına),
///   tüm API için genel üst sınır. Aşıldığında 429 döner.
/// - Hesap bazlı geçici kilit: aynı hesaba art arda hatalı şifre denemesinde giriş bir süre engellenir.
/// - Güvenlik başlıkları (nosniff, clickjacking koruması, referrer, HSTS).
/// - Ters vekil (Render, Koyeb vb.) arkasında gerçek istemci IP'sinin ve HTTPS bilgisinin alınması.
/// </summary>
public static class SecurityHardening
{
    public const string AuthPolicy = "auth";
    public const string AiPolicy = "ai";

    public static IServiceCollection AddSdsSecurity(this IServiceCollection services, IConfiguration config)
    {
        var authPermit = config.GetValue("RateLimiting:AuthPermitPer5Min", 10);
        var aiPermit = config.GetValue("RateLimiting:AiPermitPerHour", 40);
        var globalPermit = config.GetValue("RateLimiting:GlobalPermitPerMinute", 600);

        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (ctx, token) =>
            {
                if (ctx.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                {
                    ctx.HttpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString();
                }
                await ctx.HttpContext.Response.WriteAsJsonAsync(new
                {
                    message = "Çok fazla istek gönderildi. Lütfen biraz bekleyip yeniden deneyin."
                }, token);
            };

            // Genel üst sınır: oturum açmış kullanıcı başına, yoksa IP başına
            options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
                RateLimitPartition.GetFixedWindowLimiter(PartitionKey(ctx), _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = globalPermit,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0
                }));

            // Giriş, şifremi unuttum, şifre sıfırlama: IP başına (kaba kuvvet ve e-posta bombardımanına karşı)
            options.AddPolicy(AuthPolicy, ctx =>
                RateLimitPartition.GetFixedWindowLimiter("ip:" + ClientIp(ctx), _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = authPermit,
                    Window = TimeSpan.FromMinutes(5),
                    QueueLimit = 0
                }));

            // Yapay zeka çağrıları ücretli/kotalı dış servise gider: kullanıcı başına saatlik sınır
            options.AddPolicy(AiPolicy, ctx =>
                RateLimitPartition.GetSlidingWindowLimiter(PartitionKey(ctx), _ => new SlidingWindowRateLimiterOptions
                {
                    PermitLimit = aiPermit,
                    Window = TimeSpan.FromHours(1),
                    SegmentsPerWindow = 6,
                    QueueLimit = 0
                }));
        });

        services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
            options.ForwardLimit = 1;
            // Barındırma platformunun vekil adresleri önceden bilinmez; yalnızca Proxy:TrustForwardedHeaders=true ise
            // (uygulama doğrudan internete açık değil, platform vekilinin arkasındaysa) başlıklara güvenilir.
            options.KnownNetworks.Clear();
            options.KnownProxies.Clear();
        });

        services.AddHsts(options =>
        {
            options.MaxAge = TimeSpan.FromDays(180);
            options.IncludeSubDomains = false;
        });

        services.AddSingleton<LoginThrottle>();
        return services;
    }

    public static WebApplication UseSdsSecurity(this WebApplication app)
    {
        if (app.Configuration.GetValue("Proxy:TrustForwardedHeaders", false))
        {
            app.UseForwardedHeaders();
        }

        if (!app.Environment.IsDevelopment())
        {
            app.UseHsts();
        }

        app.Use(async (context, next) =>
        {
            var headers = context.Response.Headers;
            headers["X-Content-Type-Options"] = "nosniff";
            headers["X-Frame-Options"] = "DENY";
            headers["Referrer-Policy"] = "no-referrer";
            headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
            // API yalnızca JSON ve indirilebilir dosya döndürür; tarayıcıda betik çalıştırılacak içerik yoktur
            headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";
            headers["Cross-Origin-Resource-Policy"] = "cross-origin";
            headers.Remove("Server");
            await next();
        });

        return app;
    }

    private static string PartitionKey(HttpContext ctx)
    {
        var userId = ctx.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        return string.IsNullOrEmpty(userId) ? "ip:" + ClientIp(ctx) : "user:" + userId;
    }

    public static string ClientIp(HttpContext ctx) =>
        ctx.Connection.RemoteIpAddress?.ToString() ?? IPAddress.None.ToString();
}

/// <summary>
/// Hesap bazlı kaba kuvvet koruması: aynı hesaba <see cref="MaxFailures"/> hatalı denemeden sonra
/// <see cref="LockDuration"/> boyunca giriş reddedilir (IP değiştirilerek yapılan denemelere karşı).
/// Bellek içi tutulur; tek örnekli dağıtım için yeterlidir.
/// </summary>
public class LoginThrottle
{
    public const int MaxFailures = 5;
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan LockDuration = TimeSpan.FromMinutes(15);

    private readonly ConcurrentDictionary<string, Entry> _entries = new(StringComparer.OrdinalIgnoreCase);

    private sealed class Entry
    {
        public int Failures;
        public DateTime FirstFailureUtc;
        public DateTime? LockedUntilUtc;
    }

    public TimeSpan? RemainingLock(string account)
    {
        if (!_entries.TryGetValue(Normalize(account), out var e)) return null;
        lock (e)
        {
            if (e.LockedUntilUtc is { } until && until > DateTime.UtcNow) return until - DateTime.UtcNow;
            return null;
        }
    }

    /// <summary>Hatalı denemeyi kaydeder; hesap kilitlendiyse true döner.</summary>
    public bool RegisterFailure(string account)
    {
        var now = DateTime.UtcNow;
        var e = _entries.GetOrAdd(Normalize(account), _ => new Entry { FirstFailureUtc = now });
        lock (e)
        {
            if (now - e.FirstFailureUtc > Window || (e.LockedUntilUtc is { } u && u <= now))
            {
                e.Failures = 0;
                e.FirstFailureUtc = now;
                e.LockedUntilUtc = null;
            }
            e.Failures++;
            if (e.Failures >= MaxFailures)
            {
                e.LockedUntilUtc = now + LockDuration;
                return true;
            }
            return false;
        }
    }

    public void Reset(string account) => _entries.TryRemove(Normalize(account), out _);

    private static string Normalize(string account) => account.Trim().ToLowerInvariant();
}
