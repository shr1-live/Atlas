using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Atlas.Tests;

/// <summary>Helpers shared by the leave request tests. Weeks are Monday to Friday blocks of 2027 starting 1 March.</summary>
public static class L
{
    public static readonly Guid Annual = Seeder.IdFor("leave_type", "leave-annual");
    public static readonly Guid Sick = Seeder.IdFor("leave_type", "leave-sick");

    public static (string Start, string End) Week(int n)
    {
        var s = new DateOnly(2027, 3, 1).AddDays(7 * n);
        return (s.ToString("yyyy-MM-dd"), s.AddDays(4).ToString("yyyy-MM-dd"));
    }

    public static Dictionary<string, object?> Body(string type, string start, string end, string? half = null, string? reason = null, string? source = null) =>
        new() { ["leave_type"] = type, ["start_date"] = start, ["end_date"] = end, ["half_day"] = half, ["reason"] = reason, ["source"] = source };

    public static Dictionary<string, object?> WeekBody(int n, string type = "annual", string? source = null)
    {
        var (s, e) = Week(n);
        return Body(type, s, e, source: source);
    }

    public static Task<HttpResponseMessage> Post(HttpClient c, object body, string? key = null)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/leave/requests") { Content = JsonContent.Create(body) };
        req.Headers.Add("Idempotency-Key", key ?? Guid.NewGuid().ToString("N"));
        return c.SendAsync(req);
    }

    public static async Task<JsonElement> Json(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.Clone();

    public static async Task<Guid> Make(HttpClient c, int week, string type = "annual")
    {
        var r = await Post(c, WeekBody(week, type));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        return (await Json(r)).GetProperty("id").GetGuid();
    }

    public static Task<HttpResponseMessage> Approve(HttpClient c, Guid id) => c.PostAsync($"/api/v1/leave/requests/{id}/approve", null);
    public static Task<HttpResponseMessage> Cancel(HttpClient c, Guid id) => c.PostAsync($"/api/v1/leave/requests/{id}/cancel", null);
    public static Task<HttpResponseMessage> Reject(HttpClient c, Guid id, string? reason) =>
        c.PostAsJsonAsync($"/api/v1/leave/requests/{id}/reject", new { reason });

    public static async Task AssertError(HttpResponseMessage r, HttpStatusCode status, string code)
    {
        var text = await r.Content.ReadAsStringAsync();
        Assert.True(status == r.StatusCode, $"expected {(int)status} {code} but got {(int)r.StatusCode}: {text}");
        Assert.Equal(code, JsonDocument.Parse(text).RootElement.GetProperty("error").GetProperty("code").GetString());
    }
}

public class LeaveRulesTests
{
    [Theory]
    [InlineData("approved")]
    [InlineData("rejected")]
    [InlineData("cancelled")]
    public void Pending_can_move_to_each_final_status(string to) => Assert.True(LeaveRules.CanMove("pending", to));

    [Theory]
    [InlineData("approved", "rejected")]
    [InlineData("approved", "cancelled")]
    [InlineData("rejected", "approved")]
    [InlineData("cancelled", "approved")]
    [InlineData("pending", "pending")]
    [InlineData("pending", "draft")]
    public void Final_statuses_do_not_move(string from, string to) => Assert.False(LeaveRules.CanMove(from, to));

    private static readonly Guid A = Guid.NewGuid(), B = Guid.NewGuid(), C = Guid.NewGuid();

    [Fact] public void Manager_of_the_requester_may_decide() => Assert.Null(LeaveRules.WhyNotApprover(B, Roles.Manager, A, B));
    [Fact] public void Requester_may_not_decide_own_request() => Assert.Equal("self_approval", LeaveRules.WhyNotApprover(B, Roles.Manager, B, null));
    [Fact] public void Admin_may_not_decide_own_request() => Assert.Equal("self_approval", LeaveRules.WhyNotApprover(B, Roles.Admin, B, null));
    [Fact] public void Other_manager_may_not_decide() => Assert.Equal("not_approver", LeaveRules.WhyNotApprover(C, Roles.Manager, A, B));
    [Fact] public void Admin_may_decide_when_requester_has_no_manager() => Assert.Null(LeaveRules.WhyNotApprover(C, Roles.Admin, A, null));
    [Fact] public void Admin_may_not_decide_when_requester_has_a_manager() => Assert.Equal("not_approver", LeaveRules.WhyNotApprover(C, Roles.Admin, A, B));
    [Fact] public void Manager_may_not_decide_for_a_requester_without_manager() => Assert.Equal("not_approver", LeaveRules.WhyNotApprover(C, Roles.Manager, A, null));

    [Fact]
    public void Same_fields_give_the_same_hash_and_one_changed_field_gives_another()
    {
        var s = new DateOnly(2027, 3, 1);
        var e = new DateOnly(2027, 3, 5);
        var h = LeaveRules.HashBody("annual", s, e, null, "trip", "web");
        Assert.Equal(h, LeaveRules.HashBody(" Annual ", s, e, null, " trip ", "web"));
        Assert.NotEqual(h, LeaveRules.HashBody("annual", s, e, null, "trip", "agent"));
        Assert.NotEqual(h, LeaveRules.HashBody("annual", s, e.AddDays(1), null, "trip", "web"));
        Assert.NotEqual(h, LeaveRules.HashBody("sick", s, e, null, "trip", "web"));
    }

    [Fact]
    public void Days_counts_weekdays_minus_holidays_and_half_days()
    {
        var mon = new DateOnly(2027, 3, 1);
        Assert.Equal(5m, LeaveRules.Days(mon, mon.AddDays(4), null, new HashSet<DateOnly>()));
        Assert.Equal(4m, LeaveRules.Days(mon, mon.AddDays(4), null, new HashSet<DateOnly> { mon.AddDays(2) }));
        Assert.Equal(0.5m, LeaveRules.Days(mon, mon, "am", new HashSet<DateOnly>()));
        Assert.Equal(0m, LeaveRules.Days(mon, mon, "am", new HashSet<DateOnly> { mon }));
        Assert.Equal(0m, LeaveRules.Days(mon.AddDays(5), mon.AddDays(6), null, new HashSet<DateOnly>()));
    }
}

