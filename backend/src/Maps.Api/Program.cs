// 2026-11-04(수) [백엔드 골격 시작]으로 진입점 추가 (권한 정책 · 회원사 · 모의 연동)
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

var conn = builder.Configuration.GetConnectionString("Maps");
builder.Services.AddDbContext<MapsDbContext>(o => o.UseSqlServer(conn));

builder.Services.AddAuthentication(DevAuthHandler.SchemeName).AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, DevAuthHandler>(DevAuthHandler.SchemeName, null);
builder.Services.AddAuthorizationBuilder()
    .AddPolicy(Policies.AdminOnly, p => p.RequireRole(Roles.Admin))
    .AddPolicy(Policies.AdminOrViewer, p => p.RequireRole(Roles.Admin, Roles.Viewer))
    .AddPolicy(Policies.RequesterOnly, p => p.RequireRole(Roles.Requester));

builder.Services.AddScoped<IFabricGateway, NotConfiguredFabricGateway>();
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

app.Run();

public partial class Program;
