import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Database,
  Copy,
  Check,
  ArrowRight,
  FileText,
  Sparkles,
  Code2,
  X,
} from "lucide-react";
import PdfUploader from "../components/PdfUploader";
import DocumentCard from "../components/DocumentCard";

const PIPELINE_STEPS = [
  { step: 1, title: "PDF uploaded", sub: "User uploads" },
  { step: 2, title: "Text extracted", sub: "pdf-parse" },
  { step: 3, title: "Chunked", sub: "500 tokens" },
  { step: 4, title: "Embedded", sub: "1536-dim vector" },
  { step: 5, title: "Stored", sub: "pgvector" },
  { step: 6, title: "Searched", sub: "Cosine, top 5" },
  { step: 7, title: "Answered", sub: "LLM + context" },
];

const CORE_CONCEPTS = [
  { title: "Chunking - 500 tokens - 50 overlap", desc: "Exact cl100k_base BPE tokenization" },
  { title: "Embeddings - text-embedding-3", desc: "1536-dim OpenAI / Gemini vector pipeline" },
  { title: "Vector similarity - Cosine search", desc: "pgvector <=> cosine distance ranking" },
  { title: "Context window - Top 5 chunks", desc: "Highest-similarity passages injected" },
  { title: "Streaming response - SSE", desc: "Real-time Server-Sent Events token stream" },
  { title: "Source citations", desc: "Interactive inline [Source N] chunk links" },
];

