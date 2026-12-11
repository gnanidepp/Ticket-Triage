import threading
import time
from fastapi import HTTPException, Request


class SlidingWindowLimiter:
    def __init__(self, max_requests: int, window_seconds: int, message: str):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.message = message
        self._lock = threading.Lock()
        self._hits: dict[str, list[float]] = {}

    def check(self, request: Request) -> None:
        if getattr(request.app.state, "disable_rate_limit", False):
            return

        client_ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            timestamps = [t for t in self._hits.get(client_ip, []) if t > cutoff]
            if len(timestamps) >= self.max_requests:
                oldest = timestamps[0]
                retry_after = max(1, int(self.window_seconds - (now - oldest) + 0.999))
                self._hits[client_ip] = timestamps
                raise HTTPException(
                    status_code=429,
                    detail=self.message,
                    headers={"Retry-After": str(retry_after)},
                )
            timestamps.append(now)
            self._hits[client_ip] = timestamps

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


general_limiter = SlidingWindowLimiter(
    max_requests=120,
    window_seconds=60,
    message="Too many requests. Please wait a moment and try again.",
)

ai_limiter = SlidingWindowLimiter(
    max_requests=30,
    window_seconds=60,
    message="AI triage rate limit reached. Please pause briefly before submitting more tickets.",
)
