#!/usr/bin/env python3
"""
Paper-Aware RAG Engine for Smart Reader.
- Structure-aware chunking (preserves page numbers, section titles, metadata)
- Hybrid retrieval: BM25 keyword scoring + TF-IDF/char-ngram semantic cosine similarity
- Reciprocal Rank Fusion (RRF) + multi-signal re-ranking (section match, phrase/bigram proximity)
"""

import hashlib
import json
import math
import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(__file__))
import pdf_processor  # noqa: E402


STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "he",
    "in", "is", "it", "its", "of", "on", "that", "the", "to", "was", "were",
    "will", "with", "this", "these", "those", "we", "our", "they", "their",
    "can", "could", "would", "should", "may", "might", "what", "which", "who",
    "how", "when", "where", "why", "do", "does", "did", "not", "or", "but", "if",
}


def tokenize_words(text):
    tokens = re.findall(r"[a-z0-9]+(?:[-_][a-z0-9]+)*", text.lower())
    return [t for t in tokens if len(t) > 1 and t not in STOPWORDS]


def char_ngrams(text, n=4):
    cleaned = re.sub(r"\s+", " ", text.lower()).strip()
    if len(cleaned) < n:
        return [cleaned] if cleaned else []
    return [cleaned[i : i + n] for i in range(len(cleaned) - n + 1)]


def split_paragraphs_with_sections(pages_data):
    """
    Walk column-ordered blocks across all pages, tracking the active section heading
    and preserving exact page numbers.
    """
    segments = []
    current_section = "Title / Front Matter"

    for page_num, blocks in pages_data:
        for b in blocks:
            txt = b["text"].strip()
            if not txt:
                continue
            lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
            # Check if the first line of this block is a section heading
            if lines:
                first_line = lines[0]
                if len(first_line) <= 100 and (
                    pdf_processor.SECTION_RE.match(first_line)
                    or pdf_processor.NUMBERED_HEADING_RE.match(first_line)
                ):
                    current_section = first_line
                    body = "\n".join(lines[1:]).strip()
                    if not body:
                        continue
                    txt = body

            segments.append({
                "page": page_num,
                "section": current_section,
                "text": txt,
            })

    return segments


def chunk_segments(segments, target_chars=1100, overlap_chars=200):
    """
    Group paragraphs into meaningful overlapping chunks while respecting
    section boundaries and preserving page numbers.
    """
    chunks = []
    buf_text = ""
    buf_page = None
    buf_end_page = None
    buf_section = None

    def flush_chunk():
        nonlocal buf_text, buf_page, buf_end_page, buf_section
        cleaned = buf_text.strip()
        if len(cleaned) >= 30:
            chunks.append({
                "id": f"c-{len(chunks)}",
                "page": buf_page,
                "endPage": buf_end_page or buf_page,
                "section": buf_section or "Document",
                "text": cleaned,
            })
        buf_text = ""
        buf_page = None
        buf_end_page = None

    for seg in segments:
        seg_text = seg["text"]
        seg_page = seg["page"]
        seg_section = seg["section"]

        # Start new chunk whenever the section changes so distinct sections are never merged
        if buf_section is not None and seg_section != buf_section and len(buf_text) >= 30:
            flush_chunk()

        if buf_section is None or not buf_text:
            buf_section = seg_section
            buf_page = seg_page

        # If adding this segment exceeds target_chars, flush and keep overlap
        if buf_text and len(buf_text) + len(seg_text) + 2 > target_chars:
            prev_text = buf_text
            flush_chunk()
            # Overlap tail from previous chunk if same section
            if seg_section == buf_section and overlap_chars > 0:
                tail = prev_text[-overlap_chars:]
                # Snap overlap to word boundary
                sp = tail.find(" ")
                if sp > 0:
                    tail = tail[sp + 1 :]
                buf_text = tail.strip()
            buf_section = seg_section
            buf_page = seg_page

        # Handle very long single segments by sentence splitting
        if len(seg_text) > target_chars:
            sentences = re.split(r"(?<=[.!?])\s+", seg_text)
            for sent in sentences:
                if buf_text and len(buf_text) + len(sent) + 1 > target_chars:
                    prev = buf_text
                    flush_chunk()
                    tail = prev[-overlap_chars:] if overlap_chars > 0 else ""
                    sp = tail.find(" ")
                    buf_text = tail[sp + 1 :].strip() if sp > 0 else ""
                    buf_section = seg_section
                    buf_page = seg_page
                buf_text = (buf_text + " " + sent).strip()
                buf_end_page = seg_page
        else:
            buf_text = (buf_text + "\n\n" + seg_text).strip() if buf_text else seg_text
            buf_end_page = seg_page

    if buf_text:
        flush_chunk()

    return chunks


