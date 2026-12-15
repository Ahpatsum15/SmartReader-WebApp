#!/usr/bin/env python3
"""
Tests for Zotero Integration (read-only local SQLite + attachments)
and Personal Research Knowledge Base (cross-doc hybrid search, filters, removal).
"""

import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
from test_pdf_processor import make_text_pdf  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../python"))
import zotero_bridge  # noqa: E402
import paper_rag  # noqa: E402
import knowledge_base  # noqa: E402


class TestZoteroAndKnowledgeBase(unittest.TestCase):
    def setUp(self):
        self.tmp_dirs = []
        self.tmp_files = []

    def tearDown(self):
        for p in self.tmp_files:
            if os.path.exists(p):
                os.unlink(p)
        for d in self.tmp_dirs:
            if os.path.exists(d):
                shutil.rmtree(d, ignore_errors=True)

    def test_zotero_local_sqlite_and_attachments(self):
        z_dir = tempfile.mkdtemp(prefix="sr-zotero-")
        self.tmp_dirs.append(z_dir)
        storage_dir = os.path.join(z_dir, "storage", "ATTKEY1")
        os.makedirs(storage_dir, exist_ok=True)
        pdf_file = os.path.join(storage_dir, "paper.pdf")
        with open(pdf_file, "wb") as f:
            f.write(b"%PDF-1.4\n%fake\n")

        db_path = os.path.join(z_dir, "zotero.sqlite")
        conn = sqlite3.connect(db_path)
        cur = conn.cursor()
        cur.executescript("""
            CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
            CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INTEGER, key TEXT, dateAdded TEXT, dateModified TEXT);
            CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY);
            CREATE TABLE fields (fieldID INTEGER PRIMARY KEY, fieldName TEXT);
            CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT);
            CREATE TABLE itemData (itemID INTEGER, fieldID INTEGER, valueID INTEGER);
            CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
            CREATE TABLE itemCreators (itemID INTEGER, creatorID INTEGER, orderIndex INTEGER);
            CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT);
            CREATE TABLE itemTags (itemID INTEGER, tagID INTEGER);
            CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, parentCollectionID INTEGER, key TEXT);
            CREATE TABLE collectionItems (collectionID INTEGER, itemID INTEGER);
            CREATE TABLE itemAttachments (itemID INTEGER, parentItemID INTEGER, path TEXT, contentType TEXT);

            INSERT INTO itemTypes VALUES (1, 'journalArticle'), (2, 'attachment');
            INSERT INTO items VALUES (10, 1, 'PAPER1', '2026-01-01', '2026-01-02');
            INSERT INTO items VALUES (11, 2, 'ATTKEY1', '2026-01-01', '2026-01-02');
            INSERT INTO items VALUES (12, 1, 'PAPER2', '2026-01-01', '2026-01-01');

            INSERT INTO fields VALUES (1, 'title'), (2, 'date'), (3, 'DOI');
            INSERT INTO itemDataValues VALUES (1, 'Quantum Relative Entropy Bounds'), (2, '2025'), (3, '10.1000/qre'), (4, 'Paper Without PDF');
            INSERT INTO itemData VALUES (10, 1, 1), (10, 2, 2), (10, 3, 3), (12, 1, 4);

            INSERT INTO creators VALUES (1, 'Alice', 'Quantum');
            INSERT INTO itemCreators VALUES (10, 1, 0);

            INSERT INTO tags VALUES (1, 'quantum-info');
            INSERT INTO itemTags VALUES (10, 1);

            INSERT INTO collections VALUES (1, 'Quantum Papers', NULL, 'COL1');
            INSERT INTO collectionItems VALUES (1, 10);

            INSERT INTO itemAttachments VALUES (11, 10, 'storage:paper.pdf', 'application/pdf');
        """)
        conn.commit()
        conn.close()

        private_tmp = tempfile.mkdtemp(prefix="sr-zotero-tmp-")
        self.tmp_dirs.append(private_tmp)
        old_tempdir = tempfile.tempdir
        tempfile.tempdir = private_tmp
        try:
            res = zotero_bridge.list_local_zotero(z_dir)
        finally:
            tempfile.tempdir = old_tempdir
        self.assertEqual(os.listdir(private_tmp), [], "Zotero's copied database temp file should be removed")
        self.assertTrue(res["ok"])
        self.assertEqual(len(res["collections"]), 1)
        self.assertEqual(len(res["items"]), 2)

        by_key = {it["key"]: it for it in res["items"]}
        self.assertEqual(by_key["PAPER1"]["title"], "Quantum Relative Entropy Bounds")
        self.assertEqual(by_key["PAPER1"]["authors"], "Alice Quantum")
        self.assertFalse(by_key["PAPER1"]["missingAttachment"])
        self.assertEqual(by_key["PAPER1"]["pdfPath"], pdf_file)
        self.assertTrue(by_key["PAPER2"]["missingAttachment"])

    def test_knowledge_base_cross_doc_search_filters_and_removal(self):
        work_dir = tempfile.mkdtemp(prefix="sr-kb-")
        self.tmp_dirs.append(work_dir)
        kb_path = os.path.join(work_dir, "kb.json")
        nb_path = os.path.join(work_dir, "notebook.json")
        rag_path = os.path.join(work_dir, "paper_rag.json")

        pdf_path = make_text_pdf([
            [
                (72, 740, 13, "1. Introduction"),
                (72, 715, 10, "Quantum relative entropy satisfies monotonicity under CPTP maps."),
            ]
        ], metadata={"/Title": "Quantum Info Foundations"})
        self.tmp_files.append(pdf_path)

        paper_rag.build_index(pdf_path, cache_path=rag_path)
        knowledge_base.index_paper_into_kb(kb_path, rag_path, pdf_path, "Quantum Info Foundations", tags=["quantum"])

        with open(nb_path, "w", encoding="utf-8") as f:
            json.dump([
                {
                    "id": "n1",
                    "title": "Data Processing Inequality Note",
                    "userAnnotations": "Quantum relative entropy never increases under noisy channels.",
                    "explanation": "By Petz theorem, equality holds iff the channel is sufficient.",
                    "sourceDoc": "Quantum Info Foundations",
                    "sourcePath": pdf_path,
                    "page": 1,
                    "tags": ["quantum", "entropy"],
                    "createdAt": "2026-12-14T10:00:00Z",
                }
            ], f)

        knowledge_base.sync_notebook(kb_path, nb_path)

        res_all = knowledge_base.search_kb(kb_path, "What have I previously learned about quantum relative entropy?")
        self.assertTrue(res_all["ok"])
        types = {r["sourceType"] for r in res_all["results"]}
        self.assertIn("note", types)
        self.assertIn("paper", types)

        res_notes_only = knowledge_base.search_kb(kb_path, "quantum relative entropy", source_type="note", tag="entropy")
        self.assertEqual(len(res_notes_only["results"]), 1)
        self.assertEqual(res_notes_only["results"][0]["sourceType"], "note")

        # Remove document from index
        rem = knowledge_base.remove_document(kb_path, pdf_path)
        self.assertGreater(rem["removed"], 0)
        self.assertEqual(rem["totalEntries"], 0)

    def test_selected_collection_retrieval_separates_related_and_unrelated_papers(self):
        work_dir = tempfile.mkdtemp(prefix="sr-kb-collections-")
        self.tmp_dirs.append(work_dir)
        kb_path = os.path.join(work_dir, "kb.json")
        entries = [
            {"id": "a1", "sourceType": "paper", "sourcePath": "/papers/entropy-a.pdf", "paper": "Entropy Bounds", "title": "Assumptions", "page": 2, "text": "Assume finite dimensional quantum states and a completely positive trace preserving channel to establish entropy monotonicity."},
            {"id": "b1", "sourceType": "paper", "sourcePath": "/papers/entropy-b.pdf", "paper": "Quantum Recovery", "title": "Main theorem", "page": 5, "text": "Under finite dimensional assumptions, quantum relative entropy decreases under a completely positive trace preserving map."},
            {"id": "c1", "sourceType": "paper", "sourcePath": "/papers/astronomy.pdf", "paper": "Stellar Spectra", "title": "Observations", "page": 8, "text": "We measure stellar spectra and infer the temperature of distant stars from absorption lines."},
        ]
        knowledge_base.save_kb(kb_path, {"entries": entries})

        related = knowledge_base.search_kb(
            kb_path,
            "quantum relative entropy assumptions CPTP map",
            source_type="paper",
            source_paths=["/papers/entropy-a.pdf", "/papers/entropy-b.pdf"],
            top_k=10,
        )["results"]
        self.assertEqual({r["sourcePath"] for r in related}, {"/papers/entropy-a.pdf", "/papers/entropy-b.pdf"})
        self.assertTrue(all(r["page"] for r in related))

        unrelated = knowledge_base.search_kb(
            kb_path,
            "stellar spectra temperature absorption lines",
            source_type="paper",
            source_paths=["/papers/astronomy.pdf"],
            top_k=10,
        )["results"]
        self.assertEqual({r["sourcePath"] for r in unrelated}, {"/papers/astronomy.pdf"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
