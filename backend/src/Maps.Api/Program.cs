// 2026-11-04(수) [백엔드 골격 시작]으로 진입점 추가 (권한 정책 · 회원사 · 모의 연동)
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using System.Threading.RateLimiting;

var builder = WebApplication.CreateBuilder(args);

var conn = builder.Configuration.GetConnectionString("Maps");
// 2026-11-04(수) [DB가 아직 없는 로컬 개발]을 위해 개발 환경에서만 연결 문자열이 없으면 메모리 DB 사용
if (string.IsNullOrWhiteSpace(conn) && !builder.Environment.IsDevelopment())
    throw new InvalidOperationException("ConnectionStrings:Maps 가 설정되지 않았어요.");
builder.Services.AddDbContext<MapsDbContext>(o =>
{
    if (string.IsNullOrWhiteSpace(conn)) o.UseInMemoryDatabase("maps-dev");
    // 2026-11-17(화) [서버리스 DB가 멈춰 있다 깨어날 때 첫 요청이 연결 시간 초과로 실패해서] 연결 시간을 60초로 늘리고 일시 오류 재시도 추가
    else o.UseSqlServer(WithConnectTimeout(conn), sql => sql.EnableRetryOnFailure(maxRetryCount: 5, maxRetryDelay: TimeSpan.FromSeconds(10), errorNumbersToAdd: null));
});

// 2026-11-17(화) [연결 문자열에 시간 제한이 없으면 기본 15초라 DB가 깨어나기 전에 끊겨서] 지정하지 않았을 때만 60초로 설정
static string WithConnectTimeout(string conn)
{
    var b = new Microsoft.Data.SqlClient.SqlConnectionStringBuilder(conn);
    if (!b.ContainsKey("Connect Timeout") && !b.ContainsKey("Connection Timeout")) b.ConnectTimeout = 60;
    return b.ConnectionString;
}

// 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 Entra:TenantId · ClientId 설정이 있으면 JWT 검증, 없으면 개발용 헤더 인증 사용
var entraTenant = builder.Configuration["Entra:TenantId"];
var entraClient = builder.Configuration["Entra:ClientId"];
if (!string.IsNullOrWhiteSpace(entraTenant) && !string.IsNullOrWhiteSpace(entraClient))
    builder.Services.AddEntraAuth(entraTenant, entraClient);
else
    builder.Services.AddAuthentication(DevAuthHandler.SchemeName).AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, DevAuthHandler>(DevAuthHandler.SchemeName, null);
builder.Services.AddAuthorizationBuilder()
    .AddPolicy(Policies.AdminOnly, p => p.RequireRole(Roles.Admin))
    .AddPolicy(Policies.AdminOrViewer, p => p.RequireRole(Roles.Admin, Roles.Viewer))
    .AddPolicy(Policies.RequesterOnly, p => p.RequireRole(Roles.Requester))
    .AddPolicy(MappingExecutionEndpoints.ServicePolicy, p => p.RequireAuthenticatedUser()
        .RequireAssertion(context => MappingExecutionEndpoints.IsService(context.User, builder.Configuration)));
builder.Services.AddHttpClient("mapping-fabric", client => client.BaseAddress = new Uri("https://api.fabric.microsoft.com/"))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });

// 2026-11-16(월) [적재 시작을 실제 Fabric 파이프라인 실행으로 연결]하려고 Fabric:WorkspaceId · PipelineId 설정이 있으면 실제 게이트웨이를 쓰도록 수정
var fabricWorkspace = builder.Configuration["Fabric:WorkspaceId"];
var fabricPipeline = builder.Configuration["Fabric:PipelineId"];
if (string.IsNullOrWhiteSpace(fabricWorkspace) || string.IsNullOrWhiteSpace(fabricPipeline))
    builder.Services.AddScoped<IFabricGateway, NotConfiguredFabricGateway>();
