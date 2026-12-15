#!/usr/bin/env python3
"""
Scientific PDF processor for Smart Reader (cross-platform: Windows, macOS, Linux).
Uses pypdf + optional Poppler (pdftotext / pdftoppm) with a built-in pure-pypdf
coordinate + font-size layout fallback when Poppler is not installed.
Includes font-size-aware title/TOC extraction, outline resolution, column-aware
extraction, bounding-box search, and optional Tesseract OCR fallback.
"""

import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from collections import Counter
from statistics import median
from pypdf import PdfReader

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

IS_WINDOWS = os.name == "nt"
IS_MAC = sys.platform == "darwin"
SUBPROCESS_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if IS_WINDOWS else 0

SECTION_RE = re.compile(
    r"^(?:(?:\d{1,2}(?:\.\d{1,2}){0,3}\.?|[IVX]{1,5}\.|[A-Z]\.)\s+)?(Abstract|Introduction|Background|Related Work|"
    r"Preliminaries|Problem Statement|Methods?|Methodology|Approach|Architecture|System Design|Model|Implementation|"
    r"Experiments?|Experimental Setup|Evaluation|Results?|Ablation Study|Analysis|"
    r"Discussion|Limitations?|Conclusion|Conclusions|Future Work|Acknowledgments?|Acknowledgements?|References|Bibliography|Appendix)\b",
    re.IGNORECASE,
)

NUMBERED_HEADING_RE = re.compile(
    r"^(?:(\d{1,2}(?:\.\d{1,2}){0,3})\.?|([IVX]{1,5})\.|([A-Z])\.)\s+([A-Z][^\n]{1,95})$"
)

JUNK_TITLE_RE = re.compile(
    r"^(?:untitled|document|paper|manuscript|preprint|draft|latex|microsoft word.*|pdf.*|arxiv:.*|\d+)$",
    re.IGNORECASE,
)

FRONT_BOILERPLATE_RE = re.compile(
    r"\b(?:abstract|university|department|institute|laboratory|proceedings|journal of|transactions on|"
    r"arxiv|doi\s*:|received|accepted|published as a conference|under review|preprint|copyright|"
    r"creative commons|all rights reserved|correspondence|email|https?://)\b|@",
    re.IGNORECASE,
)


def find_binary(name):
    """Locate CLI binaries across Linux, macOS (Homebrew/MacPorts), and Windows."""
    found = shutil.which(name)
    if found:
        return found

    exe = f"{name}.exe" if IS_WINDOWS and not name.endswith(".exe") else name
    candidates = []
    if IS_WINDOWS:
        prog_files = [
            os.environ.get("ProgramFiles", r"C:\Program Files"),
            os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
            os.environ.get("LOCALAPPDATA", ""),
        ]
        for base in prog_files:
            if not base:
                continue
            if name in ("pdftotext", "pdftoppm"):
                candidates.extend(glob.glob(os.path.join(base, "poppler*", "Library", "bin", exe)))
                candidates.extend(glob.glob(os.path.join(base, "poppler*", "bin", exe)))
            elif name == "tesseract":
                candidates.append(os.path.join(base, "Tesseract-OCR", exe))
                candidates.append(os.path.join(base, "Programs", "Tesseract-OCR", exe))
        if name in ("pdftotext", "pdftoppm"):
            candidates.extend(glob.glob(os.path.join(r"C:\poppler*", "Library", "bin", exe)))
            candidates.extend(glob.glob(os.path.join(r"C:\poppler*", "bin", exe)))
    elif IS_MAC:
        candidates.extend([
            f"/opt/homebrew/bin/{name}",
            f"/usr/local/bin/{name}",
            f"/opt/local/bin/{name}",
        ])
    else:
        candidates.extend([f"/usr/bin/{name}", f"/usr/local/bin/{name}"])

    for cand in candidates:
        if cand and os.path.isfile(cand):
            return cand
    return None


def has_tesseract_binary():
    return find_binary("tesseract") is not None


