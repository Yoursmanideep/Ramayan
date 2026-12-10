from dataclasses import dataclass


class TimelineValidationError(ValueError):
    """Raised when mandatory timeline duration rules are violated."""


@dataclass(frozen=True)
class TimelinePlan:
    intro_start_sec: float
    intro_duration_sec: float
    middle_image_start_sec: float
    middle_image_duration_sec: float
    conclusion_start_sec: float
    conclusion_duration_sec: float
    main_audio_start_sec: float
    main_audio_duration_sec: float
    final_video_duration_sec: float
    layer_start_sec: float = 0.0
    layer_duration_sec: float = 0.0


def compute_timeline_plan(
    intro_duration_sec: float,
    main_audio_duration_sec: float,
    conclusion_duration_sec: float,
) -> TimelinePlan:
    if intro_duration_sec < 0 or conclusion_duration_sec < 0:
        raise TimelineValidationError("Intro and conclusion durations must be non-negative.")
    if main_audio_duration_sec <= 0:
        raise TimelineValidationError("Main audio duration must be greater than 0 seconds.")
    if main_audio_duration_sec < intro_duration_sec:
        raise TimelineValidationError(
            f"Main audio duration ({main_audio_duration_sec:.2f}s) is shorter than intro "
            f"duration ({intro_duration_sec:.2f}s). Stopping to avoid invalid timeline."
        )
    if main_audio_duration_sec == intro_duration_sec:
        raise TimelineValidationError(
            "Main audio duration equals intro duration, leaving 0s for replacement image."
        )

    middle_image_duration_sec = round(main_audio_duration_sec - intro_duration_sec, 3)
    final_video_duration_sec = round(main_audio_duration_sec + conclusion_duration_sec, 3)

    return TimelinePlan(
        intro_start_sec=0.0,
        intro_duration_sec=intro_duration_sec,
        middle_image_start_sec=intro_duration_sec,
        middle_image_duration_sec=middle_image_duration_sec,
        conclusion_start_sec=main_audio_duration_sec,
        conclusion_duration_sec=conclusion_duration_sec,
        main_audio_start_sec=0.0,
        main_audio_duration_sec=main_audio_duration_sec,
        final_video_duration_sec=final_video_duration_sec,
        layer_start_sec=intro_duration_sec,
        layer_duration_sec=middle_image_duration_sec,
    )


def seconds_to_frames(seconds: float, fps: float) -> int:
    return max(0, int(round(seconds * fps)))