else
{
    builder.Services.AddHttpClient("fabric", c => c.BaseAddress = new Uri("https://api.fabric.microsoft.com/"));
    builder.Services.AddSingleton<Azure.Core.TokenCredential>(_ => new Azure.Identity.DefaultAzureCredential());
    builder.Services.AddScoped<IFabricGateway>(sp => new FabricGateway(
        sp.GetRequiredService<IHttpClientFactory>().CreateClient("fabric"),
        sp.GetRequiredService<Azure.Core.TokenCredential>(),
        // 2026-11-19(목) [적재와 프로파일링 · DQ를 두 파이프라인으로 나눠서] Fabric:ProfilingPipelineId 설정이 있으면 두 번째 파이프라인도 시작하도록 수정
        // 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] Fabric:SilverPipelineId 설정이 있으면 Silver 적재 파이프라인도 시작하도록 수정
        fabricWorkspace, fabricPipeline, builder.Configuration["Fabric:ProfilingPipelineId"], builder.Configuration["Fabric:SilverPipelineId"], sp.GetRequiredService<ILogger<FabricGateway>>(),
        // 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 테이블을 지우려고] Fabric:BronzeDeletePipelineId 설정이 있으면 Bronze 삭제 파이프라인도 호출하도록 수정
        builder.Configuration["Fabric:BronzeDeletePipelineId"]));
}
// 2026-11-16(월) [SQL 엔드포인트 동기화 지연]을 줄이려고 Fabric:SqlEndpointId 설정이 있으면 메타데이터 새로고침을 쓰도록 추가
var fabricSqlEndpointId = builder.Configuration["Fabric:SqlEndpointId"];
if (string.IsNullOrWhiteSpace(fabricWorkspace) || string.IsNullOrWhiteSpace(fabricPipeline) || string.IsNullOrWhiteSpace(fabricSqlEndpointId))
    builder.Services.AddSingleton<ISqlEndpointRefresher, NotConfiguredSqlEndpointRefresher>();
else
    builder.Services.AddSingleton<ISqlEndpointRefresher>(sp => new FabricSqlEndpointRefresher(
        sp.GetRequiredService<IHttpClientFactory>().CreateClient("fabric"),
        sp.GetRequiredService<Azure.Core.TokenCredential>(),
        fabricWorkspace, fabricSqlEndpointId, sp.GetRequiredService<ILogger<FabricSqlEndpointRefresher>>()));
// 2026-11-16(월) [적재 결과 화면에 실제 Bronze 건수를 보여주려고] Fabric:SqlEndpoint · BronzeDatabase 설정이 있으면 SQL 분석 엔드포인트 읽기를 쓰도록 추가
var fabricSqlEndpoint = builder.Configuration["Fabric:SqlEndpoint"];
var fabricBronzeDb = builder.Configuration["Fabric:BronzeDatabase"];
if (string.IsNullOrWhiteSpace(fabricSqlEndpoint) || string.IsNullOrWhiteSpace(fabricBronzeDb))
    builder.Services.AddSingleton<IBronzeReader, NotConfiguredBronzeReader>();
else
    builder.Services.AddSingleton<IBronzeReader>(sp => new FabricBronzeReader(FabricBronzeReader.BuildConnectionString(fabricSqlEndpoint, fabricBronzeDb), sp.GetRequiredService<ILogger<FabricBronzeReader>>()));
// 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] Fabric:GoldSqlEndpoint(없으면 Fabric:SqlEndpoint) · GoldDatabase(기본 LH_MAPS_GOLD) 설정이 있으면 Gold 테이블 읽기를 쓰도록 추가 (이 엔드포인트로 Gold 테이블이 읽히는지는 확인 안 됨)
var fabricGoldEndpoint = builder.Configuration["Fabric:GoldSqlEndpoint"] ?? fabricSqlEndpoint;
if (string.IsNullOrWhiteSpace(fabricGoldEndpoint))
    builder.Services.AddSingleton<IGoldTableReader, NotConfiguredGoldTableReader>();
else
    builder.Services.AddSingleton<IGoldTableReader>(sp => new FabricGoldTableReader(
        FabricBronzeReader.BuildConnectionString(fabricGoldEndpoint, builder.Configuration["Fabric:GoldDatabase"] ?? "LH_MAPS_GOLD"), sp.GetRequiredService<ILogger<FabricGoldTableReader>>()));
// 2026-11-19(목) [프로파일링 · DQ 결과를 화면에 보여주려고] Fabric:SqlEndpoint · MetaDatabase 설정이 있으면 META 레이크하우스 읽기를 쓰도록 추가 (SQL 엔드포인트 호스트가 다르면 Fabric:MetaSqlEndpoint로 따로 정한다, META 메타데이터 새로고침은 Fabric:MetaSqlEndpointId)
var fabricMetaDb = builder.Configuration["Fabric:MetaDatabase"];
var fabricMetaEndpoint = builder.Configuration["Fabric:MetaSqlEndpoint"] ?? fabricSqlEndpoint;
if (string.IsNullOrWhiteSpace(fabricMetaEndpoint) || string.IsNullOrWhiteSpace(fabricMetaDb))
    builder.Services.AddSingleton<IMetaReader, NotConfiguredMetaReader>();
