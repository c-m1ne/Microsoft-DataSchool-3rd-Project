// 2026-11-04(수) [백엔드 골격 시작]으로 진입점 추가 (권한 정책 · 회원사 · 모의 연동)
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

var conn = builder.Configuration.GetConnectionString("Maps");
// 2026-11-04(수) [DB가 아직 없는 로컬 개발]을 위해 개발 환경에서만 연결 문자열이 없으면 메모리 DB 사용
if (string.IsNullOrWhiteSpace(conn) && !builder.Environment.IsDevelopment())
    throw new InvalidOperationException("ConnectionStrings:Maps 가 설정되지 않았어요.");
builder.Services.AddDbContext<MapsDbContext>(o =>
{
    if (string.IsNullOrWhiteSpace(conn)) o.UseInMemoryDatabase("maps-dev");
    else o.UseSqlServer(conn);
});

builder.Services.AddAuthentication(DevAuthHandler.SchemeName).AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, DevAuthHandler>(DevAuthHandler.SchemeName, null);
builder.Services.AddAuthorizationBuilder()
    .AddPolicy(Policies.AdminOnly, p => p.RequireRole(Roles.Admin))
    .AddPolicy(Policies.AdminOrViewer, p => p.RequireRole(Roles.Admin, Roles.Viewer))
    .AddPolicy(Policies.RequesterOnly, p => p.RequireRole(Roles.Requester));

builder.Services.AddScoped<IFabricGateway, NotConfiguredFabricGateway>();
// 2026-11-09(월) [stmapspoc01 권한이 준비되어] Storage:AccountName 설정이 있으면 Blob 업로드 주소 발급을 쓰도록 수정
var storageAccount = builder.Configuration["Storage:AccountName"];
if (string.IsNullOrWhiteSpace(storageAccount))
    builder.Services.AddSingleton<IUploadUrlIssuer, NotConfiguredUploadUrlIssuer>();
else
    builder.Services.AddSingleton<IUploadUrlIssuer>(_ => new BlobUploadUrlIssuer(
        new Azure.Storage.Blobs.BlobServiceClient(new Uri($"https://{storageAccount}.blob.core.windows.net"), new Azure.Identity.DefaultAzureCredential()),
        builder.Configuration["Storage:Container"] ?? "data"));
builder.Services.AddScoped<IAiMappingService, NotConfiguredAiMappingService>();
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins(builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [])
    .AllowAnyHeader().AllowAnyMethod()));
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

var app = builder.Build();

if (app.Environment.IsDevelopment()) { app.UseSwagger(); app.UseSwaggerUI(); }
app.UseCors();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/api/health", () => Results.Ok(new { status = "ok" }));
app.MapCompanies();
app.MapMembers();
app.MapBatches();
app.MapDecisions();
// 2026-11-04(수) [화면이 로그인 역할을 확인할 필요]로 현재 사용자 조회 추가
app.MapGet("/api/me", (System.Security.Claims.ClaimsPrincipal u) =>
    Results.Ok(new { name = u.Identity?.Name, role = u.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value }))
    .RequireAuthorization();

app.Run();

public partial class Program;
