""""fix issue 42": the words of the issue are read, but only from somebody who may work in the repository."""
import json

import pytest

from atlas_fixer import gitops
from atlas_fixer.jobs import JobManager, issue_in
from atlas_fixer.security import ValidationError


@pytest.mark.parametrize("task,num", [("fix issue 42", "42"), ("Please work on issue #7, today", "7"), ("issue 12", "12"), ("shop: issue 7", "7"), ("solve the github issue number 9", "9"),
                                      ("see https://github.com/me/shop/issues/33 and repair it", "33")])
def test_names_an_issue(task, num):
    assert issue_in(task, "me/shop").group(1) == num


@pytest.mark.parametrize("task", ["fix the login error 500", "work on this issue: error 42", "see https://github.com/other/shop/issues/33", "add #3 to the list", "the tissue 4 page"])
def test_names_none(task):
    assert issue_in(task, "me/shop") is None


class J:
    def __init__(self, task, ref=None):
        self.spec, self.repo_dir, self.home, self.steps = {"task": task, "task_ref": ref}, None, None, []

    def step(self, *a):
        self.steps.append(a)


def read(monkeypatch, job, **over):
    asked = []
    answer = {"title": "Totals are wrong", "body": "The sum misses the last row.", "author_association": "OWNER", **over}
    monkeypatch.setattr(gitops, "gh", lambda args, *a, **k: asked.append(args) or json.dumps(answer))
    JobManager._read_issue(None, job, "me/shop")
    return asked


def test_the_words_go_into_the_task(monkeypatch):
    j = J("fix issue 42")
    assert read(monkeypatch, j) == [["api", "repos/me/shop/issues/42"]]
    assert "The sum misses the last row." in j.spec["task"] and j.spec["task"].startswith("fix issue 42")
    j = J("repair the sums", {"kind": "github_issue", "ref": "5"})
    assert read(monkeypatch, j) == [["api", "repos/me/shop/issues/5"]]


def test_no_issue_no_call(monkeypatch):
    j = J("fix the sums")
    assert read(monkeypatch, j) == [] and j.spec["task"] == "fix the sums"


@pytest.mark.parametrize("over", [{"author_association": "NONE"}, {"author_association": "CONTRIBUTOR"}, {"author_association": None}, {"pull_request": {"url": "x"}}])
def test_a_stranger_does_not_steer_the_agent(monkeypatch, over):
    j = J("fix issue 42")
    with pytest.raises(ValidationError):
        read(monkeypatch, j, **over)
    assert j.spec["task"] == "fix issue 42"
