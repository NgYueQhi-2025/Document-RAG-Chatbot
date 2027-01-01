import React, { useState } from "react";
import { Bot, User, BookOpen, ChevronDown, ChevronUp } from "lucide-react";
import ChunkSourceList from "./ChunkSourceList";

/**
 * Render formatted text with inline bold, inline code, and clickable [Source N] badges.
 */
function renderFormattedLine(text, onCitationClick) {
  const tokenRegex = /(\[Source\s+\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = String(text || "").split(tokenRegex);

  return parts.map((part, idx) => {
    const sourceMatch = part.match(/^\[Source\s+(\d+)\]$/);
    if (sourceMatch) {
      const sourceNum = Number(sourceMatch[1]);
      return (
        <button
          key={idx}
          type="button"
          onClick={() => onCitationClick && onCitationClick(sourceNum)}
          className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md text-[11px] font-bold bg-indigo-100 text-indigo-700 hover:bg-indigo-600 hover:text-white transition-colors align-baseline"
          title={`Inspect Source ${sourceNum}`}
        >
          Source {sourceNum}
        </button>
      );
    }

    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-100 text-indigo-700 text-[12px] font-mono"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedAnswer({ content, isStreaming, onCitationClick }) {
  const lines = String(content || "").split("\n");
  const blocks = [];
  let listItems = [];

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: "list", items: listItems });
      listItems = [];
    }
  };

  lines.forEach((rawLine) => {
    const trimmed = rawLine.trim();
    if (/^[-*•]\s+/.test(trimmed)) {
      listItems.push(trimmed.replace(/^[-*•]\s+/, ""));
    } else if (/^\d+\.\s+/.test(trimmed)) {
      listItems.push(trimmed.replace(/^\d+\.\s+/, ""));
    } else {
      flushList();
      if (trimmed.startsWith(">")) {
        blocks.push({ type: "quote", text: trimmed.replace(/^>\s*/, "") });
      } else if (trimmed.startsWith("### ")) {
        blocks.push({ type: "h3", text: trimmed.slice(4) });
      } else if (trimmed.startsWith("## ")) {
        blocks.push({ type: "h3", text: trimmed.slice(3) });
      } else if (trimmed.length > 0) {
        blocks.push({ type: "p", text: rawLine });
      }
    }
  });
  flushList();

  return (
    <div className={`space-y-2.5 text-sm leading-relaxed text-slate-800 ${isStreaming ? "streaming-cursor" : ""}`}>
      {blocks.length === 0 && isStreaming && (
        <span className="text-slate-400 text-xs">Streaming response...</span>
      )}
      {blocks.map((block, bIdx) => {
        if (block.type === "h3") {
          return (
            <h4 key={bIdx} className="font-bold text-slate-900 text-[15px] pt-1">
              {renderFormattedLine(block.text, onCitationClick)}
            </h4>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote
              key={bIdx}
              className="border-l-2 border-indigo-300 pl-3 py-0.5 text-xs text-slate-500 italic bg-slate-50/80 rounded-r-lg"
            >
              {renderFormattedLine(block.text, onCitationClick)}
            </blockquote>
          );
        }
        if (block.type === "list") {
          return (
            <ul key={bIdx} className="list-disc pl-5 space-y-1.5">
              {block.items.map((item, iIdx) => (
                <li key={iIdx}>{renderFormattedLine(item, onCitationClick)}</li>
              ))}
            </ul>
          );
        }
        return <p key={bIdx}>{renderFormattedLine(block.text, onCitationClick)}</p>;
      })}
    </div>
  );
}

const ChatMessage = ({
  role,
  sender,
  content,
  message,
  sources = [],
  model,
  isStreaming = false,
  statusText = "",
  onCitationClick,
}) => {
  const [showInlineSources, setShowInlineSources] = useState(false);
  const [localHighlight, setLocalHighlight] = useState(null);

  const isUser = role === "user" || sender === "User";
  const text = content ?? message ?? "";

  const handleCitation = (sourceNum) => {
    setLocalHighlight(sourceNum);
    if (onCitationClick) {
      onCitationClick(sourceNum, sources);
    } else {
      setShowInlineSources(true);
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="flex items-start gap-2.5 max-w-[85%] sm:max-w-[75%]">
          <div className="bg-navy-900 text-white px-4 py-3 rounded-2xl rounded-tr-sm shadow-sm text-sm leading-relaxed whitespace-pre-wrap">
            {text}
          </div>
          <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
            <User className="w-4 h-4" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="flex items-start gap-2.5 max-w-[92%] sm:max-w-[85%] w-full">
        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
          <Bot className="w-4 h-4" />
        </div>

        <div className="flex-1 min-w-0 bg-white border border-slate-200/90 rounded-2xl rounded-tl-sm px-4 py-3.5 shadow-sm">
          {isStreaming && statusText && !text && (
            <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 mb-1">
              <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping" />
              <span>{statusText}</span>
            </div>
          )}

          <FormattedAnswer
            content={text}
            isStreaming={isStreaming}
            onCitationClick={handleCitation}
          />

          <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {Array.isArray(sources) && sources.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowInlineSources((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-colors"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{sources.length} Sources Cited</span>
                  {showInlineSources ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>

            {model && (
              <span className="text-[11px] font-medium text-slate-400 bg-slate-50 px-2 py-0.5 rounded-md border border-slate-100">
                {model}
              </span>
            )}
          </div>

          {showInlineSources && Array.isArray(sources) && sources.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-100">
              <ChunkSourceList
                sources={sources}
                highlightedSource={localHighlight}
                compact
                onSelectSource={(num) => {
                  setLocalHighlight(num);
                  if (onCitationClick) onCitationClick(num, sources);
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChatMessage;
