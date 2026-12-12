namespace SDS.API.Entities;

public class PasswordResetRequest
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string Token { get; set; } = string.Empty;
    public string? NewPasswordHash { get; set; }
    public string Status { get; set; } = "Pending"; // Pending, Approved, Rejected
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; } = DateTime.UtcNow.AddMinutes(30);
    public int? ApprovedByUserId { get; set; }
    public DateTime? DecisionDate { get; set; }

    // Navigation properties
    public User? User { get; set; }
    public User? ApprovedByUser { get; set; }
}
