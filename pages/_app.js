import "../styles/globals.css";
import Head from "next/head";
import Navbar from "../components/Navbar";

export default function App({ Component, pageProps }) {
  return (
    <>
      <Head>
        <title>DocRAG Studio · AI Chatbot with Document RAG</title>
        <meta
          name="description"
          content="Production Document RAG Chatbot with PDF upload, 500-token chunking, vector embeddings, pgvector cosine search, SSE streaming, and source citations."
        />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div className="min-h-screen flex flex-col bg-[#f4f7fb]">
        <Navbar />
        <main className="flex-1 flex flex-col">
          <Component {...pageProps} />
        </main>
      </div>
    </>
  );
}
