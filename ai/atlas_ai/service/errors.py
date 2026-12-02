"""One error type and the body shape of D-032: {error:{code,message,request_id,details?}}."""
from __future__ import annotations


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, *, details: dict | None = None,
                 headers: dict[str, str] | None = None):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message
        self.details, self.headers = details, headers or {}


def error_body(code: str, message: str, request_id: str, details: dict | None = None) -> dict:
    err: dict = {"code": code, "message": message, "request_id": request_id}
    if details:
        err["details"] = details
    return {"error": err}
