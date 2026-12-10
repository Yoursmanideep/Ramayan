import re
from dataclasses import dataclass
from typing import List

SRT_TIME_RE = re.compile(r"^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$")


class SrtValidationError(ValueError):
    """Raised when an SRT file fails strict timestamp or structure checks."""


@dataclass(frozen=True)
class SrtCue:
    index: int
    start_ms: int
    end_ms: int
    text: str


def _parse_ts_ms(raw: str) -> int:
    match = SRT_TIME_RE.match(raw.strip())
    if not match:
        raise SrtValidationError(f"Malformed SRT timestamp: {raw!r}")
    hours, minutes, seconds, millis = map(int, match.groups())
    if minutes > 59 or seconds > 59:
        raise SrtValidationError(f"Out-of-range SRT timestamp: {raw!r}")
    return ((hours * 3600 + minutes * 60 + seconds) * 1000) + millis


def parse_and_validate_srt(raw_text: str) -> List[SrtCue]:
    normalized = raw_text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        raise SrtValidationError("SRT subtitle file is empty.")

    blocks = re.split(r"\n{2,}", normalized)
    cues: List[SrtCue] = []
    for block_idx, block in enumerate(blocks, start=1):
        lines = [line.rstrip() for line in block.split("\n")]
        if len(lines) < 3:
            raise SrtValidationError(f"Cue block #{block_idx} is incomplete.")
        try:
            cue_index = int(lines[0].strip())
        except ValueError as exc:
            raise SrtValidationError(f"Invalid cue index at block #{block_idx}.") from exc

        parts = lines[1].split("-->")
        if len(parts) != 2:
            raise SrtValidationError(f"Cue #{cue_index} has invalid timestamp separator.")

        start_ms = _parse_ts_ms(parts[0])
        end_ms = _parse_ts_ms(parts[1].strip().split()[0])
        if end_ms <= start_ms:
            raise SrtValidationError(
                f"Cue #{cue_index} end time must be strictly after start time."
            )

        text = "\n".join(lines[2:]).strip()
        if not text:
            raise SrtValidationError(f"Cue #{cue_index} contains empty subtitle text.")

        cues.append(SrtCue(index=cue_index, start_ms=start_ms, end_ms=end_ms, text=text))

    return cues
