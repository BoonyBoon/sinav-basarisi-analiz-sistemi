using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace SDS.API.Services;

public class OutcomeItemDto
{
    public string Id { get; set; } = string.Empty;
    public string Text { get; set; } = string.Empty;
}

public class AiOutcomeMappingRequest
{
    public string CourseName { get; set; } = string.Empty;
    public int QuestionCount { get; set; }
    public List<OutcomeItemDto> Outcomes { get; set; } = new();
}

public class AiOutcomeMappingResultItem
{
    [JsonPropertyName("outcomeId")]
    public string OutcomeId { get; set; } = string.Empty;

    [JsonPropertyName("questionNumbers")]
    public List<int> QuestionNumbers { get; set; } = new();
}

public class AiOutcomeMappingResponse
{
    public bool Success { get; set; } = true;
    public bool IsFallback { get; set; }
    public string Message { get; set; } = string.Empty;
    public List<AiOutcomeMappingResultItem> Mappings { get; set; } = new();
}

public interface IAiOutcomeMappingService
{
    Task<AiOutcomeMappingResponse> MapOutcomesToQuestionsAsync(AiOutcomeMappingRequest request, CancellationToken cancellationToken = default);
}

public class AiOutcomeMappingService : IAiOutcomeMappingService
{
    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<AiOutcomeMappingService> _logger;

    public AiOutcomeMappingService(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<AiOutcomeMappingService> logger)
    {
        _httpClient = httpClient;
        _configuration = configuration;
        _logger = logger;
    }

    public async Task<AiOutcomeMappingResponse> MapOutcomesToQuestionsAsync(AiOutcomeMappingRequest request, CancellationToken cancellationToken = default)
    {
        if (request.Outcomes == null || request.Outcomes.Count == 0 || request.QuestionCount <= 0)
        {
            return new AiOutcomeMappingResponse
            {
                Success = false,
                Message = "Geçersiz istek: En az bir kazanım ve pozitif soru adedi gereklidir."
            };
        }

        var provider = _configuration["AiSettings:Provider"] ?? "Gemini";

        if (provider.Equals("Gemini", StringComparison.OrdinalIgnoreCase))
        {
            return await CallGeminiApiAsync(request, cancellationToken);
        }
        else if (provider.Equals("Ollama", StringComparison.OrdinalIgnoreCase))
        {
            return await CallOllamaApiAsync(request, cancellationToken);
        }

        return ExecuteAlgorithmicFallback(request, "Tanımlı AI sağlayıcısı bulunamadı, yerel algoritma kullanıldı.");
    }

