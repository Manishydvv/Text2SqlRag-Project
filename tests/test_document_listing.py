"""Unit tests for persistent document listing from cache storage backends."""

import io
import json
from unittest.mock import MagicMock, patch

from app.services.cache_service import CacheService
from app.services.local_storage import LocalStorageBackend
from app.services.s3_storage import S3StorageBackend


def test_local_storage_list_document_metadata(tmp_path):
    """LocalStorageBackend lists metadata.json across cached document folders."""
    storage = LocalStorageBackend(cache_dir=tmp_path)
    storage.save_metadata(
        "hash1",
        "pdf",
        {
            "document_id": "hash1",
            "original_filename": "policy.pdf",
            "file_size_bytes": 1234,
            "upload_timestamp": "2026-12-09T10:00:00Z",
        },
    )

    docs = storage.list_document_metadata()
    assert len(docs) == 1
    assert docs[0]["original_filename"] == "policy.pdf"
    assert docs[0]["file_size_bytes"] == 1234


def test_s3_storage_list_document_metadata_with_mock_client():
    """S3StorageBackend reads only */metadata.json objects across prefixes."""
    mock_client = MagicMock()
    paginator = MagicMock()
    paginator.paginate.return_value = [
        {
            "Contents": [
                {"Key": "pdf/abc123/document.pdf"},
                {"Key": "pdf/abc123/chunks.json"},
                {"Key": "pdf/abc123/metadata.json"},
                {"Key": "txt/def456/metadata.json"},
            ]
        }
    ]
    mock_client.get_paginator.return_value = paginator
    mock_client.get_object.side_effect = [
        {
            "Body": io.BytesIO(
                json.dumps(
                    {
                        "original_filename": "guide.pdf",
                        "file_size_bytes": 5000,
                        "upload_timestamp": "2026-12-09T10:00:00Z",
                    }
                ).encode("utf-8")
            )
        },
        {
            "Body": io.BytesIO(
                json.dumps(
                    {
                        "original_filename": "notes.txt",
                        "file_size_bytes": 200,
                        "upload_timestamp": "2026-12-09T11:00:00Z",
                    }
                ).encode("utf-8")
            )
        },
    ]

    with patch("boto3.client", return_value=mock_client):
        storage = S3StorageBackend(bucket_name="test-bucket")

    docs = storage.list_document_metadata()
    assert [d["original_filename"] for d in docs] == ["guide.pdf", "notes.txt"]
    assert mock_client.get_object.call_count == 2


def test_collect_uploaded_documents_merges_cache_and_upload_dir(tmp_path):
    """_collect_uploaded_documents merges persistent cache metadata and UPLOAD_DIR without duplicates."""
    import app.main as main_mod

    cache_dir = tmp_path / "cache"
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()

    storage = LocalStorageBackend(cache_dir=cache_dir)
    storage.save_metadata(
        "hash_a",
        "pdf",
        {
            "original_filename": "s3_only.pdf",
            "file_size_bytes": 4200,
            "upload_timestamp": "2026-12-09T09:00:00Z",
        },
    )
    storage.save_metadata(
        "hash_b",
        "pdf",
        {
            "original_filename": "both.pdf",
            "file_size_bytes": 1000,
            "upload_timestamp": "2026-12-09T08:00:00Z",
        },
    )
    (upload_dir / "both.pdf").write_bytes(b"duplicate")
    (upload_dir / "ephemeral.txt").write_bytes(b"hello")

    orig_cache = main_mod.cache_service
    orig_upload = main_mod.UPLOAD_DIR
    try:
        main_mod.cache_service = CacheService(storage_backend=storage)
        main_mod.UPLOAD_DIR = upload_dir
        docs = main_mod._collect_uploaded_documents()
    finally:
        main_mod.cache_service = orig_cache
        main_mod.UPLOAD_DIR = orig_upload

    names = [d["filename"] for d in docs]
    assert set(names) == {"s3_only.pdf", "both.pdf", "ephemeral.txt"}
    assert len(names) == 3
    both_entry = next(d for d in docs if d["filename"] == "both.pdf")
    assert both_entry["size_bytes"] == 1000
