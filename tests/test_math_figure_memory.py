#!/usr/bin/env python3
"""
Regression tests for:
1. Mathematical Equation Intelligence (extraction, cross-refs, symbol dict, SymPy verification)
2. Scientific Figure & Table Context Extraction across disciplines
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from test_pdf_processor import make_text_pdf  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../python"))
import math_and_figure  # noqa: E402


class TestMathAndFigure(unittest.TestCase):
    def setUp(self):
        self.temp_files = []

    def tearDown(self):
        for p in self.temp_files:
            if os.path.exists(p):
                os.unlink(p)

    def test_equation_extraction_theorems_and_symbols(self):
        pages = [
            [
                (72, 740, 12, "Definition 1. A spectral filter is bounded if ||H|| <= 1."),
                (72, 710, 10, "E(x) = sum_i w_i * x_i + b  (1)"),
                (72, 680, 10, "From Eq. (1), we observe linear dependence on w_i."),
                (72, 650, 12, "Theorem 1. Under Assumption 1, the loss converges at rate O(1/T)."),
            ]
        ]
        pdf_path = make_text_pdf(pages)
        self.temp_files.append(pdf_path)

        res = math_and_figure.extract_equations_and_theorems(pdf_path)
        self.assertTrue(res["ok"])
        self.assertGreaterEqual(len(res["equations"]), 1)
        self.assertEqual(res["equations"][0]["number"], "1")
        self.assertGreaterEqual(len(res["theorems"]), 2)
        self.assertEqual(res["crossRefs"][0]["targetEq"], "1")
        sym_names = {s["symbol"] for s in res["symbolDictionary"]}
        self.assertIn("w_i", sym_names)

    def test_sympy_symbolic_verification_and_disclaimer(self):
        # True algebraic identity in LaTeX
        res_ok = math_and_figure.verify_equation_symbolic(
            r"\frac{x^2 - 1}{x - 1} = x + 1",
            substitutions={"x": 4},
        )
        self.assertTrue(res_ok["ok"])
        self.assertEqual(res_ok["verificationType"], "symbolic_algebraic")
        self.assertTrue(res_ok["symbolicEquivalent"])
        self.assertAlmostEqual(res_ok["numericCheck"]["absDiff"], 0.0)
        self.assertIn("NOT a formal proof verification", res_ok["disclaimer"])

        # False algebraic identity
        res_bad = math_and_figure.verify_equation_symbolic("(a + b)^2 = a^2 + b^2")
        self.assertTrue(res_bad["ok"])
        self.assertFalse(res_bad["symbolicEquivalent"])

    def test_figure_and_table_context_across_disciplines(self):
        pages = [
            [
                (72, 740, 10, "As shown in Figure 1, the fluorescence intensity peaks at 520 nm in cell cultures."),
                (72, 700, 10, "Figure 1: Emission spectrum of GFP variants across pH 5.5 to 8.0."),
                (72, 650, 10, "Table 1 summarizes the thermodynamic stability metrics."),
                (72, 620, 10, "Table 1: Gibbs free energy (kcal/mol) for wild-type and mutant proteins."),
            ]
        ]
        pdf_path = make_text_pdf(pages)
        self.temp_files.append(pdf_path)

        res = math_and_figure.extract_figure_context(pdf_path, 1, "Explain Figure 1")
        self.assertTrue(res["ok"])
        labels = {c["label"] for c in res["captions"]}
        self.assertIn("Figure 1", labels)
        self.assertIn("Table 1", labels)
        self.assertGreaterEqual(len(res["referencingParagraphs"]), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
