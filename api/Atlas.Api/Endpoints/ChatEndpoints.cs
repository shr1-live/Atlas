using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

public record ChatSummaryDto(string Id, string Title, DateTimeOffset UpdatedAt);
public record ChatDocDto(string Id, string Title);
public record ChatDto(string Id, string Title, ChatDocDto? Doc, JsonElement Items, DateTimeOffset UpdatedAt);
public record ChatSavedDto(string Id, DateTimeOffset UpdatedAt);
/// <summary>Body of PUT /api/v1/chats/{id}. Documentation only: the handler reads the raw JSON so it can check each field.</summary>
public record PutChatBody(string Title, ChatDocDto? Doc, JsonElement Items);

/// <summary>
/// Chat history per person, so chats follow a person across devices. Private data: every query is filtered by the
/// caller's own id from the token, so nobody else (admins included) can list, read, change or delete a chat;
/// another person's chat id answers 404. Titles and items hold questions and answers: they are never logged or audited.
/// </summary>
public static partial class ChatEndpoints
{
    public const int MaxChatsPerUser = 100;
    public const int IdMax = 64;
    public const int TitleMax = 120;
    public const int DocIdMax = 64;
    public const int DocTitleMax = 120;
    public const int MaxItems = 400;
    public const int MaxItemsBytes = 200 * 1024;

    [GeneratedRegex("^[A-Za-z0-9-]{1,64}\\z")]
    private static partial Regex ValidId();

    public static void MapChats(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/chats").WithTags("chats");
        g.MapGet("/", List).WithName("ListChats").Produces<List<ChatSummaryDto>>();
        g.MapDelete("/", DeleteAll).WithName("DeleteAllChats").Produces(204);
        g.MapGet("/{id}", Get).WithName("GetChat").Produces<ChatDto>();
        g.MapPut("/{id}", Put).WithName("PutChat").Accepts<PutChatBody>("application/json").Produces<ChatSavedDto>();
        g.MapDelete("/{id}", Delete).WithName("DeleteChat").Produces(204);
    }

    private static async Task<List<ChatSummaryDto>> List(HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = ctx.User();
        return await db.Chats.AsNoTracking().Where(c => c.UserId == u.Id)
            .OrderByDescending(c => c.UpdatedAt).ThenByDescending(c => c.Id).Take(MaxChatsPerUser)
            .Select(c => new ChatSummaryDto(c.Id, c.Title, c.UpdatedAt)).ToListAsync(ct);
    }

    private static async Task<ChatDto> Get(string id, HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = ctx.User();
        RequireId(id);
        var c = await db.Chats.AsNoTracking().SingleOrDefaultAsync(x => x.UserId == u.Id && x.Id == id, ct)
                ?? throw ApiException.NotFound();
        ChatDocDto? doc = null;
        if (c.Doc is not null)
        {
            using var d = JsonDocument.Parse(c.Doc);
            if (d.RootElement.ValueKind == JsonValueKind.Object)
                doc = new ChatDocDto(d.RootElement.GetProperty("id").GetString() ?? "", d.RootElement.GetProperty("title").GetString() ?? "");
        }
        using var items = JsonDocument.Parse(c.Items);
        return new ChatDto(c.Id, c.Title, doc, items.RootElement.Clone(), c.UpdatedAt);
    }

