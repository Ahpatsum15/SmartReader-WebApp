#!/usr/bin/env python3
"""
Tests for Paper-Aware RAG system:
1. Structure-aware chunking (page numbers, section titles, metadata preserved)
2. Known-answer retrieval relevance & exact page/section citation accuracy
3. Hybrid BM25 + semantic + re-ranking behavior
4. Resistance to unsupported questions (unrelated queries return empty passages)
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from test_pdf_processor import make_text_pdf  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../python"))
import paper_rag  # noqa: E402


class TestPaperRag(unittest.TestCase):
    def setUp(self):
        self.temp_files = []

    def tearDown(self):
        for p in self.temp_files:
            if os.path.exists(p):
                os.unlink(p)

    def _create_sample_paper(self):
        pages = [
            [
                (72, 745, 18, "Sparse Spectral Transformers"),
                (72, 720, 11, "Jane Doe, John Smith"),
                (72, 695, 12, "Abstract"),
                (72, 678, 10, "We introduce Sparse Spectral Transformers for efficient long-context modeling."),
                (72, 645, 13, "1. Introduction"),
                (72, 625, 10, "Standard self-attention scales quadratically with sequence length."),
            ],
            [
                (72, 740, 13, "2. Methodology"),
                (72, 720, 10, "We train using the AdamW optimizer with learning rate 3e-4 and cosine decay."),
                (72, 698, 10, "Spectral gating replaces dense key-value attention matrices with block FFTs."),
            ],
            [
                (72, 740, 13, "3. Experiments"),
                (72, 720, 10, "Evaluations on CIFAR-100 and WikiText-103 show 94.2% top-1 accuracy."),
                (72, 698, 10, "Memory usage drops by 42% compared to standard FlashAttention baselines."),
            ],
            [
                (72, 740, 13, "4. Conclusion"),
                (72, 720, 10, "A primary limitation is reduced performance on sequences shorter than 64 tokens."),
            ],
        ]
        pdf_path = make_text_pdf(
            pages,
            metadata={"/Title": "Sparse Spectral Transformers", "/Author": "Jane Doe, John Smith"},
        )
        self.temp_files.append(pdf_path)
        return pdf_path

    def test_index_preserves_pages_and_sections(self):
        pdf_path = self._create_sample_paper()
        idx = paper_rag.build_index(pdf_path)
        self.assertTrue(idx["ok"])
        self.assertGreaterEqual(idx["chunkCount"], 4)
        sections = {c["section"] for c in idx["chunks"]}
        self.assertTrue(any("Methodology" in s for s in sections))
        self.assertTrue(any("Experiments" in s for s in sections))
        self.assertTrue(any("Conclusion" in s for s in sections))

    def test_known_answer_retrieval_and_citation_accuracy(self):
        pdf_path = self._create_sample_paper()
        idx = paper_rag.build_index(pdf_path)

        # Question 1: Optimizer & learning rate -> Page 2, 2. Methodology
        res1 = paper_rag.retrieve(idx, "What optimizer and learning rate were used?", top_k=3)
        self.assertGreater(len(res1), 0)
        self.assertEqual(res1[0]["page"], 2)
        self.assertIn("Methodology", res1[0]["section"])
        self.assertIn("AdamW", res1[0]["text"])

        # Question 2: Dataset & accuracy -> Page 3, 3. Experiments
        res2 = paper_rag.retrieve(idx, "What accuracy was achieved on CIFAR-100?", top_k=3)
        self.assertGreater(len(res2), 0)
        self.assertEqual(res2[0]["page"], 3)
        self.assertIn("Experiments", res2[0]["section"])
        self.assertIn("94.2%", res2[0]["text"])

        # Question 3: Limitations -> Page 4, 4. Conclusion
        res3 = paper_rag.retrieve(idx, "What is the main limitation of the approach?", top_k=3)
        self.assertGreater(len(res3), 0)
        self.assertEqual(res3[0]["page"], 4)
        self.assertIn("Conclusion", res3[0]["section"])

    def test_unsupported_question_returns_no_spurious_passages(self):
        pdf_path = self._create_sample_paper()
        idx = paper_rag.build_index(pdf_path)

        res = paper_rag.retrieve(idx, "What was the clinical trial dosage in zebrafish embryos?", top_k=3)
        self.assertEqual(len(res), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
