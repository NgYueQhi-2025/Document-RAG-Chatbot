# Project-3: AI Chatbot with Document RAG

Production Document RAG (Retrieval-Augmented Generation) chatbot built with Next.js, `pdf-parse`, `js-tiktoken`, vector embeddings, PostgreSQL `pgvector` cosine similarity search, Server-Sent Events (SSE) streaming, and interactive inline source citations.

## 7-Step RAG Pipeline

1. **PDF Uploaded** (`POST /api/upload`, `components/PdfUploader.jsx`) — Multipart PDF upload with validation and metadata creation.
2. **Text Extracted** (`POST /api/process`) — Server-side text and page count extraction via `pdf-parse`.
3. **Chunked** (`lib/chunker.js`) — Exact `cl100k_base` tokenization splitting documents into **500-token chunks with 50-token overlap** and sentence-boundary preservation.
4. **Embedded** (`lib/embedder.js`) — 1536-dimensional L2-normalized vector embeddings using OpenAI `text-embedding-3-small` (with automatic Gemini `gemini-embedding-001` and local fallback support).
5. **Stored** (`lib/db.js`, `sql/enable-pgvector.sql`, `prisma/schema.prisma`) — Stores chunks and `vector(1536)` embeddings in Supabase PostgreSQL with `pgvector` HNSW cosine indexing (with automatic local fallback before SQL setup).
6. **Searched** (`lib/vectorSearch.js`) — Cosine similarity search (`<=>`) retrieving the **Top 5** most relevant chunks per query.
7. **Answered** (`lib/claudeRAG.js`, `POST /api/chat`) — Streams grounded answers token-by-token over **SSE (`text/event-stream`)** with clickable `[Source N]` inline citations (supports Anthropic Claude, Google Gemini, and OpenAI).

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env.local` and set your keys:
- `SUPABASE_URL` & `SUPABASE_SECRET_KEY` (for Supabase PostgreSQL + `pgvector`)
- `OPENAI_API_KEY` (for `text-embedding-3-small` / optional chat)
- `GEMINI_API_KEY` & `GEMINI_MODEL` (for Google Gemini streaming answers / embeddings)
- `ANTHROPIC_API_KEY` (optional, for Claude streaming answers)

### 3. Enable pgvector in Supabase
Run `sql/enable-pgvector.sql` once in your Supabase SQL Editor to create the `vector` extension, `documents`, `document_chunks`, `chat_messages` tables, HNSW index, and `match_document_chunks` RPC function.

### 4. Start the app
```bash
npm run dev
```
Open `http://localhost:3000`.
