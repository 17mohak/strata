"""Stand-ins for Modal: a store with the same promises as modal.Dict, and a module that records how it was used."""
from __future__ import annotations

import random
import sys
import threading
import time
import types


class FakeDict:
    """`put(skip_if_exists=True)` is atomic, as in Modal's single server-side request. Everything else can interleave."""

    def __init__(self, jitter: float = 0.0):
        self.data: dict = {}
        self.broken: set[str] = set()          # names of methods that fail
        self._lock, self._jitter = threading.Lock(), jitter

    def _pause(self, method: str) -> None:
        if method in self.broken:
            raise ConnectionError(f"{method} failed")
        if self._jitter:
            time.sleep(random.uniform(0, self._jitter))

    def get(self, key, default=None):
        self._pause("get")
        return self.data.get(key, default)

    def put(self, key, value, *, skip_if_exists=False):
        self._pause("put")
        with self._lock:
            if skip_if_exists and key in self.data:
                return False
            self.data[key] = value
            return True

    def pop(self, key, default=None):
        self._pause("pop")
        with self._lock:
            return self.data.pop(key, default)

    def keys(self):
        self._pause("keys")
        with self._lock:
            return iter(list(self.data))


class Clock:
    def __init__(self, at: float):
        self.at = at

    def __call__(self) -> float:
        return self.at


class FakeFunction:
    def __init__(self, function, options, modal):
        self.function, self.options, self._modal = function, options, modal

    def spawn(self, *args):
        call = types.SimpleNamespace(object_id=f"fc-{len(self._modal.spawned)}")
        self._modal.spawned.append((self.function.__name__, args, call.object_id))
        return call


class _Anything:
    """An image: every method returns another one and is noted down."""

    def __init__(self, steps=()):
        self.steps = steps

    def __getattr__(self, name):
        return lambda *args, **options: _Anything((*self.steps, (name, args, options)))


def install_modal(folder) -> types.ModuleType:
    """Puts a fake `modal` in place. Must run before cloud.app is imported."""
    modal = types.ModuleType("modal")
    modal.spawned, modal.cancelled, modal.commits, modal.functions = [], [], [], {}
    modal.store = FakeDict()

    class App:
        def __init__(self, name):
            self.name = name

        def function(self, **options):
            def wrap(function):
                modal.functions[function.__name__] = FakeFunction(function, options, modal)
                return modal.functions[function.__name__]
            return wrap

        def local_entrypoint(self):
            return lambda function: function

    volume = types.SimpleNamespace(commit=lambda: modal.commits.append(1), reload=lambda: None)
    modal.App = App
    modal.Secret = types.SimpleNamespace(from_name=lambda name, **o: (name, o))
    modal.Volume = types.SimpleNamespace(from_name=lambda name, **o: volume)
    modal.Dict = types.SimpleNamespace(from_name=lambda name, **o: modal.store)
    modal.Image = types.SimpleNamespace(debian_slim=lambda **o: _Anything((("debian_slim", (), o),)))
    modal.Period = lambda **o: o
    modal.concurrent = lambda **o: lambda function: function
    modal.asgi_app = lambda **o: lambda function: function
    modal.FunctionCall = types.SimpleNamespace(
        from_id=lambda call: types.SimpleNamespace(cancel=lambda: modal.cancelled.append(call)))
    sys.modules["modal"] = modal
    return modal
