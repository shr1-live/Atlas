""""fix issue 42": the words of the issue are read, but only from somebody who may work in the repository."""
import json

import pytest

from atlas_fixer import gitops
from atlas_fixer.jobs import JobManager, issue_in
from atlas_fixer.security import ValidationError


@pytest.mark.parametrize("task,num", [("fix issue 42", "42"), ("Please work on issue #7, today", "7"), ("issue 12", "12"), ("shop: issue 7", "7"), ("talentpool issue 42", "42"), ("the bug in issue 42", "42"), ("fix issue 42 in talentpool", "42"), ("fix issue 42, like https://github.com/me/shop/issues/33", "42"), ("solve the github issue number 9", "9"),
                                      ("see https://github.com/me/shop/issues/33 and repair it", "33")])
def test_names_an_issue(task, num):
    assert issue_in(task, "me/shop") == num


@pytest.mark.parametrize("task", ["fix the login error 500", "work on this issue: error 42", "the login page breaks for some people, compare https://github.com/other/shop/issues/33", "add #3 to the list", "the tissue 4 page", "upload fails\nSentry: issue 4512 TypeError", "issue 500 error on upload", "fix issue 2 of the sidebar: the icon is gone"])
def test_names_none(task):
    assert issue_in(task, "me/shop") is None


class J:
    def __init__(self, task, ref=None):
        self.spec, self.repo_dir, self.home, self.issue = {"task": task, "task_ref": ref}, None, None, ""


def read(monkeypatch, job, **over):
    asked = []
    answer = {"title": "Totals are wrong", "body": "The sum misses the last row.", "author_association": "OWNER", **over}
    monkeypatch.setattr(gitops, "gh", lambda args, *a, **k: asked.append(args) or json.dumps(answer))
    JobManager._read_issue(None, job, "me/shop")
    return asked


def test_the_words_go_into_the_task(monkeypatch):
    j = J("fix issue 42")
    assert read(monkeypatch, j) == [["api", "repos/me/shop/issues/42"]]
    assert "The sum misses the last row." in j.issue and j.spec["task"] == "fix issue 42"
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
    assert j.spec["task"] == "fix issue 42" and j.issue == ""


@pytest.mark.parametrize("task", ["fix issue 42 and issue 43", "fix issue 42, #43", "https://github.com/me/shop/issues/1 https://github.com/me/shop/issues/2", "fix https://github.com/other/shop/issues/3"])
def test_unclear_ones_are_refused(monkeypatch, task):
    with pytest.raises(ValidationError):
        read(monkeypatch, J(task))


def test_a_given_number_or_address_must_be_of_this_repository(monkeypatch):
    j = J("x", {"kind": "github_issue", "ref": "https://github.com/Me/shop/issues/42#issuecomment-999"})
    assert read(monkeypatch, j) == [["api", "repos/me/shop/issues/42"]] and j.spec["task_ref"]["ref"] == "42"
    with pytest.raises(ValidationError):
        read(monkeypatch, J("x", {"kind": "github_issue", "ref": "https://github.com/other/repo/issues/42"}))
