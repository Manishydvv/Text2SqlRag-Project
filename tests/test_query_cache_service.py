"""Unit tests for QueryCacheService key prefix isolation and safe cache clearing."""

from unittest.mock import MagicMock, patch

from app.services.query_cache_service import QueryCacheService


def _make_service(key_prefix: str = "t2sql:") -> tuple[QueryCacheService, MagicMock]:
    """Create an enabled QueryCacheService backed by a mocked Upstash Redis client."""
    mock_client = MagicMock()
    mock_client.ping.return_value = "PONG"
    with patch("upstash_redis.Redis", return_value=mock_client):
        svc = QueryCacheService(
            redis_url="https://example.upstash.io",
            redis_token="test-token",
            key_prefix=key_prefix,
        )
    return svc, mock_client


def test_key_prefix_normalization():
    """Prefix without trailing colon is normalized automatically."""
    svc, _ = _make_service(key_prefix="t2sql")
    assert svc.key_prefix == "t2sql:"
    assert svc.get_rag_key("What is the policy?", 3).startswith("t2sql:rag:")
    assert svc.get_embedding_key("hello").startswith("t2sql:embedding:")
    assert svc.get_sql_gen_key("count users").startswith("t2sql:sql_gen:")
    assert svc.get_sql_result_key("SELECT 1").startswith("t2sql:sql_result:")


def test_delete_scopes_pattern_to_prefix():
    """delete('rag:*') only queries and deletes prefixed keys."""
    svc, client = _make_service(key_prefix="t2sql:")
    client.keys.return_value = ["t2sql:rag:abc:3", "t2sql:rag:def:3"]

    deleted = svc.delete("rag:*")

    assert deleted == 2
    client.keys.assert_called_once_with("t2sql:rag:*")
    assert client.delete.call_count == 2
    client.delete.assert_any_call("t2sql:rag:abc:3")
    client.delete.assert_any_call("t2sql:rag:def:3")


def test_flush_all_with_prefix_does_not_call_flushdb():
    """flush_all() must not wipe another project's keys when key_prefix is set."""
    svc, client = _make_service(key_prefix="t2sql:")
    client.keys.return_value = ["t2sql:rag:1:3", "t2sql:sql_gen:2"]

    result = svc.flush_all()

    assert result is True
    client.flushdb.assert_not_called()
    client.keys.assert_called_once_with("t2sql:*")
    assert client.delete.call_count == 2


def test_flush_all_without_prefix_calls_flushdb():
    """flush_all() falls back to flushdb() only when no key_prefix is configured."""
    svc, client = _make_service(key_prefix="")

    result = svc.flush_all()

    assert result is True
    client.flushdb.assert_called_once()
