import asyncio
from collections.abc import Callable

from fastapi.concurrency import run_in_threadpool


async def run_stoppable[**P, T](func: Callable[P, T], *args: P.args, **kwargs: P.kwargs) -> T:
    """run_in_threadpool for slow work that a Stop must be able to interrupt.

    From anyio 4.17 a cancelled run_in_threadpool only returns once its thread has finished, so the caller's `finally`,
    which is what tells the thread to stop, would never be reached in time. Shielded, the caller is cancelled at once."""
    return await asyncio.shield(asyncio.ensure_future(run_in_threadpool(func, *args, **kwargs)))
