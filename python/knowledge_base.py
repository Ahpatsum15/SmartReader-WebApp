#!/usr/bin/env python3
"""
Personal Research Knowledge Base for Smart Reader.
Indexes saved notes, saved AI explanations, and imported papers into a unified
local hybrid retrieval index (BM25 + 4-gram semantic cosine + RRF) with filtering
by paper, source type (note/explanation/paper), tag, and date.
"""

import json
import math
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(__file__))
import paper_rag  # noqa: E402


def load_kb(kb_path):
    if os.path.exists(kb_path):
        try:
            with open(kb_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict) and "entries" in data:
                    return data
        except Exception:
            pass
    return {"entries": []}


def save_kb(kb_path, kb_data):
    os.makedirs(os.path.dirname(kb_path), exist_ok=True)
    with open(kb_path, "w", encoding="utf-8") as f:
        json.dump(kb_data, f, ensure_ascii=False)


def sync_notebook(kb_path, notebook_path):
    kb = load_kb(kb_path)
    entries = [e for e in kb["entries"] if e.get("sourceType") not in ("note", "explanation")]

    if os.path.exists(notebook_path):
        with open(notebook_path, "r", encoding="utf-8") as f:
            notes = json.load(f)
        for n in notes:
            # Index personal note entry
            note_parts = [
                n.get("title", ""),
                n.get("userAnnotations", ""),
                n.get("excerpt", ""),
            ]
            note_text = "\n".join(p for p in note_parts if p).strip()
            if note_text:
                entries.append({
                    "id": f"kb-note-{n['id']}",
                    "refId": n["id"],
                    "sourceType": "note",
                    "title": n.get("title", "Note"),
                    "paper": n.get("sourceDoc", ""),
                    "sourcePath": n.get("sourcePath", ""),
                    "page": n.get("page"),
                    "tags": n.get("tags", []),
                    "date": (n.get("createdAt") or "")[:10],
                    "text": note_text,
                })

            # Index AI explanation separately so personal notes & AI explanations are distinguishable
            exp_parts = [
                n.get("explanation", ""),
                n.get("derivation", ""),
                n.get("definitions", ""),
                n.get("examples", ""),
            ]
            exp_text = "\n".join(p for p in exp_parts if p).strip()
            if exp_text:
                entries.append({
                    "id": f"kb-exp-{n['id']}",
                    "refId": n["id"],
                    "sourceType": "explanation",
                    "title": f"AI Explanation: {n.get('title', 'Note')}",
                    "paper": n.get("sourceDoc", ""),
                    "sourcePath": n.get("sourcePath", ""),
                    "page": n.get("page"),
                    "tags": n.get("tags", []),
                    "date": (n.get("createdAt") or "")[:10],
                    "text": exp_text,
                })

    kb["entries"] = entries
    save_kb(kb_path, kb)
    return {"ok": True, "totalEntries": len(entries)}


def index_paper_into_kb(kb_path, rag_index_path, pdf_path, paper_title="", tags=None):
    if not os.path.exists(rag_index_path):
        return {"ok": False, "error": "Paper RAG index not found"}

    with open(rag_index_path, "r", encoding="utf-8") as f:
        rag_idx = json.load(f)

    kb = load_kb(kb_path)
    # Remove old entries for this paper before re-adding
    entries = [e for e in kb["entries"] if not (e.get("sourceType") == "paper" and e.get("sourcePath") == pdf_path)]

    title = paper_title or rag_idx.get("metadata", {}).get("title") or os.path.basename(pdf_path)
    date_str = (rag_idx.get("metadata", {}).get("creationDate") or "")[:10]
    for ch in rag_idx.get("chunks", []):
        entries.append({
            "id": f"kb-paper-{rag_idx.get('fileHash', 'doc')}-{ch['id']}",
            "refId": ch["id"],
            "sourceType": "paper",
            "title": ch.get("section", "Section"),
            "paper": title,
            "sourcePath": pdf_path,
            "page": ch.get("page"),
            "tags": tags or [],
            "date": date_str,
            "text": ch.get("text", ""),
        })

    kb["entries"] = entries
    save_kb(kb_path, kb)
    return {"ok": True, "totalEntries": len(entries), "paper": title}


def remove_document(kb_path, source_path):
    kb = load_kb(kb_path)
    before = len(kb["entries"])
    kb["entries"] = [e for e in kb["entries"] if e.get("sourcePath") != source_path]
    save_kb(kb_path, kb)
    return {"ok": True, "removed": before - len(kb["entries"]), "totalEntries": len(kb["entries"])}


def clear_paper_entries(kb_path):
    kb = load_kb(kb_path)
    before = len(kb["entries"])
    kb["entries"] = [e for e in kb["entries"] if e.get("sourceType") != "paper"]
    save_kb(kb_path, kb)
    return {"ok": True, "removed": before - len(kb["entries"]), "totalEntries": len(kb["entries"])}


