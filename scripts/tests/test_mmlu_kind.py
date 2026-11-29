"""Tests for mmlu_kind: which benchmark a row's mmlu_score is. Run from the repo root:

    python3 -m unittest discover -s scripts/tests
"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "models"))

from model_script_utils import MMLU_KINDS, mmlu_kind_for, validate_model_entry  # noqa: E402
from update_model_stats import apply_scores  # noqa: E402

ENTRY = {
    "id": "qwen3.5-27b-q4", "name": "Qwen3.5 27B", "params_b": 27.78, "quantization": "Q4_K_M",
    "weight_gb": 15.59, "gguf_repo": "unsloth/Qwen3.5-27B-GGUF", "gguf_shards": 1,
    "kv_per_1k_gb": 0.061, "max_context_k": 256, "layers": 64, "mmlu_score": 86.1, "mmlu_kind": "pro",
    "swe_bench_score": None, "features": ["vision"], "notes": "n",
}


def errors_for(**over):
    return [e for e in validate_model_entry({**ENTRY, **over}) if "mmlu_kind" in e]


class MmluKindTest(unittest.TestCase):
    def test_new_scores_are_pro(self):
        # add_model.py --mmlu and update_model_stats.py take MMLU-Pro only
        self.assertEqual(mmlu_kind_for(70.8), "pro")
        self.assertEqual(mmlu_kind_for(0), "pro")
        self.assertIsNone(mmlu_kind_for(None))

    def test_every_kind_is_valid_with_a_score(self):
        for kind in MMLU_KINDS:
            with self.subTest(kind=kind):
                self.assertEqual(errors_for(mmlu_kind=kind), [])

    def test_a_score_needs_a_kind(self):
        self.assertTrue(errors_for(mmlu_kind=None))
        self.assertTrue(errors_for(mmlu_kind="redux"))

    def test_no_score_means_no_kind(self):
        self.assertEqual(errors_for(mmlu_score=None, mmlu_kind=None), [])
        self.assertTrue(errors_for(mmlu_score=None, mmlu_kind="pro"))

    def test_variants_must_agree(self):
        sibling = {**ENTRY, "id": "qwen3.5-27b-q8", "quantization": "Q8_0", "weight_gb": 28.6, "mmlu_kind": "original"}
        errors = validate_model_entry(ENTRY, [sibling])
        self.assertTrue(any("mmlu_kind" in e for e in errors))


class ApplyScoresTest(unittest.TestCase):
    def rows(self):
        return [
            {"id": "a-q4", "name": "A", "mmlu_score": 86.0, "mmlu_kind": "original", "swe_bench_score": None},
            {"id": "a-q8", "name": "A", "mmlu_score": 86.0, "mmlu_kind": "original", "swe_bench_score": None},
            {"id": "b-q4", "name": "B", "mmlu_score": None, "mmlu_kind": None, "swe_bench_score": None},
        ]

    def test_setting_mmlu_marks_every_variant_pro(self):
        rows = self.rows()
        apply_scores(rows, {"A": {"mmlu_score": 71.1}})
        self.assertEqual([(r["mmlu_score"], r["mmlu_kind"]) for r in rows[:2]], [(71.1, "pro")] * 2)
        self.assertEqual((rows[2]["mmlu_score"], rows[2]["mmlu_kind"]), (None, None))

    def test_clearing_mmlu_clears_the_kind(self):
        rows = self.rows()
        apply_scores(rows, {"A": {"mmlu_score": None}})
        self.assertEqual([r["mmlu_kind"] for r in rows[:2]], [None, None])

    def test_swe_only_leaves_the_kind(self):
        rows = self.rows()
        changes = apply_scores(rows, {"A": {"swe_bench_score": 40.0}})
        self.assertEqual(rows[0]["mmlu_kind"], "original")
        self.assertEqual(len(changes), 2)


if __name__ == "__main__":
    unittest.main()
