"""A provider's reply stream that one thread may close while another is still reading it."""

import socket
import threading


class SafeStream:
    """Wraps the SDK's stream, whose own close() frees the socket's file descriptor at once, even under a blocked reader.

    The system then hands that number to the next file opened, which on Stop is the SQLite database (the partial reply is
    saved right after the close). The reader woke up on it, took the database header for a TLS record and wrote a TLS alert
    into the file. So a close() during a read only shuts the connection down, which wakes the reader and keeps the number
    taken; the reader closes the stream on its way out.
    """

    def __init__(self, stream):
        self._stream = stream
        self._chunks = None
        self._lock = threading.Lock()
        self._reading = False
        self._closing = False

    def __iter__(self):
        return self

    def __next__(self):
        with self._lock:
            if self._closing:
                raise StopIteration
            self._reading = True
        try:
            if self._chunks is None:
                self._chunks = iter(self._stream)
            return next(self._chunks)
        finally:
            with self._lock:
                self._reading = False
                closing = self._closing
            if closing:
                self._stream.close()

    def close(self) -> None:
        with self._lock:
            if self._closing:
                return
            self._closing = True
            if self._reading:
                self._wake_reader()
                return
        self._stream.close()

    def _wake_reader(self) -> None:
        # Without a socket to be found, the reader still closes the stream, only later: at the next chunk or the read timeout.
        extensions = getattr(getattr(self._stream, "response", None), "extensions", None) or {}
        network = extensions.get("network_stream")
        sock = network.get_extra_info("socket") if network else None
        if sock is None:
            return
        try:
            # Not sock.shutdown(): on an SSLSocket that also drops the TLS state the reader is using.
            socket.socket.shutdown(sock, socket.SHUT_RDWR)
        except OSError:
            pass  # the other side was faster