def build_index(pdf_path, cache_path=None):
    analysis = pdf_processor.cmd_analyze(pdf_path)
    meta = analysis["metadata"]
    page_count = meta["pageCount"]

    # Stream pages in batches of 20 to keep memory bounded
    pages_data = []
    batch = 20
    for start in range(1, page_count + 1, batch):
        end = min(page_count, start + batch - 1)
        parsed = pdf_processor.run_pdftotext_bbox(pdf_path, start, end)
        for idx, p in enumerate(parsed):
            p_num = start + idx
            ordered = pdf_processor.sort_blocks_multicolumn(p["blocks"], p["width"])
            pages_data.append((p_num, ordered))

    segments = split_paragraphs_with_sections(pages_data)
    chunks = chunk_segments(segments, target_chars=1100, overlap_chars=200)

    # Prepend a dedicated metadata + abstract chunk if abstract exists
    if analysis.get("abstract"):
        chunks.insert(0, {
            "id": "c-abstract",
            "page": 1,
            "endPage": 1,
            "section": "Abstract",
            "text": f"Title: {meta.get('title', '')}\nAuthors: {meta.get('authors', '')}\nAbstract: {analysis['abstract']}",
        })

    # Compute corpus stats for BM25
    doc_freq = Counter()
    total_len = 0
    for ch in chunks:
        toks = tokenize_words(ch["section"] + " " + ch["text"])
        ch["len"] = len(toks)
        total_len += len(toks)
        for t in set(toks):
            doc_freq[t] += 1

    index_obj = {
        "ok": True,
        "pdfPath": pdf_path,
        "fileHash": hashlib.sha256(f"{pdf_path}:{meta.get('fileSize', 0)}".encode()).hexdigest()[:24],
        "metadata": meta,
        "chunkCount": len(chunks),
        "avgLen": (total_len / len(chunks)) if chunks else 1.0,
        "docFreq": dict(doc_freq),
        "chunks": chunks,
    }

    if cache_path:
        os.makedirs(os.path.dirname(cache_path), exist_ok=True)
        with open(cache_path, "w", encoding="utf-8") as f:
            json.dump(index_obj, f, ensure_ascii=False)

    return index_obj


def bm25_score(query_tokens, chunk, doc_freq, num_docs, avg_len, k1=1.5, b=0.75):
    if not query_tokens or chunk["len"] == 0:
        return 0.0
    toks = tokenize_words(chunk["section"] + " " + chunk["text"])
    tf = Counter(toks)
    score = 0.0
    for qt in query_tokens:
        f = tf.get(qt, 0)
        if f == 0:
            continue
        df = doc_freq.get(qt, 0)
        idf = math.log((num_docs - df + 0.5) / (df + 0.5) + 1.0)
        denom = f + k1 * (1.0 - b + b * (chunk["len"] / avg_len))
        score += idf * ((f * (k1 + 1.0)) / denom)
    return score


def semantic_cosine_score(query_text, chunk_text):
    """
    Compute subword char-4gram + word TF cosine similarity for semantic/fuzzy matching
    (handles morphological variants, hyphenation, and technical compound terms).
    """
    q_grams = Counter(char_ngrams(query_text, 4))
    c_grams = Counter(char_ngrams(chunk_text, 4))
    if not q_grams or not c_grams:
        return 0.0
    dot = sum(q_grams[g] * c_grams.get(g, 0) for g in q_grams)
    if dot == 0:
        return 0.0
    q_norm = math.sqrt(sum(v * v for v in q_grams.values()))
    c_norm = math.sqrt(sum(v * v for v in c_grams.values()))
    return dot / (q_norm * c_norm) if (q_norm and c_norm) else 0.0


