using Microsoft.Extensions.Configuration;
using Atlas.Api.Http;

namespace Atlas.Tests;

public class HostDefaultsTests
{
    private static IConfiguration Cfg(params (string, string)[] kv) =>
        new ConfigurationBuilder().AddInMemoryCollection(kv.Select(x => new KeyValuePair<string, string?>(x.Item1, x.Item2))).Build();
    private static Func<string, string?> Env(params (string, string)[] kv) => k => kv.FirstOrDefault(x => x.Item1 == k).Item2;

    [Fact]
    public void Supabase_url_gives_the_issuer()
    {
        var d = HostDefaults.From(Env(("SUPABASE_URL", "https://abc.supabase.co/")), Cfg());
        Assert.Equal("https://abc.supabase.co/auth/v1", d["Auth:Issuer"]);
    }

    [Fact]
    public void An_explicit_issuer_wins()
    {
        var d = HostDefaults.From(Env(("SUPABASE_URL", "https://abc.supabase.co")), Cfg(("Auth:Issuer", "https://other/auth/v1")));
        Assert.False(d.ContainsKey("Auth:Issuer"));
    }

    [Fact]
    public void Render_turns_on_the_proxy_headers_unless_set()
    {
        Assert.Equal("true", HostDefaults.From(Env(("RENDER", "true")), Cfg())["Proxy:ForwardedHeaders"]);
        Assert.Empty(HostDefaults.From(Env(("RENDER", "true")), Cfg(("Proxy:ForwardedHeaders", "false"))));
        Assert.Empty(HostDefaults.From(Env(), Cfg()));
    }
}
