#!/usr/bin/env python3
"""
Read-only local Zotero SQLite bridge for Smart Reader.
Copies zotero.sqlite to a temporary file before reading so Zotero is never locked or modified.
Cross-platform safe for Windows, macOS, and Linux paths.
"""

import html
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path


if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


YEAR_RE = re.compile(r"\b(18|19|20)\d{2}\b")
CITEKEY_RE = re.compile(r"^\s*Citation Key\s*:\s*(\S+)", re.IGNORECASE | re.MULTILINE)
TAG_RE = re.compile(r"<[^>]+>")


def strip_html(raw_html):
    if not raw_html:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", raw_html, flags=re.IGNORECASE)
    text = re.sub(r"</p>", "\n", text, flags=re.IGNORECASE)
    text = TAG_RE.sub(" ", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_year(date_val):
    if not date_val:
        return ""
    m = YEAR_RE.search(str(date_val))
    return m.group(0) if m else str(date_val)[:4]


def extract_cite_key(extra_val):
    if not extra_val:
        return ""
    m = CITEKEY_RE.search(str(extra_val))
    return m.group(1).strip() if m else ""


def list_local_zotero(zotero_dir):
    zotero_dir = os.path.normpath(os.path.expanduser(zotero_dir))
    db_path = os.path.join(zotero_dir, "zotero.sqlite")
    if not os.path.exists(db_path):
        return {"ok": False, "error": f"zotero.sqlite not found in {zotero_dir}"}

    storage_dir = os.path.join(zotero_dir, "storage")
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = os.path.join(tmpdir, "zotero_ro.sqlite")
        shutil.copy2(db_path, tmp_db)

        # Path.as_uri() produces file:///C:/... on Windows and file:///... on POSIX
        db_uri = Path(tmp_db).resolve().as_uri() + "?mode=ro"
        conn = sqlite3.connect(db_uri, uri=True)
        conn.row_factory = sqlite3.Row
        try:
            cur = conn.cursor()

            # Check optional tables (e.g. itemNotes) so minimal test schemas still succeed
            cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
            existing_tables = {r["name"] for r in cur.fetchall()}

            # Collections
            cur.execute("""
                SELECT collectionID, collectionName, parentCollectionID, key
                FROM collections
                ORDER BY collectionName COLLATE NOCASE
            """)
            collections = []
            col_id_to_info = {}
            for row in cur.fetchall():
                c_obj = {
                    "id": row["collectionID"],
                    "key": row["key"],
                    "name": row["collectionName"],
                    "parentId": row["parentCollectionID"],
                }
                collections.append(c_obj)
                col_id_to_info[row["collectionID"]] = c_obj

            # Add parentKey for uniform tree building with Web API
            for c_obj in collections:
                pid = c_obj.get("parentId")
                c_obj["parentKey"] = col_id_to_info[pid]["key"] if pid in col_id_to_info else None

            # Top-level items (exclude attachments, notes, annotations, deleted)
            cur.execute("""
                SELECT i.itemID, i.key, it.typeName, i.dateAdded
                FROM items i
                JOIN itemTypes it ON i.itemTypeID = it.itemTypeID
                LEFT JOIN deletedItems di ON i.itemID = di.itemID
                WHERE di.itemID IS NULL
                  AND it.typeName NOT IN ('attachment', 'note', 'annotation')
                ORDER BY i.dateModified DESC
                LIMIT 2000
            """)
            base_items = cur.fetchall()

            items = []
            for row in base_items:
                item_id = row["itemID"]

                # All metadata fields
                cur.execute("""
                    SELECT f.fieldName, idv.value
                    FROM itemData id
                    JOIN fields f ON id.fieldID = f.fieldID
                    JOIN itemDataValues idv ON id.valueID = idv.valueID
                    WHERE id.itemID = ?
                """, (item_id,))
                fields = {r["fieldName"]: r["value"] for r in cur.fetchall()}

                # Creators
                cur.execute("""
                    SELECT c.firstName, c.lastName
                    FROM itemCreators ic
                    JOIN creators c ON ic.creatorID = c.creatorID
                    WHERE ic.itemID = ?
                    ORDER BY ic.orderIndex
                """, (item_id,))
                authors = ", ".join(
                    " ".join(p for p in [r["firstName"], r["lastName"]] if p).strip()
                    for r in cur.fetchall()
                )

                # Tags
                cur.execute("""
                    SELECT t.name
                    FROM itemTags itg
                    JOIN tags t ON itg.tagID = t.tagID
                    WHERE itg.itemID = ?
                """, (item_id,))
                tags = [r["name"] for r in cur.fetchall()]

                # Collection memberships
                cur.execute("SELECT collectionID FROM collectionItems WHERE itemID = ?", (item_id,))
                col_ids = [r["collectionID"] for r in cur.fetchall()]
                col_keys = [col_id_to_info[cid]["key"] for cid in col_ids if cid in col_id_to_info]
                col_names = [col_id_to_info[cid]["name"] for cid in col_ids if cid in col_id_to_info]

                # Child Notes (optional table)
                notes = []
                if "itemNotes" in existing_tables:
                    cur.execute("""
                        SELECT n.note
                        FROM itemNotes n
                        LEFT JOIN deletedItems di ON n.itemID = di.itemID
                        WHERE n.parentItemID = ? AND di.itemID IS NULL
                    """, (item_id,))
                    for nrow in cur.fetchall():
                        plain = strip_html(nrow["note"])
                        if plain:
                            notes.append(plain[:2000])

                # PDF Attachments
                cur.execute("""
                    SELECT ia.path, att_i.key AS attKey, ia.contentType
                    FROM itemAttachments ia
                    JOIN items att_i ON ia.itemID = att_i.itemID
                    LEFT JOIN deletedItems di ON att_i.itemID = di.itemID
                    WHERE ia.parentItemID = ? AND di.itemID IS NULL
                """, (item_id,))
                pdf_path = None
                pdf_file_name = None
                for att in cur.fetchall():
                    raw_path = att["path"] or ""
                    ct = (att["contentType"] or "").lower()
                    if ct == "application/pdf" or raw_path.lower().endswith(".pdf"):
                        if raw_path.startswith("storage:"):
                            rel = raw_path[len("storage:"):]
                            cand = os.path.normpath(os.path.join(storage_dir, att["attKey"], rel))
                            if os.path.exists(cand):
                                pdf_path = cand
                                pdf_file_name = os.path.basename(cand)
                                break
                        else:
                            norm_raw = os.path.normpath(raw_path)
                            if os.path.exists(norm_raw):
                                pdf_path = norm_raw
                                pdf_file_name = os.path.basename(norm_raw)
                                break

                publication = (
                    fields.get("publicationTitle")
                    or fields.get("proceedingsTitle")
                    or fields.get("bookTitle")
                    or fields.get("conferenceName")
                    or fields.get("websiteTitle")
                    or fields.get("blogTitle")
                    or fields.get("series")
                    or ""
                )
                publisher = (
                    fields.get("publisher")
                    or fields.get("institution")
                    or fields.get("university")
                    or ""
                )
                raw_date = fields.get("date") or ""
                extra = fields.get("extra") or ""

                items.append({
                    "itemId": item_id,
                    "key": row["key"],
                    "itemType": row["typeName"],
                    "title": fields.get("title") or "Untitled",
                    "shortTitle": fields.get("shortTitle") or "",
                    "authors": authors,
                    "date": raw_date,
                    "year": extract_year(raw_date),
                    "doi": fields.get("DOI") or "",
                    "abstract": fields.get("abstractNote") or "",
                    "publication": publication,
                    "volume": fields.get("volume") or "",
                    "issue": fields.get("issue") or "",
                    "pages": fields.get("pages") or "",
                    "publisher": publisher,
                    "place": fields.get("place") or "",
                    "url": fields.get("url") or "",
                    "isbn": fields.get("ISBN") or "",
                    "issn": fields.get("ISSN") or "",
                    "language": fields.get("language") or "",
                    "extra": extra,
                    "citeKey": extract_cite_key(extra),
                    "tags": tags,
                    "notes": notes,
                    "collectionIds": col_ids,
                    "collectionKeys": col_keys,
                    "collections": col_names,
                    "pdfPath": pdf_path,
                    "pdfFileName": pdf_file_name,
                    "missingAttachment": pdf_path is None,
                    "source": "zotero-local",
                })

            return {
                "ok": True,
                "source": "local_sqlite",
                "zoteroDir": zotero_dir,
                "collections": collections,
                "items": items,
            }
        finally:
            conn.close()


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "Usage: zotero_bridge.py list-local <zotero_dir>"}))
        sys.exit(1)

    cmd = sys.argv[1]
    try:
        if cmd == "list-local":
            res = list_local_zotero(sys.argv[2])
        else:
            res = {"ok": False, "error": f"Unknown command: {cmd}"}
        print(json.dumps(res, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
