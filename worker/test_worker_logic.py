import unittest
from timeline_math import TimelineValidationError, compute_timeline_plan, seconds_to_frames
from srt_utils import SrtValidationError, parse_and_validate_srt


class WorkerLogicTests(unittest.TestCase):
    def test_prompt_timeline_example(self):
        plan = compute_timeline_plan(
            intro_duration_sec=90,
            main_audio_duration_sec=240,
            conclusion_duration_sec=60,
        )
        self.assertEqual(plan.middle_image_start_sec, 90)
        self.assertEqual(plan.middle_image_duration_sec, 150)
        self.assertEqual(plan.conclusion_start_sec, 240)
        self.assertEqual(plan.final_video_duration_sec, 300)
        self.assertEqual(seconds_to_frames(150, 30), 4500)

    def test_audio_shorter_than_intro_raises(self):
        with self.assertRaises(TimelineValidationError):
            compute_timeline_plan(90, 60, 60)

    def test_srt_preserves_text_and_rejects_bad_timestamps(self):
        cues = parse_and_validate_srt(
            "1\n00:00:01,000 --> 00:00:04,000\nAyodhya assembly\n"
        )
        self.assertEqual(len(cues), 1)
        self.assertEqual(cues[0].text, "Ayodhya assembly")

        with self.assertRaises(SrtValidationError):
            parse_and_validate_srt("1\n00:00:05,000 --> 00:00:02,000\nInvalid\n")


if __name__ == "__main__":
    unittest.main()
