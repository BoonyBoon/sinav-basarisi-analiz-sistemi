using System.Net;
using System.Security.Cryptography;
using System.Text;

namespace SDS.API.Services;

/// <summary>
/// Bologna sayfaları için kayıt/yedek katmanı.
/// <para>
/// Üniversitenin Bologna sunucusu yurt dışı ve bulut barındırma IP adreslerinden gelen bağlantıları reddedebilir.
/// <c>Bologna:SnapshotRecordPath</c> verilirse başarılı yanıtlar o klasöre kaydedilir (Türkiye'deki bir bilgisayarda).
/// <c>Bologna:SnapshotPath</c> verilirse önce canlı istek denenir; bağlantı kurulamazsa aynı sayfanın kaydedilmiş kopyası
/// kullanılır. Böylece eski/yeni karşılaştırma ve Bölüm Başkanı onayı akışı değişmeden çalışır.
/// </para>
/// </summary>
public sealed class BolognaSnapshotHandler : DelegatingHandler
{
    private readonly string? _snapshotPath;
    private readonly string? _recordPath;

    public BolognaSnapshotHandler(HttpMessageHandler inner, string? snapshotPath, string? recordPath) : base(inner)
    {
        _snapshotPath = string.IsNullOrWhiteSpace(snapshotPath) ? null : snapshotPath;
        _recordPath = string.IsNullOrWhiteSpace(recordPath) ? null : recordPath;
        if (_recordPath != null) Directory.CreateDirectory(_recordPath);
    }

    /// <summary>Bu istemciyle en az bir sayfa kaydedilmiş kopyadan okunduysa kopyanın tarihi.</summary>
    public DateTime? SnapshotUsedAtUtc { get; private set; }

    public static string KeyFor(Uri uri)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(uri.PathAndQuery));
        return Convert.ToHexString(hash, 0, 16).ToLowerInvariant() + ".html";
    }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        try
        {
            var response = await base.SendAsync(request, cancellationToken);
            if (_recordPath != null && response.IsSuccessStatusCode && request.RequestUri != null)
            {
                var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);
                // Yönlendirme olduysa hem istenen hem de son adres için kaydedilir.
                await File.WriteAllBytesAsync(Path.Combine(_recordPath, KeyFor(request.RequestUri)), bytes, cancellationToken);
                var final = response.RequestMessage?.RequestUri;
                if (final != null && final != request.RequestUri)
                    await File.WriteAllBytesAsync(Path.Combine(_recordPath, KeyFor(final)), bytes, cancellationToken);
                var copy = new HttpResponseMessage(response.StatusCode) { Content = new ByteArrayContent(bytes), RequestMessage = response.RequestMessage };
                response.Dispose();
                return copy;
            }
            if ((int)response.StatusCode >= 500 && TryServeSnapshot(request, out var fallback))
            {
                response.Dispose();
                return fallback!;
            }
            return response;
        }
        catch (Exception ex) when ((ex is HttpRequestException || (ex is OperationCanceledException && !cancellationToken.IsCancellationRequested))
                                   && TryServeSnapshot(request, out var snapshot))
        {
            return snapshot!;
        }
    }

    private bool TryServeSnapshot(HttpRequestMessage request, out HttpResponseMessage? response)
    {
        response = null;
        if (_snapshotPath == null || request.RequestUri == null) return false;
        var file = Path.Combine(_snapshotPath, KeyFor(request.RequestUri));
        if (!File.Exists(file)) return false;
        SnapshotUsedAtUtc = File.GetLastWriteTimeUtc(file);
        response = new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new ByteArrayContent(File.ReadAllBytes(file)),
            RequestMessage = request
        };
        return true;
    }
}
