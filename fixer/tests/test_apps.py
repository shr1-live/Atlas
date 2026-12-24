"""Opening programs: only names from the owner's own file, exact arguments, no shell."""
import json
import sys
import time

import pytest
from atlas_fixer import apps


@pytest.fixture(autouse=True)
def no_wait():
    apps._last[0] = float("-inf")


def write(home, data):
    home.mkdir(parents=True, exist_ok=True)
    (home / "apps.json").write_text(data if isinstance(data, str) else json.dumps(data), "utf-8")


def test_only_listed_names_and_exact_arguments(tmp_path, monkeypatch):
    out = tmp_path / "out.txt"
    monkeypatch.setenv("MY_API_KEY", "x")
    code = "import sys,os;open(sys.argv[1],'w').write(repr(sys.argv[2:])+str('MY_API_KEY' in os.environ))"
    write(tmp_path, {"My  Tool": [sys.executable, "-c", code, str(out), "a b; echo hi"], "bad": 5, "": "x", "empty": []})
    assert list(apps.read_apps(tmp_path)) == ["my tool"]
    assert apps.open_app(tmp_path, "MY tool") == "my tool"
    for _ in range(100):
        if out.exists() and out.read_text():
            break
        time.sleep(0.05)
    assert out.read_text() == "['a b; echo hi']False"
    with pytest.raises(apps.AppError) as e:
        apps.open_app(tmp_path, "my tool")
    assert e.value.code == "rate_limited"


@pytest.mark.parametrize("name", ["cmd", "../x", "", "my tool & calc", None, ["my tool"], {"a": 1}])
def test_anything_else_is_refused(tmp_path, name):
    write(tmp_path, {"my tool": ["x"]})
    with pytest.raises(apps.AppError) as e:
        apps.open_app(tmp_path, name)
    assert e.value.status in (400, 404)


def test_no_file_broken_file_missing_folder_and_program(tmp_path):
    assert apps.read_apps(tmp_path) == {}
    write(tmp_path, "{oops")
    with pytest.raises(apps.AppError, match="apps.json"):
        apps.read_apps(tmp_path)
    write(tmp_path, {"gone": str(tmp_path / "nope"), "prog": [str(tmp_path / "nope.exe")]})
    for name, code in (("gone", "no_folder"), ("prog", "could_not_open")):
        apps._last[0] = float("-inf")
        with pytest.raises(apps.AppError) as e:
            apps.open_app(tmp_path, name)
        assert e.value.code == code


def test_routes_need_the_token(make_api):
    api = make_api()
    assert api.call("GET", "/v1/apps", token=None)[0] == 401 and api.call("POST", "/v1/apps/open", {"name": "x"}, token=None)[0] == 401
    status, body = api.call("GET", "/v1/apps")[:2]
    assert status == 200 and body == {"apps": []}
    assert api.call("POST", "/v1/apps/open", {"name": "x"})[0] == 404