else
    // 2026-11-29(일) [Silver 격리 행 수 대조] Silver 레이크하우스 이름 설정(Fabric:SilverDatabase, 기본 LH_MAPS_SILVER)과 로거를 넘기도록 수정
    builder.Services.AddSingleton<IMetaReader>(sp => new FabricMetaReader(FabricMetaReader.BuildConnectionString(fabricMetaEndpoint, fabricMetaDb), builder.Configuration["Fabric:SilverDatabase"] ?? "LH_MAPS_SILVER", sp.GetRequiredService<ILogger<FabricMetaReader>>()));
// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세] META 설정이 있으면 Silver 격리 행 · Bronze 원본 값 읽기를 쓰도록 등록 추가 (Bronze 설정이 없으면 원본 값만 못 읽는다)
if (string.IsNullOrWhiteSpace(fabricMetaEndpoint) || string.IsNullOrWhiteSpace(fabricMetaDb))
    builder.Services.AddSingleton<IQuarantineReader, NotConfiguredQuarantineReader>();
else
    builder.Services.AddSingleton<IQuarantineReader>(sp => new FabricQuarantineReader(
        FabricMetaReader.BuildConnectionString(fabricMetaEndpoint, fabricMetaDb),
        string.IsNullOrWhiteSpace(fabricSqlEndpoint) || string.IsNullOrWhiteSpace(fabricBronzeDb) ? null : FabricBronzeReader.BuildConnectionString(fabricSqlEndpoint, fabricBronzeDb),
        builder.Configuration["Fabric:SilverDatabase"] ?? "LH_MAPS_SILVER", sp.GetRequiredService<ILogger<FabricQuarantineReader>>()));
// 2026-11-23(월) [Silver 반영 근거를 읽으려고] META 설정이 있으면 silver_load_history 읽기를 쓰도록 등록 추가
if (string.IsNullOrWhiteSpace(fabricMetaEndpoint) || string.IsNullOrWhiteSpace(fabricMetaDb))
    builder.Services.AddSingleton<ISilverLoadReader, NotConfiguredSilverLoadReader>();
else
    builder.Services.AddSingleton<ISilverLoadReader>(_ => new FabricSilverLoadReader(FabricMetaReader.BuildConnectionString(fabricMetaEndpoint, fabricMetaDb)));
var fabricMetaEndpointId = builder.Configuration["Fabric:MetaSqlEndpointId"];
if (string.IsNullOrWhiteSpace(fabricWorkspace) || string.IsNullOrWhiteSpace(fabricPipeline) || string.IsNullOrWhiteSpace(fabricMetaEndpointId))
    builder.Services.AddSingleton<IMetaSqlEndpointRefresher, NotConfiguredMetaSqlEndpointRefresher>();
else
    builder.Services.AddSingleton<IMetaSqlEndpointRefresher>(sp => new MetaSqlEndpointRefresher(new FabricSqlEndpointRefresher(
        sp.GetRequiredService<IHttpClientFactory>().CreateClient("fabric"),
        sp.GetRequiredService<Azure.Core.TokenCredential>(),
        fabricWorkspace, fabricMetaEndpointId, sp.GetRequiredService<ILogger<FabricSqlEndpointRefresher>>())));
// 2026-11-16(월) [제출 완료 화면의 Teams 알림(SCR-012)]을 보내려고 Teams 웹후크 주소가 있으면 전송기를 쓰도록 추가 (적재 결과는 같은 건수를 쓰도록 캐시 서비스 등록)
builder.Services.AddMemoryCache();
builder.Services.AddSingleton<DirectCsvPreviewCache>();
// The Azure model client is opt-in and never called during application startup.
builder.Services.AddHttpClient("maps-openai", client => client.Timeout = TimeSpan.FromSeconds(25));
builder.Services.AddHttpClient("maps-search", client => client.Timeout = TimeSpan.FromSeconds(10))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
builder.Services.AddScoped<BronzeSnapshotService>();
builder.Services.AddScoped<ProfilingResultService>();
// 2026-11-23(Mon) [AI Target design reads Bronze source schema metadata] registered the read-only Schema Registry reader
builder.Services.AddBronzeSourceSchema(builder.Configuration);
var teamsAdminUrl = builder.Configuration["Teams:AdminWebhookUrl"];
var teamsRequesterUrl = builder.Configuration["Teams:RequesterWebhookUrl"];
if (string.IsNullOrWhiteSpace(teamsAdminUrl) && string.IsNullOrWhiteSpace(teamsRequesterUrl))
    builder.Services.AddSingleton<ITeamsNotifier, NotConfiguredTeamsNotifier>();
