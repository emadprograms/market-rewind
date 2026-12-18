"""Lake queries must not block the event loop.

Each lake call is a synchronous DuckDB query. Run inline in an async handler, one request
blocked every other, so the requests a session start fires in parallel (session bars, each
chart's candles, each symbol's tick pages) were served one after another. Measured on the real
lake: a 7-request session-load batch took 2.65s serialized and 1.68s with the query pool.
"""
from __future__ import annotations

import asyncio
import time
import unittest

from aiohttp.test_utils import TestClient, TestServer

from backend.streaming_service.server import StreamingApp

QUERY_SECONDS = 0.4


class _SlowLake:
    """Stands in for DuckDBService: every query blocks its thread, like a real DuckDB call."""

    def query_candles(self, **_kwargs):
        time.sleep(QUERY_SECONDS)
        return [{"time": "2026-12-16 14:30:00", "open": 1, "high": 1, "low": 1, "close": 1, "volume": 1}]

    def query_ticks(self, **_kwargs):
        time.sleep(QUERY_SECONDS)
        return []


class TestQueryConcurrency(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.client = TestClient(TestServer(StreamingApp(_SlowLake()).app))
        await self.client.start_server()

    async def asyncTearDown(self) -> None:
        await self.client.close()

    async def test_parallel_requests_overlap(self) -> None:
        started = time.perf_counter()
        responses = await asyncio.gather(
            self.client.get("/api/streaming/candles", params={"symbol": "AAPL", "tf": "1m"}),
            self.client.get("/api/streaming/candles", params={"symbol": "NVDA", "tf": "1m"}),
            self.client.get("/api/ticks", params={"symbol": "AAPL"}),
        )
        elapsed = time.perf_counter() - started
        for response in responses:
            self.assertEqual(response.status, 200)
        # Serialized, three blocking queries take >= 3 * 0.4s. Overlapped, about one.
        self.assertLess(elapsed, 2 * QUERY_SECONDS, f"requests were serialized ({elapsed:.2f}s)")


if __name__ == "__main__":
    unittest.main()
