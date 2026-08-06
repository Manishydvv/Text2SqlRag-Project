# Multi-Source RAG + Text-to-SQL Dockerfile
# Multi-stage build for optimized image size

# Stage 1: Base image with system dependencies
FROM python:3.12-slim as base

# Set environment variables
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Install system dependencies required for document processing
RUN apt-get update && apt-get install -y --no-install-recommends \
    # Required for python-magic
    libmagic1 \
    # Required for PDF processing
    poppler-utils \
    # Required for OCR in document processing
    tesseract-ocr \
    # Build tools for compiling Python packages
    gcc \
    g++ \
    # Required for rtree (spatial indexing library used by docling)
    libspatialindex-dev \
    # Required for OpenCV (used by docling for image processing)
    libgl1 \
    libglib2.0-0 \
    # Clean up to reduce image size
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Stage 2: Dependencies installation
FROM base as builder

# Set working directory
WORKDIR /app

# Copy uv binary
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

# Copy project files
COPY pyproject.toml uv.lock ./

# Tell uv to copy files instead of using hardlinks (which break when copying across Docker stages)
# and NEVER download standalone python versions (always use the system python)
ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON_DOWNLOADS=never

# Install Python dependencies using uv sync (this respects the CPU-only PyTorch index)
# It automatically creates a virtual environment at /app/.venv
RUN uv sync --frozen --no-dev --no-install-project

# Stage 3: Final runtime image
FROM base as runtime

# Set working directory
WORKDIR /app

# Copy Python virtual environment from builder
COPY --from=builder /app/.venv /app/.venv

# Make sure the virtual environment is in the PATH
ENV PATH="/app/.venv/bin:$PATH"

# Copy application code
COPY app/ ./app/
COPY static/ ./static/
COPY data/sql/ ./data/sql/
COPY data/generate_sample_data.py ./data/
COPY evaluate.py .
COPY tests/ ./tests/

# Create necessary directories
RUN mkdir -p data/uploads
# Note: Vanna 2.0 now uses Pinecone cloud storage (no local vanna_chromadb needed)

# Expose port
EXPOSE 8000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD python -c "import requests; requests.get('http://localhost:8000/health', timeout=5)" || exit 1

# Run the application
CMD ["/app/.venv/bin/python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]