using System.Net;
using System.Net.Mail;
using System.Text;

namespace SDS.API.Services;

public class EmailService : IEmailService
{
    private readonly ILogger<EmailService> _logger;
    private readonly IConfiguration _configuration;

    public EmailService(ILogger<EmailService> logger, IConfiguration configuration)
    {
        _logger = logger;
        _configuration = configuration;
    }

    public async Task SendTemporaryPasswordEmailAsync(string toEmail, string fullName, string temporaryPassword)
    {
        // 1. İstenen standart formatta terminal çıktısı
        Console.WriteLine($"[E-POSTA GÖNDERİLDİ] Kime: {toEmail} | Konu: Selçuk SDS Giriş Bilgileriniz | Geçici Şifreniz: {temporaryPassword}");

        // 2. Şık Selçuk Üniversitesi kurumsal ASCII antetli e-posta şablonu
        var sb = new StringBuilder();
        sb.AppendLine("+----------------------------------------------------------------------------------+");
        sb.AppendLine("|        SELÇUK ÜNİVERSİTESİ - SINAV DEĞERLENDİRME SİSTEMİ (SDS) BİLDİRİMİ        |");
        sb.AppendLine("+----------------------------------------------------------------------------------+");
        sb.AppendLine($"| Kime         : {toEmail.PadRight(66)}|");
        sb.AppendLine($"| Sayın        : {fullName.PadRight(66)}|");
        sb.AppendLine($"| Konu         : Selçuk SDS Giriş Bilgileriniz                                     |");
        sb.AppendLine("|----------------------------------------------------------------------------------|");
        sb.AppendLine("| Sayın Öğretim Üyemiz,                                                            |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine("| Selçuk Üniversitesi Mühendislik Fakültesi Sınav Değerlendirme Sistemi (SDS)      |");
        sb.AppendLine("| kullanıcı hesabınız dekanlık yönetimi tarafından başarıyla tanımlanmıştır.       |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine($"| GEÇİCİ İLK ŞİFRENİZ (OTP): [ {temporaryPassword} ]                                 |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine("| * GÜVENLİK PROTOKOLÜ: Sisteme ilk girişinizde şifrenizi zorunlu olarak           |");
        sb.AppendLine("|   değiştirmeniz talep edilecektir.                                               |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine("| Giriş Bağlantısı: http://localhost:5173/login                                     |");
        sb.AppendLine("+----------------------------------------------------------------------------------+");

        Console.WriteLine(sb.ToString());
        _logger.LogInformation("Kullanıcı {Email} için geçici şifre e-postası başarıyla oluşturuldu.", toEmail);

        // Çift modlu SMTP gönderimi (EnableSmtp kontrolü)
        await TrySendRealSmtpEmailAsync(
            toEmail,
            "Selçuk SDS Giriş Bilgileriniz (Geçici Şifre)",
            $"Sayın {fullName},\n\nSelçuk Üniversitesi SDS sistemine erişim bilgileriniz:\nGeçici Şifreniz: {temporaryPassword}\n\nGiriş adresi: http://localhost:5173/login"
        );
    }

    public async Task SendPasswordResetLinkEmailAsync(string toEmail, string fullName, string resetLink)
    {
        // 1. Standart tek satır konsol çıktısı
        Console.WriteLine($"[E-POSTA GÖNDERİLDİ] Kime: {toEmail} | Konu: Selçuk SDS Şifre Sıfırlama Bağlantısı | Sıfırlama Bağlantısı: {resetLink}");

        // 2. Kurumsal antetli e-posta şablonu
        var sb = new StringBuilder();
        sb.AppendLine("+----------------------------------------------------------------------------------+");
        sb.AppendLine("|        SELÇUK ÜNİVERSİTESİ - SINAV DEĞERLENDİRME SİSTEMİ (SDS) BİLDİRİMİ        |");
        sb.AppendLine("+----------------------------------------------------------------------------------+");
        sb.AppendLine($"| Kime         : {toEmail.PadRight(66)}|");
        sb.AppendLine($"| Sayın        : {fullName.PadRight(66)}|");
        sb.AppendLine($"| Konu         : Selçuk SDS Şifre Sıfırlama Bağlantısı                             |");
        sb.AppendLine("|----------------------------------------------------------------------------------|");
        sb.AppendLine("| Sayın Öğretim Üyemiz,                                                            |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine("| Hesabınız için şifre sıfırlama talebinde bulunulmuştur.                          |");
        sb.AppendLine("| Aşağıdaki bağlantıyı kullanarak yeni şifrenizi belirleyebilirsiniz:              |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine($"| SIFIRLAMA BAĞLANTISI:                                                            |");
        sb.AppendLine($"| {resetLink.PadRight(81)}|");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine("| * GÜVENLİK BİLGİSİ: Bu bağlantı 30 dakika süreyle geçerlidir.                    |");
        sb.AppendLine("| * Belirleyeceğiniz yeni şifre, Bölüm Başkanlığı veya Dekanlık onayından sonra    |");
        sb.AppendLine("|   aktif hale gelecektir.                                                         |");
        sb.AppendLine("+----------------------------------------------------------------------------------+");

        Console.WriteLine(sb.ToString());
        _logger.LogInformation("Kullanıcı {Email} için şifre sıfırlama bağlantısı e-postası işlendi.", toEmail);

        // Çift modlu SMTP gönderimi
        await TrySendRealSmtpEmailAsync(
            toEmail,
            "Selçuk SDS Şifre Sıfırlama Bağlantısı",
            $"Sayın {fullName},\n\nŞifre sıfırlama talebiniz alınmıştır. Yeni şifrenizi belirlemek için bağlantıya tıklayınız:\n{resetLink}\n\nBu bağlantı 30 dakika geçerlidir. Güvenlik protokolü gereği yeni şifreniz Bölüm Başkanlığı veya Dekanlık onayı sonrası aktifleşecektir."
        );
    }

    public async Task SendPasswordResetApprovedEmailAsync(string toEmail, string fullName)
    {
        // 1. Standart tek satır konsol çıktısı
        Console.WriteLine($"[E-POSTA GÖNDERİLDİ] Kime: {toEmail} | Konu: Şifre Yenileme Talebiniz Onaylandı | Bilgi: Şifreniz yönetim tarafından onaylanmıştır.");

        // 2. Kurumsal antetli e-posta şablonu
        var sb = new StringBuilder();
        sb.AppendLine("+----------------------------------------------------------------------------------+");
        sb.AppendLine("|        SELÇUK ÜNİVERSİTESİ - SINAV DEĞERLENDİRME SİSTEMİ (SDS) BİLDİRİMİ        |");
        sb.AppendLine("+----------------------------------------------------------------------------------+");
        sb.AppendLine($"| Kime         : {toEmail.PadRight(66)}|");
        sb.AppendLine($"| Sayın        : {fullName.PadRight(66)}|");
        sb.AppendLine($"| Konu         : Şifreniz Yönetim Tarafından Onaylandı                             |");
        sb.AppendLine("|----------------------------------------------------------------------------------|");
        sb.AppendLine("| Sayın Öğretim Üyemiz,                                                            |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine("| Şifreniz yönetim tarafından onaylanmıştır, yeni şifrenizle giriş yapabilirsiniz. |");
        sb.AppendLine("|                                                                                  |");
        sb.AppendLine("| Giriş Bağlantısı: http://localhost:5173/login                                     |");
        sb.AppendLine("+----------------------------------------------------------------------------------+");

        Console.WriteLine(sb.ToString());
        _logger.LogInformation("Kullanıcı {Email} için şifre onay bilgilendirme e-postası işlendi.", toEmail);

        // Çift modlu SMTP gönderimi
        await TrySendRealSmtpEmailAsync(
            toEmail,
            "Selçuk SDS - Şifreniz Yönetim Tarafından Onaylandı",
            $"Sayın {fullName},\n\nŞifreniz yönetim tarafından onaylanmıştır, yeni şifrenizle giriş yapabilirsiniz.\n\nGiriş adresi: http://localhost:5173/login"
        );
    }

    private async Task TrySendRealSmtpEmailAsync(string toEmail, string subject, string body)
    {
        try
        {
            var enableSmtp = _configuration.GetValue<bool>("EmailSettings:EnableSmtp");
            var smtpServer = _configuration.GetValue<string>("EmailSettings:SmtpServer");
            var port = _configuration.GetValue<int>("EmailSettings:Port", 587);
            var senderEmail = _configuration.GetValue<string>("EmailSettings:SenderEmail");
            var senderPassword = _configuration.GetValue<string>("EmailSettings:SenderPassword");

            if (!enableSmtp || string.IsNullOrWhiteSpace(smtpServer) || string.IsNullOrWhiteSpace(senderEmail))
            {
                // SMTP devre dışı veya sunucu boşsa sessizce terminal/mock modunda kal
                return;
            }

            using var client = new SmtpClient(smtpServer, port)
            {
                EnableSsl = true,
                Credentials = new NetworkCredential(senderEmail, senderPassword)
            };

            using var mailMessage = new MailMessage
            {
                From = new MailAddress(senderEmail, "Selçuk Üniversitesi SDS"),
                Subject = subject,
                Body = body,
                IsBodyHtml = false
            };
            mailMessage.To.Add(toEmail);

            await client.SendMailAsync(mailMessage);
            _logger.LogInformation("SMTP üzerinden {Email} adresine e-posta başarıyla iletildi.", toEmail);
        }
        catch (Exception ex)
        {
            // SMTP hatası oluşursa sistemi kesintiye uğratmadan sadece logla
            _logger.LogWarning(ex, "SMTP e-posta gönderimi sırasında hata oluştu: {Message}. Terminal çıktısı kullanıldı.", ex.Message);
        }
    }
}