    /// <summary>
    /// Upsert of the caller's own chat. The key is (caller, id), so an id that another person also uses creates the
    /// caller's own row and never touches theirs. On the 101st chat the caller's oldest chats (by updated_at) are removed.
    /// </summary>
    private static async Task<ChatSavedDto> Put(string id, HttpContext ctx, AtlasDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var u = ctx.User();
        RequireId(id);
        var (title, docJson, itemsJson) = ReadBody(await ReadJson(ctx, ct));
        var now = clock.GetUtcNow();

        for (var attempt = 0; ; attempt++)
        {
            var row = await db.Chats.SingleOrDefaultAsync(x => x.UserId == u.Id && x.Id == id, ct);
            var inserted = row is null;
            if (row is null)
            {
                row = new Chat { UserId = u.Id, Id = id, CreatedAt = now };
                db.Chats.Add(row);
            }
            row.Title = title;
            row.Doc = docJson;
            row.Items = itemsJson;
            row.UpdatedAt = now;
            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException) when (inserted && attempt == 0)
            {
                // A parallel PUT of the same new id won the insert: try once more, now as an update.
                db.ChangeTracker.Clear();
                continue;
            }
            if (inserted) await TrimOldest(db, u.Id, id, ct);
            return new ChatSavedDto(id, now);
        }
    }

    /// <summary>Keeps the newest 100 chats of one person; the chat just saved always stays.</summary>
    private static async Task TrimOldest(AtlasDbContext db, Guid userId, string keepId, CancellationToken ct)
    {
        var extra = await db.Chats.AsNoTracking().Where(c => c.UserId == userId && c.Id != keepId)
            .OrderByDescending(c => c.UpdatedAt).ThenByDescending(c => c.Id)
            .Skip(MaxChatsPerUser - 1).Select(c => c.Id).ToListAsync(ct);
        if (extra.Count == 0) return;
        await db.Chats.Where(c => c.UserId == userId && extra.Contains(c.Id)).ExecuteDeleteAsync(ct);
    }

    private static async Task<IResult> Delete(string id, HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = ctx.User();
        RequireId(id);
        var n = await db.Chats.Where(x => x.UserId == u.Id && x.Id == id).ExecuteDeleteAsync(ct);
        if (n == 0) throw ApiException.NotFound();
        return Results.NoContent();
    }

    private static async Task<IResult> DeleteAll(HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = ctx.User();
        await db.Chats.Where(x => x.UserId == u.Id).ExecuteDeleteAsync(ct);
        return Results.NoContent();
    }

    // ---------- validation ----------

    private static ApiException Invalid(string message, string field, string issue) =>
        new(422, "validation_error", message, [new ErrorDetail(field, issue)]);

    private static void RequireId(string? id)
    {
        if (id is null || !ValidId().IsMatch(id))
            throw Invalid("The chat id must be 1 to 64 characters: letters, digits and dashes.", "id", "invalid");
    }

    /// <summary>
    /// The body is read here, not bound, so the OpenAPI file shows PutChatBody while every field is still checked by hand.
    /// Kestrel's own 413 (BadHttpRequestException) is not caught and keeps its standard answer.
    /// </summary>
    private static async Task<JsonElement?> ReadJson(HttpContext ctx, CancellationToken ct)
    {
        if (!ctx.Request.HasJsonContentType())
            throw new ApiException(415, "unsupported_type", "Send the chat as JSON (Content-Type: application/json).");
        try
        {
            using var doc = await JsonDocument.ParseAsync(ctx.Request.Body, cancellationToken: ct);
            return doc.RootElement.Clone();
        }
        catch (JsonException)
        {
            throw ApiException.BadRequest("bad_request", "The request body is not valid JSON.");
        }
    }

    /// <summary>Checks the PUT body and returns the trimmed title and the JSON text to store for doc and items.</summary>
    internal static (string Title, string? Doc, string Items) ReadBody(JsonElement? body)
    {
        if (body is not { ValueKind: JsonValueKind.Object } root)
            throw Invalid("Send a JSON object with title, doc and items.", "body", "required");

        if (!root.TryGetProperty("title", out var t) || t.ValueKind != JsonValueKind.String)
            throw Invalid("title is required and must be text.", "title", "required");
        var title = t.GetString()!.Trim();
        if (title.Length == 0) throw Invalid("title must not be empty.", "title", "required");
        if (title.Contains('\0')) throw Invalid("title must not contain the NUL character.", "title", "invalid");
        if (title.Length > TitleMax) throw Invalid($"title must be {TitleMax} characters or fewer.", "title", "too_long");

        string? doc = null;
        if (root.TryGetProperty("doc", out var d) && d.ValueKind != JsonValueKind.Null)
        {
            if (d.ValueKind != JsonValueKind.Object)
                throw Invalid("doc must be null or an object with id and title.", "doc", "invalid");
            if (!d.TryGetProperty("id", out var did) || did.ValueKind != JsonValueKind.String || did.GetString()!.Length == 0)
                throw Invalid("doc.id is required and must be text.", "doc.id", "required");
            if (did.GetString()!.Length > DocIdMax) throw Invalid($"doc.id must be {DocIdMax} characters or fewer.", "doc.id", "too_long");
            if (!d.TryGetProperty("title", out var dt) || dt.ValueKind != JsonValueKind.String)
                throw Invalid("doc.title is required and must be text.", "doc.title", "required");
            if (dt.GetString()!.Length > DocTitleMax) throw Invalid($"doc.title must be {DocTitleMax} characters or fewer.", "doc.title", "too_long");
            if (did.GetString()!.Contains('\0') || dt.GetString()!.Contains('\0'))
                throw Invalid("doc must not contain the NUL character.", "doc", "invalid");
            // Only the two known fields are kept.
            doc = JsonSerializer.Serialize(new Dictionary<string, string> { ["id"] = did.GetString()!, ["title"] = dt.GetString()! });
        }

        if (!root.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array)
            throw Invalid("items is required and must be a JSON array.", "items", "required");
        if (items.GetArrayLength() > MaxItems)
            throw new ApiException(422, "too_many_items", $"A chat can hold {MaxItems} items at most. Start a new chat.", [new ErrorDetail("items", "too_many")]);
        var raw = items.GetRawText();
        // Postgres refuses U+0000 in text and jsonb (it would be a 500); the title and doc are checked below.
        if (raw.Contains("\\u0000", StringComparison.OrdinalIgnoreCase))
            throw Invalid("items must not contain the NUL character.", "items", "invalid");
        if (Encoding.UTF8.GetByteCount(raw) > MaxItemsBytes)
            throw new ApiException(413, "too_large", "This chat is too large to save (200 KB at most). Start a new chat.", [new ErrorDetail("items", "too_large")]);
        return (title, doc, raw);
    }
}