def _build_blocks_from_lines(raw_lines, page_width, page_height):
    """Group positioned text items into lines and blocks with font sizes."""
    if not raw_lines:
        return []

    # Group items that share roughly the same baseline (y0)
    raw_lines.sort(key=lambda item: (item["y0"], item["x0"]))
    line_groups = []
    for item in raw_lines:
        tol = max(2.5, item["fontSize"] * 0.42)
        if line_groups and abs(item["y0"] - line_groups[-1]["y0"]) <= tol:
            grp = line_groups[-1]
            grp["items"].append(item)
            grp["y0"] = min(grp["y0"], item["y0"])
            grp["y1"] = max(grp["y1"], item["y1"])
            grp["fontSize"] = max(grp["fontSize"], item["fontSize"])
        else:
            line_groups.append({
                "y0": item["y0"],
                "y1": item["y1"],
                "fontSize": item["fontSize"],
                "items": [item],
            })

    formatted_lines = []
    for grp in line_groups:
        items = sorted(grp["items"], key=lambda it: it["x0"])
        line_words = []
        line_text_parts = []
        prev_x1 = None
        for it in items:
            txt = it["text"]
            if not txt.strip():
                continue
            if prev_x1 is not None and (it["x0"] - prev_x1) > max(1.2, it["fontSize"] * 0.16):
                line_text_parts.append(" ")
            line_text_parts.append(txt)
            prev_x1 = it["x1"]

            # Split multi-word chunk into approximate word boxes for search highlights
            sub_words = txt.split()
            if sub_words:
                total_len = max(1, len(txt))
                span_w = max(1.0, it["x1"] - it["x0"])
                cursor = 0
                for sw in sub_words:
                    idx = txt.find(sw, cursor)
                    if idx < 0:
                        idx = cursor
                    wx0 = it["x0"] + (idx / total_len) * span_w
                    wx1 = it["x0"] + ((idx + len(sw)) / total_len) * span_w
                    line_words.append({
                        "text": sw,
                        "x0": wx0,
                        "y0": it["y0"],
                        "x1": wx1,
                        "y1": it["y1"],
                    })
                    cursor = idx + len(sw)

        line_str = re.sub(r"\s+", " ", "".join(line_text_parts)).strip()
        if line_str:
            formatted_lines.append({
                "x0": min(it["x0"] for it in items),
                "y0": grp["y0"],
                "x1": max(it["x1"] for it in items),
                "y1": grp["y1"],
                "fontSize": round(grp["fontSize"], 1),
                "text": line_str,
                "words": line_words,
            })

    # Cluster lines into blocks while respecting two-column boundaries
    blocks = []
    mid_x = page_width * 0.5
    for ln in formatted_lines:
        ln_center = (ln["x0"] + ln["x1"]) * 0.5
        ln_col = 0 if (ln["x1"] - ln["x0"]) > page_width * 0.58 else (1 if ln_center < mid_x else 2)

        placed = False
        if blocks:
            prev = blocks[-1]
            prev_col = prev["_col"]
            v_gap = ln["y0"] - prev["y1"]
            font_ratio = max(ln["fontSize"], prev["fontSize"]) / max(1.0, min(ln["fontSize"], prev["fontSize"]))
            same_col = (ln_col == prev_col)
            if same_col and -4.0 <= v_gap <= max(10.0, prev["fontSize"] * 1.45) and font_ratio <= 1.25:
                prev["lines"].append(ln["text"])
                prev["lineInfos"].append(ln)
                prev["words"].extend(ln["words"])
                prev["x0"] = min(prev["x0"], ln["x0"])
                prev["y0"] = min(prev["y0"], ln["y0"])
                prev["x1"] = max(prev["x1"], ln["x1"])
                prev["y1"] = max(prev["y1"], ln["y1"])
                prev["fontSize"] = round(max(prev["fontSize"], ln["fontSize"]), 1)
                prev["text"] = "\n".join(prev["lines"])
                placed = True

        if not placed:
            blocks.append({
                "x0": ln["x0"],
                "y0": ln["y0"],
                "x1": ln["x1"],
                "y1": ln["y1"],
                "fontSize": ln["fontSize"],
                "text": ln["text"],
                "lines": [ln["text"]],
                "lineInfos": [ln],
                "words": list(ln["words"]),
                "_col": ln_col,
            })

    for b in blocks:
        b.pop("_col", None)
    return blocks


def extract_pages_pypdf_layout(pdf_path, first_page, last_page, reader=None):
    """
    Pure-Python cross-platform layout extractor using pypdf visitor_text.
    Extracts coordinates and exact font sizes without external Poppler binaries.
    """
    if reader is None:
        reader = PdfReader(pdf_path)

    total = len(reader.pages)
    start_idx = max(0, int(first_page) - 1)
    end_idx = min(total, int(last_page))
    pages = []

    for idx in range(start_idx, end_idx):
        page = reader.pages[idx]
        box = page.mediabox
        pw = float(box.width) if box and box.width else 612.0
        ph = float(box.height) if box and box.height else 792.0
        raw_items = []

        def visitor(text, cm, tm, font_dict, font_size):
            if not text or not text.strip():
                return
            # tm = [a, b, c, d, e, f]; cm = current transformation matrix
            try:
                scale_y = abs(float(tm[3])) if tm and len(tm) >= 4 else 1.0
                scale_x = abs(float(tm[0])) if tm and len(tm) >= 1 else 1.0
                tx = float(tm[4]) if tm and len(tm) >= 5 else 0.0
                ty = float(tm[5]) if tm and len(tm) >= 6 else 0.0
                if cm and len(cm) >= 6:
                    tx = tx * float(cm[0]) + float(cm[4])
                    ty = ty * float(cm[3]) + float(cm[5])
                eff_size = float(font_size or 10.0) * (scale_y if scale_y > 0.2 else 1.0)
                if eff_size <= 0.5:
                    eff_size = 10.0
            except Exception:
                tx, ty, eff_size, scale_x = 72.0, ph * 0.5, 10.0, 1.0

            clean_txt = text.replace("\r", "").replace("\n", " ")
            if not clean_txt.strip():
                return
            est_width = max(eff_size * 0.4, len(clean_txt) * eff_size * 0.52 * (scale_x if 0.3 < scale_x < 3 else 1.0))
            y1 = ph - ty
            y0 = y1 - eff_size
            raw_items.append({
                "text": clean_txt,
                "x0": max(0.0, tx),
                "y0": y0,
                "x1": min(pw, tx + est_width),
                "y1": y1,
                "fontSize": eff_size,
            })

        try:
            page.extract_text(visitor_text=visitor)
        except Exception:
            pass

        blocks = _build_blocks_from_lines(raw_items, pw, ph)
        pages.append({"width": pw, "height": ph, "blocks": blocks})

    return pages


