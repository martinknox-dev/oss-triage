"""Command input bar widget."""

from __future__ import annotations

from textual.message import Message
from textual.widget import Widget
from textual.widgets import Input


class CommandBar(Widget):
    """Bottom input bar supporting planned intent or commands (/plan, /check, /audit)."""

    class CommandSubmitted(Message):
        def __init__(self, command: str) -> None:
            super().__init__()
            self.command = command

    def compose(self):
        yield Input(
            placeholder="Type planned task or command: /plan <text>  |  /check <issue-or-url>  |  /audit",
            id="cmd-input",
        )

    async def on_input_submitted(self, event: Input.Submitted) -> None:
        cmd = event.value.strip()
        if cmd:
            await self.execute_command(cmd)
            event.input.value = ""

    async def execute_command(self, command: str) -> None:
        self.post_message(self.CommandSubmitted(command))
        if hasattr(self.app, "handle_slash_command"):
            await self.app.handle_slash_command(command)
