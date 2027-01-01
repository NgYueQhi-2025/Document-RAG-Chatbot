import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import {
  ArrowLeft,
  Send,
  Square,
  Trash2,
  FileText,
  Sparkles,
  BookOpen,
  Layers,
  PanelRightOpen,
  PanelRightClose,
  Loader2,
  AlertCircle,
} from "lucide-react";
import ChatMessage from "../../components/ChatMessage";
import ChunkSourceList from "../../components/ChunkSourceList";

const SUGGESTED_QUESTIONS = [
  "Summarize the main purpose and key takeaways of this document.",
  "What are the most important facts, figures, or metrics mentioned?",
  "List the core sections or themes covered in this PDF.",
  "What conclusions or recommendations does the document provide?",
];

export default function ChatDocPage() {
  const router = useRouter();
  const { docId } = router.query;

  const [document, setDocument] = useState(null);
  const [allDocs, setAllDocs] = useState([]);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamStatus, setStreamStatus] = useState("");
  const [activeSources, setActiveSources] = useState([]);
  const [highlightedSource, setHighlightedSource] = useState(null);
  const [showInspector, setShowInspector] = useState(true);

  const abortRef = useRef(null);
  const messagesEndRef = useRef(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, scrollToBottom]);

  const loadData = useCallback(async () => {
    if (!docId) return;
    setLoading(true);
    setError("");
    try {
      const [docRes, listRes] = await Promise.all([
        fetch(`/api/documents/${docId}`),
        fetch("/api/documents"),
      ]);

      const docData = await docRes.json();
      if (!docRes.ok) {
        throw new Error(docData.error || "Document not found");
      }

      setDocument(docData.document);
      const loadedMessages = docData.messages || [];
      setMessages(loadedMessages);

      // Populate right-hand inspector with sources from latest assistant turn
      const lastWithSources = [...loadedMessages]
        .reverse()
        .find((m) => m.role === "assistant" && Array.isArray(m.sources) && m.sources.length > 0);
      setActiveSources(lastWithSources ? lastWithSources.sources : []);
      setHighlightedSource(null);

      if (listRes.ok) {
        const listData = await listRes.json();
        setAllDocs((listData.documents || []).filter((d) => d.status === "ready"));
      }
    } catch (err) {
      setError(err?.message || "Failed to load document");
    } finally {
      setLoading(false);
    }
  }, [docId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleStopStream = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
    setStreamStatus("");
  };

  const handleClearChat = async () => {
    if (!docId || isStreaming) return;
    await fetch(`/api/chat?docId=${encodeURIComponent(docId)}`, { method: "DELETE" });
    setMessages([]);
    setActiveSources([]);
    setHighlightedSource(null);
  };

  const handleSend = async (customQuery) => {
    const query = String(customQuery ?? input).trim();
    if (!query || !docId || isStreaming) return;

    setInput("");
    setError("");
    setIsStreaming(true);
    setStreamStatus("Embedding query...");
    setHighlightedSource(null);

    const tempAssistantId = `stream-${Date.now()}`;
    const userMsg = { id: `user-${Date.now()}`, role: "user", content: query, sources: [] };
    const assistantPlaceholder = {
      id: tempAssistantId,
      role: "assistant",
      content: "",
      sources: [],
      model: "",
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, query, topK: 5 }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Chat request failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let currentEvent = "message";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const rawBlocks = buffer.split("\n\n");
        buffer = rawBlocks.pop() || "";

        for (const block of rawBlocks) {
          const lines = block.split(/\r?\n/);
          currentEvent = "message";
          let dataPayload = "";

          for (const line of lines) {
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataPayload += line.slice(5).trim();
            }
          }

          if (!dataPayload) continue;
          let parsed;
          try {
            parsed = JSON.parse(dataPayload);
          } catch {
            continue;
          }

          if (currentEvent === "status") {
            setStreamStatus(parsed.message || "");
          } else if (currentEvent === "sources") {
            const retrieved = parsed.sources || [];
            setActiveSources(retrieved);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, sources: retrieved } : m
              )
            );
          } else if (currentEvent === "token") {
            const tokenText = parsed.text || "";
            const modelName = parsed.model || "";
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? {
                      ...m,
                      content: `${m.content}${tokenText}`,
                      model: modelName || m.model,
                    }
                  : m
              )
            );
          } else if (currentEvent === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, isStreaming: false, model: parsed.model || m.model }
                  : m
              )
            );
          } else if (currentEvent === "error") {
            throw new Error(parsed.error || "Streaming error occurred");
          }
        }
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        setError(err?.message || "Failed to stream answer");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAssistantId
              ? {
                  ...m,
                  isStreaming: false,
                  content:
                    m.content ||
                    "Sorry, an error occurred while generating the response. Please try again.",
                }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAssistantId ? { ...m, isStreaming: false } : m))
        );
      }
    } finally {
      setIsStreaming(false);
      setStreamStatus("");
      abortRef.current = null;
    }
  };

  const handleCitationClick = (sourceNum, msgSources) => {
    if (Array.isArray(msgSources) && msgSources.length > 0) {
      setActiveSources(msgSources);
    }
    setHighlightedSource(sourceNum);
    setShowInspector(true);
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center p-12">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
          <span>Loading document workspace...</span>
        </div>
      </div>
    );
  }

  if (!document) {
    return (
      <div className="max-w-lg mx-auto my-16 bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm">
        <AlertCircle className="w-10 h-10 text-rose-500 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Document Not Found</h2>
        <p className="text-xs text-slate-500 mt-1">{error || "This document may have been deleted."}</p>
        <Link
          href="/documents"
          className="mt-5 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-navy-900 text-white text-xs font-semibold hover:bg-indigo-700"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Documents</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="flex-1 flex h-[calc(100vh-4rem)] overflow-hidden bg-[#f4f7fb]">
      {/* Left Sidebar: Active Document & Switcher */}
      <aside className="hidden lg:flex w-72 shrink-0 flex-col bg-white border-r border-slate-200/90 p-4 overflow-y-auto">
        <Link
          href="/documents"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-navy-900 mb-4"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>All Documents</span>
        </Link>

        <div className="rounded-2xl bg-gradient-to-br from-[#132963] to-indigo-800 text-white p-4 shadow-sm">
          <div className="flex items-start gap-2.5">
            <FileText className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="font-bold text-sm leading-snug break-words">{document.title}</h2>
              <p className="text-[11px] text-blue-200 truncate mt-0.5">{document.file_name}</p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
            <div className="bg-white/10 rounded-lg px-2.5 py-2">
              <div className="text-[10px] uppercase text-blue-200 font-semibold">Chunks</div>
              <div className="font-bold flex items-center gap-1 mt-0.5">
                <Layers className="w-3.5 h-3.5 text-amber-300" />
                {document.chunk_count || 0}
              </div>
            </div>
            <div className="bg-white/10 rounded-lg px-2.5 py-2">
              <div className="text-[10px] uppercase text-blue-200 font-semibold">Pages</div>
              <div className="font-bold mt-0.5">{document.page_count || 1}</div>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-white/15 space-y-1 text-[11px] text-blue-100">
            <div>Chunking: 500 tokens · 50 overlap</div>
            <div>Retrieval: Cosine Top-5</div>
            <div className="truncate font-mono text-[10px] text-blue-200">
              {document.embedding_model || "1536-dim"}
            </div>
          </div>
        </div>

        {/* Switch Document */}
        {allDocs.length > 1 && (
          <div className="mt-5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1 mb-2">
              Switch Document
            </div>
            <div className="space-y-1">
              {allDocs.map((d) => (
                <Link
                  key={d.id}
                  href={`/chat/${d.id}`}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                    d.id === document.id
                      ? "bg-indigo-50 text-indigo-700 font-semibold"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{d.title}</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="mt-auto pt-4 border-t border-slate-100">
          <button
            type="button"
            onClick={handleClearChat}
            disabled={messages.length === 0 || isStreaming}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Conversation</span>
          </button>
        </div>
      </aside>

      {/* Center Chat Area */}
      <section className="flex-1 flex flex-col min-w-0">
        {/* Chat Top Bar */}
        <div className="h-14 px-4 sm:px-6 bg-white/90 backdrop-blur-sm border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/documents"
              className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <h1 className="font-bold text-slate-900 text-sm truncate">{document.title}</h1>
              <p className="text-[11px] text-slate-500 truncate">
                {document.chunk_count} indexed chunks · SSE Streaming · Inline Citations
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowInspector((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-colors shrink-0"
          >
            {showInspector ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">
              Sources ({activeSources.length})
            </span>
          </button>
        </div>

        {/* Messages Scroll Container */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 space-y-5">
          {messages.length === 0 ? (
            <div className="max-w-2xl mx-auto my-8 text-center space-y-6">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-[#132963] to-indigo-600 text-white flex items-center justify-center shadow-md">
                <Sparkles className="w-7 h-7" />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">
                  Ask anything about &ldquo;{document.title}&rdquo;
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-1.5 max-w-lg mx-auto">
                  Every question embeds your query, retrieves the Top-5 most similar chunks via cosine similarity, and streams a grounded answer with clickable source citations.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleSend(q)}
                    className="p-3.5 rounded-2xl bg-white border border-slate-200/90 hover:border-indigo-400 hover:shadow-sm text-xs font-medium text-slate-700 transition-all text-left leading-relaxed"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-5">
              {messages.map((msg, idx) => (
                <ChatMessage
                  key={msg.id || idx}
                  role={msg.role}
                  content={msg.content}
                  sources={msg.sources}
                  model={msg.model}
                  isStreaming={Boolean(msg.isStreaming)}
                  statusText={msg.isStreaming ? streamStatus : ""}
                  onCitationClick={handleCitationClick}
                />
              ))}
              <div ref={messagesEndRef} />
            </div>
          )}

          {error && (
            <div className="max-w-3xl mx-auto p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Sticky Composer */}
        <div className="px-4 sm:px-6 py-4 bg-white border-t border-slate-200/90 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="max-w-3xl mx-auto flex items-end gap-2.5"
          >
            <div className="flex-1 relative">
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={`Ask a question about ${document.title}...`}
                disabled={isStreaming}
                className="w-full resize-none px-4 py-3 text-sm bg-slate-50 rounded-2xl border border-slate-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              />
            </div>

            {isStreaming ? (
              <button
                type="button"
                onClick={handleStopStream}
                className="h-11 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="h-11 px-5 rounded-2xl bg-navy-900 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm disabled:opacity-40 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            )}
          </form>
          <div className="max-w-3xl mx-auto mt-1.5 flex items-center justify-between text-[11px] text-slate-400 px-1">
            <span>Press Enter to send · Shift+Enter for new line</span>
            <span>Top-5 Cosine Retrieval · SSE</span>
          </div>
        </div>
      </section>

      {/* Right Sidebar: Top-5 Source Citations Inspector */}
      {showInspector && (
        <aside className="hidden md:flex w-80 xl:w-96 shrink-0 flex-col bg-slate-50/90 border-l border-slate-200/90 overflow-hidden">
          <div className="h-14 px-4 border-b border-slate-200/80 bg-white flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Retrieved Sources (Top 5)
              </span>
            </div>
            {highlightedSource && (
              <button
                type="button"
                onClick={() => setHighlightedSource(null)}
                className="text-[11px] font-semibold text-indigo-600 hover:underline"
              >
                Clear focus
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            <ChunkSourceList
              sources={activeSources}
              highlightedSource={highlightedSource}
              onSelectSource={setHighlightedSource}
            />
          </div>
        </aside>
      )}
    </div>
  );
}
