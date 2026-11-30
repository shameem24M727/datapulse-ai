import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FileBarChart2,
  Download,
  Plus,
  FileText,
  Clock,
  CheckCircle2,
  FileSpreadsheet,
  FileCode,
  Sparkles,
  Search,
  RefreshCw,
  AlertCircle,
  X,
  Loader2,
} from 'lucide-react';
import type { BackendReportResponse, Dataset } from '../types';
import { fetchReports, generateReport, downloadReportFile, fetchIngestedDatasets } from '../services/api';

export default function ReportsPage() {
  const [activeTab, setActiveTab] = useState<'all' | 'quality' | 'anomaly' | 'pipeline' | 'executive'>('all');
  const [reportsList, setReportsList] = useState<BackendReportResponse[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [newReportName, setNewReportName] = useState('');
  const [newReportType, setNewReportType] = useState<'quality' | 'anomaly' | 'pipeline' | 'executive'>('quality');
  const [newReportFormat, setNewReportFormat] = useState<'PDF' | 'CSV' | 'JSON'>('PDF');
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [reps, dsets] = await Promise.all([
        fetchReports(),
        fetchIngestedDatasets().then((items) =>
          items.map((i) => ({
            id: i.id,
            name: i.name,
            source: i.file_type.toUpperCase(),
            status: i.status,
            qualityScore: Math.round(i.quality_score),
            records: i.row_count,
            lastUpdated: 'Recently',
            size: `${(i.file_size_bytes / 1024).toFixed(1)} KB`,
            tags: [i.file_type.toUpperCase()],
            owner: 'Workspace',
          }))
        ),
      ]);
      setReportsList(reps);
      setDatasets(dsets);
    } catch (err: any) {
      console.error('Failed to load reports:', err);
      setError(err.message || 'Failed to load reports from backend.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredReports = reportsList.filter((rep) => {
    const matchesTab = activeTab === 'all' || rep.report_type.toLowerCase() === activeTab.toLowerCase();
    const matchesSearch = rep.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesTab && matchesSearch;
  });

  const readyCount = reportsList.filter((r) => r.status === 'ready').length;
  const generatingCount = reportsList.filter((r) => r.status === 'generating').length;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReportName.trim()) return;

    setIsGenerating(true);
    setModalError(null);

    try {
      const created = await generateReport({
        name: newReportName.trim(),
        report_type: newReportType,
        format: newReportFormat,
        dataset_id: selectedDatasetId || undefined,
      });

      setReportsList((prev) => [created, ...prev]);
      setNewReportName('');
      setSelectedDatasetId('');
      setShowGenerateModal(false);
    } catch (err: any) {
      console.error('Failed to generate report:', err);
      setModalError(err.message || 'Generation failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownload = async (report: BackendReportResponse) => {
    setDownloadingId(report.id);
    try {
      const ext = report.format.toLowerCase();
      const filename = `${report.name.toLowerCase().replace(/ /g, '_')}.${ext}`;
      await downloadReportFile(report.id, filename);
    } catch (err: any) {
      alert(`Download failed: ${err.message || 'Unknown error'}`);
    } finally {
      setDownloadingId(null);
    }
  };

  const getFormatIcon = (format: string) => {
    switch (format.toUpperCase()) {
      case 'PDF':
        return <FileText size={16} className="text-rose-500" />;
      case 'CSV':
        return <FileSpreadsheet size={16} className="text-emerald-500" />;
      case 'JSON':
        return <FileCode size={16} className="text-amber-500" />;
      default:
        return <FileBarChart2 size={16} className="text-indigo-500" />;
    }
  };

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800/80 pb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            Observability Reports
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Automated compliance audits, executive health digests, and SLA performance summaries generated from live data.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <button
            onClick={loadData}
            disabled={isLoading}
            className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
            title="Refresh reports"
          >
            <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={() => setShowGenerateModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-sm transition-colors shadow-sm cursor-pointer"
          >
            <Plus size={16} />
            Create Report
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-sm flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
          <button
            onClick={loadData}
            className="px-3 py-1 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-500 transition-colors cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2">
            <span>Ready Reports</span>
            <CheckCircle2 className="text-emerald-500" size={16} />
          </div>
          <div className="text-3xl font-extrabold text-zinc-900 dark:text-zinc-100">{readyCount}</div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 block">
            Generated and available for download
          </span>
        </div>

        <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2">
            <span>Active Generation</span>
            <Clock className="text-amber-500" size={16} />
          </div>
          <div className="text-3xl font-extrabold text-amber-600 dark:text-amber-400">{generatingCount}</div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 block">
            Compiling dataset statistical snapshots
          </span>
        </div>

        <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2">
            <span>Total Exports</span>
            <FileBarChart2 className="text-indigo-500" size={16} />
          </div>
          <div className="text-3xl font-extrabold text-zinc-900 dark:text-zinc-100">{reportsList.length}</div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 block">
            Across PDF, CSV, and JSON formats
          </span>
        </div>
      </div>

      {/* Tabs and Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg self-start sm:self-auto overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All Reports' },
              { id: 'quality', label: 'Quality Digests' },
              { id: 'anomaly', label: 'Anomaly Logs' },
              { id: 'pipeline', label: 'Pipeline Audits' },
              { id: 'executive', label: 'Executive' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-2.5 text-zinc-400" size={16} />
          <input
            type="text"
            placeholder="Search reports..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:border-indigo-500 transition-colors"
          />
        </div>
      </div>

      {/* Reports Table */}
      <div className="p-5 md:p-6 rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-zinc-900">
        {isLoading && (
          <div className="flex flex-col items-center justify-center py-16 text-zinc-500 space-y-3">
            <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs">Loading reports from database...</p>
          </div>
        )}

        {!isLoading && filteredReports.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-500 flex items-center justify-center">
              <FileBarChart2 size={24} />
            </div>
            <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              No reports generated yet
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm">
              Click &quot;Create Report&quot; to compile a verified PDF, CSV, or JSON executive report from your uploaded datasets.
            </p>
          </div>
        )}

        {!isLoading && filteredReports.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <th className="pb-3 pr-4">Report Name</th>
                  <th className="pb-3 px-4">Type</th>
                  <th className="pb-3 px-4">Format</th>
                  <th className="pb-3 px-4">File Size</th>
                  <th className="pb-3 px-4">Created</th>
                  <th className="pb-3 px-4">Status</th>
                  <th className="pb-3 pl-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 font-medium">
                {filteredReports.map((report) => (
                  <tr key={report.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40 transition-colors">
                    <td className="py-3.5 pr-4">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800">
                          {getFormatIcon(report.format)}
                        </div>
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {report.name}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-xs capitalize text-zinc-600 dark:text-zinc-400">
                      {report.report_type}
                    </td>

                    <td className="py-3.5 px-4 text-xs font-mono font-semibold text-zinc-700 dark:text-zinc-300">
                      {report.format}
                    </td>

                    <td className="py-3.5 px-4 text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                      {(report.file_size_bytes / 1024).toFixed(1)} KB
                    </td>

                    <td className="py-3.5 px-4 text-xs text-zinc-500 dark:text-zinc-400">
                      {new Date(report.created_at).toLocaleString()}
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium capitalize ${
                          report.status === 'ready'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : report.status === 'generating'
                            ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 animate-pulse'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {report.status}
                      </span>
                    </td>

                    <td className="py-3.5 pl-4 text-right">
                      {report.status === 'ready' && (
                        <button
                          onClick={() => handleDownload(report)}
                          disabled={downloadingId === report.id}
                          className="px-2.5 py-1 text-xs font-semibold rounded-md bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900 transition-colors inline-flex items-center gap-1 cursor-pointer"
                        >
                          {downloadingId === report.id ? (
                            <>
                              <Loader2 size={12} className="animate-spin" />
                              Downloading...
                            </>
                          ) : (
                            <>
                              <Download size={12} />
                              Download
                            </>
                          )}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Generate Report Modal */}
      <AnimatePresence>
        {showGenerateModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl space-y-5"
            >
              <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400">
                    <Sparkles size={18} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                      Generate Observability Report
                    </h3>
                    <p className="text-xs text-zinc-500">
                      Creates a downloadable report from persisted quality metrics
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowGenerateModal(false)}
                  className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {modalError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                  <AlertCircle size={14} />
                  <span>{modalError}</span>
                </div>
              )}

              <form onSubmit={handleGenerate} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Report Title
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Q4 Data Quality Compliance Audit"
                    value={newReportName}
                    onChange={(e) => setNewReportName(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                      Report Type
                    </label>
                    <select
                      value={newReportType}
                      onChange={(e) => setNewReportType(e.target.value as any)}
                      className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 cursor-pointer"
                    >
                      <option value="quality">Quality & Profiling Digest</option>
                      <option value="anomaly">Anomaly Outlier Incident Log</option>
                      <option value="pipeline">Pipeline Health Summary</option>
                      <option value="executive">Executive Compliance Overview</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                      Export Format
                    </label>
                    <select
                      value={newReportFormat}
                      onChange={(e) => setNewReportFormat(e.target.value as any)}
                      className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 cursor-pointer"
                    >
                      <option value="PDF">PDF (Formatted Document)</option>
                      <option value="CSV">CSV (Spreadsheet Tabular)</option>
                      <option value="JSON">JSON (Machine-Readable API)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
                    Target Dataset (Optional)
                  </label>
                  <select
                    value={selectedDatasetId}
                    onChange={(e) => setSelectedDatasetId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-indigo-500 cursor-pointer"
                  >
                    <option value="">All Organization Datasets (Full Summary)</option>
                    {datasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.records.toLocaleString()} rows)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setShowGenerateModal(false)}
                    className="px-4 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isGenerating || !newReportName.trim()}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-colors flex items-center gap-2 cursor-pointer"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Generating...
                      </>
                    ) : (
                      'Generate Report'
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
