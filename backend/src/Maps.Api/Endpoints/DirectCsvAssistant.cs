using System.Security.Claims;
using Maps.Api.Integrations;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Endpoints;

// One bounded cache per application host, disposed with that host.
internal sealed class DirectCsvPreviewCache : IDisposable
{
    const int Capacity = 64;
    static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(30);
    readonly MemoryCache entries = new(new MemoryCacheOptions { SizeLimit = Capacity });
    readonly object sync = new();
    internal sealed record Preview(string Owner, JsonElement Result)
    {
        readonly Dictionary<(string?, string), PublicSearchCandidate> candidates = new();

        internal bool Register(PublicSearchCandidate candidate)
        {
            lock (candidates)
            {
                var key = (candidate.SourceId, candidate.CandidateId);
                if (candidates.Count >= 256 && !candidates.ContainsKey(key)) return false;
                candidates[key] = candidate;
                return true;
            }
        }

        internal PublicSearchCandidate? Candidate(string? sourceId, string candidateId)
        {
            lock (candidates) return candidates.GetValueOrDefault((sourceId, candidateId));
        }
    }

    internal bool Put(string id, Preview preview)
    {
        lock (sync)
        {
            // Reserve a slot before insertion: MemoryCache can reject a new entry
            // at its size limit and only compact asynchronously afterwards.
            if (entries.Count >= Capacity) entries.Compact(1d / Capacity);
            entries.Set(id, preview, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = Lifetime });
            return entries.TryGetValue<Preview>(id, out _);
        }
    }

    internal bool TryGet(string id, out Preview? preview)
    {
        lock (sync) return entries.TryGetValue(id, out preview);
    }

    public void Dispose() => entries.Dispose();
}

internal static class DirectCsvAssistant
{
    sealed record Question(string? PreviewId, string? SourceId, string? CandidateId, string? Text,
        string? CustomerMetadata = null, string? BusinessDefinition = null,
        ColumnContext[]? ColumnContexts = null,
        string? PreferredSourceId = null, string[]? ExcludedSourceIds = null,
        SingleQueryTurn[]? RecentTurns = null, bool SearchPublic = false, bool MappingChat = false);
    sealed record ColumnContext(string? SourceId, string? CustomerMetadata, string? BusinessDefinition);
    // 2026-11-24(Tue) [a retried suggestion request must not create a second result version] added optional RequestId
    sealed record MappingSuggestionQuestion(string? PreviewId, string? RequestId = null);
    sealed record Evidence(string Detail, string? Version = null);

    // 2026-11-24(Tue) [result registration reports its version fields in the same response] added optional extra fields to Publish (default none, response unchanged)
    internal static IResult Publish(HttpContext context, JsonElement result, IReadOnlyDictionary<string, object?>? extra = null)
    {
        var previewId = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
        var ownedResult = result.Clone();
        var entry = new DirectCsvPreviewCache.Preview(Owner(context.User), ownedResult);
        if (ownedResult.TryGetProperty("targetDraft", out var draft) && draft.ValueKind == JsonValueKind.Object)
        {
            foreach (var column in draft.GetProperty("columns").EnumerateArray())
            {
                if (column.TryGetProperty("searchCandidate", out var search))
                {
                    var candidate = search.Deserialize<PublicSearchCandidate>(new JsonSerializerOptions(JsonSerializerDefaults.Web));
                    if (candidate is not null) entry.Register(candidate);
                }
            }
        }
        if (!context.RequestServices.GetRequiredService<DirectCsvPreviewCache>().Put(previewId, entry))
            return Error(503, "PREVIEW_UNAVAILABLE");
        var payload = ownedResult.EnumerateObject().ToDictionary(field => field.Name, field => (object)field.Value);
        payload.Add("previewId", previewId);
        foreach (var (name, value) in extra ?? new Dictionary<string, object?>()) payload[name] = value!;
        return Results.Json(payload);
    }

