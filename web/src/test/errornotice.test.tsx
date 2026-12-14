import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { ErrorNotice, resetWakeRetries, takeWakeRetry } from "../components/ErrorNotice";

describe("ErrorNotice: waking up", () => {
  beforeEach(() => {
    resetWakeRetries();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("says Atlas is waking up on a 503 and retries by itself after 10 seconds", () => {
    const retry = vi.fn();
    render(<ErrorNotice error={new ApiError({ status: 503, code: "down", message: "" })} onRetry={retry} />);
    expect(screen.getByText("Atlas is waking up")).toBeInTheDocument();
    expect(screen.getByText("Trying again in 10 s")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(9000));
    expect(retry).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1000));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("treats no answer at all (status 0) as waking up too", () => {
    render(<ErrorNotice error={new ApiError({ status: 0, code: "network", message: "x" })} onRetry={() => {}} />);
    expect(screen.getByText("Atlas is waking up")).toBeInTheDocument();
  });

  it("keeps the normal notice without a retry, for other errors, or with a custom message", () => {
    const { rerender } = render(<ErrorNotice error={new ApiError({ status: 503, code: "down", message: "" })} />);
    expect(screen.queryByText("Atlas is waking up")).toBeNull();
    rerender(<ErrorNotice error={new ApiError({ status: 500, code: "x", message: "Boom" })} onRetry={() => {}} />);
    expect(screen.queryByText("Atlas is waking up")).toBeNull();
    rerender(<ErrorNotice error={new ApiError({ status: 503, code: "x", message: "" })} onRetry={() => {}} message="Custom" />);
    expect(screen.queryByText("Atlas is waking up")).toBeNull();
  });

  it("stops retrying by itself after 6 tries in 5 minutes, then allows more later", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 6; i++) expect(takeWakeRetry(t0 + i)).toBe(true);
    expect(takeWakeRetry(t0 + 10)).toBe(false);
    expect(takeWakeRetry(t0 + 5 * 60 * 1000 + 1)).toBe(true);
  });
});
