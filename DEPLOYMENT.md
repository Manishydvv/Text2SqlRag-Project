# Deployment Guide

Complete guide for deploying the Multi-Source RAG + Text-to-SQL system to AWS Lambda, with both manual CLI setup and automated CI/CD via GitHub Actions.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Manual Deployment (AWS CLI)](#manual-deployment-aws-cli)
- [CI/CD Deployment (GitHub Actions)](#cicd-deployment-github-actions)
- [Environment Variables](#environment-variables)
- [Monitoring & Debugging](#monitoring--debugging)
- [Troubleshooting](#troubleshooting)
- [Cost Estimates](#cost-estimates)

---

## Architecture Overview

```mermaid
graph TB
    subgraph "Developer Workflow"
        A[Developer] -->|git push| B[GitHub Repository]
    end

    subgraph "GitHub Actions CI/CD"
        B -->|Trigger on push to main| C[Build Docker Image]
        C --> D[Push to ECR]
        D --> E[Update Lambda Function]
        E --> F[Configure Environment]
        F --> G[Run Health Checks]
    end

    subgraph "AWS Infrastructure"
        D --> ECR["Amazon ECR<br/>Docker Registry"]
        E --> Lambda["AWS Lambda<br/>x86-64, 3GB RAM<br/>15-min timeout"]
        Lambda --> FunctionURL["Lambda Function URL<br/>Public HTTPS Endpoint"]
        Lambda --> S3["S3 Bucket<br/>Document Cache"]
        Lambda --> CloudWatch["CloudWatch Logs"]
    end

    subgraph "External Services"
        Lambda --> OpenAI["OpenAI API"]
        Lambda --> Pinecone["Pinecone Vector DB"]
        Lambda --> Supabase["Supabase PostgreSQL"]
        Lambda --> Redis["Upstash Redis"]
    end
```

### Lambda Configuration

| Setting | Value | Purpose |
|---------|-------|---------|
| **Architecture** | x86-64 (AMD64) | PyTorch/ONNX/Docling compatibility |
| **Memory** | 3008 MB (3 GB) | Sufficient for PDF processing |
| **Timeout** | 900 seconds (15 min) | Handles large document uploads |
| **Ephemeral Storage** | 10 GB | Temporary file processing space |
| **Runtime** | Container (Python 3.12) | Full dependency control |
| **Handler** | `lambda_handler.handler` | Mangum ASGI adapter |
| **Access** | Lambda Function URL (NONE auth) | Direct HTTPS, bypasses API Gateway |

> **Why Function URL instead of API Gateway?**
> API Gateway has a hard 30-second timeout limit that cannot be increased. Lambda Function URLs support the full 15-minute Lambda timeout, which is essential for processing large PDF documents.

---

## Manual Deployment (AWS CLI)

### Prerequisites

- AWS CLI v2 installed and configured (`aws configure`)
- Docker installed and running
- An AWS account with IAM admin access

---

### Step 1: Create ECR Repositories

```bash
# Create repository for the main application image
aws ecr create-repository --repository-name rag-text-to-sql --region us-east-1

# Create repository for the base image (system dependencies)
aws ecr create-repository --repository-name lambda-python-deps --region us-east-1
```

---

### Step 2: Build and Push Docker Images

```bash
# Login to ECR
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com

# Build the base image (one-time, ~25 min)
docker build --platform linux/amd64 --provenance=false -f Dockerfile.lambda.base -t YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/lambda-python-deps:3.12 .
docker push YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/lambda-python-deps:3.12

# Build the application image (~5 min)
docker build --platform linux/amd64 --provenance=false -f Dockerfile.lambda -t YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/rag-text-to-sql:latest .
docker push YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/rag-text-to-sql:latest
```

> ⚠️ **Important:** The `--provenance=false` flag is required. Without it, Docker adds metadata that AWS Lambda does not support, and `CreateFunction` will fail with an "image manifest not supported" error.

---

### Step 3: Create IAM Role

```bash
# Create the Lambda execution role
aws iam create-role \
  --role-name rag-lambda-role \
  --assume-role-policy-document file://trust-policy.json

# Attach CloudWatch logging permissions
aws iam attach-role-policy \
  --role-name rag-lambda-role \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole

# Attach S3 access (use the least-privilege s3-cache-policy.json)
aws iam put-role-policy \
  --role-name rag-lambda-role \
  --policy-name S3CachePolicy \
  --policy-document file://s3-cache-policy.json
```

---

### Step 4: Create S3 Cache Bucket

```bash
# Create the bucket (name must be globally unique)
aws s3 mb s3://YOUR-UNIQUE-BUCKET-NAME --region us-east-1

# Apply lifecycle policy (auto-delete cached files after 30 days)
aws s3api put-bucket-lifecycle-configuration \
  --bucket YOUR-UNIQUE-BUCKET-NAME \
  --lifecycle-configuration file://s3-lifecycle.json
```

---

### Step 5: Create Lambda Function

```bash
aws lambda create-function \
  --function-name rag-text-to-sql-server \
  --package-type Image \
  --code ImageUri=YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/rag-text-to-sql:latest \
  --role arn:aws:iam::YOUR_ACCOUNT_ID:role/rag-lambda-role \
  --architectures x86_64 \
  --timeout 900 \
  --memory-size 3008 \
  --ephemeral-storage Size=10240 \
  --description "Multi-Source RAG + Text-to-SQL API" \
  --region us-east-1
```

---

### Step 6: Configure Environment Variables

```bash
aws lambda update-function-configuration \
  --function-name rag-text-to-sql-server \
  --environment Variables="{ \
    OPENAI_API_KEY=sk-..., \
    PINECONE_API_KEY=pcsk_..., \
    PINECONE_ENVIRONMENT=us-east-1-aws, \
    PINECONE_INDEX_NAME=rag-cache-docsqa, \
    DATABASE_URL=postgresql://..., \
    UPSTASH_REDIS_URL=https://..., \
    UPSTASH_REDIS_TOKEN=..., \
    S3_CACHE_BUCKET=YOUR-UNIQUE-BUCKET-NAME, \
    STORAGE_BACKEND=s3, \
    HOME=/tmp, \
    ENVIRONMENT=production \
  }"
```

> 💡 **Tip:** It is much easier to paste environment variables through the AWS Lambda Console (Configuration → Environment variables) to avoid PowerShell escaping issues.

---

### Step 7: Create Lambda Function URL

Lambda Function URLs provide a direct HTTPS endpoint with a 15-minute timeout (vs API Gateway's 30-second limit).

```bash
# Create the Function URL
aws lambda create-function-url-config \
  --function-name rag-text-to-sql-server \
  --auth-type NONE

# Permission 1: Function URL access
aws lambda add-permission \
  --function-name rag-text-to-sql-server \
  --statement-id FunctionURLInvokeFunctionUrl \
  --action lambda:InvokeFunctionUrl \
  --principal "*" \
  --function-url-auth-type NONE

# Permission 2: Public invocation (required since 2026)
aws lambda add-permission \
  --function-name rag-text-to-sql-server \
  --statement-id FunctionURLInvokeFunction \
  --action lambda:InvokeFunction \
  --principal "*"
```

> ⚠️ **2026 AWS Change:** Lambda Function URLs now require **two** permissions (`InvokeFunctionUrl` + `InvokeFunction`). Older guides only show one.

---

### Step 8: Test Your Deployment

```bash
# Get your Function URL
aws lambda get-function-url-config --function-name rag-text-to-sql-server

# Test the health endpoint
curl https://YOUR-FUNCTION-URL.lambda-url.us-east-1.on.aws/health

# Open the Swagger UI in your browser
# https://YOUR-FUNCTION-URL.lambda-url.us-east-1.on.aws/docs
```

---

## CI/CD Deployment (GitHub Actions)

Once the manual setup is complete, automate all future deployments with GitHub Actions. Every push to `main` will automatically build, push, and deploy.

### Step 1: Create a GitHub IAM User

```bash
# Create a dedicated IAM user for GitHub
aws iam create-user --user-name github-actions-cicd

# Attach the deployment policy
aws iam put-user-policy \
  --user-name github-actions-cicd \
  --policy-name GitHubActionsDeploy \
  --policy-document file://github-actions-policy.json

# Generate access keys (save these securely!)
aws iam create-access-key --user-name github-actions-cicd
```

---

### Step 2: Add GitHub Repository Secrets

Go to your GitHub repository → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.

Add each of these 10 secrets under **Secrets**:

| Secret Name | Value |
|------------|-------|
| `AWS_ACCESS_KEY_ID` | From Step 1 output |
| `AWS_SECRET_ACCESS_KEY` | From Step 1 output |
| `S3_CACHE_BUCKET` | Your S3 bucket name |
| `PINECONE_API_KEY` | Your Pinecone API key |
| `PINECONE_ENVIRONMENT` | e.g., `us-east-1-aws` |
| `PINECONE_INDEX_NAME` | e.g., `rag-cache-docsqa` |
| `OPENAI_API_KEY` | Your OpenAI API key |
| `DATABASE_URL` | Your Supabase connection string |
| `UPSTASH_REDIS_URL` | Your Upstash Redis URL |
| `UPSTASH_REDIS_TOKEN` | Your Upstash Redis token |

*(Optional)* To run the automated HTTP `/health` smoke test after deployment, add `LAMBDA_FUNCTION_URL` (your Function URL, without trailing `/`) under **Settings → Secrets and variables → Actions → Variables** (not Secrets, since Function URLs are public). If omitted, the workflow skips the HTTP check after updating Lambda.

---

### Step 3: Deploy

```bash
git add .
git commit -m "Initial deployment"
git push origin main
```

The GitHub Actions workflow (`.github/workflows/deploy.yml`) will automatically:

1. ✅ Build the Docker image for `linux/amd64`
2. ✅ Push to Amazon ECR (3 tags: `latest`, `amd64`, `commit-sha`)
3. ✅ Update the Lambda function code
4. ✅ Configure all environment variables from secrets
5. ✅ Run health check tests
6. ✅ Report deployment status

**First deployment:** ~30-35 minutes (builds base image)
**Subsequent deployments:** ~5-7 minutes (cached base image)

Monitor progress at: `https://github.com/YOUR_USERNAME/YOUR_REPO/actions`

---

## Environment Variables

### Required

| Variable | Description |
|----------|-------------|
| `OPENAI_API_KEY` | OpenAI API key for GPT-4 and embeddings |
| `PINECONE_API_KEY` | Pinecone API key |
| `PINECONE_ENVIRONMENT` | Pinecone environment (e.g., `us-east-1-aws`) |
| `PINECONE_INDEX_NAME` | Pinecone index name |
| `DATABASE_URL` | PostgreSQL connection string (Supabase Session Pooler IPv4) |

### Recommended

| Variable | Description |
|----------|-------------|
| `UPSTASH_REDIS_URL` | Upstash Redis URL for query caching |
| `UPSTASH_REDIS_TOKEN` | Upstash Redis authentication token |
| `CACHE_KEY_PREFIX` | Redis key prefix (default `t2sql:` — isolates shared Redis DBs) |
| `S3_CACHE_BUCKET` | S3 bucket name for document cache |
| `STORAGE_BACKEND` | Set to `s3` for Lambda, `local` for development |

### Lambda-Specific

| Variable | Value | Purpose |
|----------|-------|---------|
| `HOME` | `/tmp` | Writable directory for Lambda |
| `ENVIRONMENT` | `production` | Runtime environment flag |
| `HF_HOME` | `/tmp/.cache/huggingface` | HuggingFace model cache |
| `DOCLING_CACHE_DIR` | `/tmp/.cache/docling` | Docling model cache |

---

## Monitoring & Debugging

### CloudWatch Logs

```bash
# Stream live logs
aws logs tail /aws/lambda/rag-text-to-sql-server --follow

# View recent logs (last 5 minutes)
aws logs tail /aws/lambda/rag-text-to-sql-server --since 5m --format short
```

### Function Status

```bash
# Check function configuration
aws lambda get-function --function-name rag-text-to-sql-server \
  --query 'Configuration.{State:State,Memory:MemorySize,Timeout:Timeout,Arch:Architectures[0]}' \
  --output table

# Get Function URL
aws lambda get-function-url-config --function-name rag-text-to-sql-server
```

### Health Check

```bash
curl https://YOUR-FUNCTION-URL.lambda-url.us-east-1.on.aws/health | jq .
```

---

## Troubleshooting

### Common Issues

| Issue | Cause | Fix |
|-------|-------|-----|
| `image manifest not supported` | Docker provenance metadata | Build with `--provenance=false` |
| `413 Request Entity Too Large` | File > 6 MB through API Gateway | Use Lambda Function URL instead |
| `Task timed out after 60s` | Lambda timeout too low | Set `--timeout 900` |
| `tenant/user not found` | Supabase project paused | Unpause in Supabase Dashboard |
| `INIT_REPORT Phase: init Status: timeout` | Cold start > 10s | Normal on first request, services init lazily |
| `/docs` page broken on Function URL | Hardcoded `ROOT_PATH=/prod` | Already fixed in `lambda_handler.py` (`ROOT_PATH` unset by default; only set `ROOT_PATH=/prod` if using API Gateway) |
| `Connection refused` to Redis | Missing Redis env vars | Set `UPSTASH_REDIS_URL` and `UPSTASH_REDIS_TOKEN` |

### Updating the Lambda Function

```bash
# After code changes, rebuild and push
docker build --platform linux/amd64 --provenance=false -f Dockerfile.lambda \
  -t YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/rag-text-to-sql:latest .

docker push YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/rag-text-to-sql:latest

# Tell Lambda to use the new image
aws lambda update-function-code \
  --function-name rag-text-to-sql-server \
  --image-uri YOUR_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com/rag-text-to-sql:latest
```

---

## Cost Estimates

### AWS Services (100K requests/month)

| Service | Monthly Cost |
|---------|-------------|
| Lambda Compute (x86-64) | ~$20-25 |
| Lambda Requests | ~$2 |
| ECR Storage | ~$0.50 |
| CloudWatch Logs | ~$2-5 |
| S3 Storage | ~$0.25 |
| **AWS Total** | **~$25-33** |

### External Services

| Service | Monthly Cost |
|---------|-------------|
| Pinecone (2 indexes) | ~$70 |
| OpenAI (Embeddings + LLM) | ~$10-30 |
| Supabase (Free/Pro) | ~$0-25 |
| Upstash Redis | ~$0-10 |
| **External Total** | **~$80-135** |

### Grand Total: ~$105-168/month

> 💡 With 60% cache hit rate, you save ~$1,712/month on API costs at 1000 queries/day.

---

## AWS Policy Files Reference

| File | Purpose | When Needed |
|------|---------|-------------|
| `trust-policy.json` | IAM trust policy for Lambda role | Manual setup (Step 3) |
| `s3-cache-policy.json` | Least-privilege S3 access for Lambda | Manual setup (Step 3) |
| `s3-lifecycle.json` | Auto-delete cached files after 30 days | Manual setup (Step 4) |
| `github-actions-policy.json` | IAM permissions for GitHub Actions CI/CD | CI/CD setup (Step 1) |

---

**Last Updated:** 2026-08-06
