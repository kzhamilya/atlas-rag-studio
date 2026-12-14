import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, Wand2 } from 'lucide-react';
import { SeverityLevel, SourceDocument } from '../types';
import { MarkdownText } from './MarkdownText';

interface DatasetViewProps {
  onDatasetChanged: () => void;
}

export const DatasetView: React.FC<DatasetViewProps> = ({ onDatasetChanged }) => {
  const [documents, setDocuments] = useState<SourceDocument[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // LLM dataset generator state
  const [genTopic, setGenTopic] = useState('');
  const [generating, setGenerating] = useState(false);

  // Manual add form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [title, setTitle] = useState('');
  const [service, setService] = useState('');
  const [severity, setSeverity] = useState<SeverityLevel>('SEV-2');
  const [owner, setOwner] = useState('Platform SRE (@platform-oncall · #ops-triage)');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchDocuments = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/documents');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load source documents');
      const docs: SourceDocument[] = data.documents ?? [];
      setDocuments(docs);
      if (docs.length > 0 && !docs.some((d) => d.id === selectedId)) {
        setSelectedId(docs[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load documents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDocuments();
  }, []);

  const handleGenerateWithLlm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genTopic.trim()) return;
    setGenerating(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/documents/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: genTopic }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate runbook');
      setGenTopic('');
      setStatusMsg(
        `Generated and indexed ${data.document.id}: "${data.document.title}" (${data.chunksIndexed} chunks).`
      );
      await fetchDocuments();
      setSelectedId(data.document.id);
      onDatasetChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !service.trim() || !content.trim()) return;
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, service, severity, owner, content }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save runbook');
      setTitle('');
      setService('');
      setContent('');
      setShowAddForm(false);
      setStatusMsg(
        `Saved and indexed ${data.document.id} (${data.chunksIndexed} chunks added to vector DB).`
      );
      await fetchDocuments();
      setSelectedId(data.document.id);
      onDatasetChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save document.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (docId: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete runbook');
      setStatusMsg(`Removed ${docId} and purged ${data.deletedChunks} vector chunks.`);
      await fetchDocuments();
      onDatasetChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const selectedDoc = documents.find((d) => d.id === selectedId) ?? null;

  return (
    <div className="space-y-6">
      {/* Step 2 Dataset Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Annotated Source Dataset
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Manage <code className="font-mono text-xs">data/source_documents.json</code>. New entries are automatically chunked, embedded, and upserted into the vector database.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {showAddForm ? 'Close Manual Form' : 'Add Custom Runbook'}
          </button>
        </div>

        {/* Generate New Runbook via LLM */}
        <form
          onSubmit={handleGenerateWithLlm}
          className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row gap-3"
        >
          <input
            type="text"
            value={genTopic}
            onChange={(e) => setGenTopic(e.target.value)}
            placeholder="Generate a new annotated runbook via LLM (e.g., Elasticsearch heap OOM or RabbitMQ queue split)..."
            className="flex-1 px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            disabled={generating || !genTopic.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {generating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wand2 className="w-4 h-4" />
            )}
            {generating ? 'Generating & Indexing...' : 'Generate & Index with LLM'}
          </button>
        </form>

        {showAddForm && (
          <form onSubmit={handleCreateManual} className="pt-4 border-t border-slate-200 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Runbook Title"
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                required
                value={service}
                onChange={(e) => setService(e.target.value)}
                placeholder="Service (e.g., redis-cache)"
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="SEV-1">SEV-1</option>
                <option value="SEV-2">SEV-2</option>
                <option value="SEV-3">SEV-3</option>
                <option value="STANDARD">STANDARD</option>
              </select>
            </div>
            <input
              type="text"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="Owner & Slack channel"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
            <textarea
              required
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Markdown content (## Symptom, ## Diagnostics, ## Mitigation)..."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Saving & Embedding...' : 'Save & Index Runbook'}
              </button>
            </div>
          </form>
        )}

        {statusMsg && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
            {statusMsg}
          </div>
        )}
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
            {error}
          </div>
        )}
      </section>

      {/* Split Corpus Browser */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Document List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
          <div className="px-4 py-3 bg-slate-50 text-xs font-semibold text-slate-600">
            Corpus Records ({documents.length})
          </div>
          {loading ? (
            <div className="p-6 text-sm text-slate-500">Loading documents...</div>
          ) : documents.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">No source documents found.</div>
          ) : (
            documents.map((doc) => {
              const active = doc.id === selectedId;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedId(doc.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                    active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-mono">
                    <span className="font-semibold text-slate-900">{doc.id}</span>
                    <span>
                      {doc.service} · {doc.severity}
                    </span>
                  </div>
                  <div className="text-sm font-medium text-slate-900 mt-1 line-clamp-1">
                    {doc.title}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Document Detail Reader */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          {selectedDoc ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    {selectedDoc.id} · {selectedDoc.service} · {selectedDoc.severity} · Updated {selectedDoc.lastUpdated}
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 mt-1">
                    {selectedDoc.title}
                  </h2>
                  <div className="text-xs text-slate-600 mt-1">
                    Owner: {selectedDoc.owner}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Tags: {selectedDoc.tags.join(' · ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(selectedDoc.id)}
                  title="Delete document and vector chunks"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 border border-red-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>
              <MarkdownText content={selectedDoc.content} />
            </div>
          ) : (
            <div className="text-sm text-slate-500">Select a document to inspect its annotations and Markdown content.</div>
          )}
        </div>
      </section>
    </div>
  );
};
