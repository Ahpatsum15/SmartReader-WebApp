#!/usr/bin/env python3
"""
Research Prerequisite Detection for Smart Reader.
Analyzes a paper to identify technical concepts, distinguishes strict foundational
prerequisites from optional background, builds an editable dependency DAG,
generates a personalized learning sequence, and links to relevant sections
in previously imported Knowledge Base papers.
"""

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import pdf_processor  # noqa: E402
import knowledge_base  # noqa: E402


# Curated scientific/mathematical prerequisite taxonomy:
# concept -> { domain, level (foundational|intermediate|advanced), dependsOn, whyTemplate }
TAXONOMY = {
    "Linear algebra": {
        "patterns": [r"\bmatrix\b", r"\bmatrices\b", r"\beigenvalue", r"\bvector space", r"\binner product", r"\bhilbert space", r"\bsvd\b"],
        "tier": "foundational",
        "dependsOn": [],
        "why": "Provides vector spaces, eigenvalues, and matrix decompositions used throughout the paper's formalism.",
    },
    "Probability theory": {
        "patterns": [r"\bprobability\b", r"\brandom variable", r"\bexpectation\b", r"\bvariance\b", r"\bmarkov\b", r"\bbayes"],
        "tier": "foundational",
        "dependsOn": [],
        "why": "Underpins stochastic modeling, distributions, and statistical bounds in the paper.",
    },
    "Multivariable calculus & optimization": {
        "patterns": [r"\bgradient\b", r"\bhessian\b", r"\blagrangian\b", r"\bconvex\b", r"\bderivative\b", r"\bintegral\b"],
        "tier": "foundational",
        "dependsOn": ["Linear algebra"],
        "why": "Required to follow derivatives, variational objectives, and optimization steps.",
    },
    "Classical information theory": {
        "patterns": [r"\bshannon entropy\b", r"\bmutual information\b", r"\bkl divergence\b", r"\bkullback-leibler\b", r"\brelative entropy\b", r"\bchannel capacity\b"],
        "tier": "foundational",
        "dependsOn": ["Probability theory"],
        "why": "Establishes entropy, divergence, and channel capacity concepts generalized in the paper.",
    },
    "Density operators": {
        "patterns": [r"\bdensity operator", r"\bdensity matrix", r"\btrace class\b", r"\bpositive semidefinite\b", r"\bmixed state"],
        "tier": "foundational",
        "dependsOn": ["Linear algebra", "Probability theory"],
        "why": "Represents quantum states mathematically as positive semidefinite unit-trace operators.",
    },
    "Quantum channels": {
        "patterns": [r"\bquantum channel", r"\bcptp\b", r"\bcompletely positive\b", r"\bkraus\b", r"\bstinespring\b"],
        "tier": "foundational",
        "dependsOn": ["Density operators"],
        "why": "Models physical evolution and noisy transformations of quantum states.",
    },
    "von Neumann entropy": {
        "patterns": [r"\bvon neumann entropy\b", r"\bquantum relative entropy\b", r"\bquantum mutual information\b", r"\bpetz\b"],
        "tier": "foundational",
        "dependsOn": ["Classical information theory", "Density operators"],
        "why": "Extends Shannon entropy and KL divergence to quantum density operators.",
    },
    "Neural networks & backpropagation": {
        "patterns": [r"\bneural network", r"\bbackpropagation\b", r"\bmlp\b", r"\bactivation function\b", r"\bgradient descent\b"],
        "tier": "foundational",
        "dependsOn": ["Linear algebra", "Multivariable calculus & optimization"],
        "why": "Core building block for parameterized deep learning architectures.",
    },
    "Attention & Transformers": {
        "patterns": [r"\bself-attention\b", r"\btransformer\b", r"\bmulti-head\b", r"\bsoftmax\b", r"\bpositional encoding\b"],
        "tier": "foundational",
        "dependsOn": ["Linear algebra", "Neural networks & backpropagation"],
        "why": "Defines the query-key-value attention mechanism analyzed or extended by the paper.",
    },
    "Spectral & Fourier analysis": {
        "patterns": [r"\bfourier\b", r"\bfft\b", r"\bspectral\b", r"\bfrequency domain\b", r"\bconvolution theorem\b"],
        "tier": "optional_background",
        "dependsOn": ["Linear algebra", "Multivariable calculus & optimization"],
        "why": "Provides frequency-domain representations used for efficient operators or spectral bounds.",
    },
    "Statistical hypothesis testing": {
        "patterns": [r"\bp-value\b", r"\bconfidence interval\b", r"\bnull hypothesis\b", r"\bt-test\b", r"\banova\b"],
        "tier": "optional_background",
        "dependsOn": ["Probability theory"],
        "why": "Used to interpret empirical significance claims in experimental comparisons.",
    },
}


