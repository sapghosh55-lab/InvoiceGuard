"""In-memory async pub/sub broadcaster for Server-Sent Events (SSE)."""

import asyncio
from collections import deque
from datetime import datetime, timezone
import json
from typing import Any, Optional


class EventBroadcaster:
    """Broadcast real-time invoice audit lifecycle events to connected SSE clients."""

    def __init__(self, history_limit: int = 20) -> None:
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._history: deque[dict[str, Any]] = deque(maxlen=history_limit)
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Bind the running asyncio event loop for thread-safe publishes."""
        self._loop = loop

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        """Register a new subscriber queue."""
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        """Remove a subscriber queue on client disconnect."""
        self._subscribers.discard(queue)

    def recent_events(self) -> list[dict[str, Any]]:
        """Return a snapshot of recent broadcast events."""
        return list(self._history)

    def _enqueue(self, event: dict[str, Any]) -> None:
        self._history.appendleft(event)
        stale: list[asyncio.Queue[dict[str, Any]]] = []
        for queue in list(self._subscribers):
            try:
                if queue.full():
                    queue.get_nowait()
                queue.put_nowait(event)
            except Exception:
                stale.append(queue)
        for queue in stale:
            self._subscribers.discard(queue)

    async def publish(self, event_type: str, data: dict[str, Any]) -> dict[str, Any]:
        """Publish an event to all connected subscribers."""
        if self._loop is None:
            self._loop = asyncio.get_running_loop()

        envelope: dict[str, Any] = {
            "id": f"{event_type}-{int(datetime.now(timezone.utc).timestamp() * 1000)}",
            "type": event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": data,
        }
        self._enqueue(envelope)
        return envelope

    def publish_threadsafe(self, event_type: str, data: dict[str, Any]) -> None:
        """Publish an event safely from synchronous or worker-thread contexts."""
        envelope: dict[str, Any] = {
            "id": f"{event_type}-{int(datetime.now(timezone.utc).timestamp() * 1000)}",
            "type": event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": data,
        }
        if self._loop and self._loop.is_running():
            self._loop.call_soon_threadsafe(self._enqueue, envelope)
        else:
            self._enqueue(envelope)


broadcaster = EventBroadcaster()


def format_sse_data(event: dict[str, Any]) -> str:
    """Serialize an event dictionary into an SSE data frame."""
    return f"data: {json.dumps(event)}\n\n"
