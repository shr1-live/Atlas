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
                return Task.CompletedTask;
            });
        });
}
