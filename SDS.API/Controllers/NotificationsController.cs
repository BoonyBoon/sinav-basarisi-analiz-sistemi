using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class NotificationsController : ControllerBase
{
    private readonly AppDbContext _context;

    public NotificationsController(AppDbContext context)
    {
        _context = context;
    }

    [HttpGet]
    public async Task<IActionResult> GetMyNotifications()
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null)
        {
            return Ok(new { unreadCount = 0, notifications = Array.Empty<object>() });
        }

        var list = await _context.Notifications
            .AsNoTracking()
            .Where(n => n.UserId == currentUser.Id)
            .OrderByDescending(n => n.CreatedAt)
            .Take(30)
            .Select(n => new
            {
                id = n.Id,
                userId = n.UserId,
                title = n.Title,
                message = n.Message,
                type = n.Type,
                isRead = n.IsRead,
                relatedUrl = n.RelatedUrl,
                createdAt = n.CreatedAt
            })
            .ToListAsync();

        int unreadCount = await _context.Notifications
            .AsNoTracking()
            .CountAsync(n => n.UserId == currentUser.Id && !n.IsRead);

        return Ok(new
        {
            unreadCount,
            notifications = list
        });
    }

    [HttpPut("{id}/read")]
    public async Task<IActionResult> MarkAsRead(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null)
        {
            return Unauthorized(new { message = "Oturum bulunamadı." });
        }

        var notification = await _context.Notifications
            .FirstOrDefaultAsync(n => n.Id == id && n.UserId == currentUser.Id);

        if (notification == null)
        {
            return NotFound(new { message = "Bildirim bulunamadı." });
        }

        if (!notification.IsRead)
        {
            notification.IsRead = true;
            await _context.SaveChangesAsync();
        }

        return Ok(new { success = true, id = notification.Id, isRead = true });
    }

    [HttpPut("mark-all-read")]
    public async Task<IActionResult> MarkAllAsRead()
    {
        var currentUser = await GetAuthenticatedUserAsync();
        if (currentUser == null)
        {
            return Unauthorized(new { message = "Oturum bulunamadı." });
        }

        var unread = await _context.Notifications
            .Where(n => n.UserId == currentUser.Id && !n.IsRead)
            .ToListAsync();

        foreach (var n in unread)
        {
            n.IsRead = true;
        }

        if (unread.Count > 0)
        {
            await _context.SaveChangesAsync();
        }

        return Ok(new { success = true, markedCount = unread.Count });
    }

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}