def _run_pdftotext_cli(pdf_path, first_page, last_page):
    pdftotext_bin = find_binary("pdftotext")
    if not pdftotext_bin:
        return []
    cmd = [
        pdftotext_bin,
        "-bbox-layout",
        "-f",
        str(first_page),
        "-l",
        str(last_page),
        pdf_path,
        "-",
    ]
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=SUBPROCESS_FLAGS,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout.strip():
        return []
    try:
        root = ET.fromstring(proc.stdout)
    except ET.ParseError:
        return []

    ns = {"x": "http://www.w3.org/1999/xhtml"}
    pages = []
    for page_el in root.findall(".//x:page", ns):
        pw = float(page_el.attrib.get("width", "612") or 612)
        ph = float(page_el.attrib.get("height", "792") or 792)
        blocks = []
        for flow_el in page_el.findall("x:flow", ns):
            for block_el in flow_el.findall("x:block", ns):
                bx0 = float(block_el.attrib.get("xMin", "0"))
                by0 = float(block_el.attrib.get("yMin", "0"))
                bx1 = float(block_el.attrib.get("xMax", "0"))
                by1 = float(block_el.attrib.get("yMax", "0"))
                lines = []
                line_infos = []
                words = []
                line_heights = []
                for line_el in block_el.findall("x:line", ns):
                    l_words = []
                    lx0 = float(line_el.attrib.get("xMin", bx0))
                    ly0 = float(line_el.attrib.get("yMin", by0))
                    lx1 = float(line_el.attrib.get("xMax", bx1))
                    ly1 = float(line_el.attrib.get("yMax", by1))
                    for w_el in line_el.findall("x:word", ns):
                        w_txt = w_el.text or ""
                        if w_txt:
                            wx0 = float(w_el.attrib.get("xMin", "0"))
                            wy0 = float(w_el.attrib.get("yMin", "0"))
                            wx1 = float(w_el.attrib.get("xMax", "0"))
                            wy1 = float(w_el.attrib.get("yMax", "0"))
                            l_words.append(w_txt)
                            words.append({
                                "text": w_txt,
                                "x0": wx0,
                                "y0": wy0,
                                "x1": wx1,
                                "y1": wy1,
                            })
                    if l_words:
                        l_text = " ".join(l_words)
                        l_font = round(max(6.0, ly1 - ly0), 1)
                        line_heights.append(l_font)
                        lines.append(l_text)
                        line_infos.append({
                            "x0": lx0,
                            "y0": ly0,
                            "x1": lx1,
                            "y1": ly1,
                            "fontSize": l_font,
                            "text": l_text,
                        })
                text = "\n".join(lines).strip()
                if text:
                    blocks.append({
                        "x0": bx0,
                        "y0": by0,
                        "x1": bx1,
                        "y1": by1,
                        "fontSize": round(max(line_heights) if line_heights else 10.0, 1),
                        "text": text,
                        "lines": lines,
                        "lineInfos": line_infos,
                        "words": words,
                    })
        pages.append({"width": pw, "height": ph, "blocks": blocks})
    return pages


def run_pdftotext_bbox(pdf_path, first_page, last_page, reader=None):
    """
    Extract positioned blocks & words for a page range.
    Uses Poppler `pdftotext -bbox-layout` if available, and seamlessly falls back
    to pure-Python `pypdf` layout extraction on Windows/macOS/Linux without Poppler.
    """
    pages = _run_pdftotext_cli(pdf_path, first_page, last_page)
    if pages and any(p["blocks"] for p in pages):
        return pages
    return extract_pages_pypdf_layout(pdf_path, first_page, last_page, reader=reader)


def sort_blocks_multicolumn(blocks, page_width):
    """Order blocks column-by-column for multi-column academic papers."""
    if not blocks:
        return []

    mid_x = page_width * 0.5
    full_width = []
    left_col = []
    right_col = []

    for b in blocks:
        width = b["x1"] - b["x0"]
        if width > page_width * 0.58 or (b["x0"] < mid_x * 0.75 and b["x1"] > mid_x * 1.25):
            full_width.append(b)
        elif (b["x0"] + b["x1"]) / 2.0 < mid_x:
            left_col.append(b)
        else:
            right_col.append(b)

    if len(left_col) < 2 or len(right_col) < 2:
        return sorted(blocks, key=lambda b: (round(b["y0"], 1), round(b["x0"], 1)))

    col_top = min(b["y0"] for b in (left_col + right_col))
    top_full = sorted([b for b in full_width if b["y0"] <= col_top + 10], key=lambda b: b["y0"])
    bottom_full = sorted([b for b in full_width if b["y0"] > col_top + 10], key=lambda b: b["y0"])
    left_sorted = sorted(left_col, key=lambda b: (b["y0"], b["x0"]))
    right_sorted = sorted(right_col, key=lambda b: (b["y0"], b["x0"]))

    return top_full + left_sorted + right_sorted + bottom_full


