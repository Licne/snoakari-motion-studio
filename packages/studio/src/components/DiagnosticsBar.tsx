import React from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Copy, Trash2 } from 'lucide-react';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';

export const DiagnosticsBar: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const diagnostics = useStudioStore(s => s.diagnostics);
  const diagnosticsOpen = useStudioStore(s => s.diagnosticsOpen);
  const setDiagnosticsOpen = useStudioStore(s => s.setDiagnosticsOpen);
  const clearDiagnostics = useStudioStore(s => s.clearDiagnostics);
  const buildAiDiagnosticContext = useStudioStore(s => s.buildAiDiagnosticContext);
  const showToast = useStudioStore(s => s.showToast);

  const t = I18N[lang];
  const hasErrors = diagnostics.length > 0;

  const handleCopyForAi = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(buildAiDiagnosticContext());
      showToast(t.copied);
    } catch {
      showToast('Clipboard blocked', true);
    }
  };

  return (
    <div
      data-obs-hide="true"
      className={`shrink-0 border-t transition-colors ${
        hasErrors ? 'border-red-500/40 bg-[#191115]' : 'border-[#252832] bg-[#101115]'
      }`}
    >
      {/* Collapsed status strip */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => setDiagnosticsOpen(!diagnosticsOpen)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setDiagnosticsOpen(!diagnosticsOpen);
          }
        }}
        className="flex h-7 cursor-pointer items-center justify-between px-3 text-xs select-none"
      >
        <div className="flex min-w-0 items-center gap-2">
          {hasErrors ? (
            <>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
              <span className="font-medium text-red-300">
                {t.diagnosticsTitle} ({diagnostics.length})
              </span>
              <span className="truncate font-mono text-[0.6875rem] text-red-200/80">{diagnostics[0].message}</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
              <span className="text-[#7c8296]">{t.diagnosticsNone}</span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={e => void handleCopyForAi(e)}
            className={`inline-flex h-5 items-center gap-1 rounded px-2 text-[0.6875rem] font-medium transition ${
              hasErrors
                ? 'border border-red-400/40 bg-red-500/20 text-red-200 hover:bg-red-500/35'
                : 'border border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:border-[#3c4152] hover:text-white'
            }`}
          >
            <Copy className="h-2.5 w-2.5" />
            <span>{t.copyForAi}</span>
          </button>

          {hasErrors && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                clearDiagnostics();
              }}
              className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[0.6875rem] text-[#8b90a0] hover:text-white"
            >
              <Trash2 className="h-2.5 w-2.5" />
              <span>{t.clearErrors}</span>
            </button>
          )}

          {diagnosticsOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#8b90a0]" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-[#8b90a0]" />
          )}
        </div>
      </div>

      {/* Expanded error drawer */}
      {diagnosticsOpen && (
        <div className="max-h-44 overflow-y-auto border-t border-[#252832]/80 bg-[#0c0d10] px-3 py-2 font-mono text-xs">
          {diagnostics.length === 0 ? (
            <div className="py-2 text-center font-sans text-xs text-[#6f7588]">{t.diagnosticsNone}</div>
          ) : (
            <div className="flex flex-col gap-2">
              {diagnostics.map((d, idx) => (
                <div key={`${d.timestamp}-${idx}`} className="rounded-md border border-red-500/25 bg-red-950/20 p-2">
                  <div className="flex items-center justify-between gap-2 text-red-300">
                    <span className="font-semibold">
                      [{d.phase}] {d.message}
                    </span>
                    {typeof d.t === 'number' && <span className="text-[0.6875rem] text-red-300/70">t={d.t.toFixed(2)}s</span>}
                  </div>
                  {d.stack && (
                    <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap text-[0.6875rem] leading-relaxed text-red-200/70">
                      {d.stack}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