def list_indexed_documents(kb_path):
    kb = load_kb(kb_path)
    docs = {}
    for e in kb["entries"]:
        sp = e.get("sourcePath") or e.get("paper") or "Standalone Notes"
        if sp not in docs:
            docs[sp] = {
                "sourcePath": e.get("sourcePath", ""),
                "paper": e.get("paper") or "Standalone Notes",
                "counts": {"paper": 0, "note": 0, "explanation": 0},
            }
        st = e.get("sourceType", "note")
        if st in docs[sp]["counts"]:
            docs[sp]["counts"][st] += 1
    return {"ok": True, "documents": list(docs.values()), "totalEntries": len(kb["entries"])}


def search_kb(kb_path, query, source_type="", paper="", tag="", date_from="", date_to="", top_k=10, source_paths=None, exclude_source_type=""):
    kb = load_kb(kb_path)
    entries = kb.get("entries", [])

    # Apply metadata filters first
    filtered = []
    for e in entries:
        if source_paths and e.get("sourcePath") not in source_paths:
            continue
        if source_type and e.get("sourceType") != source_type:
            continue
        if exclude_source_type and e.get("sourceType") == exclude_source_type:
            continue
        if paper and paper.lower() not in (e.get("paper") or "").lower():
            continue
        if tag and not any(tag.lower() == t.lower() for t in (e.get("tags") or [])):
            continue
        d = e.get("date") or ""
        if date_from and d and d < date_from:
            continue
        if date_to and d and d > date_to:
            continue
        filtered.append(e)

    if not filtered:
        return {"ok": True, "results": []}

    q = (query or "").strip()
    if not q:
        return {"ok": True, "results": filtered[:top_k]}

    query_tokens = paper_rag.tokenize_words(q)
    doc_freq = Counter()
    lengths = []
    for e in filtered:
        toks = paper_rag.tokenize_words((e.get("title") or "") + " " + (e.get("text") or ""))
        lengths.append(len(toks))
        for t in set(toks):
            doc_freq[t] += 1
    avg_len = (sum(lengths) / len(lengths)) if lengths else 1.0
    num_docs = len(filtered)

    bm25_scores = []
    sem_scores = []
    for i, e in enumerate(filtered):
        fake_chunk = {"section": e.get("title") or "", "text": e.get("text") or "", "len": lengths[i]}
        b_sc = paper_rag.bm25_score(query_tokens, fake_chunk, doc_freq, num_docs, avg_len)
        s_sc = paper_rag.semantic_cosine_score(q, (e.get("title") or "") + " " + (e.get("text") or ""))
        bm25_scores.append((i, b_sc))
        sem_scores.append((i, s_sc))

    bm25_ranked = sorted(bm25_scores, key=lambda x: x[1], reverse=True)
    sem_ranked = sorted(sem_scores, key=lambda x: x[1], reverse=True)
    bm25_rank = {idx: r + 1 for r, (idx, sc) in enumerate(bm25_ranked) if sc > 0}
    sem_rank = {idx: r + 1 for r, (idx, sc) in enumerate(sem_ranked) if sc > 0}
    bm25_map = dict(bm25_scores)
    sem_map = dict(sem_scores)

    rrf_k = 60.0
    results = []
    for i, e in enumerate(filtered):
        rb = bm25_rank.get(i)
        rs = sem_rank.get(i)
        if rb is None and rs is None:
            continue
        if bm25_map[i] == 0.0 and sem_map[i] < 0.14:
            continue
        rrf = (1.0 / (rrf_k + rb) if rb else 0.0) + (1.0 / (rrf_k + rs) if rs else 0.0)
        # Boost personal notes & saved explanations slightly when user asks "what have I learned"
        boost = 0.05 if ("learned" in q.lower() or "previously" in q.lower()) and e.get("sourceType") in ("note", "explanation") else 0.0
        results.append({
            **e,
            "score": round(rrf * 10.0 + boost, 4),
        })

    results.sort(key=lambda r: r["score"], reverse=True)
    return {"ok": True, "results": results[:top_k]}


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "Missing command"}))
        sys.exit(1)

    cmd = sys.argv[1]
    kb_path = sys.argv[2]
    try:
        if cmd == "sync-notebook":
            res = sync_notebook(kb_path, sys.argv[3])
        elif cmd == "index-paper":
            res = index_paper_into_kb(kb_path, sys.argv[3], sys.argv[4], sys.argv[5] if len(sys.argv) > 5 else "")
        elif cmd == "remove-doc":
            res = remove_document(kb_path, sys.argv[3])
        elif cmd == "clear-paper-index":
            res = clear_paper_entries(kb_path)
        elif cmd == "list-docs":
            res = list_indexed_documents(kb_path)
        elif cmd == "search":
            params = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
            res = search_kb(
                kb_path,
                params.get("query", ""),
                source_type=params.get("sourceType", ""),
                paper=params.get("paper", ""),
                tag=params.get("tag", ""),
                date_from=params.get("dateFrom", ""),
                date_to=params.get("dateTo", ""),
                top_k=int(params.get("topK", 12)),
                source_paths=params.get("sourcePaths") or None,
                exclude_source_type=params.get("excludeSourceType", ""),
            )
        else:
            res = {"ok": False, "error": f"Unknown command: {cmd}"}
        print(json.dumps(res, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