    private async Task<AiOutcomeMappingResponse> CallGeminiApiAsync(AiOutcomeMappingRequest request, CancellationToken cancellationToken)
    {
        var apiKey = _configuration["AiSettings:GeminiApiKey"]?.Trim();
        if (!string.IsNullOrEmpty(apiKey))
        {
            apiKey = apiKey.Replace("[GCP_API_KEY]", "", StringComparison.OrdinalIgnoreCase).Trim();
        }
        var rawModel = _configuration["AiSettings:GeminiModel"]?.Trim();
        var model = string.IsNullOrWhiteSpace(rawModel) ? "gemini-1.5-flash" : rawModel;

        if (model.StartsWith("models/", StringComparison.OrdinalIgnoreCase))
        {
            model = model.Substring("models/".Length);
        }

        if (string.IsNullOrWhiteSpace(apiKey) || apiKey.Contains("BURAYA_API_KEY", StringComparison.OrdinalIgnoreCase))
        {
            Console.WriteLine("[Gemini API] API anahtarı boş veya yapılandırılmamış. Yerel algoritma devrede.");
            return ExecuteAlgorithmicFallback(request, "Gemini API anahtarı henüz tanımlanmadığından pedagojik algoritmik dağıtım yapıldı.");
        }

        try
        {
            var prompt = BuildPrompt(request);
            var url = $"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={apiKey}";

            // Kullanıcının belirttiği tam format: { "contents": [ { "parts": [ { "text": "..." } ] } ] }
            var requestBody = new
            {
                contents = new[]
                {
                    new
                    {
                        parts = new[]
                        {
                            new { text = prompt }
                        }
                    }
                }
            };

            var jsonContent = new StringContent(JsonSerializer.Serialize(requestBody), Encoding.UTF8, "application/json");

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(45));

            Console.WriteLine("\n==================== [GEMINI API ISTEGI] ====================");
            Console.WriteLine($"Hedef URL: https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
            Console.WriteLine($"Model: {model}");

            var response = await _httpClient.PostAsync(url, jsonContent, cts.Token);
            var responseString = await response.Content.ReadAsStringAsync(cts.Token);

            // 1. Terminal Loglama: Gerçek HTTP durum kodu ve gövde metnini Console.WriteLine ile yazdır
            Console.WriteLine("\n==================== [GEMINI API YANITI] ====================");
            Console.WriteLine($"HTTP Durum Kodu (statusCode): {(int)response.StatusCode} ({response.StatusCode})");
            Console.WriteLine($"Gövde Metni (responseBody):\n{responseString}");
            Console.WriteLine("=============================================================\n");

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogError("Gemini API hatası döndü: {StatusCode} - Model: {Model} - Body: {Body}", response.StatusCode, model, responseString);

                // Eğer Google 404 dönmüşse ve modelin bu API sürümünde bulunmadığını/desteklenmediğini bildiriyorsa,
                // sistemin kesintisiz çalışması ve kullanıcının gerçek AI eşlemesi alması için güncel modele (gemini-3.8-flash) yönlendir
                if (response.StatusCode == System.Net.HttpStatusCode.NotFound &&
                    (responseString.Contains("not found", StringComparison.OrdinalIgnoreCase) ||
                     responseString.Contains("no longer available", StringComparison.OrdinalIgnoreCase)))
                {
                    var fallbackModel = "gemini-3.5-flash-lite";
                    Console.ForegroundColor = ConsoleColor.Yellow;
                    Console.WriteLine($"[Gemini API Bilgilendirme] '{model}' modeli bu API sürümünde desteklenmediğinden güncel ve hızlı '{fallbackModel}' modeli ile yeniden deneniyor...");
                    Console.ResetColor();

                    var retryUrl = $"https://generativelanguage.googleapis.com/v1beta/models/{fallbackModel}:generateContent?key={apiKey}";
                    using var retryCts = new CancellationTokenSource(TimeSpan.FromSeconds(45));
                    var retryJsonContent = new StringContent(JsonSerializer.Serialize(requestBody), Encoding.UTF8, "application/json");
                    var retryResponse = await _httpClient.PostAsync(retryUrl, retryJsonContent, retryCts.Token);
                    var retryResponseString = await retryResponse.Content.ReadAsStringAsync(retryCts.Token);

                    Console.WriteLine("\n==================== [GEMINI RETRY YANITI] ====================");
                    Console.WriteLine($"HTTP Durum Kodu: {(int)retryResponse.StatusCode} ({retryResponse.StatusCode})");
                    Console.WriteLine($"Gövde Metni:\n{retryResponseString}");
                    Console.WriteLine("================================================================\n");

                    if (retryResponse.IsSuccessStatusCode)
                    {
                        var retryMappings = ParseGeminiResponse(retryResponseString);
                        if (retryMappings != null && retryMappings.Count > 0)
                        {
                            Console.WriteLine($"[Gemini Başarılı] {retryMappings.Count} adet kazanım başarıyla eşleştirildi.\n");
                            return new AiOutcomeMappingResponse
                            {
                                Success = true,
                                IsFallback = false,
                                Message = "✨ Gemini AI kazanımları sorularla anlamsal olarak başarıyla eşleştirdi.",
                                Mappings = retryMappings
                            };
                        }
                    }
                }

                return ExecuteAlgorithmicFallback(request, $"Gemini API yanıt vermedi (Kod: {response.StatusCode}). Detay terminale yazdırıldı, yerel dağıtım uygulandı.");
            }

            // 3. API Yanıtını Çözümleme (Parsing)
            var mappings = ParseGeminiResponse(responseString);
            if (mappings != null && mappings.Count > 0)
            {
                Console.WriteLine($"[Gemini Başarılı] {mappings.Count} adet kazanım başarıyla eşleştirildi.\n");
                return new AiOutcomeMappingResponse
                {
                    Success = true,
                    IsFallback = false,
                    Message = "✨ Gemini AI kazanımları sorularla anlamsal olarak başarıyla eşleştirdi.",
                    Mappings = mappings
                };
            }

            return ExecuteAlgorithmicFallback(request, "Gemini yanıtı parse edilemedi, yerel algoritma uygulandı.");
        }
        catch (Exception ex)
        {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine($"\n[Gemini API İstisna]: {ex.Message}");
            if (ex.InnerException != null)
            {
                Console.WriteLine($"[Inner Exception]: {ex.InnerException.Message}");
            }
            Console.ResetColor();
            _logger.LogError(ex, "Gemini API çağrısı sırasında hata oluştu: {Message}", ex.Message);
            return ExecuteAlgorithmicFallback(request, "Gemini AI servisine bağlanılamadı. Yerel akıllı dağıtım devrede.");
        }
    }

    private async Task<AiOutcomeMappingResponse> CallOllamaApiAsync(AiOutcomeMappingRequest request, CancellationToken cancellationToken)
    {
        var endpoint = _configuration["AiSettings:OllamaEndpoint"] ?? "http://localhost:11434/api/generate";
        var model = _configuration["AiSettings:OllamaModel"] ?? "llama3";

        try
        {
            var prompt = BuildPrompt(request);
            var requestBody = new
            {
                model = model,
                prompt = prompt,
                stream = false,
                format = "json"
            };

            var jsonContent = new StringContent(JsonSerializer.Serialize(requestBody), Encoding.UTF8, "application/json");
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(TimeSpan.FromSeconds(20));

            var response = await _httpClient.PostAsync(endpoint, jsonContent, cts.Token);
            if (!response.IsSuccessStatusCode)
            {
                return ExecuteAlgorithmicFallback(request, "Ollama servisine bağlanılamadı, yerel dağıtım uygulandı.");
            }

            var responseString = await response.Content.ReadAsStringAsync(cts.Token);
            using var doc = JsonDocument.Parse(responseString);
            if (doc.RootElement.TryGetProperty("response", out var respProp))
            {
                var text = CleanMarkdownCodeFence(respProp.GetString() ?? "");
                var mappings = JsonSerializer.Deserialize<List<AiOutcomeMappingResultItem>>(text);
                if (mappings != null && mappings.Count > 0)
                {
                    return new AiOutcomeMappingResponse
                    {
                        Success = true,
                        IsFallback = false,
                        Message = "✨ Ollama LLM kazanımları sorularla başarıyla eşleştirdi.",
                        Mappings = mappings
                    };
                }
            }

            return ExecuteAlgorithmicFallback(request, "Ollama çıktısı işlenemedi, yerel algoritma uygulandı.");
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Ollama API çağrısında hata: {Message}", ex.Message);
            return ExecuteAlgorithmicFallback(request, "Ollama servisine erişilemedi, yerel algoritma uygulandı.");
        }
    }

    private string BuildPrompt(AiOutcomeMappingRequest request)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Sen bir üniversite ölçme ve değerlendirme uzmanısın.");
        sb.AppendLine("Aşağıda verilen ders kazanımlarını sınavdaki soru sayılarına pedagojik, konu sıralı ve anlamsal olarak en uygun şekilde eşleştir.");
        sb.AppendLine($"Ders Adı: {request.CourseName}");
        sb.AppendLine($"Toplam Soru Sayısı: {request.QuestionCount} (Sorular 1'den {request.QuestionCount}'e kadardır).");
        sb.AppendLine("Kazanımlar:");

        foreach (var outcome in request.Outcomes)
        {
            sb.AppendLine($"- ID: \"{outcome.Id}\", Açıklama: \"{outcome.Text}\"");
        }

        sb.AppendLine();
        sb.AppendLine("Kurallar:");
        sb.AppendLine($"1. 1'den {request.QuestionCount}'e kadar her soru mutlaka en az bir kazanıma atanmalıdır.");
        sb.AppendLine("2. Soruları kazanımların mantıksal sırasına göre dengeli dağıt (örneğin ilk sorular temel kazanımlara, sonraki sorular ileri seviye kazanımlara).");
        sb.AppendLine("3. Yanıtı SADECE ve SADECE JSON formatında bir liste olarak ver. Açıklama metni ekleme.");
        sb.AppendLine("Örnek JSON formatı:");
        sb.AppendLine("[");
        sb.AppendLine("  { \"outcomeId\": \"1\", \"questionNumbers\": [1, 2, 3] },");
        sb.AppendLine("  { \"outcomeId\": \"2\", \"questionNumbers\": [4, 5, 6] }");
        sb.AppendLine("]");

        return sb.ToString();
    }

    private List<AiOutcomeMappingResultItem>? ParseGeminiResponse(string geminiResponseJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(geminiResponseJson);
            var root = doc.RootElement;

            if (root.TryGetProperty("candidates", out var candidates) && candidates.GetArrayLength() > 0)
            {
                var firstCandidate = candidates[0];
                if (firstCandidate.TryGetProperty("content", out var content) &&
                    content.TryGetProperty("parts", out var parts) && parts.GetArrayLength() > 0)
                {
                    string? text = null;
                    foreach (var part in parts.EnumerateArray())
                    {
                        if (part.TryGetProperty("text", out var textProp))
                        {
                            var pt = textProp.GetString();
                            if (!string.IsNullOrWhiteSpace(pt))
                            {
                                text = pt;
                                break;
                            }
                        }
                    }

                    if (!string.IsNullOrWhiteSpace(text))
                    {
                        var cleanText = CleanMarkdownCodeFence(text);
                        var options = new JsonSerializerOptions
                        {
                            PropertyNameCaseInsensitive = true
                        };
                        return JsonSerializer.Deserialize<List<AiOutcomeMappingResultItem>>(cleanText, options);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Gemini JSON yanıtı ayrıştırılamadı.");
        }

        return null;
    }

    private static string CleanMarkdownCodeFence(string input)
    {
        var text = input.Trim();
        if (text.StartsWith("```json", StringComparison.OrdinalIgnoreCase))
        {
            text = text[7..];
        }
        else if (text.StartsWith("```"))
        {
            text = text[3..];
        }

        if (text.EndsWith("```"))
        {
            text = text[..^3];
        }

        return text.Trim();
    }

    private static AiOutcomeMappingResponse ExecuteAlgorithmicFallback(AiOutcomeMappingRequest request, string fallbackReason)
    {
        var outcomes = request.Outcomes;
        var qCount = request.QuestionCount;
        var count = outcomes.Count;

        var mappings = new List<AiOutcomeMappingResultItem>();
        if (count == 0 || qCount <= 0)
        {
            return new AiOutcomeMappingResponse
            {
                Success = true,
                IsFallback = true,
                Message = fallbackReason,
                Mappings = mappings
            };
        }

        var perOutcome = qCount / count;
        var remainder = qCount % count;
        var currentQ = 1;

        for (int i = 0; i < count; i++)
        {
            var take = perOutcome + (i < remainder ? 1 : 0);
            var qList = new List<int>();

            for (int q = 0; q < take && currentQ <= qCount; q++)
            {
                qList.Add(currentQ++);
            }

            mappings.Add(new AiOutcomeMappingResultItem
            {
                OutcomeId = outcomes[i].Id,
                QuestionNumbers = qList
            });
        }

        return new AiOutcomeMappingResponse
        {
            Success = true,
            IsFallback = true,
            Message = fallbackReason,
            Mappings = mappings
        };
    }
}
