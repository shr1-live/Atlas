using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Diagnostics;

namespace Atlas.Api.Http;

/// <summary>Error body of D-032: {error:{code,message,request_id,details?}}.</summary>
public record ErrorDetail(string Field, string Issue);

public record ErrorBody(string Code, string Message, string RequestId, IReadOnlyList<ErrorDetail>? Details = null);

public record ErrorEnvelope(ErrorBody Error);

public class ApiException(int status, string code, string message, IReadOnlyList<ErrorDetail>? details = null)
    : Exception(message)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
    public IReadOnlyList<ErrorDetail>? Details { get; } = details;

    public static ApiException BadRequest(string code, string message, IReadOnlyList<ErrorDetail>? details = null) => new(400, code, message, details);
    public static ApiException Unauthorized() => new(401, "unauthorized", "Sign in again.");
    public static ApiException Forbidden(string code = "forbidden", string message = "You are not allowed to do this.") => new(403, code, message);
    public static ApiException NotFound(string message = "Not found.") => new(404, "not_found", message);
}

public static partial class RequestIds
{
    public const string Header = "X-Request-Id";
    private const string ItemKey = "atlas.request_id";

    [GeneratedRegex("^[A-Za-z0-9-]{8,64}$")]
    private static partial Regex Valid();

    public static string Resolve(HttpContext ctx)
    {
        if (ctx.Items[ItemKey] is string existing) return existing;
        var incoming = ctx.Request.Headers[Header].ToString();
        var id = Valid().IsMatch(incoming) ? incoming : Guid.NewGuid().ToString("N")[..16];
        ctx.Items[ItemKey] = id;
        return id;
    }
}

public static class ErrorWriter
{
    public static Task Write(HttpContext ctx, int status, string code, string message, IReadOnlyList<ErrorDetail>? details = null)
    {
        ctx.Response.StatusCode = status;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        return ctx.Response.WriteAsJsonAsync(
            new ErrorEnvelope(new ErrorBody(code, message, RequestIds.Resolve(ctx), details)),
            ctx.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions>>().Value.SerializerOptions);
    }

    public static string DefaultCode(int status) => status switch
    {
        400 => "bad_request",
        401 => "unauthorized",
        403 => "forbidden",
        404 => "not_found",
        405 => "method_not_allowed",
        413 => "too_large",
        415 => "unsupported_type",
        429 => "rate_limited",
        503 => "unavailable",
        _ => "error",
    };
}

/// <summary>Request id, security headers, and one error shape for every failure (D-031, D-032).</summary>
public static class HttpPipeline
{
    public static IApplicationBuilder UseAtlasHttp(this IApplicationBuilder app)
    {
        app.Use(async (ctx, next) =>
        {
            var id = RequestIds.Resolve(ctx);
            ctx.Response.OnStarting(() =>
            {
                var h = ctx.Response.Headers;
                h[RequestIds.Header] = id;
                h["X-Content-Type-Options"] = "nosniff";
                h["Referrer-Policy"] = "no-referrer";
                if (ctx.Request.Path.StartsWithSegments("/api")) h["Cache-Control"] = "no-store";
                return Task.CompletedTask;
            });
            await next();
        });

        app.UseExceptionHandler(errors => errors.Run(async ctx =>
        {
            var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error;
            if (ex is ApiException api)
            {
                await ErrorWriter.Write(ctx, api.Status, api.Code, api.Message, api.Details);
                return;
            }
            if (ex is BadHttpRequestException { StatusCode: 413 })
            {
                await ErrorWriter.Write(ctx, 413, "too_large", "The request body is too large.");
                return;
            }
            if (ex is BadHttpRequestException bad)
            {
                await ErrorWriter.Write(ctx, 400, "bad_request", "The request could not be read.");
                return;
            }
            Sentry.SentrySdk.ConfigureScope(s => s.SetTag("request_id", RequestIds.Resolve(ctx)));   // no-op when Sentry is off
            ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Atlas.Api.Errors")
                .LogError(ex, "Unhandled error on {Path} (request {RequestId})", ctx.Request.Path.Value, RequestIds.Resolve(ctx));
            await ErrorWriter.Write(ctx, 500, "internal_error", "Something went wrong. Try again later.");
        }));

        // Turns bare 404/405 (no body written) into the standard body.
        app.UseStatusCodePages(async sc =>
        {
            var ctx = sc.HttpContext;
            if (ctx.Response.HasStarted || ctx.Response.ContentLength > 0 || !string.IsNullOrEmpty(ctx.Response.ContentType)) return;
            var status = ctx.Response.StatusCode;
            await ErrorWriter.Write(ctx, status, ErrorWriter.DefaultCode(status),
                status == 404 ? "Not found." : "The request could not be completed.");
        });
        return app;
    }
}