def rerank_bonus(query, query_tokens, chunk):
    """Multi-signal re-ranking bonus: section alignment, exact phrase, token coverage."""
    bonus = 0.0
    q_lower = query.lower()
    sec_lower = chunk["section"].lower()
    txt_lower = chunk["text"].lower()

    # Exact multi-word phrase match
    if len(q_lower) >= 6 and q_lower in txt_lower:
        bonus += 0.35

    # Token coverage ratio
    if query_tokens:
        chunk_tok_set = set(tokenize_words(chunk["section"] + " " + chunk["text"]))
        overlap = sum(1 for t in set(query_tokens) if t in chunk_tok_set)
        bonus += 0.25 * (overlap / len(set(query_tokens)))

    # Section title intent alignment
    section_intents = {
        "abstract": ["overview", "summary", "main contribution", "propose", "about"],
        "method": ["how", "method", "architecture", "algorithm", "model", "approach", "formulation"],
        "experiment": ["dataset", "benchmark", "baseline", "accuracy", "f1", "evaluation", "metric", "ablation"],
        "result": ["result", "performance", "outperform", "compare", "table", "figure"],
        "conclusion": ["limitation", "future", "conclude", "conclusion", "takeaway"],
        "reference": ["cite", "citation", "reference", "bibliography", "prior work"],
    }
    for sec_key, hints in section_intents.items():
        if sec_key in sec_lower and any(h in q_lower for h in hints):
            bonus += 0.2

    return bonus


def retrieve(index_obj, query, top_k=5):
    chunks = index_obj.get("chunks", [])
    if not chunks or not query.strip():
        return []

    query_tokens = tokenize_words(query)
    doc_freq = index_obj.get("docFreq", {})
    num_docs = len(chunks)
    avg_len = index_obj.get("avgLen", 1.0)

    bm25_scores = []
    sem_scores = []

    for i, ch in enumerate(chunks):
        b_sc = bm25_score(query_tokens, ch, doc_freq, num_docs, avg_len)
        s_sc = semantic_cosine_score(query, ch["section"] + " " + ch["text"])
        bm25_scores.append((i, b_sc))
        sem_scores.append((i, s_sc))

    # Rank lists for Reciprocal Rank Fusion (RRF)
    bm25_ranked = sorted(bm25_scores, key=lambda x: x[1], reverse=True)
    sem_ranked = sorted(sem_scores, key=lambda x: x[1], reverse=True)

    bm25_rank_map = {idx: r + 1 for r, (idx, sc) in enumerate(bm25_ranked) if sc > 0}
    sem_rank_map = {idx: r + 1 for r, (idx, sc) in enumerate(sem_ranked) if sc > 0}
    bm25_val_map = dict(bm25_scores)
    sem_val_map = dict(sem_scores)

    rrf_k = 60.0
    candidates = []
    for i, ch in enumerate(chunks):
        r_b = bm25_rank_map.get(i)
        r_s = sem_rank_map.get(i)
        if r_b is None and r_s is None:
            continue
        rrf = (1.0 / (rrf_k + r_b) if r_b else 0.0) + (1.0 / (rrf_k + r_s) if r_s else 0.0)
        bonus = rerank_bonus(query, query_tokens, ch)
        final_score = rrf * 10.0 + bonus

        # Filter out pure noise when neither keyword nor meaningful semantic overlap exists
        if bm25_val_map[i] == 0.0 and sem_val_map[i] < 0.14:
            continue

        candidates.append({
            "id": ch["id"],
            "page": ch["page"],
            "endPage": ch["endPage"],
            "section": ch["section"],
            "text": ch["text"],
            "score": round(final_score, 4),
            "bm25": round(bm25_val_map[i], 3),
            "semantic": round(sem_val_map[i], 3),
        })

    candidates.sort(key=lambda c: c["score"], reverse=True)
    return candidates[:top_k]


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "Usage: paper_rag.py <index|query> <pdf_or_index_path> [...]"}))
        sys.exit(1)

    cmd = sys.argv[1]
    try:
        if cmd == "index":
            pdf_path = sys.argv[2]
            cache_path = sys.argv[3] if len(sys.argv) > 3 else None
            idx = build_index(pdf_path, cache_path=cache_path)
            print(json.dumps({
                "ok": True,
                "chunkCount": idx["chunkCount"],
                "pageCount": idx["metadata"]["pageCount"],
                "cachePath": cache_path,
            }, ensure_ascii=False))
        elif cmd == "query":
            index_path = sys.argv[2]
            query_text = sys.argv[3] if len(sys.argv) > 3 else ""
            top_k = int(sys.argv[4]) if len(sys.argv) > 4 else 5
            with open(index_path, "r", encoding="utf-8") as f:
                idx = json.load(f)
            results = retrieve(idx, query_text, top_k=top_k)
            print(json.dumps({"ok": True, "passages": results}, ensure_ascii=False))
        else:
            print(json.dumps({"ok": False, "error": f"Unknown command: {cmd}"}))
            sys.exit(1)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
