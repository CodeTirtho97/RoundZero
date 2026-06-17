"""WebSocket message shapes for the DSA round.

STT and TTS run in the browser (Task 5) — the server exchanges TEXT only:
the candidate's transcribed turns in, the interviewer's spoken text out.

Client -> server:
  {"type": "user_message", "text": "..."}            transcribed candidate turn
  {"type": "code_update", "language": "...", "code": "..."}   editor snapshot (~5s)
  {"type": "ping"}

Server -> client:
  {"type": "agent_message", "text": "...", "final": false}   interviewer reply (TTS)
  {"type": "hint", "text": "..."}                            proactive nudge (TTS)
  {"type": "error", "text": "..."}
  {"type": "pong"}
"""
from typing import Literal

from pydantic import BaseModel


class UserMessageIn(BaseModel):
    type: Literal["user_message"]
    text: str


class CodeUpdateIn(BaseModel):
    type: Literal["code_update"]
    language: str = ""
    code: str = ""
