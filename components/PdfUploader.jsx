import React, { useRef, useState } from "react";
import Link from "next/link";
import {
  UploadCloud,
  FileText,
  CheckCircle2,
  Loader2,
  AlertCircle,
  ArrowRight,
  X,
} from "lucide-react";

const STAGES = [
  { id: 1, label: "Uploading PDF", sub: "Saving document" },
  { id: 2, label: "Extracting text", sub: "pdf-parse" },
  { id: 3, label: "Chunking", sub: "500 tokens · 50 overlap" },
  { id: 4, label: "Embedding", sub: "1536-dim vectors" },
  { id: 5, label: "Storing", sub: "pgvector index" },
];

const PdfUploader = ({ onUpload, onStageChange, onComplete }) => {
  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [customTitle, setCustomTitle] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [activeStage, setActiveStage] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const setStage = (num) => {
    setActiveStage(num);
    if (onStageChange) onStageChange(num);
  };

  const handleFileSelect = (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setError("Please select a valid PDF (.pdf) file.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError("PDF file exceeds the 25 MB upload limit.");
      return;
    }
    setError("");
    setResult(null);
    setSelectedFile(file);
    setCustomTitle(file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim());
    if (onUpload) onUpload(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFileSelect(file);
  };

  const handleProcessUpload = async () => {
    if (!selectedFile) return;
    setError("");
    setResult(null);

    try {
      // Stage 1: Upload PDF
      setStage(1);
      const formData = new FormData();
      formData.append("file", selectedFile);
      if (customTitle.trim()) {
        formData.append("title", customTitle.trim());
      }

      const uploadRes = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      const uploadData = await uploadRes.json();
      if (!uploadRes.ok) {
        throw new Error(uploadData.error || "Failed to upload PDF");
      }

      const docId = uploadData.document.id;

      // Stages 2-5 happen inside /api/process; animate stage progression while processing
      setStage(2);
      const t1 = setTimeout(() => setStage(3), 600);
      const t2 = setTimeout(() => setStage(4), 1300);
      const t3 = setTimeout(() => setStage(5), 2200);

      let processData;
      try {
        const processRes = await fetch("/api/process", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ documentId: docId }),
        });
        processData = await processRes.json();
        if (!processRes.ok) {
          throw new Error(processData.error || "Failed to process and index PDF");
        }
      } finally {
        clearTimeout(t1);
        clearTimeout(t2);
        clearTimeout(t3);
      }

      setStage(6); // Complete
      setResult(processData);
      setSelectedFile(null);
      setCustomTitle("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (onComplete) onComplete(processData.document, processData.pipeline);
    } catch (err) {
      setError(err?.message || "Upload pipeline failed.");
      setStage(0);
    }
  };

  const isBusy = activeStage >= 1 && activeStage <= 5;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Upload & Index PDF</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatically extracts text, chunks into 500 tokens (50 overlap), embeds & stores in pgvector.
          </p>
        </div>
      </div>

      {/* Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => !isBusy && fileInputRef.current?.click()}
        className={`relative border-2 border-dashed rounded-2xl p-7 text-center transition-all ${
          isBusy
            ? "border-indigo-200 bg-indigo-50/30 cursor-wait"
            : isDragging
            ? "border-indigo-500 bg-indigo-50/70 scale-[1.01] cursor-pointer"
            : "border-slate-300 hover:border-indigo-400 hover:bg-slate-50/70 cursor-pointer"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          disabled={isBusy}
          onChange={(e) => handleFileSelect(e.target.files?.[0])}
        />

        <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
          {isBusy ? (
            <Loader2 className="w-6 h-6 animate-spin" />
          ) : (
            <UploadCloud className="w-6 h-6" />
          )}
        </div>

        <p className="text-sm font-semibold text-slate-800">
          {selectedFile ? selectedFile.name : "Drop a PDF file here, or click to browse"}
        </p>
        <p className="text-xs text-slate-400 mt-1">
          Supports searchable PDF documents up to 25 MB
        </p>
      </div>

      {/* Selected file metadata + action button */}
      {selectedFile && !isBusy && (
        <div className="mt-4 p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="text-xs font-semibold text-slate-800 truncate">
                {selectedFile.name}
              </span>
              <span className="text-[11px] text-slate-400 shrink-0">
                ({(selectedFile.size / 1024).toFixed(1)} KB)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                setCustomTitle("");
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Document Title
            </label>
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Enter document display title"
              className="w-full px-3 py-2 text-sm bg-white rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <button
            type="button"
            onClick={handleProcessUpload}
            className="w-full py-2.5 px-4 rounded-xl bg-navy-900 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors shadow-sm flex items-center justify-center gap-2"
          >
            <span>Run RAG Indexing Pipeline</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Active pipeline progress */}
      {isBusy && (
        <div className="mt-4 p-4 rounded-xl bg-indigo-50/60 border border-indigo-200/80 space-y-2.5">
          {STAGES.map((st) => {
            const done = activeStage > st.id;
            const current = activeStage === st.id;
            return (
              <div key={st.id} className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2.5">
                  {done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : current ? (
                    <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />
                  ) : (
                    <div className="w-4 h-4 rounded-full border border-slate-300 bg-white shrink-0" />
                  )}
                  <span
                    className={
                      done
                        ? "font-medium text-emerald-800"
                        : current
                        ? "font-bold text-indigo-900"
                        : "text-slate-400"
                    }
                  >
                    {st.label}
                  </span>
                </div>
                <span className="text-[11px] text-slate-400">{st.sub}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Error alert */}
      {error && (
        <div className="mt-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Success summary */}
      {result?.document && (
        <div className="mt-4 p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>Indexed & Ready to Chat!</span>
            </div>
            <span className="text-[11px] font-mono bg-white/80 text-emerald-700 px-2 py-0.5 rounded border border-emerald-200">
              {result.pipeline?.storage}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="bg-white/80 rounded-lg p-2 border border-emerald-100">
              <div className="text-[10px] text-slate-400 uppercase font-semibold">Pages</div>
              <div className="font-bold text-slate-800">{result.pipeline?.pageCount}</div>
            </div>
            <div className="bg-white/80 rounded-lg p-2 border border-emerald-100">
              <div className="text-[10px] text-slate-400 uppercase font-semibold">Chunks</div>
              <div className="font-bold text-slate-800">{result.pipeline?.chunkCount}</div>
            </div>
            <div className="bg-white/80 rounded-lg p-2 border border-emerald-100">
              <div className="text-[10px] text-slate-400 uppercase font-semibold">Tokens</div>
              <div className="font-bold text-slate-800">{result.pipeline?.totalTokens}</div>
            </div>
            <div className="bg-white/80 rounded-lg p-2 border border-emerald-100">
              <div className="text-[10px] text-slate-400 uppercase font-semibold">Vector Dim</div>
              <div className="font-bold text-slate-800">{result.pipeline?.dimensions}d</div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-emerald-700 font-mono truncate">
              {result.pipeline?.embeddingModel}
            </span>
            <Link
              href={`/chat/${result.document.id}`}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-navy-900 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors shrink-0"
            >
              <span>Open RAG Chat</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default PdfUploader;