def ocr_single_page(pdf_path, page_num):
    """Render one page with pdftoppm and run tesseract CLI on it."""
    tesseract_bin = find_binary("tesseract")
    pdftoppm_bin = find_binary("pdftoppm")
    if not tesseract_bin or not pdftoppm_bin:
        return ""
    with tempfile.TemporaryDirectory() as tmpdir:
        prefix = os.path.join(tmpdir, "page")
        subprocess.run(
            [pdftoppm_bin, "-png", "-r", "200", "-f", str(page_num), "-l", str(page_num), pdf_path, prefix],
            capture_output=True,
            creationflags=SUBPROCESS_FLAGS,
            check=False,
        )
        pngs = sorted(f for f in os.listdir(tmpdir) if f.endswith(".png"))
        if not pngs:
            return ""
        img_path = os.path.join(tmpdir, pngs[0])
        proc = subprocess.run(
            [tesseract_bin, img_path, "stdout"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=SUBPROCESS_FLAGS,
            check=False,
        )
        return proc.stdout.strip() if proc.returncode == 0 else ""


def extract_page_text_ordered(pdf_path, page_num, use_ocr=False, reader=None):
    pages = run_pdftotext_bbox(pdf_path, page_num, page_num, reader=reader)
    text = ""
    if pages:
        p = pages[0]
        ordered = sort_blocks_multicolumn(p["blocks"], p["width"])
        text = "\n\n".join(b["text"] for b in ordered if b["text"]).strip()

    ocr_used = False
    if len(text) < 25 and use_ocr:
        ocr_text = ocr_single_page(pdf_path, page_num)
        if ocr_text:
            text = ocr_text
            ocr_used = True

    return text, ocr_used


def _deref(obj):
    if hasattr(obj, "get_object"):
        try:
            return obj.get_object()
        except Exception:
            return obj
    return obj


def _resolve_outline_page(reader, item):
    """Safely resolve destination page number across /Dest, /A GoTo dicts, and named dests."""
    try:
        idx = reader.get_destination_page_number(item)
        if idx is not None:
            return max(1, int(idx) + 1)
    except Exception:
        pass

    obj = _deref(item)
    if isinstance(obj, dict):
        # Look for /A GoTo action -> /D destination
        action = _deref(obj.get("/A"))
        if isinstance(action, dict) and "/D" in action:
            dest = _deref(action["/D"])
            if isinstance(dest, list) and dest:
                page_ref = _deref(dest[0])
                for p_idx, page in enumerate(reader.pages):
                    if _deref(page) == page_ref or getattr(page, "indirect_reference", None) == dest[0]:
                        return p_idx + 1
            elif isinstance(dest, str) and hasattr(reader, "named_destinations"):
                named = reader.named_destinations.get(dest)
                if named:
                    try:
                        idx = reader.get_destination_page_number(named)
                        if idx is not None:
                            return max(1, int(idx) + 1)
                    except Exception:
                        pass
        # Named string destination on /Dest
        dest_val = _deref(obj.get("/Dest"))
        if isinstance(dest_val, str) and hasattr(reader, "named_destinations"):
            named = reader.named_destinations.get(dest_val)
            if named:
                try:
                    idx = reader.get_destination_page_number(named)
                    if idx is not None:
                        return max(1, int(idx) + 1)
                except Exception:
                    pass
    return 1


def extract_outline_recursive(reader, outline, level=1, out=None):
    if out is None:
        out = []
    for raw_item in outline:
        item = _deref(raw_item)
        if isinstance(item, list):
            extract_outline_recursive(reader, item, level + 1, out)
        else:
            title = getattr(item, "title", None) or (item.get("/Title") if isinstance(item, dict) else None)
            if not title:
                continue
            clean_title = re.sub(r"\s+", " ", str(title)).strip()
            if not clean_title:
                continue
            page_num = _resolve_outline_page(reader, item)
            out.append({"level": level, "title": clean_title, "page": page_num})

    # Unwrap single-root wrapper bookmark when it wraps deeper sections (common in LaTeX/Word PDFs)
    if level == 1 and len(out) > 2:
        l1_items = [entry for entry in out if entry["level"] == 1]
        if len(l1_items) == 1 and any(entry["level"] > 1 for entry in out):
            out = [
                {**entry, "level": max(1, entry["level"] - 1)}
                for entry in out[1:]
            ]
    return out


def _is_junk_title(title):
    cleaned = re.sub(r"\s+", " ", str(title or "")).strip()
    if len(cleaned) < 4:
        return True
    if cleaned.lower().endswith((".pdf", ".docx", ".doc", ".tex")):
        return True
    if JUNK_TITLE_RE.match(cleaned):
        return True
    return False


def extract_first_page_structure(pdf_path, reader=None):
    layout_pages = run_pdftotext_bbox(pdf_path, 1, 1, reader=reader)
    text, _ = extract_page_text_ordered(pdf_path, 1, use_ocr=False, reader=reader)
    if not text and not layout_pages:
        return {"title": "", "authors": "", "abstract": "", "titleConfidence": "low"}

    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    title = ""
    title_confidence = "low"

    if layout_pages and layout_pages[0]["blocks"]:
        page = layout_pages[0]
        page_height = page["height"] or 792.0
        page_width = page["width"] or 612.0

        # Use pypdf exact font sizes as tie-breaker / enrichment when available
        all_fonts = [b.get("fontSize", 10.0) for b in page["blocks"] if b.get("fontSize")]
        median_font = median(all_fonts) if all_fonts else 10.0
        max_font = max(all_fonts) if all_fonts else 10.0

        # Merge vertically adjacent top-half blocks with matching large font (multi-line titles)
        top_blocks = sorted(
            [b for b in page["blocks"] if b["y0"] <= page_height * 0.52],
            key=lambda b: (round(b["y0"], 1), round(b["x0"], 1)),
        )
        merged_blocks = []
        for b in top_blocks:
            b_txt = re.sub(r"\s+", " ", b["text"]).strip()
            if not b_txt:
                continue
            b_font = b.get("fontSize", 10.0)
            if merged_blocks:
                prev = merged_blocks[-1]
                prev_txt = prev["text"]
                v_gap = b["y0"] - prev["y1"]
                font_close = abs(b_font - prev["fontSize"]) <= max(1.5, prev["fontSize"] * 0.18)
                prev_is_boilerplate = bool(FRONT_BOILERPLATE_RE.search(prev_txt))
                cur_is_boilerplate = bool(FRONT_BOILERPLATE_RE.search(b_txt))
                if (
                    not prev_is_boilerplate
                    and not cur_is_boilerplate
                    and font_close
                    and b_font >= median_font * 1.15
                    and -4.0 <= v_gap <= max(14.0, prev["fontSize"] * 1.9)
                    and len(prev_txt) + len(b_txt) <= 240
                ):
                    prev["text"] = f"{prev_txt} {b_txt}"
                    prev["y1"] = max(prev["y1"], b["y1"])
                    prev["x0"] = min(prev["x0"], b["x0"])
                    prev["x1"] = max(prev["x1"], b["x1"])
                    continue
            merged_blocks.append({
                "x0": b["x0"],
                "y0": b["y0"],
                "x1": b["x1"],
                "y1": b["y1"],
                "fontSize": b_font,
                "text": b_txt,
            })

        candidates = []
        for block in merged_blocks:
            candidate = block["text"].strip(" -–—")
            if not 6 <= len(candidate) <= 260:
                continue
            if FRONT_BOILERPLATE_RE.search(candidate) or _is_junk_title(candidate):
                continue
            if SECTION_RE.match(candidate) or NUMBERED_HEADING_RE.match(candidate):
                continue
            words = re.findall(r"[\w'-]+", candidate)
            if len(words) < 2:
                continue

            font_size = block["fontSize"]
            font_ratio = font_size / max(1.0, median_font)
            y_ratio = block["y0"] / page_height
            width_ratio = (block["x1"] - block["x0"]) / page_width

            # Dominant font-size signal ensures arXiv watermarks / headers never outrank the paper title
            score = font_ratio * 6.5
            if font_size >= max_font * 0.92:
                score += 3.5
            score += max(0.0, 2.5 - y_ratio * 4.0)
            score += min(width_ratio, 0.85) * 1.5
            score += min(len(words), 16) * 0.12

            # Penalize author-list heuristics (many commas / short capitalized pairs)
            comma_count = candidate.count(",")
            if comma_count >= 3 and font_ratio < 1.25:
                score -= 3.5
            if candidate.isupper() and len(words) <= 4:
                score -= 0.8

            candidates.append((score, candidate, font_ratio))

        if candidates:
            best_score, best_title, best_font_ratio = max(candidates, key=lambda item: item[0])
            title = best_title
            title_confidence = "high" if best_font_ratio >= 1.35 else "medium"

    if not title:
        title = next(
            (
                line
                for line in lines
                if 8 <= len(line) <= 240
                and not SECTION_RE.match(line)
                and not FRONT_BOILERPLATE_RE.search(line)
                and not _is_junk_title(line)
            ),
            "",
        )

    authors = ""
    abstract_idx = None
    for idx, ln in enumerate(lines):
        if re.match(r"^Abstract\b[:.\-—\s]*", ln, re.IGNORECASE):
            abstract_idx = idx
            break

    title_idx = next((i for i, ln in enumerate(lines) if ln in title or title.startswith(ln)), 0)
    if abstract_idx is not None and abstract_idx > title_idx + 1:
        author_lines = [
            ln for ln in lines[title_idx + 1 : min(abstract_idx, title_idx + 5)]
            if not FRONT_BOILERPLATE_RE.search(ln)
        ]
        authors = ", ".join(author_lines[:3])
    elif len(lines) > title_idx + 1:
        cand_author = lines[title_idx + 1]
        if not FRONT_BOILERPLATE_RE.search(cand_author) and not SECTION_RE.match(cand_author):
            authors = cand_author

    abstract = ""
    m = re.search(
        r"(?:^|\n)\s*Abstract\s*[:.\-—]?\s*\n?([\s\S]{40,2200}?)(?=\n\s*(?:\d+\.?\s+Introduction|I\.?\s+Introduction|Keywords|Index Terms)\b|\n\n\n)",
        text,
        re.IGNORECASE,
    )
    if m:
        abstract = re.sub(r"\s+", " ", m.group(1)).strip()

    return {"title": title, "authors": authors, "abstract": abstract, "titleConfidence": title_confidence}


def _is_false_positive_heading(line):
    """Reject years, counts, metrics, citations, and long prose sentences."""
    if len(line) < 3 or len(line) > 105:
        return True
    if line.startswith("[") or line.endswith(",") or line.endswith(";"):
        return True
    # Dot leaders / printed TOC line ("1. Introduction ........ 3")
    if re.search(r"\.{3,}|\s+\d{1,4}$", line) and ".." in line:
        return True
    # Year or large metric at start ("2024 IEEE", "100 Million Parameters")
    m_num = re.match(r"^(\d+)", line)
    if m_num:
        val = int(m_num.group(1))
        if val >= 30:
            return True
    words = line.split()
    if len(words) > 12:
        return True
    if line.endswith(".") and len(words) > 6:
        return True
    return False


def detect_sections_heuristic(pdf_path, page_count, max_pages_scan=60, reader=None):
    limit = min(page_count, max_pages_scan)
    pages = run_pdftotext_bbox(pdf_path, 1, limit, reader=reader)
    if not pages:
        return []

    # 1. Identify running headers/footers repeated across >= 3 pages and modal body font size
    header_footer_counts = Counter()
    all_font_sizes = []
    printed_toc_pages = set()

    for page_idx, p in enumerate(pages):
        ph = p["height"] or 792.0
        toc_like_lines = 0
        has_contents_header = False
        for b in p["blocks"]:
            if b.get("fontSize"):
                all_font_sizes.append(b["fontSize"])
            for info in b.get("lineInfos", []):
                txt = info["text"].strip()
                norm = re.sub(r"\d+", "#", txt.lower())
                if info["y0"] <= ph * 0.08 or info["y1"] >= ph * 0.92:
                    header_footer_counts[norm] += 1
                if re.match(r"^(?:table of\s+)?contents\s*$", txt, re.IGNORECASE):
                    has_contents_header = True
                if re.search(r"(?:\.{3,}|\s{2,})\d{1,4}\s*$", txt):
                    toc_like_lines += 1
        if (has_contents_header and toc_like_lines >= 2) or toc_like_lines >= 5:
            printed_toc_pages.add(page_idx)

    repeated_hf = {k for k, cnt in header_footer_counts.items() if cnt >= 3}
    body_font = median(all_font_sizes) if all_font_sizes else 10.0

    sections = []
    seen = set()
    for page_idx, p in enumerate(pages):
        if page_idx in printed_toc_pages:
            continue
        ordered_blocks = sort_blocks_multicolumn(p["blocks"], p["width"])
        for b in ordered_blocks:
            line_items = b.get("lineInfos") or [
                {"text": ln, "fontSize": b.get("fontSize", body_font), "y0": b["y0"], "y1": b["y1"]}
                for ln in b.get("lines", [])
            ]
            for info in line_items:
                line = info["text"].strip()
                if _is_false_positive_heading(line):
                    continue
                norm = re.sub(r"\d+", "#", line.lower())
                if norm in repeated_hf:
                    continue

                is_named_sec = bool(SECTION_RE.match(line))
                num_match = NUMBERED_HEADING_RE.match(line)
                is_large_font = (
                    info.get("fontSize", body_font) >= body_font * 1.15
                    and len(line.split()) <= 8
                    and line[0].isupper()
                    and not FRONT_BOILERPLATE_RE.search(line)
                    and not line.endswith(".")
                )

                if is_named_sec or num_match or is_large_font:
                    key = (line.lower(), page_idx + 1)
                    if key not in seen:
                        seen.add(key)
                        level = 1
                        if num_match and num_match.group(1):
                            dots = num_match.group(1).count(".")
                            level = min(3, dots + 1)
                        elif re.match(r"^\d+\.\d+", line):
                            level = 2
                        sections.append({
                            "title": line,
                            "page": page_idx + 1,
                            "level": level,
                        })
    return sections


def extract_references(reader):
    collecting = False
    ref_buffer = []

    for page in reader.pages:
        try:
            text = page.extract_text() or ""
        except Exception:
            text = ""
        for line in text.splitlines():
            stripped = line.strip()
            if not collecting and re.match(r"^(?:\d+(?:\.\d+)*\.?\s+)?(References|Bibliography)\s*:?\s*$", stripped, re.IGNORECASE):
                collecting = True
                continue
            if collecting:
                if re.match(r"^(Appendix|Supplementary)\b", stripped, re.IGNORECASE):
                    collecting = False
                    break
                if stripped:
                    ref_buffer.append(stripped)

    if not ref_buffer:
        return []

    start_re = re.compile(r"^(?:\[\s*\d+\s*\]|\d{1,3}[.)])\s+|^[A-Z][^\n]{1,100}?\(\d{4}[a-z]?\)[.,]?")
    refs = []
    for line in ref_buffer:
        line = re.sub(r"\s+", " ", line).strip()
        if not line:
            continue
        if start_re.match(line) and refs:
            refs.append(line)
        elif refs:
            refs[-1] += " " + line
        elif start_re.match(line):
            refs.append(line)
        elif re.search(r"\b(?:doi\.org/|doi:\s*)10\.\d{4,9}/", line, re.IGNORECASE):
            refs.append(line)
    if not refs:
        joined = "\n".join(ref_buffer)
        refs = [re.sub(r"\s+", " ", entry).strip() for entry in re.split(r"(?=\[\d+\]\s*)", joined) if len(entry.strip()) > 20]
    return [ref for ref in refs if len(ref) > 20][:80]


def cmd_analyze(pdf_path):
    reader = PdfReader(pdf_path)
    meta = reader.metadata or {}
    page_count = len(reader.pages)
    file_size = os.path.getsize(pdf_path)

    toc = []
    try:
        if reader.outline:
            toc = extract_outline_recursive(reader, reader.outline)
    except Exception:
        toc = []

    first_struct = extract_first_page_structure(pdf_path, reader=reader) if page_count > 0 else {}
    raw_embedded_title = str(meta.get("/Title") or "").strip()
    embedded_title = "" if _is_junk_title(raw_embedded_title) else raw_embedded_title
    page_title = first_struct.get("title") or ""
    normalize_title = lambda value: re.sub(r"[^a-z0-9]", "", str(value).lower())
    embedded_norm = normalize_title(embedded_title)
    first_page_raw = (reader.pages[0].extract_text() or "") if page_count > 0 else ""
    page_norm = normalize_title(first_page_raw)
    metadata_title_matches_page = bool(embedded_norm and len(embedded_norm) >= 10 and embedded_norm in page_norm)

    if metadata_title_matches_page:
        title, title_source, title_confidence = embedded_title, "PDF metadata confirmed on first page", "high"
    elif page_title:
        title, title_source, title_confidence = page_title, "first-page layout", first_struct.get("titleConfidence", "medium")
    elif embedded_title and len(embedded_title) >= 8 and normalize_title(embedded_title) not in normalize_title(os.path.basename(pdf_path)):
        title, title_source, title_confidence = embedded_title, "PDF metadata (unconfirmed)", "low"
    else:
        title, title_source, title_confidence = os.path.basename(pdf_path), "filename fallback", "low"

    authors = str(meta.get("/Author") or "").strip() or first_struct.get("authors") or ""
    abstract = first_struct.get("abstract") or ""

    first_pages_text = "\n".join((page.extract_text() or "") for page in reader.pages[:3])
    doi_match = re.search(r"(?:https?://(?:dx\.)?doi\.org/|\bdoi\s*:\s*)?(10\.\d{4,9}/[^\s<>\"{}|\\^`]+)", first_pages_text, re.IGNORECASE)
    doi = doi_match.group(1).rstrip(".,;:)") if doi_match else ""
    if not doi:
        doi = str(meta.get("/doi") or meta.get("/DOI") or "").strip()

    heuristic_sections = []
    if len(toc) >= 2:
        sections = toc
    else:
        heuristic_sections = detect_sections_heuristic(pdf_path, page_count, reader=reader)
        sections = heuristic_sections if len(heuristic_sections) >= 2 else (toc or heuristic_sections)

    references = extract_references(reader)

    sample_pages = min(5, page_count)
    scanned_pages = []
    total_chars = 0
    for i in range(sample_pages):
        page_obj = reader.pages[i]
        txt = (page_obj.extract_text() or "").strip()
        total_chars += len(txt)
        has_images = len(getattr(page_obj, "images", []) or []) > 0
        if len(txt) < 30 and has_images:
            scanned_pages.append(i + 1)

    is_scanned = sample_pages > 0 and (len(scanned_pages) >= max(1, sample_pages // 2) or total_chars < 50)

    return {
        "ok": True,
        "metadata": {
            "title": title,
            "titleSource": title_source,
            "titleConfidence": title_confidence,
            "authors": authors,
            "doi": doi,
            "subject": str(meta.get("/Subject") or "").strip(),
            "keywords": str(meta.get("/Keywords") or "").strip(),
            "creator": str(meta.get("/Creator") or "").strip(),
            "producer": str(meta.get("/Producer") or "").strip(),
            "creationDate": str(meta.get("/CreationDate") or "").strip(),
            "pageCount": page_count,
            "fileSize": file_size,
        },
        "abstract": abstract,
        "toc": toc,
        "sections": sections,
        "references": references,
        "isScanned": is_scanned,
        "scannedSamplePages": scanned_pages,
        "ocrAvailable": has_tesseract_binary(),
    }


def cmd_metadata_context(pdf_path):
    """Collect bounded source evidence for AI-assisted bibliographic cleanup."""
    reader = PdfReader(pdf_path)
    page_count = len(reader.pages)
    first_pages = []
    for page_num in range(1, min(page_count, 3) + 1):
        text, _ = extract_page_text_ordered(pdf_path, page_num, use_ocr=False, reader=reader)
        first_pages.append({"page": page_num, "text": text[:5000]})

    outline = []
    try:
        if reader.outline:
            outline = extract_outline_recursive(reader, reader.outline)
    except Exception:
        outline = []
    detected_headings = detect_sections_heuristic(pdf_path, page_count, max_pages_scan=60, reader=reader)
    references = extract_references(reader)
    return {
        "ok": True,
        "pageCount": page_count,
        "embeddedTitle": str((reader.metadata or {}).get("/Title") or "").strip(),
        "firstPages": first_pages,
        "outline": outline[:100],
        "detectedHeadings": detected_headings[:100],
        "references": references[:25],
    }


def cmd_page_text(pdf_path, page_num, use_ocr=False):
    reader = PdfReader(pdf_path)
    total = len(reader.pages)
    p_num = max(1, min(total, int(page_num)))
    text, ocr_used = extract_page_text_ordered(pdf_path, p_num, use_ocr=use_ocr, reader=reader)
    return {
        "ok": True,
        "page": p_num,
        "text": text,
        "ocrUsed": ocr_used,
        "ocrAvailable": has_tesseract_binary(),
    }


def cmd_search(pdf_path, query, max_results=100):
    if not query or not query.strip():
        return {"ok": True, "results": []}

    reader = PdfReader(pdf_path)
    total = len(reader.pages)
    q = query.strip()
    q_lower = q.lower()
    q_tokens = [t for t in re.split(r"\s+", q_lower) if t]
    results = []

    chunk_size = 20
    for start in range(1, total + 1, chunk_size):
        end = min(total, start + chunk_size - 1)
        pages = run_pdftotext_bbox(pdf_path, start, end, reader=reader)
        for offset, p in enumerate(pages):
            page_num = start + offset
            pw = p["width"] or 1.0
            ph = p["height"] or 1.0
            all_words = []
            for b in p["blocks"]:
                all_words.extend(b["words"])

            matched_rects = []
            for idx, w in enumerate(all_words):
                if q_tokens and q_tokens[0] in w["text"].lower():
                    ok = True
                    span_words = [w]
                    for ti in range(1, len(q_tokens)):
                        if idx + ti >= len(all_words) or q_tokens[ti] not in all_words[idx + ti]["text"].lower():
                            ok = False
                            break
                        span_words.append(all_words[idx + ti])
                    if ok:
                        x0 = min(sw["x0"] for sw in span_words)
                        y0 = min(sw["y0"] for sw in span_words)
                        x1 = max(sw["x1"] for sw in span_words)
                        y1 = max(sw["y1"] for sw in span_words)
                        matched_rects.append({
                            "leftPct": x0 / pw,
                            "topPct": y0 / ph,
                            "widthPct": (x1 - x0) / pw,
                            "heightPct": (y1 - y0) / ph,
                        })

            if not matched_rects:
                continue

            full_text = " ".join(w["text"] for w in all_words)
            pos = full_text.lower().find(q_lower)
            if pos >= 0:
                s_idx = max(0, pos - 45)
                e_idx = min(len(full_text), pos + len(q) + 65)
                snippet = full_text[s_idx:e_idx].strip()
            else:
                snippet = q

            results.append({
                "page": page_num,
                "count": len(matched_rects),
                "snippet": snippet,
                "rects": matched_rects,
            })
            if len(results) >= max_results:
                return {"ok": True, "results": results}

    return {"ok": True, "results": results}


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "Usage: pdf_processor.py <analyze|metadata-context|page-text|search> <pdf_path> [...]"}))
        sys.exit(1)

    cmd = sys.argv[1]
    pdf_path = sys.argv[2]

    try:
        if cmd == "analyze":
            res = cmd_analyze(pdf_path)
        elif cmd == "metadata-context":
            res = cmd_metadata_context(pdf_path)
        elif cmd == "page-text":
            page_num = int(sys.argv[3]) if len(sys.argv) > 3 else 1
            use_ocr = "--ocr" in sys.argv
            res = cmd_page_text(pdf_path, page_num, use_ocr=use_ocr)
        elif cmd == "search":
            query = sys.argv[3] if len(sys.argv) > 3 else ""
            res = cmd_search(pdf_path, query)
        else:
            res = {"ok": False, "error": f"Unknown command: {cmd}"}
        print(json.dumps(res, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