else
{
    // 2026-11-16(월) [Teams 메시지에서 바로 사이트로 들어가도록] Teams:SiteUrl이 https 주소일 때만 열기 버튼에 쓰도록 추가
    var teamsSiteUrl = builder.Configuration["Teams:SiteUrl"];
    if (!Uri.TryCreate(teamsSiteUrl, UriKind.Absolute, out var siteUri) || siteUri.Scheme != Uri.UriSchemeHttps) teamsSiteUrl = null;
    builder.Services.AddSingleton<ITeamsNotifier>(_ => new TeamsWebhookNotifier(new HttpClient { Timeout = TimeSpan.FromSeconds(15) }, teamsAdminUrl, teamsRequesterUrl, teamsSiteUrl));
}
// 2026-11-09(월) [stmapspoc01 권한이 준비되어] Storage:AccountName 설정이 있으면 Blob 업로드 주소 발급을 쓰도록 수정
var storageAccount = builder.Configuration["Storage:AccountName"];
if (string.IsNullOrWhiteSpace(storageAccount))
    builder.Services.AddSingleton<IUploadUrlIssuer, NotConfiguredUploadUrlIssuer>();
else
    // 2026-11-18(수) [반려할 때 배치 폴더를 한 번에 지우려고] 폴더 삭제용 Data Lake 클라이언트를 함께 넘기도록 수정
    builder.Services.AddSingleton<IUploadUrlIssuer>(_ => new BlobUploadUrlIssuer(
        new Azure.Storage.Blobs.BlobServiceClient(new Uri($"https://{storageAccount}.blob.core.windows.net"), new Azure.Identity.DefaultAzureCredential()),
        new Azure.Storage.Files.DataLake.DataLakeServiceClient(new Uri($"https://{storageAccount}.dfs.core.windows.net"), new Azure.Identity.DefaultAzureCredential()),
        builder.Configuration["Storage:Container"] ?? "data"));
// 2026-11-18(수) [회원사 등록 때 Entra 계정을 확인하려고] Entra 설정이 있으면 Graph 사용자 조회를 쓰도록 추가 (서버 관리 ID에 Graph User.Read.All 권한 필요)
if (!string.IsNullOrWhiteSpace(entraTenant) && !string.IsNullOrWhiteSpace(entraClient))
{
    builder.Services.AddHttpClient("graph", c => c.BaseAddress = new Uri("https://graph.microsoft.com/"));
    builder.Services.AddSingleton<IEntraDirectory>(sp => new GraphEntraDirectory(
        sp.GetRequiredService<IHttpClientFactory>().CreateClient("graph"),
        new Azure.Identity.DefaultAzureCredential(),
        sp.GetRequiredService<ILogger<GraphEntraDirectory>>()));
}
else
    builder.Services.AddSingleton<IEntraDirectory, NotConfiguredEntraDirectory>();
// 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] Fabric:ExportWorkspaceId(없으면 Fabric:WorkspaceId) 설정이 있으면 실제 내보내기 실행기를 쓰도록 추가
builder.Services.AddSingleton<IExportRunner>(sp => FabricExportRunner.Create(sp.GetRequiredService<IHttpClientFactory>(), builder.Configuration));
builder.Services.AddScoped<IAiMappingService, NotConfiguredAiMappingService>();
// 2026-11-22(일) [매핑 승인 장부와 권한 검사를 연결하려고] IMappingAuthority(기본: 항상 막음)와 MappingLedger 등록
builder.Services.AddScoped<MappingReviewEvidenceReader>();
builder.Services.AddScoped<MappingExecutionEvidence>();
builder.Services.AddScoped<ExecutionReleaseStore>();
builder.Services.AddScoped<IMappingAuthority, VerifiedMappingReviewAuthority>();
// 2026-11-26(목) [골드 적재의 mapping_run_id 출처가 미정이라] 확정 전까지 값을 주지 않는 빈 구현 등록
// 2026-11-27(금) [LH_MAPS_META의 mapping.mapping_run 테이블이 생겨서] META 설정이 있으면 그 테이블에서 매핑 실행 ID를 읽도록 수정
if (string.IsNullOrWhiteSpace(fabricMetaEndpoint) || string.IsNullOrWhiteSpace(fabricMetaDb))
    builder.Services.AddSingleton<IGoldMappingRunResolver, NotConfirmedGoldMappingRunResolver>();
