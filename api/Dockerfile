# DRAFT, NOT DEPLOYED, NOT BUILT, NOT RUN ON A HOST. Image is built by the host or CI (ADR-0052: no Docker on the laptop).
# Atlas Core API (.NET 10). Build context: the api/ folder.   docker build -f api/Dockerfile api
# No secret is baked in. Settings arrive as env vars (see deploy/ENVIRONMENT.md).

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
# Restore first so the layer is cached while only code changes.
COPY Atlas.Api/Atlas.Api.csproj Atlas.Api/
RUN dotnet restore Atlas.Api/Atlas.Api.csproj
COPY Atlas.Api/ Atlas.Api/
RUN dotnet publish Atlas.Api/Atlas.Api.csproj -c Release -o /out --no-restore -p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
COPY --from=build /out/ ./
# Non-root: the aspnet image ships a user named "app" (uid 1654).
USER app
# Render sets PORT; the shell form below lets the URL follow it. Default 8080.
ENV ASPNETCORE_ENVIRONMENT=Production \
    DOTNET_gcServer=0 \
    DOTNET_EnableDiagnostics=0 \
    PORT=8080
EXPOSE 8080
# The aspnet image has no curl or wget; use a one-line dotnet-free probe through bash /dev/tcp.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/${PORT:-8080} && printf 'GET /health/live HTTP/1.0\r\nHost: x\r\n\r\n' >&3 && head -n1 <&3 | grep -q ' 200 '"]
ENTRYPOINT ["sh", "-c", "ASPNETCORE_URLS=http://0.0.0.0:${PORT:-8080} exec dotnet Atlas.Api.dll"]
