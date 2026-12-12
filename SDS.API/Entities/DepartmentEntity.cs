namespace SDS.API.Entities;

public class DepartmentEntity
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty; // Örn: BLM, EEM, END
    public string Name { get; set; } = string.Empty; // Örn: Bilgisayar Mühendisliği, Elektrik-Elektronik Mühendisliği
    public string Faculty { get; set; } = "Teknoloji / Mühendislik Fakültesi";
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
