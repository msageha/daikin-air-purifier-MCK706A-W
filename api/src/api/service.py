import asyncio
from collections.abc import Callable
from typing import Any

from daikin import DaikinClient


class DaikinService:
    """
    同期の DaikinClient を event loop から使うためのラッパー。

    DaikinClient は requests.Session を共有していて並行利用できないので、
    呼び出しを lock で直列化して worker thread で実行する。lock は待ち始めた順に渡る。
    """

    def __init__(self, client: DaikinClient) -> None:
        self.client = client
        self._lock = asyncio.Lock()
        self._pending_reads: dict[Callable[[], object], asyncio.Task[Any]] = {}

    async def write[**P, T](
        self, fn: Callable[P, T], *args: P.args, **kwargs: P.kwargs
    ) -> T:
        """
        本体の状態を変えうる fn を、run() と同じく直列化して実行する。

        呼び出した後の read() は、この呼び出しより前に始まった読み取りの結果を共有しない。
        fn の実行が始まっていれば、呼び出し元が完了を待たずに (期限切れ等で) 状態を読み直しても、fn の後の状態が返る。
        """
        self._pending_reads.clear()
        return await self.run(fn, *args, **kwargs)

    async def read[T](self, fn: Callable[[], T]) -> T:
        """
        本体の状態を読むだけの fn を実行し、同じ fn が lock 待ちか実行中なら、その結果を共有する。

        共有するのは、最後の write() の呼び出しより後に始まった読み取りだけなので、write() を呼んだ後に
        呼べば、その write() を受け付ける前に始まった読み取りの結果は返らない。fn は本体の状態を変えないこと。

        fn は == で比べるので、`client.air_status` のような bound method を渡す
        (呼び出しごとに作る lambda は共有されない)。
        """
        if (task := self._pending_reads.get(fn)) is None:
            task = asyncio.create_task(self._read_once(fn))
            task.add_done_callback(_retrieve_exception)
            self._pending_reads[fn] = task
        # 呼び出し元の 1 つが cancel されても、結果を待つほかの呼び出し元の読み取りは止めない。
        return await asyncio.shield(task)

    async def run[**P, T](
        self, fn: Callable[P, T], *args: P.args, **kwargs: P.kwargs
    ) -> T:
        """fn を、ほかの呼び出しと重ならないよう worker thread で実行する。読み取りの共有には関わらない。"""
        await self._lock.acquire()
        work = asyncio.ensure_future(asyncio.to_thread(fn, *args, **kwargs))

        # 呼び出し元が cancel されても worker thread は fn を実行し続けるので、lock は呼び出し元ではなく fn の完了で放す。
        # 呼び出し元で放すと、次の呼び出しが Session を並行に使い、write() の後の read() が fn の前の状態を返す。
        work.add_done_callback(lambda _: self._lock.release())
        work.add_done_callback(_retrieve_exception)
        return await asyncio.shield(work)

    async def _read_once[T](self, fn: Callable[[], T]) -> T:
        try:
            return await self.run(fn)
        finally:
            # write() が共有を切った後は、同じ fn の後続の読み取りが別の task で登録されている。
            if self._pending_reads.get(fn) is asyncio.current_task():
                del self._pending_reads[fn]


def _retrieve_exception(done: asyncio.Future[Any]) -> None:
    # 待つ呼び出し元が全て cancel された後の例外は届け先が無いので、回収して asyncio の未回収の警告を出さない。
    if not done.cancelled():
        done.exception()