else
    builder.Services.AddSingleton<IGoldMappingRunResolver>(sp => new FabricGoldMappingRunResolver(
        FabricMetaReader.BuildConnectionString(fabricMetaEndpoint, fabricMetaDb), sp.GetRequiredService<ILogger<FabricGoldMappingRunResolver>>()));
// 2026-11-29(일) [Gold 적재 결과 화면이 안 뜬다는 제보] 위와 같은 META 설정(Fabric:MetaSqlEndpoint · MetaDatabase)이 있으면 mapping.gold_load_run · target_export에서 결과를 읽도록 추가
if (string.IsNullOrWhiteSpace(fabricMetaEndpoint) || string.IsNullOrWhiteSpace(fabricMetaDb))
    builder.Services.AddSingleton<IGoldResultReader, NotConfiguredGoldResultReader>();
else
    builder.Services.AddSingleton<IGoldResultReader>(sp => new FabricGoldResultReader(
        FabricMetaReader.BuildConnectionString(fabricMetaEndpoint, fabricMetaDb), sp.GetRequiredService<ILogger<FabricGoldResultReader>>()));
builder.Services.AddSingleton<IMappingCandidateSource, NotConfiguredMappingCandidateSource>();
builder.Services.AddScoped<MappingLedger>();
// 2026-11-23(월) [타겟 확정 판본을 저장할 자리가 필요해서] ITargetStore 등록 (기본: 미연결)
// 2026-11-23(월) [확정한 타겟을 ADLS에 저장하려고] Storage:AccountName, TargetStore:Container, TargetStore:Prefix가 모두 있으면 ADLS 저장소를 쓰도록 수정 (TargetStore:AllowWrites가 true일 때만 실제로 쓴다)
var targetContainer = builder.Configuration["TargetStore:Container"];
var targetPrefix = builder.Configuration["TargetStore:Prefix"];
if (string.IsNullOrWhiteSpace(storageAccount) || string.IsNullOrWhiteSpace(targetContainer) || string.IsNullOrWhiteSpace(targetPrefix))
    builder.Services.AddSingleton<ITargetStore, NotConfiguredTargetStore>();
else
    builder.Services.AddSingleton<ITargetStore>(_ => new AdlsTargetStore(
        new BlobJsonObjectStore(
            new Azure.Storage.Blobs.BlobServiceClient(new Uri($"https://{storageAccount}.blob.core.windows.net"), new Azure.Identity.DefaultAzureCredential())
                .GetBlobContainerClient(targetContainer),
            targetPrefix),
        builder.Configuration.GetValue<bool>("TargetStore:AllowWrites")));
// 2026-11-24(Tue) [the AI result API reads pipeline results and confirmed targets] registered read-only readers: MappingResultStore:Container/Prefix and the existing TargetStore settings (default: not configured, reads fail closed)
// 2026-11-24(Tue) [the Python StoredResultStore writes to OneLake META Files] added MappingResultStore:Backend (adls default | onelake); settings are resolved in MappingResultLocations (Storage and TargetStore settings are unchanged)
builder.Services.AddSingleton<IMappingResultReader>(_ => MappingResultLocations.CreateReader(builder.Configuration));
// 2026-11-24(Tue) [the web's recommendation API registers its own final results] registered the result writer at the same location as the reader; writes stay off unless MappingResultStore:AllowWrites is true (OneLake conditional create is not verified)
builder.Services.AddSingleton<IMappingResultWriter>(_ => MappingResultLocations.CreateWriter(builder.Configuration));
if (string.IsNullOrWhiteSpace(storageAccount) || string.IsNullOrWhiteSpace(targetContainer) || string.IsNullOrWhiteSpace(targetPrefix))
    builder.Services.AddSingleton<ITargetDocumentReader, NotConfiguredJsonObjectReader>();
