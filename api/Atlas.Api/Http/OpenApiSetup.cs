using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace Atlas.Api.Http;

/// <summary>OpenAPI document: title, Bearer scheme, and the standard error responses on every /api route.</summary>
public static class OpenApiSetup
{
    public static IServiceCollection AddAtlasOpenApi(this IServiceCollection services) =>
        services.AddOpenApi(o =>
        {
            o.AddDocumentTransformer((doc, _, _) =>
            {
                doc.Info = new OpenApiInfo
                {
                    Title = "Atlas Core API",
                    Version = "v1",
                    Description = "Leave data and sign-in checks. Every /api/v1 route needs a Supabase JWT (Bearer). Errors use {error:{code,message,request_id,details?}}.",
                };
                doc.Components ??= new OpenApiComponents();
                doc.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
                doc.Components.SecuritySchemes["Bearer"] = new OpenApiSecurityScheme
                {
                    Type = SecuritySchemeType.Http, Scheme = "bearer", BearerFormat = "JWT",
                };
                return Task.CompletedTask;
            });
            o.AddOperationTransformer((op, ctx, _) =>
            {
                var path = ctx.Description.RelativePath ?? "";
                if (!path.StartsWith("api/", StringComparison.Ordinal)) return Task.CompletedTask;
                // Public routes (the access request form): no token, so no Bearer and no 401/403; the form's own refusals instead.
                if (ctx.Description.ActionDescriptor.EndpointMetadata.OfType<Microsoft.AspNetCore.Authorization.IAllowAnonymous>().Any())
                {
                    op.Responses ??= new OpenApiResponses();
                    op.Responses["400"] = new OpenApiResponse { Description = "A field is missing, too long, not an email, or holds control characters (code bad_request)." };
                    op.Responses["413"] = new OpenApiResponse { Description = "The body is over 8 KB (code too_large)." };
                    op.Responses["429"] = new OpenApiResponse { Description = "Too many requests from this address (code rate_limited); see Retry-After." };
                    return Task.CompletedTask;
                }
                op.Security ??= [];
                op.Security.Add(new OpenApiSecurityRequirement { [new OpenApiSecuritySchemeReference("Bearer", ctx.Document)] = [] });
                op.Responses ??= new OpenApiResponses();
                op.Responses["401"] = new OpenApiResponse { Description = "No token, or a token that is expired, has the wrong issuer or audience, or a bad signature (code unauthorized)." };
                op.Responses["403"] = new OpenApiResponse { Description = "Signed in but not allowed: no Atlas account (no_account), disabled account (account_disabled), or the role lacks the action (forbidden)." };
                // Setup routes (docs/SETUP-API.md): admin only, org from the caller.
                if (ctx.Description.ActionDescriptor.EndpointMetadata.OfType<Microsoft.AspNetCore.Http.Metadata.ITagsMetadata>()
                        .Any(t => t.Tags.Contains("setup")))
                {
                    var method = ctx.Description.HttpMethod;
                    op.Responses["403"] = new OpenApiResponse { Description = "Signed in but not an admin (code forbidden), or no or a disabled account (no_account, account_disabled)." };
                    op.Responses["400"] = new OpenApiResponse { Description = "A field is missing, too long, out of range or not allowed, or the year or date is not valid (code bad_request, see details)." };
                    if (path.Contains('{')) op.Responses["404"] = new OpenApiResponse { Description = "Not found in the caller's organisation (code not_found)." };
                    if (method is "POST" or "PUT")
                        op.Responses["409"] = new OpenApiResponse { Description = "Refused because of existing data (codes duplicate_department, duplicate_leave_type, duplicate_holiday, below_used, stale_version, conflict)." };
                }
                if (path.StartsWith("api/v1/leave/requests", StringComparison.Ordinal))
                {
                    var create = ctx.Description.HttpMethod == "POST" && path == "api/v1/leave/requests";
                    var list = ctx.Description.HttpMethod == "GET" && path == "api/v1/leave/requests";
                    if (!list)
                    {
                        if (create) op.Responses["400"] = new OpenApiResponse { Description = "A field is missing or wrong, or the Idempotency-Key is missing or invalid (codes bad_request, idempotency_key_required, idempotency_key_invalid, bad_dates)." };
                        if (path.Contains('{')) op.Responses["404"] = new OpenApiResponse { Description = "The request does not exist, or the caller may not see it (code not_found)." };
                        if (ctx.Description.HttpMethod != "GET") op.Responses["409"] = new OpenApiResponse { Description = "The request cannot change now (codes not_pending, overlapping_request, idempotency_key_reused, balance_missing, conflict)." };
                        if (create) op.Responses["422"] = new OpenApiResponse { Description = "The body is valid but the request is refused (codes too_many_days, insufficient_balance, validation_error)." };
                    }
                }
                // Chat history: private to its owner (admins included), so another person's chat is 404.
                if (path.StartsWith("api/v1/chats/{", StringComparison.Ordinal))
                {
                    op.Responses["422"] = new OpenApiResponse { Description = "The chat id or a body field is not valid (code validation_error, see details), or there are over 400 items (code too_many_items)." };
                    if (ctx.Description.HttpMethod != "PUT")
                        op.Responses["404"] = new OpenApiResponse { Description = "No chat with this id belongs to the caller (code not_found)." };
                    else
                        op.Responses["413"] = new OpenApiResponse { Description = "items is over 200 KB, or the body is over the request cap (code too_large)." };
                }
                return Task.CompletedTask;
            });
        });
}
