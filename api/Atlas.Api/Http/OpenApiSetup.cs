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
                op.Security ??= [];
                op.Security.Add(new OpenApiSecurityRequirement { [new OpenApiSecuritySchemeReference("Bearer", ctx.Document)] = [] });
                op.Responses ??= new OpenApiResponses();
                op.Responses["401"] = new OpenApiResponse { Description = "No token, or a token that is expired, has the wrong issuer or audience, or a bad signature (code unauthorized)." };
                op.Responses["403"] = new OpenApiResponse { Description = "Signed in but not allowed: no Atlas account (no_account), disabled account (account_disabled), or the role lacks the action (forbidden)." };
                return Task.CompletedTask;
            });
        });
}
