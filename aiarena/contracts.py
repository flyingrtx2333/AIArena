"""Structural interfaces at the game boundary. Game-specific state stays opaque."""

from collections.abc import Collection
from sqlite3 import Connection
from threading import Condition
from typing import Protocol, runtime_checkable


@runtime_checkable
class Replay(Protocol):
    def frame(self, mid: int, turn: int) -> dict: ...
    def calls(self, mid: int, after: int = 0) -> list[dict]: ...


@runtime_checkable
class GameRuntime(Replay, Protocol):
    lock: Condition
    status: dict

    @property
    def db(self) -> Connection: ...

    def start(self) -> None: ...
    def close(self) -> None: ...
    def control(self, body: dict) -> None: ...
    def status_payload(self) -> dict: ...
    def active_id(self) -> int | None: ...
    def match_info(self, mid: int) -> dict: ...


@runtime_checkable
class Timeline(Protocol):
    def timeline(self, mid: int, turn: int | None) -> dict | list[dict]: ...


@runtime_checkable
class Counterplay(Protocol):
    def variants(self, mid: int, day: int, seat: str, index: int, dest: int, tactic: str) -> dict: ...


@runtime_checkable
class RoomAgent(Protocol):
    """Return a game answer and an optional record for model metering."""

    def bot(self, state: dict, task: tuple, models: dict) -> tuple[object, dict | None]: ...


@runtime_checkable
class RoomGame(RoomAgent, Protocol):
    """Implemented by each room module. Optional actions live in multiplayer.py."""

    title: str
    sizes: tuple[int, ...]
    paced: Collection[str]

    def begin(self, seats: list[str]) -> dict: ...
    def pending(self, state: dict, answers: dict) -> dict: ...
    def prompt(self, state: dict, task: tuple) -> dict: ...
    def human(self, state: dict, task: tuple, choice: str, text: str) -> object: ...
    def resolve(self, state: dict, answers: dict) -> dict: ...
    def view(self, state: dict, seat: str) -> dict: ...
