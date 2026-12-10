namespace Atlas.Api.Http;

/// <summary>Settings the host can imply, so the owner types fewer: SUPABASE_URL gives Auth:Issuer, RENDER=true (set by Render itself)
/// turns on Proxy:ForwardedHeaders. Anything the owner set explicitly is left alone.</summary>
public static class HostDefaults
{
    public static Dictionary<string, string?> From(Func<string, string?> env, IConfiguration config)
    {
        var d = new Dictionary<string, string?>();
        var supabase = env("SUPABASE_URL")?.Trim().TrimEnd('/');
        if (!string.IsNullOrEmpty(supabase) && string.IsNullOrWhiteSpace(config["Auth:Issuer"]))
            d["Auth:Issuer"] = supabase + "/auth/v1";
        if (env("RENDER") == "true" && config["Proxy:ForwardedHeaders"] is null)
            d["Proxy:ForwardedHeaders"] = "true";
        return d;
    }
}
