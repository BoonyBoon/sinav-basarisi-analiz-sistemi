namespace SDS.API.Services;

public interface IEmailService
{
    Task SendTemporaryPasswordEmailAsync(string toEmail, string fullName, string temporaryPassword);
    Task SendPasswordResetLinkEmailAsync(string toEmail, string fullName, string resetLink);
    Task SendPasswordResetApprovedEmailAsync(string toEmail, string fullName);
}
