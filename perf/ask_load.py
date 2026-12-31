"""How fast is one copy of the AI service when many people ask at once? Runs inside this process: no network, no live server, no AI model.

    python perf/ask_load.py            1, 4, 16 and 32 people at the same time, 200 questions each

It measures Atlas's own code (sign-in check, limits, search in memory, checks, answer). Not measured: Postgres, the search model,
an AI model, the network, or the small processor of the free plan.
"""
from __future__ import annotations

import asyncio
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "ai"), str(ROOT / "ai/tests")]

import httpx  # noqa: E402
from atlas_ai.service.config import Settings  # noqa: E402
from test_service_support import AUD, ISS, LEAVE_Q, make_env  # noqa: E402


async def level(app, headers: dict, people: int, total: int) -> tuple[int, float, float, float]:
    times, bad, left = [], 0, iter(range(total))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://atlas.test") as c:
        async def person() -> None:
            nonlocal bad
            for _ in left:
                t0 = time.perf_counter()
                r = await c.post("/v1/ask", json={"question": LEAVE_Q}, headers=headers)
                times.append((time.perf_counter() - t0) * 1000)
                bad += r.status_code != 200
        t0 = time.perf_counter()
        await asyncio.gather(*(person() for _ in range(people)))
        took = time.perf_counter() - t0
    return bad, statistics.median(times), statistics.quantiles(times, n=20)[-1], total / took


def main() -> int:
    env = make_env(settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, ask_per_minute=1_000_000))
    print("| People at once | Failed | Median ms | p95 ms | Questions per second |\n|---|---|---|---|---|")
    failed = 0
    for people in (1, 4, 16, 32):
        bad, mid, p95, rate = asyncio.run(level(env.client.app, env.h(), people, 200))
        failed += bad
        print(f"| {people} | {bad} | {mid:.1f} | {p95:.1f} | {rate:.0f} |")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
