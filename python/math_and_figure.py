#!/usr/bin/env python3
"""
Mathematical Equation Intelligence (SymPy + cross-ref + symbol dictionary)
and Scientific Figure/Table Context Extractor for Smart Reader.
"""

import json
import os
import re
import sys
import sympy as sp
from sympy.parsing.sympy_parser import (
    parse_expr,
    standard_transformations,
    implicit_multiplication_application,
    convert_xor,
)

sys.path.insert(0, os.path.dirname(__file__))
import pdf_processor  # noqa: E402


EQ_NUMBER_RE = re.compile(r"\((\d+(?:\.\d+)?)\)\s*$")
MATH_CHAR_RE = re.compile(r"[=+\-*/^_{}\[\]()<>≤≥≠≈∈∉∑∏∫∂∇√α-ωΑ-Ω]")
EQ_REF_RE = re.compile(r"\b(?:Eqs?\.?|Equations?)\s*\((\d+(?:\.\d+)?)\)", re.IGNORECASE)
THEOREM_DEF_RE = re.compile(
    r"^(Definition|Theorem|Lemma|Proposition|Corollary|Assumption)\s+(\d+(?:\.\d+)?)\b[.:]?\s*(.*)",
    re.IGNORECASE,
)
CAPTION_RE = re.compile(
    r"^(Figure|Fig\.?|Table)\s+(\d+(?:\.\d+)?)\s*[:.\-—]\s*(.+)",
    re.IGNORECASE,
)

GREEK_NAMES = {
    "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "ε": "epsilon",
    "ζ": "zeta", "η": "eta", "θ": "theta", "λ": "lambda", "μ": "mu",
    "ν": "nu", "ξ": "xi", "π": "pi", "ρ": "rho", "σ": "sigma",
    "τ": "tau", "φ": "phi", "χ": "chi", "ψ": "psi", "ω": "omega",
    "Γ": "Gamma", "Δ": "Delta", "Θ": "Theta", "Λ": "Lambda", "Σ": "Sigma",
    "Φ": "Phi", "Ψ": "Psi", "Ω": "Omega",
}

LATEX_GREEK_RE = re.compile(
    r"\\(alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Sigma|Phi|Psi|Omega)\b"
)


def extract_symbols_from_text(expr_str):
    """Extract mathematical variable/symbol names from LaTeX or Unicode equation text."""
    symbols = set()
    # LaTeX Greek commands
    for m in LATEX_GREEK_RE.finditer(expr_str):
        symbols.add("\\" + m.group(1))
    # Unicode Greek
    for ch in expr_str:
        if ch in GREEK_NAMES:
            symbols.add(ch)
    # Strip LaTeX commands before scanning single-letter Latin variables
    cleaned = re.sub(r"\\[a-zA-Z]+", " ", expr_str)
    for m in re.finditer(r"\b([A-Za-z](?:_[A-Za-z0-9]+)?)\b", cleaned):
        tok = m.group(1)
        if tok not in {"sin", "cos", "tan", "exp", "log", "ln", "max", "min", "arg", "lim", "sum", "int"}:
            symbols.add(tok)
    return sorted(symbols)