public class LeaveCreateTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private Task<LeaveBalance> Balance(Guid user, Guid type) => f.WithDb(db => db.LeaveBalances.AsNoTracking().SingleAsync(b => b.UserId == user && b.LeaveTypeId == type && b.Year == 2027));

    [Fact]
    public async Task Create_happy_path_makes_a_pending_request_and_reserves_days()
    {
        var r = await L.Post(f.ClientFor(Ids.Eva), L.WeekBody(0));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        Assert.Contains("/api/v1/leave/requests/", r.Headers.Location!.ToString());
        var j = await L.Json(r);
        Assert.Equal("pending", j.GetProperty("status").GetString());
        Assert.Equal(5m, j.GetProperty("working_days").GetDecimal());
        Assert.Equal(Ids.Eva, j.GetProperty("user_id").GetGuid());
        Assert.Equal("web", j.GetProperty("source").GetString());
        var b = await Balance(Ids.Eva, L.Annual);
        Assert.Equal(5m, b.PendingDays);
        Assert.Equal(3m, b.UsedDays);
    }

    [Fact]
    public async Task Create_writes_one_audit_row_with_actor_and_request_id()
    {
        var r = await L.Post(f.ClientFor(Ids.Victor), L.WeekBody(0));
        var id = (await L.Json(r)).GetProperty("id").GetString()!;
        var rows = await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(a => a.EntityId == id).ToListAsync());
        var row = Assert.Single(rows);
        Assert.Equal("leave.create", row.Action);
        Assert.Equal(Ids.Victor, row.ActorId);
        Assert.Null(row.Before);
        Assert.Contains("pending", row.After);
        Assert.Equal(r.Headers.GetValues("X-Request-Id").Single(), row.RequestId);
    }

    [Fact]
    public async Task Create_needs_a_sign_in() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await L.Post(f.CreateClient(), L.WeekBody(1))).StatusCode);

    [Fact]
    public async Task Missing_idempotency_key_is_400()
    {
        var r = await f.ClientFor(Ids.Wren).PostAsJsonAsync("/api/v1/leave/requests", L.WeekBody(1));
        await L.AssertError(r, HttpStatusCode.BadRequest, "idempotency_key_required");
    }

    [Theory]
    [InlineData("short")]
    [InlineData("0123456789012345678901234567890123456789012345678901234567890123456789")]
    public async Task Idempotency_key_must_be_8_to_64_characters(string key) =>
        await L.AssertError(await L.Post(f.ClientFor(Ids.Wren), L.WeekBody(1), key), HttpStatusCode.BadRequest, "idempotency_key_invalid");

    [Fact]
    public async Task Same_key_and_same_body_returns_the_first_response_and_creates_nothing_new()
    {
        var c = f.ClientFor(Ids.Wren);
        var first = await L.Post(c, L.WeekBody(2), "key-replay-0001");
        var second = await L.Post(c, L.WeekBody(2), "key-replay-0001");
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);
        Assert.Equal(await first.Content.ReadAsStringAsync(), await second.Content.ReadAsStringAsync());
        Assert.Equal("true", second.Headers.GetValues("Idempotent-Replay").Single());
        Assert.Equal(1, await f.WithDb(db => db.LeaveRequests.CountAsync(x => x.UserId == Ids.Wren)));
        Assert.Equal(5m, (await Balance(Ids.Wren, L.Annual)).PendingDays);
    }

    [Fact]
    public async Task Same_key_with_a_different_body_is_409()
    {
        var c = f.ClientFor(Ids.Yara);
        Assert.Equal(HttpStatusCode.Created, (await L.Post(c, L.WeekBody(3), "key-other-0001")).StatusCode);
        await L.AssertError(await L.Post(c, L.WeekBody(4), "key-other-0001"), HttpStatusCode.Conflict, "idempotency_key_reused");
        Assert.Equal(1, await f.WithDb(db => db.LeaveRequests.CountAsync(x => x.UserId == Ids.Yara)));
    }

    [Fact]
    public async Task The_same_key_of_two_people_is_two_requests()
    {
        var a = await L.Post(f.ClientFor(Ids.Zeno), L.WeekBody(5), "key-shared-0001");
        var b = await L.Post(f.ClientFor(Ids.Priya), L.WeekBody(5), "key-shared-0001");
        Assert.Equal(HttpStatusCode.Created, a.StatusCode);
        Assert.Equal(HttpStatusCode.Created, b.StatusCode);
        Assert.NotEqual((await L.Json(a)).GetProperty("id").GetGuid(), (await L.Json(b)).GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task Overlap_with_own_pending_request_is_409_and_a_cancelled_one_does_not_count()
    {
        var c = f.ClientFor(Ids.Quinn);
        var id = await L.Make(c, 6);
        await L.AssertError(await L.Post(c, L.WeekBody(6)), HttpStatusCode.Conflict, "overlapping_request");
        var (s, _) = L.Week(6);
        await L.AssertError(await L.Post(c, L.Body("annual", s, s)), HttpStatusCode.Conflict, "overlapping_request");
        Assert.Equal(HttpStatusCode.OK, (await L.Cancel(c, id)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await L.Post(c, L.WeekBody(6))).StatusCode);
    }

    [Fact]
    public async Task Overlap_with_another_persons_request_is_fine() =>
        Assert.Equal(HttpStatusCode.Created, (await L.Post(f.ClientFor(Ids.Rhea), L.WeekBody(6))).StatusCode);

    [Fact]
    public async Task Not_enough_balance_is_422()
    {
        // Iris has 10 sick days and used 1: ten working days are too many, nine would fit.
        var (s, _) = L.Week(10);
        var end = new DateOnly(2027, 3, 1).AddDays(7 * 11 + 4).ToString("yyyy-MM-dd");
        await L.AssertError(await L.Post(f.ClientFor(Ids.Iris), L.Body("sick", s, end)), HttpStatusCode.UnprocessableEntity, "insufficient_balance");
        Assert.Equal(0m, (await Balance(Ids.Iris, L.Sick)).PendingDays);
    }

    [Fact]
    public async Task More_days_than_the_type_allows_is_422()
    {
        var (s, _) = L.Week(12);
        var end = new DateOnly(2027, 3, 1).AddDays(7 * 17 + 4).ToString("yyyy-MM-dd"); // six weeks = 30 days
        await L.AssertError(await L.Post(f.ClientFor(Ids.Theo), L.Body("annual", s, end)), HttpStatusCode.UnprocessableEntity, "too_many_days");
    }

    [Fact]
    public async Task A_start_date_in_the_past_is_400() =>
        await L.AssertError(await L.Post(f.ClientFor(Ids.Uma), L.Body("annual", "2027-01-05", "2027-01-08")), HttpStatusCode.BadRequest, "bad_dates");

    [Fact]
    public async Task Starting_today_is_allowed()
    {
        // The test clock says 2027-02-01 (a Monday).
        var r = await L.Post(f.ClientFor(Ids.Uma), L.Body("annual", "2027-02-01", "2027-02-02"));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
    }

    [Fact]
    public async Task End_before_start_is_400() =>
        await L.AssertError(await L.Post(f.ClientFor(Ids.Uma), L.Body("annual", "2027-04-09", "2027-04-05")), HttpStatusCode.BadRequest, "bad_dates");

    [Fact]
    public async Task A_range_over_the_new_year_is_400() =>
        await L.AssertError(await L.Post(f.ClientFor(Ids.Uma), L.Body("annual", "2027-12-27", "2028-01-04")), HttpStatusCode.BadRequest, "bad_dates");

    [Fact]
    public async Task A_weekend_only_range_is_400() =>
        await L.AssertError(await L.Post(f.ClientFor(Ids.Uma), L.Body("annual", "2027-03-06", "2027-03-07")), HttpStatusCode.BadRequest, "bad_dates");

    [Theory]
    [InlineData("2027/03/01")]
    [InlineData("not a date")]
    [InlineData("")]
    public async Task A_bad_date_text_is_400(string bad) =>
        await L.AssertError(await L.Post(f.ClientFor(Ids.Uma), L.Body("annual", bad, "2027-03-05")), HttpStatusCode.BadRequest, "bad_dates");

    [Fact]
    public async Task A_half_day_counts_half_and_needs_one_day()
    {
        var c = f.ClientFor(Ids.Nia);
        var ok = await L.Post(c, L.Body("annual", "2027-04-12", "2027-04-12", half: "pm"));
        Assert.Equal(HttpStatusCode.Created, ok.StatusCode);
        var j = await L.Json(ok);
        Assert.Equal(0.5m, j.GetProperty("working_days").GetDecimal());
        Assert.Equal("pm", j.GetProperty("half_day").GetString());
        await L.AssertError(await L.Post(c, L.Body("annual", "2027-04-19", "2027-04-20", half: "am")), HttpStatusCode.BadRequest, "bad_dates");
        await L.AssertError(await L.Post(c, L.Body("annual", "2027-04-19", "2027-04-19", half: "noon")), HttpStatusCode.BadRequest, "bad_request");
    }

    [Fact]
    public async Task Seeded_holidays_are_not_counted()
    {
        // Week of Monday 3 May 2027: the holiday takes one day away.
        var r = await L.Post(f.ClientFor(Ids.Sam), L.WeekBody(9));
        Assert.Equal(4m, (await L.Json(r)).GetProperty("working_days").GetDecimal());
    }

    [Fact]
    public async Task Reason_over_500_characters_is_400_and_500_is_fine()
    {
        var c = f.ClientFor(Ids.Sam);
        var (s, e) = L.Week(13);
        await L.AssertError(await L.Post(c, L.Body("annual", s, e, reason: new string('x', 501))), HttpStatusCode.BadRequest, "bad_request");
        Assert.Equal(HttpStatusCode.Created, (await L.Post(c, L.Body("annual", s, e, reason: new string('x', 500)))).StatusCode);
    }

    [Fact]
    public async Task Source_agent_is_stored_and_an_unknown_source_is_400()
    {
        var c = f.ClientFor(Ids.Ada);
        var ok = await L.Post(c, L.WeekBody(14, source: "agent"));
        Assert.Equal("agent", (await L.Json(ok)).GetProperty("source").GetString());
        await L.AssertError(await L.Post(c, L.WeekBody(15, source: "robot")), HttpStatusCode.BadRequest, "bad_request");
    }

    [Fact]
    public async Task An_unknown_leave_type_is_400() =>
        await L.AssertError(await L.Post(f.ClientFor(Ids.Ada), L.WeekBody(16, "unpaid")), HttpStatusCode.BadRequest, "bad_request");

    [Fact]
    public async Task A_body_that_is_not_json_is_400()
    {
        var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/leave/requests") { Content = new StringContent("{nope", System.Text.Encoding.UTF8, "application/json") };
        req.Headers.Add("Idempotency-Key", "key-broken-0001");
        Assert.Equal(HttpStatusCode.BadRequest, (await f.ClientFor(Ids.Ada).SendAsync(req)).StatusCode);
    }

    [Fact]
    public async Task The_user_in_the_body_is_ignored_the_request_is_always_for_the_caller()
    {
        var body = L.WeekBody(17);
        body["user_id"] = Ids.Max;
        var j = await L.Json(await L.Post(f.ClientFor(Ids.Iris), body));
        Assert.Equal(Ids.Iris, j.GetProperty("user_id").GetGuid());
    }

    [Fact]
    public async Task Pending_days_are_reserved_so_a_second_request_cannot_overspend()
    {
        // Omar has 28 annual days. Five requests of five days reserve 25 and a sixth of five more would pass 28.
        var c = f.ClientFor(Ids.Omar);
        var before = (await Balance(Ids.Omar, L.Annual)).PendingDays;
        for (var w = 18; w < 23; w++) await L.Make(c, w);
        Assert.Equal(before + 25m, (await Balance(Ids.Omar, L.Annual)).PendingDays);
        await L.AssertError(await L.Post(c, L.WeekBody(23)), HttpStatusCode.UnprocessableEntity, "insufficient_balance");
    }
}

public class LeaveDecisionTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private Task<LeaveBalance> Balance(Guid user) => f.WithDb(db => db.LeaveBalances.AsNoTracking().SingleAsync(b => b.UserId == user && b.LeaveTypeId == L.Annual && b.Year == 2027));
    private Task<LeaveRequest> Row(Guid id) => f.WithDb(db => db.LeaveRequests.AsNoTracking().SingleAsync(r => r.Id == id));

    [Fact]
    public async Task Manager_approves_a_direct_report_and_the_days_move_from_pending_to_used()
    {
        var id = await L.Make(f.ClientFor(Ids.Eva), 0);
        var r = await L.Approve(f.ClientFor(Ids.Max), id);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var j = await L.Json(r);
        Assert.Equal("approved", j.GetProperty("status").GetString());
        Assert.Equal(Ids.Max, j.GetProperty("approver_id").GetGuid());
        var b = await Balance(Ids.Eva);
        Assert.Equal((8m, 0m), (b.UsedDays, b.PendingDays));
        var row = await Row(id);
        Assert.NotNull(row.DecidedAt);
    }

    [Fact]
    public async Task Pending_days_are_released_on_reject_and_on_cancel_and_moved_on_approve()
    {
        var iris = f.ClientFor(Ids.Iris);
        var sam = f.ClientFor(Ids.Sam);
        var a = await L.Make(iris, 0);
        Assert.Equal((0m, 5m), (await Balance(Ids.Iris)).Pair());
        await L.Approve(sam, a);
        Assert.Equal((5m, 0m), (await Balance(Ids.Iris)).Pair());
        var b = await L.Make(iris, 1);
        Assert.Equal((5m, 5m), (await Balance(Ids.Iris)).Pair());
        await L.Reject(sam, b, "Team is short that week");
        Assert.Equal((5m, 0m), (await Balance(Ids.Iris)).Pair());
        var c = await L.Make(iris, 2);
        await L.Cancel(iris, c);
        Assert.Equal((5m, 0m), (await Balance(Ids.Iris)).Pair());
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Manager_cannot_decide_a_request_of_someone_else_s_team_it_is_404()
    {
        var id = await L.Make(f.ClientFor(Ids.Priya), 0);
        await L.AssertError(await L.Approve(f.ClientFor(Ids.Max), id), HttpStatusCode.NotFound, "not_found");
        await L.AssertError(await L.Reject(f.ClientFor(Ids.Max), id, "Not mine to decide"), HttpStatusCode.NotFound, "not_found");
        Assert.Equal("pending", (await Row(id)).Status);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Employee_cannot_approve_or_reject_it_is_403()
    {
        var id = await L.Make(f.ClientFor(Ids.Victor), 0);
        await L.AssertError(await L.Approve(f.ClientFor(Ids.Wren), id), HttpStatusCode.Forbidden, "forbidden");
        await L.AssertError(await L.Reject(f.ClientFor(Ids.Wren), id, "Because I said so"), HttpStatusCode.Forbidden, "forbidden");
        await L.AssertError(await L.Reject(f.ClientFor(Ids.Wren), id, null), HttpStatusCode.Forbidden, "forbidden");
        Assert.Equal("pending", (await Row(id)).Status);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Employee_cannot_approve_own_request()
    {
        var c = f.ClientFor(Ids.Zeno);
        var id = await L.Make(c, 0);
        await L.AssertError(await L.Approve(c, id), HttpStatusCode.Forbidden, "forbidden");
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Manager_cannot_approve_own_request_it_is_403_self_approval()
    {
        var max = f.ClientFor(Ids.Max);
        var id = await L.Make(max, 20);
        await L.AssertError(await L.Approve(max, id), HttpStatusCode.Forbidden, "self_approval");
        await L.AssertError(await L.Reject(max, id, "Rejecting myself"), HttpStatusCode.Forbidden, "self_approval");
        Assert.Equal("pending", (await Row(id)).Status);
    }

    [Fact]
    public async Task Admin_cannot_approve_own_request()
    {
        var ada = f.ClientFor(Ids.Ada);
        var id = await L.Make(ada, 0);
        await L.AssertError(await L.Approve(ada, id), HttpStatusCode.Forbidden, "self_approval");
    }

    [Fact]
    public async Task Admin_cannot_approve_when_the_requester_has_a_manager()
    {
        var id = await L.Make(f.ClientFor(Ids.Uma), 0);
        await L.AssertError(await L.Approve(f.ClientFor(Ids.Ada), id), HttpStatusCode.Forbidden, "not_approver");
        Assert.Equal("pending", (await Row(id)).Status);
    }

    [Fact]
    public async Task Admin_approves_when_the_requester_has_no_manager()
    {
        var id = await L.Make(f.ClientFor(Ids.Nia), 1);
        var r = await L.Approve(f.ClientFor(Ids.Ada), id);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(Ids.Ada, (await L.Json(r)).GetProperty("approver_id").GetGuid());
    }

    [Fact]
    public async Task A_manager_cannot_approve_a_manager_without_a_manager()
    {
        var id = await L.Make(f.ClientFor(Ids.Sam), 1);
        await L.AssertError(await L.Approve(f.ClientFor(Ids.Max), id), HttpStatusCode.NotFound, "not_found");
    }

    /// <summary>
    /// A-025 evidence: every kind of caller times both decisions, for one requester (Yara, manager Max, in a team with an
    /// admin above): the requester, a colleague, a manager of another team, the admin (the requester has a manager),
    /// and nobody signed in. Only the requester's manager gets through, and a second decision is 409.
    /// </summary>
    [Fact]
    [Trait("Category", "Threat")]
    public async Task Authorization_matrix_each_caller_times_approve_and_reject()
    {
        var id = await L.Make(f.ClientFor(Ids.Yara), 40);
        var anon = f.CreateClient();
        (string Who, HttpClient C, HttpStatusCode Status, string Code)[] refused =
        [
            ("not signed in", anon, HttpStatusCode.Unauthorized, "unauthorized"),
            ("the requester (employee)", f.ClientFor(Ids.Yara), HttpStatusCode.Forbidden, "forbidden"),
            ("a colleague (employee)", f.ClientFor(Ids.Wren), HttpStatusCode.Forbidden, "forbidden"),
            ("a manager of another team", f.ClientFor(Ids.Nia), HttpStatusCode.NotFound, "not_found"),
            ("the admin, requester has a manager", f.ClientFor(Ids.Ada), HttpStatusCode.Forbidden, "not_approver"),
        ];
        foreach (var (who, c, status, code) in refused)
        {
            var a = await L.Approve(c, id);
            Assert.True(status == a.StatusCode, $"approve by {who}: expected {(int)status} got {(int)a.StatusCode}");
            if (status != HttpStatusCode.Unauthorized) await L.AssertError(a, status, code);
            var r = await L.Reject(c, id, "Not a valid reason from this caller");
            Assert.True(status == r.StatusCode, $"reject by {who}: expected {(int)status} got {(int)r.StatusCode}");
            if (status != HttpStatusCode.Unauthorized) await L.AssertError(r, status, code);
            Assert.Equal("pending", (await Row(id)).Status);
        }

        var manager = f.ClientFor(Ids.Max);
        Assert.Equal(HttpStatusCode.OK, (await L.Approve(manager, id)).StatusCode);
        await L.AssertError(await L.Approve(manager, id), HttpStatusCode.Conflict, "not_pending");
        await L.AssertError(await L.Reject(manager, id, "Too late to reject now"), HttpStatusCode.Conflict, "not_pending");

        var second = await L.Make(f.ClientFor(Ids.Yara), 41);
        Assert.Equal(HttpStatusCode.OK, (await L.Reject(manager, second, "Release week, please move it")).StatusCode);
        Assert.Equal("rejected", (await Row(second)).Status);
    }

    [Fact]
    public async Task Reject_needs_a_reason_of_5_to_500_characters()
    {
        var id = await L.Make(f.ClientFor(Ids.Yara), 0);
        foreach (var reason in new string?[] { null, "", "    ", "nope" })
            await L.AssertError(await L.Reject(f.ClientFor(Ids.Max), id, reason), HttpStatusCode.BadRequest, "reason_required");
        await L.AssertError(await L.Reject(f.ClientFor(Ids.Max), id, new string('r', 501)), HttpStatusCode.BadRequest, "reason_required");
        Assert.Equal("pending", (await Row(id)).Status);
    }

    [Fact]
    public async Task Reject_with_a_reason_stores_it_and_releases_the_days()
    {
        var id = await L.Make(f.ClientFor(Ids.Wren), 0);
        var r = await L.Reject(f.ClientFor(Ids.Max), id, "  Release week, please move it  ");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var j = await L.Json(r);
        Assert.Equal("rejected", j.GetProperty("status").GetString());
        Assert.Equal("Release week, please move it", j.GetProperty("decision_note").GetString());
        Assert.Equal(0m, (await Balance(Ids.Wren)).PendingDays);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Approving_twice_is_409_and_the_balance_moves_only_once()
    {
        var id = await L.Make(f.ClientFor(Ids.Rhea), 0);
        var nia = f.ClientFor(Ids.Nia);
        Assert.Equal(HttpStatusCode.OK, (await L.Approve(nia, id)).StatusCode);
        await L.AssertError(await L.Approve(nia, id), HttpStatusCode.Conflict, "not_pending");
        await L.AssertError(await L.Reject(nia, id, "Changed my mind"), HttpStatusCode.Conflict, "not_pending");
        Assert.Equal((5m, 0m), (await Balance(Ids.Rhea)).Pair());
    }

    [Fact]
    public async Task A_rejected_or_cancelled_request_cannot_be_approved()
    {
        var q = f.ClientFor(Ids.Quinn);
        var nia = f.ClientFor(Ids.Nia);
        var a = await L.Make(q, 0);
        await L.Reject(nia, a, "No cover that week");
        await L.AssertError(await L.Approve(nia, a), HttpStatusCode.Conflict, "not_pending");
        var b = await L.Make(q, 1);
        await L.Cancel(q, b);
        await L.AssertError(await L.Approve(nia, b), HttpStatusCode.Conflict, "not_pending");
    }

    [Fact]
    public async Task Owner_cancels_a_pending_request()
    {
        var c = f.ClientFor(Ids.Theo);
        var id = await L.Make(c, 0);
        var r = await L.Cancel(c, id);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("cancelled", (await L.Json(r)).GetProperty("status").GetString());
        Assert.Equal(0m, (await Balance(Ids.Theo)).PendingDays);
        await L.AssertError(await L.Cancel(c, id), HttpStatusCode.Conflict, "not_pending");
    }

    [Fact]
    public async Task Cancelling_an_approved_request_is_409_in_this_version()
    {
        var c = f.ClientFor(Ids.Theo);
        var id = await L.Make(c, 5);
        await L.Approve(f.ClientFor(Ids.Sam), id);
        await L.AssertError(await L.Cancel(c, id), HttpStatusCode.Conflict, "not_pending");
        Assert.Equal("approved", (await Row(id)).Status);
    }

    [Fact]
    public async Task Cancelling_someone_else_s_request_is_404_even_for_the_manager_and_the_admin()
    {
        var id = await L.Make(f.ClientFor(Ids.Zeno), 7);
        await L.AssertError(await L.Cancel(f.ClientFor(Ids.Victor), id), HttpStatusCode.NotFound, "not_found");
        await L.AssertError(await L.Cancel(f.ClientFor(Ids.Max), id), HttpStatusCode.NotFound, "not_found");
        await L.AssertError(await L.Cancel(f.ClientFor(Ids.Ada), id), HttpStatusCode.NotFound, "not_found");
        Assert.Equal("pending", (await Row(id)).Status);
    }

    [Fact]
    public async Task Unknown_request_ids_are_404_for_every_action()
    {
        var id = Guid.NewGuid();
        await L.AssertError(await L.Approve(f.ClientFor(Ids.Max), id), HttpStatusCode.NotFound, "not_found");
        await L.AssertError(await L.Cancel(f.ClientFor(Ids.Max), id), HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task Create_and_approve_write_audit_rows_with_before_and_after_status()
    {
        var id = await L.Make(f.ClientFor(Ids.Omar), 0);
        await L.Approve(f.ClientFor(Ids.Nia), id);
        var rows = await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(a => a.EntityId == id.ToString()).OrderBy(a => a.Id).ToListAsync());
        Assert.Equal(["leave.create", "leave.approve"], rows.Select(a => a.Action).ToArray());
        var approve = rows[1];
        Assert.Equal(Ids.Nia, approve.ActorId);
        Assert.Contains("pending", approve.Before);
        Assert.Contains("approved", approve.After);
        Assert.All(rows, a => Assert.False(string.IsNullOrEmpty(a.RequestId)));
    }

    [Fact]
    public async Task Cancel_and_reject_write_audit_rows()
    {
        var c = f.ClientFor(Ids.Victor);
        var a = await L.Make(c, 1);
        await L.Cancel(c, a);
        var b = await L.Make(c, 2);
        await L.Reject(f.ClientFor(Ids.Max), b, "Not this week");
        var actions = await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(x => x.EntityId == a.ToString() || x.EntityId == b.ToString()).Select(x => x.Action).ToListAsync());
        Assert.Contains("leave.cancel", actions);
        Assert.Contains("leave.reject", actions);
    }

    [Fact]
    public async Task Refused_decisions_are_audited_too()
    {
        var id = await L.Make(f.ClientFor(Ids.Zeno), 9);
        await L.Approve(f.ClientFor(Ids.Wren), id); // employee: 403
        await L.Approve(f.ClientFor(Ids.Nia), id);  // not her team: 404
        var rows = await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(a => a.EntityId == id.ToString() && a.Action == "leave.approve_refused").ToListAsync());
        Assert.Equal(2, rows.Count);
        Assert.Contains(rows, r => r.ActorId == Ids.Wren && r.After!.Contains("403"));
        Assert.Contains(rows, r => r.ActorId == Ids.Nia && r.After!.Contains("404"));
    }

    [Fact]
    public async Task A_decision_leaves_a_would_send_outbox_row_for_the_requester_and_cancel_does_not()
    {
        var c = f.ClientFor(Ids.Uma);
        var before = await f.WithDb(db => db.Outbox.CountAsync(o => o.RecipientId == Ids.Uma));
        var a = await L.Make(c, 10);
        await L.Approve(f.ClientFor(Ids.Sam), a);
        var b = await L.Make(c, 11);
        await L.Cancel(c, b);
        var rows = await f.WithDb(db => db.Outbox.AsNoTracking().Where(o => o.RecipientId == Ids.Uma).OrderBy(o => o.Id).ToListAsync());
        Assert.Equal(before + 1, rows.Count);
        var row = rows[^1];
        Assert.Equal("would_send", row.Status);
        Assert.Equal("leave.decision", row.Kind);
        Assert.Equal(a.ToString(), row.EntityId);
        Assert.Contains("approved", row.Payload);
    }

    [Fact]
    public async Task A_stale_write_loses_when_two_writers_changed_the_same_request()
    {
        var id = await L.Make(f.ClientFor(Ids.Priya), 5);
        using var s1 = f.Services.CreateScope();
        using var s2 = f.Services.CreateScope();
        var db1 = s1.ServiceProvider.GetRequiredService<AtlasDbContext>();
        var db2 = s2.ServiceProvider.GetRequiredService<AtlasDbContext>();
        var a = await db1.LeaveRequests.SingleAsync(r => r.Id == id);
        var b = await db2.LeaveRequests.SingleAsync(r => r.Id == id);
        a.Status = LeaveStatus.Approved; a.RowVersion++;
        await db1.SaveChangesAsync();
        b.Status = LeaveStatus.Rejected; b.RowVersion++;
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => db2.SaveChangesAsync());
    }

    [Fact]
    [Trait("Category", "Threat")]
    public void The_ai_service_has_no_path_to_the_decision_routes()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !Directory.Exists(Path.Combine(dir, "ai"))) dir = Path.GetDirectoryName(dir);
        if (dir is null) return; // no ai folder in this checkout: nothing to scan
        var files = Directory.EnumerateFiles(Path.Combine(dir, "ai"), "*.py", SearchOption.AllDirectories)
            .Where(p => !p.Contains(".venv") && !p.Contains("node_modules") && !p.Contains(Path.DirectorySeparatorChar + "tests" + Path.DirectorySeparatorChar));
        foreach (var file in files)
        {
            var text = File.ReadAllText(file);
            Assert.DoesNotContain("/approve", text);
            Assert.DoesNotContain("/reject", text);
            Assert.DoesNotContain("/cancel", text);
        }
    }
}

public class LeaveReadTests(AtlasFactory f) : IClassFixture<AtlasFactory>, IAsyncLifetime
{
    private readonly Dictionary<string, Guid> _ids = new();

    public async Task InitializeAsync()
    {
        foreach (var name in new[] { "eva", "victor", "omar", "iris", "max" })
        {
            // a fixed key: every test of this class gets the same request back (idempotent replay)
            var r = await L.Post(f.ClientFor(Ids.Person(name)), L.WeekBody(0), "read-setup-" + name);
            Assert.True(r.IsSuccessStatusCode);
            _ids[name] = (await L.Json(r)).GetProperty("id").GetGuid();
        }
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<List<(Guid Id, Guid User, string Status)>> Items(HttpClient c, string query = "")
    {
        var resp = await c.GetAsync("/api/v1/leave/requests" + query); var txt = await resp.Content.ReadAsStringAsync(); Assert.True(resp.IsSuccessStatusCode, txt); var j = JsonDocument.Parse(txt).RootElement;
        return j.GetProperty("items").EnumerateArray().Select(i => (i.GetProperty("id").GetGuid(), i.GetProperty("user_id").GetGuid(), i.GetProperty("status").GetString()!)).ToList();
    }

    [Fact]
    public async Task Employee_lists_only_own_requests() =>
        Assert.All(await Items(f.ClientFor(Ids.Eva)), i => Assert.Equal(Ids.Eva, i.User));

    [Fact]
    public async Task Manager_lists_own_and_direct_reports_but_not_other_teams()
    {
        var users = (await Items(f.ClientFor(Ids.Max))).Select(i => i.User).ToHashSet();
        Assert.Contains(Ids.Eva, users);
        Assert.Contains(Ids.Victor, users);
        Assert.Contains(Ids.Max, users);
        Assert.DoesNotContain(Ids.Omar, users);
        Assert.DoesNotContain(Ids.Iris, users);
    }

    [Fact]
    public async Task Scope_mine_limits_a_manager_to_own_requests() =>
        Assert.All(await Items(f.ClientFor(Ids.Max), "?scope=mine"), i => Assert.Equal(Ids.Max, i.User));

    [Fact]
    public async Task Another_manager_sees_only_her_team()
    {
        var users = (await Items(f.ClientFor(Ids.Nia))).Select(i => i.User).ToHashSet();
        Assert.Contains(Ids.Omar, users);
        Assert.DoesNotContain(Ids.Eva, users);
    }

    [Fact]
    public async Task Admin_lists_every_request()
    {
        var users = (await Items(f.ClientFor(Ids.Ada))).Select(i => i.User).ToHashSet();
        Assert.True(new[] { Ids.Eva, Ids.Victor, Ids.Omar, Ids.Iris, Ids.Max }.All(users.Contains));
    }

    [Fact]
    public async Task Paging_walks_every_item_once()
    {
        var c = f.ClientFor(Ids.Ada);
        var seen = new List<Guid>();
        string? cursor = null;
        var pages = 0;
        do
        {
            var j = await c.GetFromJsonAsync<JsonElement>("/api/v1/leave/requests?limit=2" + (cursor is null ? "" : "&cursor=" + Uri.EscapeDataString(cursor)));
            seen.AddRange(j.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetGuid()));
            cursor = j.GetProperty("next_cursor").GetString();
            pages++;
        } while (cursor is not null && pages < 50);
        Assert.True(seen.Count >= 5);
        Assert.Equal(seen.Count, seen.Distinct().Count());
        Assert.True(pages >= 3);
    }

    [Fact]
    public async Task Status_filter_works_and_a_bad_value_is_400()
    {
        await L.Approve(f.ClientFor(Ids.Max), _ids["victor"]);
        var approved = await Items(f.ClientFor(Ids.Max), "?status=approved");
        Assert.Contains(approved, i => i.Id == _ids["victor"]);
        Assert.All(approved, i => Assert.Equal("approved", i.Status));
        await L.AssertError(await f.ClientFor(Ids.Max).GetAsync("/api/v1/leave/requests?status=maybe"), HttpStatusCode.BadRequest, "bad_request");
    }

    [Fact]
    public async Task Bad_cursor_and_bad_scope_are_400()
    {
        var c = f.ClientFor(Ids.Max);
        await L.AssertError(await c.GetAsync("/api/v1/leave/requests?cursor=%25%25"), HttpStatusCode.BadRequest, "bad_request");
        await L.AssertError(await c.GetAsync("/api/v1/leave/requests?scope=everyone"), HttpStatusCode.BadRequest, "bad_request");
    }

    [Fact]
    public async Task Get_one_follows_the_visibility_rules()
    {
        Assert.Equal(HttpStatusCode.OK, (await f.ClientFor(Ids.Eva).GetAsync($"/api/v1/leave/requests/{_ids["eva"]}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await f.ClientFor(Ids.Max).GetAsync($"/api/v1/leave/requests/{_ids["eva"]}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await f.ClientFor(Ids.Ada).GetAsync($"/api/v1/leave/requests/{_ids["omar"]}")).StatusCode);
        await L.AssertError(await f.ClientFor(Ids.Victor).GetAsync($"/api/v1/leave/requests/{_ids["eva"]}"), HttpStatusCode.NotFound, "not_found");
        await L.AssertError(await f.ClientFor(Ids.Max).GetAsync($"/api/v1/leave/requests/{_ids["omar"]}"), HttpStatusCode.NotFound, "not_found");
        await L.AssertError(await f.ClientFor(Ids.Eva).GetAsync($"/api/v1/leave/requests/{Guid.NewGuid()}"), HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task The_admin_can_read_but_the_read_routes_never_change_anything()
    {
        var before = await f.WithDb(db => db.AuditLogs.CountAsync(a => a.Action.StartsWith("leave.")));
        await f.ClientFor(Ids.Ada).GetAsync("/api/v1/leave/requests");
        await f.ClientFor(Ids.Ada).GetAsync($"/api/v1/leave/requests/{_ids["omar"]}");
        Assert.Equal(before, await f.WithDb(db => db.AuditLogs.CountAsync(a => a.Action.StartsWith("leave."))));
    }

    [Fact]
    public async Task The_committed_openapi_file_describes_the_new_routes()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json"))) dir = Path.GetDirectoryName(dir);
        var doc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json")));
        var paths = doc.RootElement.GetProperty("paths");
        Assert.True(paths.GetProperty("/api/v1/leave/requests").TryGetProperty("post", out _));
        Assert.True(paths.GetProperty("/api/v1/leave/requests").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/leave/requests/{id}").TryGetProperty("get", out _));
        foreach (var a in new[] { "cancel", "approve", "reject" })
            Assert.True(paths.GetProperty($"/api/v1/leave/requests/{{id}}/{a}").TryGetProperty("post", out _));
    }

    [Fact]
    public async Task Create_documents_201_only_because_an_idempotent_replay_is_also_201()
    {
        // D-8: the replay returns the stored 201 plus Idempotent-Replay: true (see the replay test), so a 200 entry would be wrong.
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json"))) dir = Path.GetDirectoryName(dir);
        var committed = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json"))).RootElement;
        var live = await f.CreateClient().GetFromJsonAsync<JsonElement>("/openapi/v1.json");
        foreach (var doc in new[] { committed, live })
        {
            var responses = doc.GetProperty("paths").GetProperty("/api/v1/leave/requests").GetProperty("post").GetProperty("responses");
            Assert.True(responses.TryGetProperty("201", out _));
            Assert.False(responses.TryGetProperty("200", out _));
        }
    }
}

public static class BalanceExt
{
    public static (decimal Used, decimal Pending) Pair(this LeaveBalance b) => (b.UsedDays, b.PendingDays);
}

[Collection("postgres")]
public class LeavePostgresTests
{
    private static string? Cs => Environment.GetEnvironmentVariable("ATLAS_TEST_DB");

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task Parallel_approvals_give_one_success_and_the_rest_409()
    {
        using var pg = new PgAtlasFactory(Cs!);
        var id = await L.Make(pg.ClientFor(Ids.Eva), 0);
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(() => L.Approve(pg.ClientFor(Ids.Max), id))));
        var codes = results.Select(r => (int)r.StatusCode).Order().ToArray();
        Assert.Equal([200, 409, 409, 409, 409, 409], codes);
        var (bal, audits, outbox) = await pg.WithDb(async db => (
            await db.LeaveBalances.AsNoTracking().SingleAsync(b => b.UserId == Ids.Eva && b.LeaveTypeId == L.Annual && b.Year == 2027),
            await db.AuditLogs.CountAsync(a => a.EntityId == id.ToString() && a.Action == "leave.approve"),
            await db.Outbox.CountAsync(o => o.EntityId == id.ToString())));
        Assert.Equal((8m, 0m), (bal.UsedDays, bal.PendingDays));
        Assert.Equal(1, audits);
        Assert.Equal(1, outbox);
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task An_approve_and_a_reject_at_the_same_time_give_one_decision()
    {
        using var pg = new PgAtlasFactory(Cs!);
        var id = await L.Make(pg.ClientFor(Ids.Victor), 0);
        var a = Task.Run(() => L.Approve(pg.ClientFor(Ids.Max), id));
        var b = Task.Run(() => L.Reject(pg.ClientFor(Ids.Max), id, "Not possible then"));
        var codes = (await Task.WhenAll(a, b)).Select(r => (int)r.StatusCode).Order().ToArray();
        Assert.Equal([200, 409], codes);
        var bal = await pg.WithDb(db => db.LeaveBalances.AsNoTracking().SingleAsync(x => x.UserId == Ids.Victor && x.LeaveTypeId == L.Annual && x.Year == 2027));
        Assert.Equal(0m, bal.PendingDays);
        Assert.True(bal.UsedDays is 0m or 5m);
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Parallel_creates_with_the_same_key_make_one_request()
    {
        using var pg = new PgAtlasFactory(Cs!);
        // start the host once (it resets and migrates the database) and load the signing keys before the parallel calls
        Assert.Equal(HttpStatusCode.OK, (await pg.ClientFor(Ids.Wren).GetAsync("/api/v1/leave/types")).StatusCode);
        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Task.Run(() => L.Post(pg.ClientFor(Ids.Wren), L.WeekBody(0), "key-parallel-01"))));
        var codes = results.Select(r => (int)r.StatusCode).ToArray();
        Assert.Contains(201, codes);
        Assert.All(codes, c => Assert.True(c is 201 or 409, "unexpected status " + c));
        Assert.Equal(1, await pg.WithDb(db => db.LeaveRequests.CountAsync(r => r.UserId == Ids.Wren)));
        Assert.Equal(5m, (await pg.WithDb(db => db.LeaveBalances.AsNoTracking().SingleAsync(b => b.UserId == Ids.Wren && b.LeaveTypeId == L.Annual && b.Year == 2027))).PendingDays);
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task The_new_tables_are_closed_to_the_ai_role_and_the_audit_trail_stays_append_only()
    {
        using var pg = new PgAtlasFactory(Cs!);
        var id = await L.Make(pg.ClientFor(Ids.Eva), 1);
        await L.Approve(pg.ClientFor(Ids.Max), id);
        var priv = await pg.WithDb(db => db.Database.SqlQueryRaw<bool>(
            "select has_table_privilege('atlas_ai','core.leave_requests','SELECT') or has_table_privilege('atlas_ai','core.idempotency','SELECT') or has_table_privilege('atlas_ai','core.outbox','SELECT') as \"Value\"").ToListAsync());
        Assert.False(priv.Single());
        var core = await pg.WithDb(db => db.Database.SqlQueryRaw<bool>(
            "select has_table_privilege('atlas_core','core.leave_requests','UPDATE') as \"Value\"").ToListAsync());
        Assert.True(core.Single());
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => pg.WithDb(db => db.Database.ExecuteSqlRawAsync("delete from core.audit_log where action like 'leave.%'")));
        Assert.Contains("append only", ex.ToString());
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task The_database_refuses_a_self_decision_and_a_bad_status()
    {
        using var pg = new PgAtlasFactory(Cs!);
        var id = await L.Make(pg.ClientFor(Ids.Eva), 2);
        var self = await Assert.ThrowsAnyAsync<Exception>(() => pg.WithDb(async db =>
            await db.Database.ExecuteSqlAsync($"update core.leave_requests set approver_id = user_id where id = {id}")));
        Assert.Contains("approver_not_self", self.ToString());
        var bad = await Assert.ThrowsAnyAsync<Exception>(() => pg.WithDb(async db =>
            await db.Database.ExecuteSqlAsync($"update core.leave_requests set status = 'draft' where id = {id}")));
        Assert.Contains("ck_leave_requests_status", bad.ToString());
    }
}
