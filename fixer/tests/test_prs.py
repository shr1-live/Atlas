"""Open pull requests for the start words of Talk: only the projects the owner listed."""
import json

from atlas_fixer import gitops


def test_counts_only_the_listed_projects(make_api, tmp_path, monkeypatch):
    asked = []

    def gh(args, cwd, home, timeout=90, stdin_text=None):
        asked.append(args[args.index("--repo") + 1])
        if asked[-1] == "acme/broken":
            raise gitops.GitError("gh_failed", "no")
        return json.dumps([{"number": 7, "title": "Fix upload", "url": "https://github.com/acme/demo/pull/7"}])
    monkeypatch.setattr(gitops, "gh", gh)
    api = make_api()
    assert api.call("GET", "/v1/github/prs", token=None)[0] == 401
    (api.srv.cfg.home / "chat.json").write_text(json.dumps({"server": "https://a.example", "projects": {
        "broken": {"repo": "https://github.com/acme/broken"}, "demo": {"repo": "https://github.com/acme/demo"}}}))
    st, body, _ = api.call("GET", "/v1/github/prs")
    assert st == 200 and body["open"] is None and body["items"][0]["number"] == 7 and asked == ["acme/broken", "acme/demo"]
    api.call("GET", "/v1/github/prs")
    assert len(asked) == 2                 # kept for a minute


def test_all_readable_is_a_number(make_api, monkeypatch):
    monkeypatch.setattr(gitops, "gh", lambda *a, **k: json.dumps([{"number": 1, "title": "a", "url": "u"}]))
    api = make_api()
    (api.srv.cfg.home / "chat.json").write_text(json.dumps({"server": "https://a.example", "projects": {"demo": {"repo": "https://github.com/acme/demo"}}}))
    assert api.call("GET", "/v1/github/prs")[1]["open"] == 1


def test_no_list_means_not_known(make_api):
    assert make_api().call("GET", "/v1/github/prs")[1] == {"open": None, "items": []}