def extract_equations_and_theorems(pdf_path, max_pages=80):
    """
    Scan PDF for numbered/displayed equations, definitions/theorems,
    cross-references, and build a symbol dictionary + consistency report.
    """
    from pypdf import PdfReader
    reader = PdfReader(pdf_path)
    total_pages = min(len(reader.pages), max_pages)

    equations = []
    theorems = []
    cross_refs = []
    symbol_usage = {}

    batch = 20
    for start in range(1, total_pages + 1, batch):
        end = min(total_pages, start + batch - 1)
        pages = pdf_processor.run_pdftotext_bbox(pdf_path, start, end)
        for idx, p in enumerate(pages):
            page_num = start + idx
            ordered = pdf_processor.sort_blocks_multicolumn(p["blocks"], p["width"])
            for b in ordered:
                text = b["text"].strip()
                if not text:
                    continue

                # Theorem / Definition detection
                first_line = text.splitlines()[0].strip()
                tm = THEOREM_DEF_RE.match(first_line)
                if tm:
                    theorems.append({
                        "kind": tm.group(1).capitalize(),
                        "number": tm.group(2),
                        "page": page_num,
                        "preview": text[:260],
                    })

                # Cross-reference detection
                for rm in EQ_REF_RE.finditer(text):
                    cross_refs.append({
                        "targetEq": rm.group(1),
                        "page": page_num,
                        "context": text[:180],
                    })

                # Line-level equation detection
                for line in text.splitlines():
                    ln = line.strip()
                    if len(ln) < 5 or len(ln) > 220:
                        continue
                    eq_num_m = EQ_NUMBER_RE.search(ln)
                    has_eq_sign = "=" in ln or "≤" in ln or "≥" in ln or "≈" in ln
                    math_hits = len(MATH_CHAR_RE.findall(ln))

                    if (eq_num_m and math_hits >= 2) or (has_eq_sign and math_hits >= 4 and len(ln.split()) <= 18):
                        eq_num = eq_num_m.group(1) if eq_num_m else None
                        syms = extract_symbols_from_text(ln)
                        for s in syms:
                            symbol_usage.setdefault(s, set()).add(page_num)
                        equations.append({
                            "id": f"eq-{len(equations) + 1}",
                            "number": eq_num,
                            "page": page_num,
                            "text": ln,
                            "symbols": syms,
                        })

    symbol_dict = [
        {"symbol": sym, "pages": sorted(list(pgs)), "occurrences": len(pgs)}
        for sym, pgs in sorted(symbol_usage.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    ]

    return {
        "ok": True,
        "equations": equations[:120],
        "theorems": theorems[:60],
        "crossRefs": cross_refs[:120],
        "symbolDictionary": symbol_dict[:80],
    }


def latex_to_sympy_friendly(expr_str):
    """Best-effort normalization of common LaTeX math into SymPy-parseable syntax."""
    s = expr_str.strip()
    s = s.replace("$", "")
    # \frac{a}{b} -> ((a)/(b))
    for _ in range(4):
        s = re.sub(r"\\frac\{([^{}]+)\}\{([^{}]+)\}", r"((\1)/(\2))", s)
    s = re.sub(r"\\sqrt\{([^{}]+)\}", r"sqrt(\1)", s)
    s = s.replace("\\cdot", "*").replace("\\times", "*")
    s = s.replace("\\left", "").replace("\\right", "")
    s = s.replace("{", "(").replace("}", ")")
    s = s.replace("^", "**")
    for g in GREEK_NAMES.values():
        s = s.replace("\\" + g, g)
    return s.strip()


SAFE_SYMPY_GLOBALS = {
    "__builtins__": {},
    "Symbol": sp.Symbol,
    "Integer": sp.Integer,
    "Float": sp.Float,
    "Rational": sp.Rational,
    "Number": sp.Number,
    "sin": sp.sin,
    "cos": sp.cos,
    "tan": sp.tan,
    "asin": sp.asin,
    "acos": sp.acos,
    "atan": sp.atan,
    "sinh": sp.sinh,
    "cosh": sp.cosh,
    "tanh": sp.tanh,
    "exp": sp.exp,
    "log": sp.log,
    "ln": sp.log,
    "sqrt": sp.sqrt,
    "abs": sp.Abs,
    "Abs": sp.Abs,
    "pi": sp.pi,
    "E": sp.E,
    "e": sp.E,
    "I": sp.I,
    "oo": sp.oo,
    "Sum": sp.Sum,
    "Product": sp.Product,
    "Integral": sp.Integral,
    "Derivative": sp.Derivative,
    "factorial": sp.factorial,
    "binomial": sp.binomial,
}

UNSAFE_EXPR_RE = re.compile(
    r"__|[\[\];:'\"`~@\\]|(?<!\d)\.(?!\d)|\b(?:import|exec|eval|compile|open|os|sys|subprocess|builtins|globals|locals|getattr|setattr|delattr|lambda|class|bases|subclasses|mro)\b",
    re.IGNORECASE,
)


def safe_sympy_parse(expr_str, transformations):
    s = (expr_str or "").strip()
    if not s or len(s) > 1000:
        raise ValueError("Expression is empty or exceeds maximum length.")
    if UNSAFE_EXPR_RE.search(s):
        raise ValueError("Expression contains disallowed syntax or tokens.")
    if not re.fullmatch(r"[A-Za-z0-9_+\-*/().,\s]+", s):
        raise ValueError("Expression contains unsupported characters.")
    return parse_expr(s, local_dict={}, global_dict=SAFE_SYMPY_GLOBALS, transformations=transformations)


def verify_equation_symbolic(expr_text, substitutions=None):
    """
    Use SymPy to check algebraic/symbolic equivalence of an equation `LHS = RHS`
    or simplify an expression, and optionally evaluate numerical substitutions.
    Explicitly distinguishes symbolic verification from formal proof verification.
    """
    raw = (expr_text or "").strip()
    if not raw:
        return {"ok": False, "error": "Empty expression"}

    norm = latex_to_sympy_friendly(raw)
    transforms = standard_transformations + (implicit_multiplication_application, convert_xor)

    try:
        if "=" in norm:
            lhs_str, rhs_str = norm.split("=", 1)
            lhs = safe_sympy_parse(lhs_str, transforms)
            rhs = safe_sympy_parse(rhs_str, transforms)
            diff_expr = sp.simplify(lhs - rhs)
            is_equiv = bool(diff_expr == 0)

            numeric_eval = None
            if substitutions:
                subs_map = {sp.Symbol(k): float(v) for k, v in substitutions.items()}
                lhs_val = float(lhs.evalf(subs=subs_map))
                rhs_val = float(rhs.evalf(subs=subs_map))
                numeric_eval = {
                    "lhs": lhs_val,
                    "rhs": rhs_val,
                    "absDiff": abs(lhs_val - rhs_val),
                }

            return {
                "ok": True,
                "verificationType": "symbolic_algebraic",
                "isEquation": True,
                "lhs": str(lhs),
                "rhs": str(rhs),
                "simplifiedDifference": str(diff_expr),
                "symbolicEquivalent": is_equiv,
                "symbols": sorted(str(s) for s in (lhs.free_symbols | rhs.free_symbols)),
                "numericCheck": numeric_eval,
                "disclaimer": (
                    "Symbolic verification checks algebraic/calculus equivalence only; "
                    "it is NOT a formal proof verification or empirical validity check."
                ),
            }
        else:
            expr = safe_sympy_parse(norm, transforms)
            simplified = sp.simplify(expr)
            numeric_val = None
            if substitutions:
                subs_map = {sp.Symbol(k): float(v) for k, v in substitutions.items()}
                numeric_val = float(expr.evalf(subs=subs_map))
            return {
                "ok": True,
                "verificationType": "symbolic_simplification",
                "isEquation": False,
                "parsed": str(expr),
                "simplified": str(simplified),
                "symbols": sorted(str(s) for s in expr.free_symbols),
                "numericValue": numeric_val,
                "disclaimer": (
                    "Symbolic simplification checks algebraic form only; "
                    "it is NOT a formal proof verification."
                ),
            }
    except Exception as exc:
        return {
            "ok": True,
            "verificationType": "unparsed",
            "symbolicEquivalent": None,
            "error": f"Could not parse symbolically with SymPy: {exc}",
            "symbols": extract_symbols_from_text(raw),
            "disclaimer": (
                "Symbolic verification was not possible for this expression; "
                "LLM explanations alone do not constitute mathematical proof."
            ),
        }


def extract_figure_context(pdf_path, page_num, query_hint=""):
    """
    Extract figure/table captions on `page_num` and retrieve surrounding paragraphs
    that reference those figures/tables.
    """
    from pypdf import PdfReader
    reader = PdfReader(pdf_path)
    total_pages = len(reader.pages)
    start = max(1, int(page_num) - 1)
    end = min(total_pages, int(page_num) + 1)

    pages = pdf_processor.run_pdftotext_bbox(pdf_path, start, end)
    captions = []
    target_refs = set()

    for idx, p in enumerate(pages):
        p_num = start + idx
        ordered = pdf_processor.sort_blocks_multicolumn(p["blocks"], p["width"])
        for b in ordered:
            txt = b["text"].strip()
            cm = CAPTION_RE.match(txt.replace("\n", " "))
            if cm and p_num == int(page_num):
                kind = "Table" if cm.group(1).lower().startswith("tab") else "Figure"
                num = cm.group(2)
                captions.append({
                    "kind": kind,
                    "number": num,
                    "label": f"{kind} {num}",
                    "page": p_num,
                    "caption": txt,
                })
                target_refs.add((kind, num))

    # Also detect figure/table numbers mentioned in query_hint
    if query_hint:
        for m in re.finditer(r"\b(Figure|Fig\.?|Table)\s+(\d+(?:\.\d+)?)", query_hint, re.IGNORECASE):
            kind = "Table" if m.group(1).lower().startswith("tab") else "Figure"
            target_refs.add((kind, m.group(2)))

    # Retrieve paragraphs referencing those figures/tables
    referencing_paragraphs = []
    for idx, p in enumerate(pages):
        p_num = start + idx
        ordered = pdf_processor.sort_blocks_multicolumn(p["blocks"], p["width"])
        for b in ordered:
            txt = b["text"].strip()
            if CAPTION_RE.match(txt.replace("\n", " ")):
                continue
            for kind, num in target_refs:
                pat = rf"\b(?:Figure|Fig\.?)\s*{re.escape(num)}\b" if kind == "Figure" else rf"\bTable\s*{re.escape(num)}\b"
                if re.search(pat, txt, re.IGNORECASE):
                    referencing_paragraphs.append({
                        "page": p_num,
                        "ref": f"{kind} {num}",
                        "text": txt,
                    })
                    break

    return {
        "ok": True,
        "page": int(page_num),
        "captions": captions,
        "referencingParagraphs": referencing_paragraphs[:8],
    }


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "Missing command"}))
        sys.exit(1)

    cmd = sys.argv[1]
    try:
        if cmd == "extract-math":
            res = extract_equations_and_theorems(sys.argv[2])
        elif cmd == "verify-eq":
            expr = sys.argv[2]
            subs = json.loads(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3] else None
            res = verify_equation_symbolic(expr, substitutions=subs)
        elif cmd == "figure-context":
            pdf_path = sys.argv[2]
            page_num = int(sys.argv[3])
            hint = sys.argv[4] if len(sys.argv) > 4 else ""
            res = extract_figure_context(pdf_path, page_num, query_hint=hint)
        else:
            res = {"ok": False, "error": f"Unknown command: {cmd}"}
        print(json.dumps(res, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