def detect_prerequisites(pdf_path, kb_path=None, max_pages=30):
    from pypdf import PdfReader
    reader = PdfReader(pdf_path)
    total_pages = min(len(reader.pages), max_pages)

    pages_text = []
    for p_num in range(1, total_pages + 1):
        txt, _ = pdf_processor.extract_page_text_ordered(pdf_path, p_num, use_ocr=False)
        pages_text.append((p_num, txt))

    detected = {}
    for concept, info in TAXONOMY.items():
        evidence = []
        hit_count = 0
        for p_num, txt in pages_text:
            for pat in info["patterns"]:
                m = re.search(pat, txt, re.IGNORECASE)
                if m:
                    hit_count += 1
                    if len(evidence) < 2:
                        s = max(0, m.start() - 40)
                        e = min(len(txt), m.end() + 70)
                        snippet = re.sub(r"\s+", " ", txt[s:e]).strip()
                        evidence.append({"page": p_num, "snippet": snippet})

        if hit_count > 0:
            # Distinguish strict foundational prerequisite from optional background:
            # Mentioned only once in passing -> optional_background unless core dependency
            tier = info["tier"]
            if hit_count == 1 and tier == "foundational":
                tier = "optional_background"
            detected[concept] = {
                "id": concept.lower().replace(" ", "_"),
                "name": concept,
                "tier": tier,  # 'foundational' | 'optional_background'
                "dependsOn": list(info["dependsOn"]),
                "why": info["why"],
                "hitCount": hit_count,
                "evidence": evidence,
                "understood": False,
                "kbRecommendations": [],
            }

    # Ensure transitive dependencies of foundational concepts are also included
    added = True
    while added:
        added = False
        for c_name, node in list(detected.items()):
            if node["tier"] == "foundational":
                for dep in node["dependsOn"]:
                    if dep not in detected and dep in TAXONOMY:
                        detected[dep] = {
                            "id": dep.lower().replace(" ", "_"),
                            "name": dep,
                            "tier": "foundational",
                            "dependsOn": list(TAXONOMY[dep]["dependsOn"]),
                            "why": f"Prerequisite for {c_name}. {TAXONOMY[dep]['why']}",
                            "hitCount": 0,
                            "evidence": [],
                            "understood": False,
                            "kbRecommendations": [],
                        }
                        added = True

    # Link to previously imported papers in Knowledge Base
    if kb_path and os.path.exists(kb_path):
        for c_name, node in detected.items():
            kb_res = knowledge_base.search_kb(kb_path, c_name, source_type="paper", top_k=3)
            recs = []
            for r in kb_res.get("results", []):
                if r.get("sourcePath") != pdf_path:
                    recs.append({
                        "paper": r.get("paper"),
                        "sourcePath": r.get("sourcePath"),
                        "page": r.get("page"),
                        "section": r.get("title"),
                    })
            node["kbRecommendations"] = recs[:2]

    nodes = list(detected.values())
    sequence = compute_learning_sequence(nodes)

    return {
        "ok": True,
        "pdfPath": pdf_path,
        "nodes": nodes,
        "learningSequence": sequence,
    }


def compute_learning_sequence(nodes):
    """Topological sort of non-understood prerequisites, foundational first."""
    remaining = {n["name"]: n for n in nodes if not n.get("understood")}
    ordered = []
    visited = set()

    def visit(name):
        if name in visited or name not in remaining:
            return
        visited.add(name)
        for dep in remaining[name].get("dependsOn", []):
            visit(dep)
        ordered.append(name)

    # Visit foundational nodes before optional background
    for n in sorted(remaining.values(), key=lambda x: (0 if x.get("tier") == "foundational" else 1, x["name"])):
        visit(n["name"])

    return ordered


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "Usage: prerequisites.py detect <pdf_path> [kb_path]"}))
        sys.exit(1)

    cmd = sys.argv[1]
    try:
        if cmd == "detect":
            pdf_path = sys.argv[2]
            kb_path = sys.argv[3] if len(sys.argv) > 3 else None
            res = detect_prerequisites(pdf_path, kb_path=kb_path)
        elif cmd == "sequence":
            nodes = json.loads(sys.argv[2])
            res = {"ok": True, "learningSequence": compute_learning_sequence(nodes)}
        else:
            res = {"ok": False, "error": f"Unknown command: {cmd}"}
        print(json.dumps(res, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
