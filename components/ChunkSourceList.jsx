import React, { useState } from "react";
import { BookOpen, ChevronDown, ChevronUp, Hash, Sparkles } from "lucide-react";

const ChunkSourceList = ({
  sources = [],
  highlightedSource = null,
  compact = false,
  onSelectSource,
}) => {
  const [expandedIdx, setExpandedIdx] = useState(null);

  if (!Array.isArray(sources) || sources.length === 0) {
    return (
      <div className="text-xs text-slate-400 italic py-4 text-center">
        Ask a question to inspect the Top-5 cosine-matched source chunks.
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-2" : "space-y-3"}>
      {sources.map((src, idx) => {
        const sourceNum = src.sourceNumber || idx + 1;
        const similarityPct = Math.round(
          Math.max(0, Math.min(1, Number(src.similarity || 0))) * 1000
        ) / 10;
        const isHighlighted = highlightedSource === sourceNum;
        const isExpanded = expandedIdx === idx || isHighlighted;

        const barColor =
          similarityPct >= 75
            ? "bg-emerald-500"
            : similarityPct >= 50
            ? "bg-indigo-500"
            : "bg-amber-500";

        return (
          <div
            key={`${src.id || idx}-${sourceNum}`}
            onClick={() => {
              setExpandedIdx(isExpanded && !isHighlighted ? null : idx);
              if (onSelectSource) onSelectSource(sourceNum);
            }}
            className={`rounded-xl border transition-all cursor-pointer ${
              isHighlighted
                ? "border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-200 shadow-sm"
                : "border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm"
            } ${compact ? "p-2.5" : "p-3.5"}`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-600 text-white shrink-0">
                  <Sparkles className="w-2.5 h-2.5" />
                  Source {sourceNum}
                </span>
                <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-500 truncate">
                  <Hash className="w-3 h-3" />
                  Chunk {(src.chunkIndex ?? idx) + 1}
                </span>
                {src.pageEstimate && (
                  <span className="text-[11px] text-slate-400 shrink-0">
                    · p.~{src.pageEstimate}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] font-semibold text-slate-700 tabular-nums">
                  {similarityPct}%
                </span>
                {isExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </div>
            </div>

            <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${barColor}`}
                style={{ width: `${Math.max(8, Math.min(100, similarityPct))}%` }}
              />
            </div>

            <p
              className={`mt-2 text-xs leading-relaxed text-slate-600 whitespace-pre-wrap ${
                isExpanded ? "" : "line-clamp-3"
              }`}
            >
              {isExpanded ? src.content || src.preview : src.preview || src.content}
            </p>

            {isExpanded && (
              <div className="mt-2.5 pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <BookOpen className="w-3 h-3" />
                  {src.tokenCount || "?"} tokens
                </span>
                <span className="uppercase tracking-wide font-medium">
                  {src.searchEngine || "cosine"}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ChunkSourceList;
