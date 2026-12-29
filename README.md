# Multi-Source RAG + Text-to-SQL System

[![Python](https://img.shields.io/badge/Python-3.12+-blue.svg?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-005571?style=flat&logo=fastapi)](https://fastapi.tiangolo.com/)
[![AWS Lambda](https://img.shields.io/badge/AWS_Lambda-FF9900?style=flat&logo=aws-lambda&logoColor=white)](https://aws.amazon.com/lambda/)
[![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat&logo=docker&logoColor=white)](https://www.docker.com/)
[![CI/CD](https://github.com/Manishydvv/Text2SqlRag-Project/actions/workflows/deploy.yml/badge.svg)](https://github.com/Manishydvv/Text2SqlRag-Project/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
A production-ready FastAPI application that combines **Document RAG (Retrieval-Augmented Generation)** with **Text-to-SQL** capabilities, featuring intelligent query routing, multi-level caching, and serverless AWS deployment.

---

## ✨ Key Highlights

- 🎯 **Unified FastAPI + Web UI** — NexusAI chat workspace (`GET /`) + full REST API (`/docs`, `/redoc`)
- ⚡ **Multi-Level Caching** — Document cache (S3) + Query cache (Redis with project key prefix) = 40-60% cost reduction
- 🧠 **Intelligent Query Routing** — Automatic SQL / Documents / Hybrid detection with 60+ keywords
- 🔬 **Advanced Document Processing** — Docling integration with heading preservation and context-aware chunking
- ☁️ **AWS Lambda Serverless** — 15-minute timeout via Function URL, CI/CD with GitHub Actions
- 💰 **Cost Optimized** — ~$0.05 saved per cached RAG query, ~$0.08 per cached SQL generation

---

## 📊 System Architecture (End-to-End Query Flow)

```mermaid
flowchart TD
    User["Client / NexusAI Web UI"] -->|"POST /query"| API["FastAPI Gateway<br/>Uvicorn (Local) / Lambda + Mangum (Prod)"]
    API --> Router{"QueryRouter<br/>Keyword-Based Routing"}

    Router -->|"DOCUMENTS<br/>(or ambiguous default)"| RAGCache
    Router -->|"HYBRID<br/>(Runs Both)"| Hybrid["Hybrid Execution<br/>RAG + SQL"]
    Router -->|"SQL"| SQLGenCache

    Hybrid --> RAGCache
    Hybrid --> SQLGenCache

    subgraph RAG["RAG Pipeline (Unstructured Docs)"]
        RAGCache{"Redis Answer Cache<br/>t2sql:rag:hash:top_k"}
        RAGCache -->|"HIT (~5-10ms)"| RAGOut["Return Cached Answer<br/>+ Source Citations"]
        RAGCache -->|"MISS"| Embed["EmbeddingService<br/>Redis Check → OpenAI<br/>text-embedding-3-small"]
        Embed --> Pinecone[("Pinecone Vector DB<br/>Top-K Cosine Search")]
        Pinecone --> RAGLLM["RAGService (GPT-4o)<br/>Grounded Answer Gen"]
        RAGLLM -->|"Cache TTL: 1h"| RAGOut
    end

    subgraph SQL["SQL Pipeline (Structured DB)"]
        SQLGenCache{"Redis SQL-Gen Cache<br/>t2sql:sql_gen:hash"}
        SQLGenCache -->|"HIT"| Approval{"Approval Check<br/>auto_approve_sql or<br/>POST /query/sql/execute"}
        SQLGenCache -->|"MISS"| Vanna["Vanna 2.0 Agent (GPT-4o)<br/>Schema + Examples → SQL"]
        Vanna -->|"Cache TTL: 24h"| Approval

        Approval -->|"Pending Review"| Pending["Return query_id + SQL<br/>(Human-in-the-Loop)"]
        Approval -->|"Approved (SELECT)"| SQLResCache{"Redis Result Cache<br/>t2sql:sql_result:hash"}

        SQLResCache -->|"HIT"| SQLOut["Return Cached Rows"]
        SQLResCache -->|"Cache MISS"| PG[("Supabase PostgreSQL<br/>Execute SQL via IPv4")]
        PG -->|"Cache TTL: 15m"| SQLOut
    end

    RAGOut --> Final["Unified JSON Response<br/>(+ Opik Trace & Cache Stats)"]
    SQLOut --> Final
    Pending --> Final
```

---

## 🚀 Quick Start

### Local Development

```bash
# 1. Clone the repository
git clone https://github.com/Manishydvv/Text2SqlRag-Project.git
cd Text2SqlRag-Project

# 2. Install dependencies
uv sync

# 3. Configure environment variables
cp .env.example .env
# Edit .env with your API keys (see Configuration section below)

# 4. Run the application
uv run uvicorn app.main:app --reload

# 5. Open the interactive API docs
# http://localhost:8000/docs
```

### Docker

```bash
# 1. Configure environment
cp .env.example .env    # Edit with your API keys

# 2. Start the container
docker-compose up -d

# 3. API available at http://localhost:8000/docs

# 4. Stop
docker-compose down
```

---

## 📦 Prerequisites

| Requirement | Purpose | Required? |
|------------|---------|-----------|
| **Python 3.12+** | Runtime | ✅ Yes |
| **OpenAI API Key** | Embeddings + LLM | ✅ Yes |
| **Pinecone Account** | Vector storage (dim=1536, cosine) | ✅ Yes |
| **Supabase / PostgreSQL** | Text-to-SQL database | ✅ Yes |
| **Upstash Redis** | Query caching (40-60% cost savings) | ⭐ Recommended |
| **OPIK API Key** | LLM monitoring & observability | Optional |
| **AWS Account + CLI** | Production deployment | For deployment |
| **Docker** | Container builds | For deployment |

---

## ⚙️ Configuration

Create a `.env` file in the project root:

```env
# === Required ===
OPENAI_API_KEY=sk-...
PINECONE_API_KEY=pcsk_...
PINECONE_ENVIRONMENT=us-east-1-aws
PINECONE_INDEX_NAME=rag-documents
DATABASE_URL=postgresql://user:password@host:port/database

# === Recommended ===
UPSTASH_REDIS_URL=https://your-redis-url.upstash.io
UPSTASH_REDIS_TOKEN=your-redis-token
CACHE_KEY_PREFIX=t2sql:                  # Isolates keys when sharing a Redis DB

# === Storage Backend ===
STORAGE_BACKEND=local                    # "local" for dev, "s3" for AWS Lambda
S3_CACHE_BUCKET=your-s3-cache-bucket
AWS_REGION=us-east-1

# === Optional ===
OPIK_API_KEY=                            # Leave empty for local tracking
USE_DOCKLING=true                        # Set false in constrained runtimes
VANNA_MODEL=gpt-4o

# === Chunking Configuration ===
CHUNK_SIZE=512
MIN_CHUNK_SIZE=256
CHUNK_OVERLAP=50

# === SQL LLM Determinism ===
VANNA_TEMPERATURE=0.0                    # 0.0 = fully deterministic
VANNA_TOP_P=0.1
VANNA_SEED=42
VANNA_MAX_TOKENS=2000

# === Cache TTL (seconds) ===
CACHE_TTL_EMBEDDINGS=604800              # 7 days
CACHE_TTL_RAG=3600                       # 1 hour
CACHE_TTL_SQL_GEN=86400                  # 24 hours
CACHE_TTL_SQL_RESULT=900                 # 15 minutes
```

---

## 📖 API Reference

### Core Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/query` | ⭐ **Unified query** — Intelligent routing to SQL, Documents, or Hybrid |
| `POST` | `/upload` | Upload and process documents (PDF, DOCX, CSV, JSON, TXT) |
| `POST` | `/query/documents` | Query uploaded documents using RAG |
| `GET` | `/documents` | List all uploaded documents (persistent S3/local cache + uploads) |

### SQL Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/query/sql/generate` | Generate SQL from natural language |
| `POST` | `/query/sql/execute` | Execute a previously generated SQL query |
| `GET` | `/query/sql/pending` | List SQL queries awaiting approval |

### Cache Management

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/cache/query/stats` | Query cache hit rates and cost savings |
| `DELETE` | `/cache/query` | Clear query cache (by type or all) |
| `GET` | `/cache/stats` | Document cache statistics |
| `DELETE` | `/cache/clear` | Clear document cache |
| `DELETE` | `/vectors/clear` | Clear Pinecone vectors |

### System

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health` | Health check with service connectivity |
| `GET` | `/info` | System information and features |
| `GET` | `/stats` | Usage statistics and cost savings |
| `GET` | `/docs` | Interactive Swagger UI |
| `GET` | `/redoc` | ReDoc API documentation |

---

## 💡 Usage Examples

### Upload a Document
```bash
curl -X POST "http://localhost:8000/upload" -F "file=@policy.pdf"
```

### Ask a Question (Intelligent Routing)
```bash
curl -X POST "http://localhost:8000/query" \
  -H "Content-Type: application/json" \
  -d '{"question": "Show total revenue and explain our pricing strategy"}'
```
The router automatically detects this is a **HYBRID** query and returns both SQL results and document context.

### Query Documents (RAG)
```bash
curl -X POST "http://localhost:8000/query/documents" \
  -H "Content-Type: application/json" \
  -d '{"question": "What is the return policy?", "top_k": 3}'
```

### Generate and Execute SQL
```bash
# Step 1: Generate SQL
curl -X POST "http://localhost:8000/query/sql/generate" \
  -H "Content-Type: application/json" \
  -d '{"question": "How many customers do we have?"}'

# Step 2: Execute after review
curl -X POST "http://localhost:8000/query/sql/execute" \
  -H "Content-Type: application/json" \
  -d '{"query_id": "abc123", "approved": true}'
```

---

## 🧭 Query Routing

The system automatically routes queries based on keyword analysis:

| Route | Keywords (examples) | Use Case |
|-------|-------------------|----------|
| **SQL** | `count`, `total`, `sum`, `average`, `revenue`, `how many`, `top`, `list all` | Data retrieval from database |
| **Documents** | `what is`, `explain`, `define`, `policy`, `guide`, `how to`, `why` | Information from uploaded documents |
| **Hybrid** | `and explain`, `show data and describe` | Combine database results with document context |

---

## ⚡ Multi-Level Caching

The system uses two complementary caching layers:
1. **Tier 1 — Redis Query Cache (Upstash):** Caches embeddings, RAG answers, generated SQL, and SQL query results with project-scoped key prefixes (`t2sql:`) for ~5–10 ms retrieval.
2. **Tier 2 — Document Cache (S3 / Local):** Uses content-based **SHA-256** hashing to deduplicate uploaded files and avoid re-parsing or re-embedding identical documents.

### 1. Document Upload & Content-Hash Cache Flow (`POST /upload`)

```text
User uploads file (e.g., policy.pdf)
        │
        ▼
[1] Save temporarily to UPLOAD_DIR (data/uploads/ locally or /tmp/uploads/ on Lambda)
        │
        ▼
[2] Stream ENTIRE file in 8 KB chunks → SHA-256 → 64-char doc_id
    (e.g., doc_id = "82bb3bbc...", ext = "pdf")
        │
        ▼
[3] Check cache at s3://bucket/{ext}/{doc_id}/ (or local CACHE_DIR/{doc_id}/)
    Verify all 4 files exist: document.{ext}, chunks.json, embeddings.npy, metadata.json
        │
        ├── YES (CACHE HIT) ───────────────────────────────────────────┐
        │   • Skip document parsing (Docling / Unstructured)           │
        │   • Skip OpenAI embedding API calls                          │
        │   • Skip S3 upload                                           │
        │   • Load chunks.json & embeddings.npy directly from cache    │
        │                                                              │
        └── NO (CACHE MISS) ───────────────────────────────────────────┤
            • Parse & chunk document (Docling / Unstructured+semchunk) │
            • Call OpenAI (text-embedding-3-small) to embed chunks     │
            • Save all 4 artifacts to S3 / local cache:                │
              {ext}/{doc_id}/document.{ext}, chunks.json,              │
              embeddings.npy, metadata.json                            │
                                                                       │
        ┌──────────────────────────────────────────────────────────────┘
        ▼
[4] Upsert chunks + embeddings into Pinecone (runs on both HIT & MISS)
        │
        ▼
[5] On CACHE MISS only: invalidate `t2sql:rag:*` keys in Redis
```

### 2. Query-Level Redis Cache Flow (`POST /query`)

```text
User asks a question → QueryRouter classifies intent (DOCUMENTS / SQL / HYBRID)
        │
        ├── DOCUMENTS (RAG Pipeline)
        │     ├─ Check `t2sql:rag:<sha256(question.lower())>:<top_k>` (TTL: 1h)
        │     │    ├─ HIT  → Return cached GPT-4o answer + sources (~5-10 ms)
        │     │    └─ MISS → Check `t2sql:embedding:<sha256(text)>` (TTL: 7d)
        │     │              → Embed uncached text → Search Pinecone → GPT-4o → Cache answer
        │
        └── SQL (Text-to-SQL Pipeline)
              ├─ Step A: Check `t2sql:sql_gen:<sha256(question.lower())>` (TTL: 24h)
              │    ├─ HIT  → Reuse cached SQL (skip Vanna + GPT-4o)
              │    └─ MISS → Vanna 2.0 (GPT-4o) generates SQL → Cache SQL
              │
              └─ Step B (SELECT queries only): Check `t2sql:sql_result:<sha256(normalized_sql)>` (TTL: 15m)
                   ├─ HIT  → Return cached rows (skip PostgreSQL query)
                   └─ MISS → Execute on Supabase PostgreSQL → Cache rows
```

| Cache Type | Redis Key / Storage | TTL | Cost Savings per Hit |
|------------|---------------------|-----|---------------------|
| RAG Answers | `t2sql:rag:<hash>:<top_k>` | 1 hour | ~$0.05 |
| SQL Generation | `t2sql:sql_gen:<hash>` | 24 hours | ~$0.08 |
| SQL Results | `t2sql:sql_result:<hash>` | 15 minutes | ~$0.01 |
| Embeddings | `t2sql:embedding:<hash>` | 7 days | ~$0.00002 |
| Document Chunks | `{ext}/{doc_id}/` (S3 / Local) | Permanent | Avoids re-processing |

**With 60% cache hit rate:** ~$1,712/month savings on 1000 queries/day.

---

## 🏗️ Project Structure

```
text2sqlrag-project/
├── .github/workflows/
│   ├── deploy.yml                  # CI/CD deployment pipeline
│   └── test.yml                    # PR testing workflow
├── app/
│   ├── main.py                     # FastAPI app with 18 endpoints
│   ├── config.py                   # Pydantic settings
│   ├── logging_config.py           # Structured logging
│   ├── utils.py                    # Validation & error handling
│   └── services/
│       ├── cache_service.py        # Document cache (S3/local)
│       ├── docling_service.py      # Docling PDF integration
│       ├── document_service.py     # Document parsing & chunking
│       ├── embedding_service.py    # OpenAI embeddings + cache
│       ├── local_storage.py        # Local file storage backend
│       ├── query_cache_service.py  # Redis query cache
│       ├── rag_service.py          # RAG pipeline + GPT-4
│       ├── router_service.py       # Intelligent query routing
│       ├── s3_storage.py           # S3 storage backend
│       ├── sql_service.py          # Vanna Text-to-SQL
│       ├── storage_backend.py      # Storage backend interface
│       └── vector_service.py       # Pinecone operations
├── data/
│   ├── sql/schema.sql              # Database schema
│   └── generate_sample_data.py     # Faker-based sample data
├── static/
│   ├── index.html                  # NexusAI web UI
│   ├── app.js                      # Frontend chat & upload logic
│   └── styles.css                  # UI styling
├── tests/
│   ├── test_queries.json           # RAGAS evaluation queries
│   ├── test_storage_backends.py    # Local & S3 storage backend tests
│   ├── test_query_cache_service.py # Redis prefix isolation tests
│   └── test_document_listing.py    # Persistent document listing tests
├── Dockerfile                      # Local Docker image
├── Dockerfile.lambda               # Lambda Docker image
├── Dockerfile.lambda.base          # Lambda base image (system deps)
├── docker-compose.yml              # Docker Compose config
├── lambda_handler.py               # AWS Lambda entry point
├── evaluate.py                     # RAGAS evaluation script
├── requirements.txt                # Python dependencies
└── DEPLOYMENT.md                   # Deployment guide
```

---

## 📊 Database Setup

1. Create your tables in Supabase by running [schema.sql](data/sql/schema.sql) in the SQL Editor
2. Populate with sample data:
   ```bash
   python data/generate_sample_data.py
   ```
   This generates 100 customers, 50 products, and 200 orders using the Faker library.

---

## 🚀 Deployment

For complete deployment instructions (manual AWS CLI setup, CI/CD with GitHub Actions, and troubleshooting), see **[DEPLOYMENT.md](DEPLOYMENT.md)**.

| Method | Best For | Setup Time |
|--------|----------|------------|
| **Lambda Function URL** ⭐ | Production | 30-45 min |
| **Docker** | Local development | 5 min |
| **GitHub Actions CI/CD** | Automated deployments | 15 min (after manual setup) |

---

## 📊 Evaluation

```bash
python evaluate.py
```

| Metric | Target |
|--------|--------|
| Faithfulness | > 0.7 |
| Answer Relevancy | > 0.8 |
| Cache Hit Rate | 40-60% |
| Response Time | < 15 seconds |

---

## 📚 Tech Stack

| Technology | Purpose |
|-----------|---------|
| [FastAPI](https://fastapi.tiangolo.com) | Web framework |
| [OpenAI](https://platform.openai.com/docs) | GPT-4 + Embeddings |
| [Pinecone](https://docs.pinecone.io) | Vector database |
| [Vanna.ai](https://vanna.ai/docs) | Text-to-SQL |
| [Docling](https://github.com/DS4SD/docling) | Document parsing |
| [Upstash Redis](https://docs.upstash.com/redis) | Serverless cache |
| [Supabase](https://supabase.com) | PostgreSQL database |
| [AWS Lambda](https://docs.aws.amazon.com/lambda/) | Serverless compute |
| [OPIK](https://www.opik.ai/docs) | LLM monitoring |

---

**Built with ❤️ using FastAPI, OpenAI, Pinecone, Vanna.ai, Docling, Upstash Redis, and AWS Lambda**