export default function HomePage() {
  const [documents, setDocuments] = useState([]);
  const [storageStatus, setStorageStatus] = useState(null);
  const [sqlMigration, setSqlMigration] = useState("");
  const [loading, setLoading] = useState(true);
  const [activePipelineStep, setActivePipelineStep] = useState(0);
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [busyDocId, setBusyDocId] = useState(null);

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await fetch("/api/documents");
      const data = await res.json();
      if (res.ok) {
        setDocuments(data.documents || []);
        setStorageStatus(data.storageStatus || null);
        if (data.sqlMigration) setSqlMigration(data.sqlMigration);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleDelete = async (docId) => {
    setBusyDocId(docId);
    try {
      await fetch(`/api/documents/${docId}`, { method: "DELETE" });
      await loadWorkspace();
    } finally {
      setBusyDocId(null);
    }
  };

  const handleReprocess = async (docId) => {
    setBusyDocId(docId);
    try {
      await fetch("/api/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: docId }),
      });
      await loadWorkspace();
    } finally {
      setBusyDocId(null);
    }
  };

  const copySql = async () => {
    if (!sqlMigration) return;
    try {
      await navigator.clipboard.writeText(sqlMigration);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      // ignore
    }
  };

  const readyDocs = documents.filter((d) => d.status === "ready");
  const totalChunks = documents.reduce((acc, d) => acc + (Number(d.chunk_count) || 0), 0);

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-8 space-y-6">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0e2257] via-[#152e6e] to-[#1e3a8a] text-white p-7 sm:p-9 shadow-lg">
        <div className="absolute -right-16 -top-16 w-72 h-72 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-bold tracking-widest uppercase text-amber-400">
              <Sparkles className="w-3.5 h-3.5" />
              <span>ANDP Experience · Build Projects</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
              AI Chatbot with Document RAG
            </h1>
            <p className="text-sm sm:text-base text-blue-100/90">
              PDF upload · Vector embeddings · Production RAG system with cosine Top-5 search, SSE streaming &amp; citations
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Link
                href="/documents"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-navy-900 text-xs font-bold hover:bg-blue-50 transition-colors shadow-sm"
              >
                <span>Browse Library</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              {readyDocs[0] && (
                <Link
                  href={`/chat/${readyDocs[0].id}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 text-xs font-semibold transition-colors"
                >
                  <span>Chat with Latest PDF →</span>
                </Link>
              )}
            </div>
          </div>

          <div className="flex md:flex-col items-center md:items-end gap-6 md:gap-4 shrink-0 border-t md:border-t-0 md:border-l border-white/15 pt-4 md:pt-0 md:pl-8">
            <div className="text-left md:text-right">
              <div className="text-3xl sm:text-4xl font-extrabold tabular-nums">
                {readyDocs.length}
              </div>
              <div className="text-[11px] font-semibold tracking-widest uppercase text-blue-200">
                Indexed Docs
              </div>
            </div>
            <div className="text-left md:text-right">
              <div className="text-3xl sm:text-4xl font-extrabold tabular-nums">
                {totalChunks}
              </div>
              <div className="text-[11px] font-semibold tracking-widest uppercase text-blue-200">
                Vector Chunks
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 7-Step RAG Pipeline Visualizer */}
      <section className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-5">
          <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wider">
            RAG Pipeline Architecture
          </h2>
          {activePipelineStep > 0 && activePipelineStep <= 5 && (
            <span className="text-xs font-semibold text-indigo-600 animate-pulse">
              Running Stage {activePipelineStep} of 5...
            </span>
          )}
          {activePipelineStep >= 6 && (
            <span className="text-xs font-semibold text-emerald-600">
              Steps 1–5 Indexed · Ready for Steps 6–7 in Chat
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {PIPELINE_STEPS.map((item) => {
            const isComplete = activePipelineStep > item.step || (readyDocs.length > 0 && item.step <= 5 && activePipelineStep === 0);
            const isCurrent = activePipelineStep === item.step;

            return (
              <div
                key={item.step}
                className={`relative rounded-xl p-3 text-center border transition-all ${
                  isCurrent
                    ? "border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-200"
                    : isComplete
                    ? "border-emerald-200 bg-emerald-50/40"
                    : "border-slate-100 bg-slate-50/60"
                }`}
              >
                <div
                  className={`w-8 h-8 mx-auto rounded-full text-xs font-bold flex items-center justify-center mb-2 transition-colors ${
                    isCurrent
                      ? "bg-indigo-600 text-white animate-pulse"
                      : isComplete
                      ? "bg-emerald-600 text-white"
                      : "bg-[#5b1799] text-white"
                  }`}
                >
                  {item.step}
                </div>
                <div className="text-xs font-bold text-slate-900 leading-tight">
                  {item.title}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">{item.sub}</div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Main Workspace Grid: Uploader + Core Concepts & DB Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <PdfUploader
            onStageChange={setActivePipelineStep}
            onComplete={() => {
              loadWorkspace();
            }}
          />
        </div>

        <div className="lg:col-span-5 space-y-5">
          {/* Core Concepts Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-800 mb-4">Core Concepts</h2>
            <ul className="divide-y divide-slate-100">
              {CORE_CONCEPTS.map((concept) => (
                <li key={concept.title} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-slate-800">{concept.title}</div>
                    <div className="text-xs text-slate-500">{concept.desc}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Vector Store Status Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                    storageStatus?.supabaseReady
                      ? "bg-emerald-50 text-emerald-600"
                      : "bg-amber-50 text-amber-600"
                  }`}
                >
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">Vector Storage Engine</div>
                  <div className="text-xs text-slate-500">
                    {storageStatus?.supabaseReady
                      ? "Supabase PostgreSQL + pgvector Active"
                      : "Local Vector Fallback Active"}
                  </div>
                </div>
              </div>

              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                  storageStatus?.supabaseReady
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-amber-100 text-amber-700"
                }`}
              >
                {storageStatus?.supabaseReady ? "pgvector" : "local"}
              </span>
            </div>

            {!storageStatus?.supabaseReady && (
              <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
                <p className="text-xs text-slate-500 leading-relaxed">
                  {storageStatus?.supabaseConfigured
                    ? "Supabase credentials are configured! Run sql/enable-pgvector.sql once in your Supabase SQL Editor to activate native pgvector storage."
                    : "Add SUPABASE_URL and SUPABASE_SECRET_KEY to .env.local and run sql/enable-pgvector.sql to use PostgreSQL pgvector."}
                </p>
                {sqlMigration && (
                  <button
                    type="button"
                    onClick={() => setShowSqlModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>View pgvector SQL Setup</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Documents */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Recent Documents</h2>
            <p className="text-xs text-slate-500">
              Select any indexed PDF to start a streaming RAG conversation with citations.
            </p>
          </div>
          <Link
            href="/documents"
            className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800"
          >
            <span>View All ({documents.length})</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-48 rounded-2xl bg-white border border-slate-200 animate-pulse p-5"
              />
            ))}
          </div>
        ) : documents.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center">
            <FileText className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-700">No PDFs indexed yet</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Upload your first PDF document above to run the 7-step RAG pipeline and start asking questions with cited answers.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {documents.slice(0, 6).map((doc) => (
              <DocumentCard
                key={doc.id}
                document={doc}
                onDelete={handleDelete}
                onReprocess={handleReprocess}
                isDeleting={busyDocId === doc.id}
                isReprocessing={busyDocId === doc.id}
              />
            ))}
          </div>
        )}
      </section>

      {/* SQL Migration Modal */}
      {showSqlModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900">Supabase pgvector SQL Setup</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Paste and run this once in Supabase Dashboard → SQL Editor.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSqlModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <pre className="p-5 overflow-auto text-xs font-mono bg-slate-950 text-slate-100 flex-1 leading-relaxed">
              {sqlMigration}
            </pre>
            <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500">File: sql/enable-pgvector.sql</span>
              <button
                type="button"
                onClick={copySql}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-navy-900 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
              >
                {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSql ? "Copied SQL!" : "Copy SQL"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