else
    builder.Services.AddSingleton<ITargetDocumentReader>(_ => new BlobTargetDocumentReader(
        new Azure.Storage.Blobs.BlobServiceClient(new Uri($"https://{storageAccount}.blob.core.windows.net"), new Azure.Identity.DefaultAzureCredential())
            .GetBlobContainerClient(targetContainer), targetPrefix));
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins(builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [])
    // 2026-11-30(월) [CSV 내려받기 파일 이름을 브라우저가 읽도록] Content-Disposition 노출 추가
    .AllowAnyHeader().AllowAnyMethod().WithExposedHeaders("Content-Disposition")));
// 2026-11-24(화) [로그인 없이 받는 서비스 문의가 스팸에 쓰이지 않게] 접속 주소별 요청 횟수 제한 추가 (Inquiry:RateLimit:Permit, WindowMinutes 설정, 기본 10분에 5번)
// App Service 앞단을 거치면 접속 주소가 전달 주소로 보이는지 확인 안 됨 (모두 같은 주소로 보이면 전체가 한 묶음으로 제한된다)
builder.Services.AddRateLimiter(o => o.RejectionStatusCode = StatusCodes.Status429TooManyRequests);
builder.Services.AddOptions<RateLimiterOptions>().Configure<IConfiguration>((o, cfg) =>
{
    var permit = cfg.GetValue("Inquiry:RateLimit:Permit", InquiryEndpoints.DefaultPermit);
    var minutes = cfg.GetValue("Inquiry:RateLimit:WindowMinutes", InquiryEndpoints.DefaultWindowMinutes);
    o.AddPolicy(InquiryEndpoints.RateLimitPolicy, ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = permit, Window = TimeSpan.FromMinutes(minutes), QueueLimit = 0 }));
});
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

var app = builder.Build();

if (app.Environment.IsDevelopment()) { app.UseSwagger(); app.UseSwaggerUI(); }
app.UseCors();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/api/health", () => Results.Ok(new { status = "ok" }));
app.MapCompanies();
app.MapMembers();
app.MapBatches();
app.MapDecisions();
app.MapDirectSourceCsv();
// 2026-11-23(Mon) [AI Target design accepts Fabric Bronze sources next to direct CSV] mapped Bronze source routes
app.MapBronzeSource();
app.MapPublicTermSnapshot();
app.MapMapsDictionary();
// 2026-11-19(목) [프로파일링 · DQ 결과 조회]를 위해 결과 엔드포인트 등록 추가
app.MapResults();
app.MapMappingReadiness();
// 2026-11-23(월) [관리자가 타겟 설계를 확정하려고] 타겟 확정 API 연결
app.MapTarget();
app.MapMappingWebPreview();
// 2026-11-24(Tue) [the AI mapping screen needs stored recommendation results] connected the result API
app.MapMappingResults();
app.MapMappingExecution();
// 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] 내보내기 엔드포인트 연결
app.MapExports();
// 2026-11-29(일) [Gold 적재 결과 화면이 안 뜬다는 제보] Gold 적재 결과 엔드포인트 연결
app.MapGoldResult();
app.MapStage12PhysicalPreparation();
app.MapRagWebReview();
// 2026-11-16(월) [제출 완료 화면의 Teams 알림(SCR-012)]을 보내려고 알림 엔드포인트 연결
app.MapNotifications();
// 2026-11-24(화) [랜딩의 서비스 문의 · 회원사 가입 신청 접수]를 위해 로그인 없는 접수 엔드포인트 연결
app.MapInquiries();
// 2026-11-30(월) [보안 상태 팝업이 목업 값이 아니라 서버가 읽은 값을 보이게] 보안 상태 엔드포인트 연결
app.MapSecurityStatus();
// 2026-11-04(수) [화면이 로그인 역할을 확인할 필요]로 현재 사용자 조회 추가
// 2026-11-11(수) [Entra ID 토큰은 roles 클레임으로 역할이 오므로] 두 형식 모두 읽도록 수정
app.MapGet("/api/me", (System.Security.Claims.ClaimsPrincipal u) =>
    Results.Ok(new
    {
        name = u.Identity?.Name,
        role = u.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value ?? u.FindFirst("roles")?.Value,
        roles = u.FindAll(System.Security.Claims.ClaimTypes.Role).Concat(u.FindAll("roles")).Select(c => c.Value).Distinct(),
    }))
    .RequireAuthorization();

app.Run();

public partial class Program;
