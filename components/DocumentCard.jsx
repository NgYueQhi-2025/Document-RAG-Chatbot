import React from "react";
import Link from "next/link";
import {
  FileText,
  MessageSquare,
  Trash2,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertCircle,
  Layers,
} from "lucide-react";

function formatFileSize(bytes) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

const DocumentCard = ({
  document,
  title,
  description,
  onDelete,
  onReprocess,
  isDeleting = false,
  isReprocessing = false,
}) => {
  // Support both full document object and legacy starter props
  const doc = document || {
    id: "",
    title: title || "Untitled Document",
    file_name: description || "",
    status: "ready",
  };

  const statusConfig = {
    ready: {
      label: "Indexed",
      icon: CheckCircle2,
      classes: "bg-emerald-50 text-emerald-700 border-emerald-200",
    },
    processing: {
      label: "Processing",
      icon: Clock,
      classes: "bg-indigo-50 text-indigo-700 border-indigo-200",
    },
    uploaded: {
      label: "Pending Index",
      icon: Clock,
      classes: "bg-amber-50 text-amber-700 border-amber-200",
    },
    error: {
      label: "Error",
      icon: AlertCircle,
      classes: "bg-rose-50 text-rose-700 border-rose-200",
    },
  }[doc.status] || {
    label: doc.status || "Unknown",
    icon: Clock,
    classes: "bg-slate-100 text-slate-600 border-slate-200",
  };

  const StatusIcon = statusConfig.icon;

  return (
    <div className="group bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm hover:shadow-md hover:border-indigo-300/80 transition-all flex flex-col justify-between">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-navy-50 text-navy-900 border border-navy-100 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                className="font-bold text-slate-900 text-[15px] leading-snug truncate"
                title={doc.title}
              >
                {doc.title}
              </h3>
              <p className="text-xs text-slate-500 truncate mt-0.5" title={doc.file_name}>
                {doc.file_name}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 ${statusConfig.classes}`}
          >
            <StatusIcon className="w-3 h-3" />
            {statusConfig.label}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          <div className="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-100">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Chunks
            </div>
            <div className="text-sm font-bold text-slate-800 mt-0.5 flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-indigo-500" />
              {doc.chunk_count || 0}
            </div>
          </div>

          <div className="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-100">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Pages
            </div>
            <div className="text-sm font-bold text-slate-800 mt-0.5">
              {doc.page_count || "—"}
            </div>
          </div>

          <div className="bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-100">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Size
            </div>
            <div className="text-sm font-bold text-slate-800 mt-0.5">
              {formatFileSize(doc.file_size)}
            </div>
          </div>
        </div>

        {doc.embedding_model && (
          <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
            <span className="truncate font-mono bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
              {doc.embedding_model}
            </span>
            <span className="shrink-0 ml-2">{formatDate(doc.created_at)}</span>
          </div>
        )}

        {doc.status === "error" && doc.error_message && (
          <p className="mt-3 text-xs text-rose-600 bg-rose-50 border border-rose-200/80 rounded-lg px-2.5 py-1.5">
            {doc.error_message}
          </p>
        )}
      </div>

      <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {onDelete && (
            <button
              type="button"
              onClick={() => onDelete(doc.id)}
              disabled={isDeleting}
              title="Delete document"
              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          {onReprocess && (doc.status === "error" || doc.status === "uploaded") && (
            <button
              type="button"
              onClick={() => onReprocess(doc.id)}
              disabled={isReprocessing}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isReprocessing ? "animate-spin" : ""}`} />
              Index Now
            </button>
          )}
        </div>

        {doc.status === "ready" ? (
          <Link
            href={`/chat/${doc.id}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-navy-900 text-white hover:bg-indigo-700 transition-colors shadow-sm"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Open Chat →</span>
          </Link>
        ) : (
          <span className="text-xs font-medium text-slate-400">
            {doc.status === "processing" ? "Indexing..." : "Not ready"}
          </span>
        )}
      </div>
    </div>
  );
};

export default DocumentCard;