    internal static async Task<IResult> AskAsync(HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!context.Request.HasJsonContentType()) return Error(415, "INVALID_QUESTION");
        const int limit = 49152;
        if (context.Request.ContentLength > limit) return Error(413, "INVALID_QUESTION");
        if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size)
            size.MaxRequestBodySize = limit;
        Question? request;
        try { request = await context.Request.ReadFromJsonAsync<Question>(context.RequestAborted); }
        catch (JsonException) { return Error(400, "INVALID_QUESTION"); }
        if (request?.Text?.Trim() is not { Length: > 0 and <= 240 } question || question.Any(char.IsControl) ||
            request.PreviewId is not { Length: 64 } id || request.SourceId is not { Length: > 0 and <= 64 } ||
            request.CandidateId is { Length: > 256 } || InvalidCustomerContext(request.CustomerMetadata) ||
            InvalidCustomerContext(request.BusinessDefinition) || request.ColumnContexts is { Length: > 64 } ||
            (request.ColumnContexts?.Any(item => item is null ||
                item.SourceId is not { Length: > 0 and <= 64 } ||
                InvalidCustomerContext(item.CustomerMetadata) ||
                InvalidCustomerContext(item.BusinessDefinition)) ?? false) ||
            request.PreferredSourceId is { Length: > 64 } ||
            request.ExcludedSourceIds is { Length: > 64 } ||
            (request.ExcludedSourceIds?.Any(item => item is not { Length: > 0 and <= 64 }) ?? false) ||
            request.RecentTurns is { Length: > 6 } ||
            (request.RecentTurns?.Any(item => item is null || item.Role is not ("user" or "assistant") ||
                item.Text is not { Length: > 0 and <= 240 } || item.Text.Any(char.IsControl)) ?? false))
            return Error(400, "INVALID_QUESTION");
        if (AgentQuestionPrivacy.ContainsIdentifier(question) ||
            (request.RecentTurns?.Any(turn => AgentQuestionPrivacy.ContainsIdentifier(turn.Text)) ?? false))
            return Error(400, "PERSONAL_IDENTIFIER_NOT_ALLOWED");
        if (!context.RequestServices.GetRequiredService<DirectCsvPreviewCache>().TryGet(id, out var preview) || preview is null || preview.Owner != Owner(context.User))
            return Error(404, "PREVIEW_UNAVAILABLE");

        var result = preview.Result;
        if (request.SearchPublic)
            return await RecommendPublicAsync(context, id, preview, request, question);
        if (request.SourceId == "__all__")
        {
            if (request.CandidateId is not null || Classify(question) != "candidate" ||
                request.PreferredSourceId is not null || request.ExcludedSourceIds is { Length: > 0 } ||
                request.RecentTurns is { Length: > 0 })
                return Error(400, "INVALID_QUESTION");
            return await RecommendAllAsync(context, id, result, request.ColumnContexts);
        }
        if (request.SourceId == "__target__")
        {
            if (request.CandidateId is not null || request.ColumnContexts is { Length: > 0 } ||
                request.PreferredSourceId is not null || request.ExcludedSourceIds is { Length: > 0 } ||
                request.RecentTurns is { Length: > 0 })
                return Error(400, "INVALID_QUESTION");
            return await RecommendUnboundTargetAsync(context, id, result, question);
        }
        if (request.SourceId == "__single__")
        {
            if (request.CandidateId is not null ||
                request.CustomerMetadata is not null || request.BusinessDefinition is not null)
                return Error(400, "INVALID_QUESTION");
            return await RecommendSingleAsync(context, id, result, question, request.PreferredSourceId,
                request.ExcludedSourceIds ?? [], request.RecentTurns ?? [], request.ColumnContexts ?? []);
        }
        if (request.ColumnContexts is { Length: > 0 } || request.PreferredSourceId is not null ||
            request.ExcludedSourceIds is { Length: > 0 } || request.RecentTurns is { Length: > 0 })
            return Error(400, "INVALID_QUESTION");
        var column = Find(result.GetProperty("standardization"), request.SourceId);
        if (column.ValueKind == JsonValueKind.Undefined) return Error(404, "EVIDENCE_UNAVAILABLE");
        var candidates = column.GetProperty("candidates");
        var candidate = request.CandidateId is null ? default : Find(candidates, request.CandidateId);
        if (request.CandidateId is not null && candidate.ValueKind == JsonValueKind.Undefined)
            return Error(404, "EVIDENCE_UNAVAILABLE");

        var kind = request.MappingChat ? (result.TryGetProperty("mapping", out var mappingResult) && mappingResult.ValueKind == JsonValueKind.Object ? "mapping" : "general") : Classify(question);
        var evidence = new List<Evidence>();
        var name = Read(column, "sourceName");
        var inferred = Find(result.GetProperty("inferredColumns"), request.SourceId);
        var type = Read(inferred, "type");
        var references = result.GetProperty("references");
        var version = Read(references, "public");
        var modelUsed = false;
        var recommendationSource = "not_applicable";
        string? suggestedTerm = null;
        string answer;
        if (kind == "candidate")
        {
            var found = candidates.GetArrayLength();
            recommendationSource = found > 0 ? "existing_standard" : "held";
            if (found > 0)
            {
                var chosen = candidate.ValueKind == JsonValueKind.Object ? candidate : candidates[0];
                var options = candidates.EnumerateArray().Take(3)
                    .Select(item => $"{Read(item, "logicalName")} ({(Read(item, "basis") == "project" ? "프로젝트표준" : "공공표준")})")
                    .ToArray();
                suggestedTerm = found == 1 ? Read(chosen, "logicalName") : null;
                answer = $"{name}\n[MAPS 표준 추천 · 로컬 사전]\n" +
                    $"로컬 사전의 이름·별칭 정확 일치 후보 {found}개: {string.Join(", ", options)}. " +
                    "업무 의미의 적합성과 최종 승인은 별도 검토가 필요합니다.";
                foreach (var match in chosen.GetProperty("matchEvidence").EnumerateArray())
                    evidence.Add(new Evidence(MatchLabel(match.GetString()), Read(chosen, "version")));
                foreach (var reason in chosen.GetProperty("evidence").EnumerateArray())
                    evidence.Add(new Evidence(ReviewLabel(reason.GetString()), Read(chosen, "version")));
            }
            else
            {
                answer = $"{name}\n[MAPS 표준 추천 · 로컬 사전]\n" +
                    "로컬 사전의 이름·별칭 정확 일치 후보가 없습니다. " +
                    "Azure AI Search 의미 검색은 수행하지 않았으므로 표준사전에 없다고 확정할 수 없습니다.";
            }

            // Run the model independently even when the local dictionary has a candidate.
            if (AzureOpenAiEvidenceAssistant.IsEnabled(context.RequestServices.GetRequiredService<IConfiguration>()))
            {
                try
                {
                    var draft = await AzureOpenAiCandidateAssistant.GenerateAsync(context, name, type,
                        request.CustomerMetadata, request.BusinessDefinition);
                    modelUsed = true;
                    if (draft.Term is not null)
                    {
                        if (found == 0)
                        {
                            recommendationSource = "ai_new";
                            suggestedTerm = draft.Term;
                        }
                        answer += $"\n\n[Azure OpenAI(GPT) 독립 추천]\n" +
                            $"{(found == 0 ? "AI 신규생성 후보" : "AI 별도 추천 후보")}: {draft.Term}. " +
                            $"생성 이유(미검증): {draft.Reason} " +
                            "기존 표준 등록 여부는 검증하지 않았으며 자동 적용·승인하지 않습니다.";
                    }
                    else
                    {
                        answer += "\n\n[Azure OpenAI(GPT) 독립 추천]\n" +
                            $"추천 보류: {draft.Reason} " +
                            "업무 정의를 보강한 뒤 다시 검토해 주세요.";
                    }
                }
                catch (AzureEvidenceUnavailableException)
                {
                    // Keep the verified local results visible when the independent model fails.
                    if (found == 0) return Error(503, "AZURE_OPENAI_UNAVAILABLE");
                    answer += "\n\n[Azure OpenAI(GPT) 독립 추천]\n" +
                        "모델 호출 실패. 기존 MAPS 표준 후보만 제공하며 AI 결과를 생성했다고 주장하지 않습니다.";
                }
            }
            else
            {
                answer += "\n\n[Azure OpenAI(GPT) 독립 추천]\n" +
                    "현재 모델 기능이 비활성 상태입니다. MAPS 표준 후보만 확인할 수 있습니다.";
            }
            answer += "\n\n두 추천 모두 승인 전 검토 대상이며 실제 마이그레이션·표준 등록에는 반영되지 않았습니다.";
        }
        else
        {
            switch (kind)
            {
                case "mapping":
                    answer = DescribeMapping(result.GetProperty("mapping"), request.SourceId, name, type, evidence);
                    break;
                case "type":
                    answer = $"{name}의 추정 자료형은 {type}입니다.";
                    // 2026-11-23(Mon) [Fabric Bronze previews carry Fabric Type Inference results, not values observed by MAPS] added Bronze-specific type evidence
                    evidence.Add(new Evidence(Read(inferred, "status") switch
                    {
                        "mixed" => "혼합 자료형이 관찰되어 문자열로 처리합니다.",
                        "empty" => "값이 비어 있어 자료형 근거가 부족합니다.",
                        "type_pending" => "Fabric Schema Registry에는 등록됐지만 자료형 추론(Type Inference) 결과가 아직 없어 자료형을 확정하지 않았습니다.",
                        "unresolved" => "Fabric 자료형 추론이 확정되지 않아 자료형을 확정하지 않았습니다.",
                        _ when Read(result, "mode") == "fabric_bronze" => "Fabric Type Inference 결과를 기준으로 했습니다.",
                        _ => "Source CSV에서 관찰한 값의 형태를 기준으로 추정했습니다."
                    }));
                    break;
                case "version":
                    answer = $"공공표준 판본은 {version}입니다. 프로젝트표준 판본은 {Read(references, "project") ?? "미연결"}입니다.";
                    evidence.Add(new Evidence(Read(result, "referenceProvider") == "local" ? "로컬 공공표준 스냅샷" : "Azure 검색 설정으로 생성한 검증 결과", version));
                    break;
                default:
                    answer = "지원 범위는 특정 컬럼의 표준 추천·AI 신규생성 후보, 매핑, 자료형 및 판본입니다.";
                    break;
            }
            if (AzureOpenAiEvidenceAssistant.IsEnabled(context.RequestServices.GetRequiredService<IConfiguration>()))
            {
                try
                {
                    answer = await AzureOpenAiEvidenceAssistant.GenerateAsync(context, question, name, type,
                        Read(candidate, "logicalName"), version, evidence.Select(item => item.Detail).ToArray(),
                        request.CustomerMetadata, request.BusinessDefinition,
                        kind == "mapping" ? MappingCandidates(result.GetProperty("mapping"), request.SourceId) : null);
                    modelUsed = true;
                }
                catch (AzureEvidenceUnavailableException) { return Error(503, "AZURE_OPENAI_UNAVAILABLE"); }
            }
        }
        return Results.Ok(new { mode = "evidence_assistant", modelUsed, azureSearchUsed = false,
            previewId = id, revision = Read(result, "revision"), kind, answer, evidence,
            recommendationSource, suggestedTerm,
            referenceVersion = version, referenceProvider = Read(result, "referenceProvider") });
    }

    private static async Task<IResult> RecommendPublicAsync(HttpContext context, string previewId,
        DirectCsvPreviewCache.Preview preview, Question request, string question)
    {
        if (request.CandidateId is not null || request.RecentTurns is { Length: > 0 })
            return Error(400, "INVALID_QUESTION");
        var result = preview.Result;
        var review = result.GetProperty("standardization").EnumerateArray().ToArray();
        var inferred = result.GetProperty("inferredColumns");
        var eligible = review.Where(row => Read(Find(inferred, Read(row, "id")!), "status") == "inferred").ToArray();
        var provided = request.ColumnContexts ?? [];
        if (provided.DistinctBy(item => item.SourceId).Count() != provided.Length ||
            provided.Any(item => !review.Any(row => Read(row, "id") == item.SourceId)))
            return Error(400, "INVALID_QUESTION");
        async Task<PublicSearchResult> Recommend(string concept, JsonElement source)
        {
            var id = Read(source, "id");
            var name = Read(source, "sourceName");
            var supplied = provided.FirstOrDefault(item => item.SourceId == id);
            var outcome = await TargetPublicSearch.RecommendAsync(context, concept, id, name,
                supplied?.CustomerMetadata, supplied?.BusinessDefinition, !StringComparer.OrdinalIgnoreCase.Equals(concept, name));
            return outcome.Candidates.All(preview.Register) ? outcome : outcome with { Status = "unavailable", Candidates = [], SelectedCandidateId = null };
        }

        PublicSearchResult[] outcomes;
        if (request.SourceId == "__all__")
        {
            if (request.PreferredSourceId is not null || request.ExcludedSourceIds is { Length: > 0 })
                return Error(400, "INVALID_QUESTION");
            using var concurrency = new SemaphoreSlim(4);
            outcomes = await Task.WhenAll(eligible.Select(async source =>
            {
                await concurrency.WaitAsync(context.RequestAborted);
                try { return await Recommend(Read(source, "sourceName")!, source); }
                finally { concurrency.Release(); }
            }));
        }
        else if (request.SourceId is "__single__" or "__target__")
        {
            var bound = request.PreferredSourceId is { } preferred
                ? eligible.FirstOrDefault(row => Read(row, "id") == preferred) : default;
            if (request.PreferredSourceId is not null && !review.Any(row => Read(row, "id") == request.PreferredSourceId) ||
                request.ExcludedSourceIds?.Any(id => !review.Any(row => Read(row, "id") == id)) == true)
                return Error(400, "INVALID_QUESTION");
            if (request.SourceId == "__target__" ||
                request.ExcludedSourceIds?.Contains(request.PreferredSourceId ?? "", StringComparer.Ordinal) == true)
                bound = default;
            var concept = TargetPublicSearch.RequestedConcept(question) ?? Read(bound, "sourceName");
            outcomes = concept is null ? [] : [await Recommend(concept, bound)];
        }
        else return Error(400, "INVALID_QUESTION");

        return Results.Ok(new
        {
            mode = "public_target_search", previewId, revision = Read(result, "revision"),
            azureSearchUsed = outcomes.Any(outcome => outcome.Searched), outcomes
        });
    }

    private static async Task<IResult> RecommendUnboundTargetAsync(
        HttpContext context, string previewId, JsonElement result, string question)
    {
        var concept = TargetPublicSearch.RequestedConcept(question);
        if (concept is null) return Error(400, "INVALID_QUESTION");
        if (!AzureOpenAiEvidenceAssistant.IsEnabled(
            context.RequestServices.GetRequiredService<IConfiguration>()))
            return Error(503, "AZURE_OPENAI_UNAVAILABLE");

        AiDraftCandidate draft;
        try
        {
            draft = await AzureOpenAiCandidateAssistant.GenerateRequiredAsync(
                context, concept, null, null, null, concept, targetOnly: true);
        }
        catch (AzureEvidenceUnavailableException) { return Error(503, "AZURE_OPENAI_UNAVAILABLE"); }
        var suggested = draft.Term is not null;
        var evidence = new[] { new Evidence("Source 스키마에 연결되지 않은 신규 Target 설계 후보입니다.") };
        var answer = suggested
            ? $"[MAPSgent 신규 Target 후보 · 미검증]\n요청: {concept}\n추천 논리명: {draft.Term}\n추천 이유: {draft.Reason}\n" +
              "원본 Source ID를 생성하거나 자동 매핑하지 않습니다. 물리명·자료형을 확인하고 사람이 확정하세요."
            : $"[MAPSgent 신규 Target 제안 보류]\n{draft.Reason}\n업무 정의를 보완하거나 직접 추가해 주세요.";
        return Results.Ok(new
        {
            mode = "evidence_assistant", modelUsed = true, azureSearchUsed = false,
            previewId, revision = Read(result, "revision"), kind = "candidate", answer,
            evidence, recommendationSource = suggested ? "ai_new" : "held",
            suggestedTerm = suggested ? draft.Term : null, independentTarget = draft.Target, independentReason = draft.Reason,
            referenceVersion = Read(result.GetProperty("references"), "public"),
            referenceProvider = Read(result, "referenceProvider")
        });
    }

    private static async Task<IResult> RecommendSingleAsync(
        HttpContext context, string previewId, JsonElement result, string question,
        string? preferredSourceId, string[] excludedSourceIds, SingleQueryTurn[] recentTurns, ColumnContext[] suppliedContexts)
    {
        if (!AzureOpenAiEvidenceAssistant.IsEnabled(
            context.RequestServices.GetRequiredService<IConfiguration>()))
            return Error(503, "AZURE_OPENAI_UNAVAILABLE");
        var inferred = result.GetProperty("inferredColumns");
        var sourceColumns = result.GetProperty("standardization").EnumerateArray().Select(row =>
        {
            var sourceId = Read(row, "id")!;
            var col = Find(inferred, sourceId);
            var supplied = suppliedContexts.FirstOrDefault(item => item.SourceId == sourceId);
            return new SingleQuerySource(sourceId, Read(row, "sourceName")!, Read(col, "type") ?? "unknown",
                supplied?.CustomerMetadata, supplied?.BusinessDefinition, col.GetProperty("nullable").GetBoolean(), Read(col, "status"));
        }).ToArray();
        if (sourceColumns.Length is < 1 or > 64) return Error(400, "INVALID_QUESTION");
        var identifiers = sourceColumns.Select(row => row.Id).ToHashSet(StringComparer.Ordinal);
        if (preferredSourceId is not null && !identifiers.Contains(preferredSourceId) ||
            excludedSourceIds.Any(value => !identifiers.Contains(value)) ||
            excludedSourceIds.Distinct(StringComparer.Ordinal).Count() != excludedSourceIds.Length ||
            suppliedContexts.Any(item => !identifiers.Contains(item.SourceId!)) ||
            suppliedContexts.DistinctBy(item => item.SourceId).Count() != suppliedContexts.Length)
            return Error(400, "INVALID_QUESTION");
        // Assistant turns can contain public recommendations; only prior user questions reach the independent model.
        var dialog = new SingleQueryContext(preferredSourceId, excludedSourceIds,
            recentTurns.Where(turn => turn.Role == "user").ToArray());
        SingleQueryResult suggestion;
        try
        {
            var explicitConcept = TargetPublicSearch.RequestedConcept(question);
            var preferred = explicitConcept is null || preferredSourceId is null ||
                excludedSourceIds.Contains(preferredSourceId, StringComparer.Ordinal) ? null :
                sourceColumns.FirstOrDefault(row => row.Id == preferredSourceId);
            if (preferred is not null)
            {
                // The Source ID is already validated. Generate a review-only design
                // instead of asking the conversational model whether to abstain.
                var draft = await AzureOpenAiCandidateAssistant.GenerateRequiredAsync(context,
                    preferred.Name, preferred.Type, preferred.Metadata, preferred.Definition, question);
                suggestion = new("suggested", preferred.Id, draft.Term, draft.Reason, null, draft.Target);
            }
            else
            {
                suggestion = await AzureOpenAiSingleQueryAssistant.GenerateAsync(context, question, sourceColumns, dialog);
            }
        }
        catch (AzureEvidenceUnavailableException) { return Error(503, "AZURE_OPENAI_UNAVAILABLE"); }
        var source = suggestion.SourceId is null ? null :
            sourceColumns.FirstOrDefault(row => row.Id == suggestion.SourceId);
        var found = suggestion.Status == "suggested" && source is not null && suggestion.Term is not null;
        var answer = suggestion.Status == "answered" ? suggestion.Answer! : found
            ? $"[Azure OpenAI 단일 컬럼 독립 추천]\n요청: {question}\n" +
              $"Source: {source!.Name} ({source.Type})\n추천 Target 명칭: {suggestion.Term}\n" +
              $"생성 이유(미검증): {suggestion.Reason}\n" +
              "표준사전 등록, 업무 의미 적합성 및 매핑 승인은 확인되지 않았습니다. " +
              "자동 등록·저장·승인하지 않습니다."
            : $"[Azure OpenAI 단일 컬럼 추천 보류]\n{suggestion.Reason}\n" +
              "원본 컬럼명을 명시하거나 업무 정의를 보완해 주세요. " +
              "다른 컬럼을 임의로 선택하지 않았습니다.";
        return Results.Ok(new
        {
            mode = "evidence_assistant", modelUsed = true, azureSearchUsed = false,
            previewId, revision = Read(result, "revision"), kind = suggestion.Status == "answered" ? "answer" : "candidate",
            answer, evidence = Array.Empty<Evidence>(),
            recommendationSource = found ? "ai_new" : suggestion.Status == "answered" ? "not_applicable" : "held",
            suggestedTerm = found ? suggestion.Term : null, independentTarget = suggestion.Target, independentReason = suggestion.Reason,
            singleSourceId = found ? source!.Id : null,
            singleSourceName = found ? source!.Name : null,
            referenceVersion = Read(result.GetProperty("references"), "public"),
            referenceProvider = Read(result, "referenceProvider")
        });
    }

    internal static async Task<IResult> SuggestMappingsAsync(HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!context.Request.HasJsonContentType()) return Error(415, "INVALID_MAPPING_REQUEST");
        if (context.Request.ContentLength > 1024) return Error(413, "INVALID_MAPPING_REQUEST");
        MappingSuggestionQuestion? request;
        try { request = await context.Request.ReadFromJsonAsync<MappingSuggestionQuestion>(context.RequestAborted); }
        catch (JsonException) { return Error(400, "INVALID_MAPPING_REQUEST"); }
        if (request?.PreviewId is not { Length: 64 } id || !id.All(Uri.IsHexDigit))
            return Error(400, "INVALID_MAPPING_REQUEST");
        if (!context.RequestServices.GetRequiredService<DirectCsvPreviewCache>().TryGet(id, out var preview) || preview is null ||
            preview.Owner != Owner(context.User))
            return Error(404, "PREVIEW_UNAVAILABLE");
        var result = preview.Result;
        if (!result.TryGetProperty("mapping", out var mapping) || mapping.ValueKind != JsonValueKind.Object)
            return Error(409, "MAPPING_PREVIEW_REQUIRED");

        // 2026-11-24(Tue) [ResultVersion and ResultFingerprint for the real recommendation] only results tied to a batch are registered; direct CSV previews keep the old behaviour
        var bound = BoundSource(result);
        if (bound is not null && request.RequestId is { } retryId)
        {
            if (!TargetEndpoints.Id(retryId)) return Error(400, "INVALID_MAPPING_REQUEST");
            using var replay = await MappingResultRegistrar.ReplayAsync(context.RequestServices, bound.Value.BatchId, retryId, bound.Value.FileId, mapping, context.RequestAborted);
            if (replay.State == MappingResultRegistrar.ReplayState.Conflict) return Error(409, "MAPPING_RESULT_REQUEST_CONFLICT");
            if (replay.State == MappingResultRegistrar.ReplayState.Failed) return MappingResultEndpoints.Failure(replay.Failure);
            if (replay.State == MappingResultRegistrar.ReplayState.Replay)
            {
                var replayed = replay.Verified!.Envelope.GetProperty("response").EnumerateObject()
                    .ToDictionary(field => field.Name, field => (object?)field.Value.Clone());
                replayed["previewId"] = id;
                foreach (var (name, value) in new RegistrationOutcome("registered", "replayed", replay.Record).Fields()) replayed[name] = value;
                return Results.Json(replayed);
            }
        }

        var targets = mapping.GetProperty("targets").EnumerateArray().ToArray();
        var linkedSourceIds = targets.SelectMany(target => target.GetProperty("candidates").EnumerateArray())
            .Select(candidate => Read(candidate, "sourceId"))
            .Where(id => id is not null)
            .ToHashSet(StringComparer.Ordinal);
        var inferred = result.GetProperty("inferredColumns");
        var unusedSources = result.GetProperty("standardization").EnumerateArray()
            .Select(row => new MappingAiSource(Read(row, "id")!, Read(row, "sourceName")!,
                Read(Find(inferred, Read(row, "id")!), "type") ?? "unknown"))
            .Where(row => !linkedSourceIds.Contains(row.Id)).ToArray();
        var unmatchedTargets = targets.Where(row => Read(row, "status") == "unmapped" &&
                row.GetProperty("candidates").GetArrayLength() == 0)
            .Select(row => new MappingAiTarget(Read(row, "id")!, Read(row, "name")!,
                Read(row, "type")!)).ToArray();

        var modelUsed = false;
        IReadOnlyDictionary<string, MappingAiAnswer> answers = new Dictionary<string, MappingAiAnswer>();
        if (unmatchedTargets.Length > 0 && unusedSources.Length > 0)
        {
            if (!AzureOpenAiEvidenceAssistant.IsEnabled(
                context.RequestServices.GetRequiredService<IConfiguration>()))
                return Error(503, "AZURE_OPENAI_UNAVAILABLE");
            try
            {
                answers = await AzureOpenAiMappingSuggestionAssistant.GenerateAsync(context, unusedSources, unmatchedTargets);
                modelUsed = true;
            }
            catch (AzureEvidenceUnavailableException) { return Error(503, "AZURE_OPENAI_UNAVAILABLE"); }
        }

        var suggestions = unmatchedTargets.Select(target =>
        {
            var answer = answers.GetValueOrDefault(target.Id);
            var source = answer?.SourceId is null ? null :
                unusedSources.FirstOrDefault(item => item.Id == answer.SourceId);
            var reviewTypes = source is not null && source.Type != target.Type &&
                !(source.Type == "integer" && target.Type == "decimal");
            return new
            {
                targetId = target.Id, targetColumn = target.Name, targetType = target.Type,
                sourceId = source?.Id, sourceColumn = source?.Name, sourceType = source?.Type,
                status = source is null ? "held" : "suggested",
                typeReviewRequired = reviewTypes,
                reason = answer?.Reason ?? (unusedSources.Length == 0
                    ? "남은 미사용 Source 컬럼이 없어 추천을 보류합니다."
                    : "해당 Target의 AI 응답이 없어 추천을 보류합니다.")
            };
        }).ToArray();

        if (bound is null)
            return Results.Ok(new
            {
                mode = "mapping_ai_suggestions", previewId = id, revision = Read(result, "revision"), modelUsed,
                approvalEligible = false, executionAllowed = false,
                existingRuleTargets = targets.Count(row => Read(row, "status") == "candidate"),
                unmatchedTargetCount = unmatchedTargets.Length,
                suggestedCount = suggestions.Count(row => row.status == "suggested"),
                suggestions
            });

        // The stored result is exactly this response without the transient previewId; the returned body is the same fields plus previewId and the registration outcome.
        var final = JsonSerializer.SerializeToElement(new
        {
            mode = "mapping_ai_suggestions", revision = Read(result, "revision"), modelUsed,
            approvalEligible = false, executionAllowed = false,
            existingRuleTargets = targets.Count(row => Read(row, "status") == "candidate"),
            unmatchedTargetCount = unmatchedTargets.Length,
            suggestedCount = suggestions.Count(row => row.status == "suggested"),
            suggestions
        }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var view = await BronzeSourceEndpoints.CurrentViewAsync(bound.Value.BatchId, bound.Value.FileId,
            context.RequestServices.GetRequiredService<ISourceSchemaReader>(), context.RequestAborted);
        var outcome = view is null ? RegistrationOutcome.Skipped("source_unverified")
            : view.Revision != Read(result, "revision") ? new RegistrationOutcome("rejected", "source_revision_changed", null)
            : await MappingResultRegistrar.RegisterAsync(context.RequestServices, new WebResultInput(MappingResultRegistrar.AiKind, bound.Value.BatchId,
                request.RequestId, bound.Value.FileId, view, result.TryGetProperty("targetDraft", out var draft) ? draft : default,
                BronzeSourceEndpoints.PublicEdition(result), final, mapping, context.User.Identity?.Name ?? ""), context.RequestAborted);
        var body = final.EnumerateObject().ToDictionary(field => field.Name, field => (object?)field.Value);
        body["previewId"] = id;
        foreach (var (name, value) in outcome.Fields()) body[name] = value;
        return Results.Json(body);
    }

    internal static (Guid BatchId, string FileId)? BoundSource(JsonElement result) =>
        result.TryGetProperty("source", out var source) && source.ValueKind == JsonValueKind.Object && Read(source, "kind") == "fabric_bronze" &&
        Guid.TryParse(Read(source, "batchId"), out var batchId) && Read(source, "fileId") is { } fileId ? (batchId, fileId) : null;

    private static async Task<IResult> RecommendAllAsync(
        HttpContext context, string previewId, JsonElement result, ColumnContext[]? suppliedContexts)
    {
        var review = result.GetProperty("standardization").EnumerateArray().ToArray();
        var inferred = result.GetProperty("inferredColumns").EnumerateArray()
            .ToDictionary(item => Read(item, "id")!);
        if (review.Length is < 1 or > 64) return Error(400, "INVALID_QUESTION");
        var validIds = review.Select(item => Read(item, "id")!).ToHashSet(StringComparer.Ordinal);
        var contexts = new Dictionary<string, ColumnContext>(StringComparer.Ordinal);
        foreach (var item in suppliedContexts ?? [])
        {
            if (!validIds.Contains(item.SourceId!) || !contexts.TryAdd(item.SourceId!, item))
                return Error(400, "INVALID_QUESTION");
        }
        if (!AzureOpenAiEvidenceAssistant.IsEnabled(context.RequestServices.GetRequiredService<IConfiguration>()))
            return Error(503, "AZURE_OPENAI_UNAVAILABLE");

        var columns = review.Select(item =>
        {
            var sourceId = Read(item, "id")!;
            contexts.TryGetValue(sourceId, out var supplied);
            return new BulkSourceColumn(sourceId, Read(item, "sourceName")!, Read(inferred[sourceId], "type"),
                supplied?.CustomerMetadata, supplied?.BusinessDefinition,
                inferred[sourceId].GetProperty("nullable").GetBoolean(), Read(inferred[sourceId], "status"));
        }).ToArray();
        IReadOnlyDictionary<string, AiDraftCandidate> aiDrafts;
        try
        {
            aiDrafts = await AzureOpenAiBulkCandidateAssistant.GenerateAsync(context, columns);
        }
        catch (AzureEvidenceUnavailableException) { return Error(503, "AZURE_OPENAI_UNAVAILABLE"); }

        var lines = new List<string>
        {
            $"현재 Source CSV 전체 {columns.Length}개 컬럼의 Target 명칭 후보입니다.",
            "MAPS 표준은 로컬 사전의 이름·별칭 정확 일치 결과입니다. " +
                "Azure OpenAI의 독립 추천에는 MAPS 사전 내용이나 원본 데이터 행을 전달하지 않았습니다.",
            "모든 추천은 검토 전 후보이며 표준 등록·Target 저장·승인·매핑을 자동으로 실행하지 않습니다."
        };
        for (var index = 0; index < review.Length; index++)
        {
            var current = review[index];
            var source = columns[index];
            var options = current.GetProperty("candidates").EnumerateArray()
                .Take(3).Select(item => $"{Read(item, "logicalName")} " +
                    $"({(Read(item, "basis") == "project" ? "프로젝트표준" : "공공표준")})").ToArray();
            var dictionary = options.Length == 0 ? "정확 일치 후보 없음" : string.Join(", ", options);
            var draft = aiDrafts[source.Id];
            var ai = draft.Term is null ? $"추천 보류 · {draft.Reason}" :
                $"{draft.Term} · 근거(미검증): {draft.Reason}";
            lines.Add($"{index + 1}. {source.Name} ({source.Type})\n" +
                $"   MAPS 표준 후보: {dictionary}\n" +
                $"   Azure OpenAI 독립 후보: {ai}");
        }
        return Results.Ok(new
        {
            mode = "evidence_assistant", modelUsed = true, azureSearchUsed = false,
            previewId, revision = Read(result, "revision"), kind = "candidate",
            answer = string.Join("\n\n", lines), evidence = Array.Empty<Evidence>(),
            recommendationSource = "not_applicable", suggestedTerm = (string?)null,
            referenceVersion = Read(result.GetProperty("references"), "public"),
            referenceProvider = Read(result, "referenceProvider"),
            bulkRecommendations = columns.Select(source =>
            {
                var recommendation = aiDrafts[source.Id];
                return new
                {
                    sourceId = source.Id,
                    sourceName = source.Name,
                    status = recommendation.Term is null ? "held" : "suggested",
                    term = recommendation.Term,
                    reason = recommendation.Reason, independentTarget = recommendation.Target
                };
            }).ToArray()
        });
    }

    static TargetMappingEvidence[] MappingCandidates(JsonElement mapping, string sourceId)
    {
        if (mapping.ValueKind != JsonValueKind.Object) return [];
        var candidates = new List<TargetMappingEvidence>();
        foreach (var target in mapping.GetProperty("targets").EnumerateArray())
        foreach (var hit in target.GetProperty("candidates").EnumerateArray())
        {
            if (Read(hit, "sourceId") != sourceId) continue;
            candidates.Add(new TargetMappingEvidence(
                Read(target, "name") ?? "", Read(target, "type") ?? "",
                Read(target, "status") ?? "", Read(hit, "evidence") ?? "",
                Read(hit, "transform")));
        }
        return [.. candidates];
    }

    static string DescribeMapping(JsonElement mapping, string sourceId, string? name, string? type, List<Evidence> evidence)
    {
        if (mapping.ValueKind == JsonValueKind.Null) return $"{name}의 Target 매핑 비교가 아직 생성되지 않았습니다.";
        var matches = 0;
        foreach (var target in mapping.GetProperty("targets").EnumerateArray())
        foreach (var hit in target.GetProperty("candidates").EnumerateArray())
        {
            if (Read(hit, "sourceId") != sourceId) continue;
            matches++;
            var basis = Read(hit, "evidence") == "dictionary_term" ? "같은 표준 용어" : "컬럼 이름 일치";
            var status = Read(target, "status") switch
            {
                "ambiguous" => "복수 연결 · 판단 보류",
                "type_review" => "자료형 검토 · 판단 보류",
                _ => "연결 후보"
            };
            var transform = Read(hit, "transform") switch
            {
                "integer_to_decimal" => "정수 → 소수 변환 후보 · 정밀도 확인 필요",
                "identity" => "동일 자료형 복사 후보",
                _ => "변환 판단 보류"
            };
            evidence.Add(new Evidence($"{Read(target, "name")} ({Read(target, "type")}) · {status} · {basis} · {transform}", Read(hit, "termVersion")));
        }
        return matches > 0 ? $"{name} ({type})의 비교 결과에 연결 근거가 있는 Target이 {matches}개 있습니다."
            : $"{name}에 연결할 Target 후보가 없어 현재 미매핑입니다.";
    }

    static bool InvalidCustomerContext(string? value) =>
        value is { Length: > 240 } || (value is not null && value.Any(char.IsControl));

    static string Classify(string question)
    {
        string[] mapping = ["매핑", "변환", "연결", "target", "mapping", "convert"];
        string[] versions = ["판본", "버전", "출처", "version"];
        string[] types = ["자료형", "타입", "type"];
        string[] candidates = ["후보", "표준", "근거", "이유", "왜", "보류", "candidate", "evidence", "why"];
        bool Contains(string hint) => question.Contains(hint, StringComparison.OrdinalIgnoreCase);
        if (new[] { "추천", "생성", "suggest", "recommend" }.Any(Contains)) return "candidate";
        if (mapping.Any(Contains)) return "mapping";
        if (versions.Any(Contains)) return "version";
        if (types.Any(Contains)) return "type";
        return candidates.Any(Contains) ? "candidate" : "unsupported";
    }

    static string MatchLabel(string? tag) => tag switch
    {
        "source_name_alias_match" => "Source 이름과 사전 별칭 일치",
        "business_concept_label_match" => "업무 개념 명칭 일치",
        "business_description_label_match" => "업무 설명에서 후보 명칭 일치",
        _ => "기타 추천 근거"
    };

    static string ReviewLabel(string? tag) => tag switch
    {
        "business_meaning_not_validated" => "업무 의미 검토 필요",
        "business_context_missing" => "업무 맥락 미제공",
        "current_project_approval_not_verified" => "현재 프로젝트 승인 미확인",
        "ambiguous_public_term" => "복수 공공표준 용어 일치",
        "ambiguous_project_term" => "복수 프로젝트표준 용어 일치",
        "numeric_precision_not_verified" => "숫자 정밀도 미확인",
        "domain_type_unresolved" => "도메인 자료형 미확인",
        "source_domain_compatibility_not_validated" => "Source와 표준도메인 자료형의 호환성 미검증",
        "domain_type_conflict" or "source_domain_type_conflict" => "도메인 자료형 불일치",
        _ => "추가 검토 필요"
    };

    static JsonElement Find(JsonElement rows, string id) =>
        rows.EnumerateArray().FirstOrDefault(row => Read(row, "id") == id);

    static string? Read(JsonElement item, string property) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(property, out var value) &&
        value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    internal static string Owner(ClaimsPrincipal user) => string.Join('|', user.Identity?.AuthenticationType,
        user.FindFirstValue("tid") ?? user.FindFirstValue("http://schemas.microsoft.com/identity/claims/tenantid"),
        user.FindFirstValue("oid") ?? user.FindFirstValue("http://schemas.microsoft.com/identity/claims/objectidentifier") ??
        user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.Identity?.Name);

    static IResult Error(int status, string code) => Results.Json(new { code }, statusCode: status);
}
