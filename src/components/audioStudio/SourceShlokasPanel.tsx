import React, { useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  BookmarkedShlokaRecord,
  ExtractedSargaSource,
  ExtractedShloka,
  ShlokaAnalysis,
} from '../../types/ramayana';
import { getKandaById } from '../../utils/ramayanaVerification';

interface SourceShlokasPanelProps {
  source: ExtractedSargaSource;
  analyses: ShlokaAnalysis[];
  bookmarkedRefs: Set<string>;
  isVerifyingSource: boolean;
  onVerifySource: () => void;
  onToggleBookmark: (record: BookmarkedShlokaRecord) => void;
}

export const SourceShlokasPanel: React.FC<SourceShlokasPanelProps> = ({
  source,
  analyses,
  bookmarkedRefs,
  isVerifyingSource,
  onVerifySource,
  onToggleBookmark,
}) => {
  const [activeRef, setActiveRef] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loadingRef, setLoadingRef] = useState<string | null>(null);
  const [qaError, setQaError] = useState<string | null>(null);
  const [showChecks, setShowChecks] = useState(true);

  const analysisMap = new Map<string, ShlokaAnalysis>();
  for (const a of analyses) analysisMap.set(a.ref, a);

  const kandaEnglish =
    source.kandaNameEnglish ?? getKandaById(source.kandaNumber).english;
  const validation = source.sourceValidation;
  const isVerified = Boolean(validation?.verifiedByUser && validation?.allPassed);

  const handleBookmarkClick = (shloka: ExtractedShloka) => {
    const analysis = analysisMap.get(shloka.ref);
    onToggleBookmark({
      id: `shloka_${shloka.ref}`,
      ref: shloka.ref,
      kandaNumber: shloka.kandaNumber,
      kandaNameEnglish: getKandaById(shloka.kandaNumber).english,
      sargaNumber: shloka.sargaNumber,
      sanskritText: shloka.sanskritText,
      meter: shloka.meter,
      padartha: analysis?.padartha,
      tatparya: analysis?.tatparya,
      antarartha: analysis?.antarartha,
      sourceUrl: shloka.sourceUrl,
      createdAt: new Date().toISOString(),
    });
  };

  const handleAsk = async (ref: string) => {
    const shloka = source.shlokas.find((s) => s.ref === ref);
    if (!shloka || !question.trim()) return;

    setLoadingRef(ref);
    setQaError(null);
    try {
      const res = await fetch('/api/audio-studio/ask-shloka', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shloka,
          analysis: analysisMap.get(ref),
          question: question.trim(),
          useDeepModel: false,
        }),
      });
      const data = (await res.json()) as { answer?: string; error?: string };
      if (!res.ok) {
        setQaError(data.error ?? 'Failed to get an answer for this shloka.');
        return;
      }
      setAnswers((prev) => ({ ...prev, [ref]: data.answer ?? '' }));
      setQuestion('');
    } catch (err) {
      setQaError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setLoadingRef(null);
    }
  };

  return (
    <section
      id="source-shlokas"
      aria-labelledby="source-shlokas-heading"
      className="scroll-mt-24 rounded-xl border border-purple-500/25 bg-[#0C0C12] p-6 md:p-8 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 pb-5 border-b border-purple-500/15 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            id="source-shlokas-heading"
            className="font-display-te text-2xl font-semibold text-[#F5F5FA]"
          >
            Verified Sanskrit Source
          </h2>
          <p className="mt-1 text-xs text-[#9E9EB8]">
            Original Devanagari Moolam extracted directly from IIT Kanpur Valmiki Ramayana (excludes navigation dropdowns, Sarga titles, and translations).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onVerifySource}
            disabled={isVerifyingSource || !validation?.allPassed}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isVerified
                ? 'border border-[#8FB573]/50 bg-[#171B14] text-[#8FB573]'
                : 'bg-purple-600 text-white hover:bg-purple-500 disabled:opacity-50'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            <span>
              {isVerifyingSource
                ? 'Verifying Shlokas...'
                : isVerified
                ? 'Source Verified'
                : 'Verify Extracted Shlokas'}
            </span>
          </button>

          <a
            href={source.resolvedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-purple-300 hover:underline whitespace-nowrap shrink-0"
          >
            <span>Source URL</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Extraction Summary Grid */}
      <div
        aria-label="Extraction Summary"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-4"
      >
        <div>
          <p className="text-[11px] uppercase tracking-wider text-[#8888A4]">Kanda</p>
          <p className="mt-0.5 text-sm font-semibold text-[#FFFFFF]">
            {kandaEnglish} ({source.kandaNumber})
          </p>
        </div>

        <div>
          <p className="text-[11px] uppercase tracking-wider text-[#8888A4]">Sarga</p>
          <p className="mt-0.5 text-sm font-semibold text-[#FFFFFF] font-mono-tabular">
            Sarga {source.sargaNumber}
          </p>
        </div>

        <div>
          <p className="text-[11px] uppercase tracking-wider text-[#8888A4]">Verse Range</p>
          <p className="mt-0.5 text-sm font-semibold text-purple-300 font-mono-tabular">
            {source.shlokaRange}
          </p>
        </div>

        <div>
          <p className="text-[11px] uppercase tracking-wider text-[#8888A4]">
            Total Extracted Verses
          </p>
          <p className="mt-0.5 text-sm font-semibold text-[#FFFFFF] font-mono-tabular">
            {source.shlokas.length}
            {source.expectedVerseCount > 0 &&
            source.expectedVerseCount !== source.shlokas.length
              ? ` / ${source.expectedVerseCount}`
              : ''}{' '}
            ({source.extractionMode === 'exact_shloka' ? 'Exact Shloka' : 'Complete Sarga'})
          </p>
        </div>

        <div>
          <p className="text-[11px] uppercase tracking-wider text-[#8888A4]">
            Source Verification Status
          </p>
          <p
            className={`mt-0.5 inline-flex items-center gap-1.5 text-sm font-semibold ${
              isVerified
                ? 'text-[#8FB573]'
                : validation?.allPassed
                ? 'text-purple-300'
                : 'text-[#F29C8E]'
            }`}
          >
            {isVerified ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : validation?.allPassed ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{validation?.statusLabel ?? 'Pending Verification'}</span>
          </p>
        </div>
      </div>

      {/* Discrepancy / Missing Verse Warnings */}
      {source.discrepancies.length > 0 && (
        <div className="rounded-lg border border-purple-500/30 bg-[#141420] p-4 text-xs text-[#D8D8EC] space-y-1">
          <p className="font-semibold text-purple-300">Source Extraction Report Notes:</p>
          {source.discrepancies.map((note, idx) => (
            <p key={idx} className="leading-relaxed">
              {note}
            </p>
          ))}
        </div>
      )}

      {/* Strict Source Validation Report */}
      {validation && (
        <div
          className={`rounded-lg border p-4 space-y-3 ${
            isVerified
              ? 'border-[#8FB573]/35 bg-[#171B14]'
              : validation.allPassed
              ? 'border-purple-500/30 bg-[#0A0A10]'
              : 'border-[#C95A49]/50 bg-[#1E1412]'
          }`}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`h-4 w-4 ${
                  isVerified
                    ? 'text-[#8FB573]'
                    : validation.allPassed
                    ? 'text-purple-300'
                    : 'text-[#F29C8E]'
                }`}
              />
              <p className="text-xs font-semibold text-[#FFFFFF]">
                Source Extraction Verification Checks (
                {validation.checks.filter((c) => c.passed).length}/
                {validation.checks.length} Passed)
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowChecks((v) => !v)}
              className="text-xs font-medium text-purple-300 hover:underline self-start sm:self-center cursor-pointer"
            >
              {showChecks ? 'Hide Source Checks' : 'Show Source Checks'}
            </button>
          </div>

          {showChecks && (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {validation.checks.map((chk) => (
                <li
                  key={chk.id}
                  className="flex items-start gap-2 rounded bg-black/25 p-2.5 text-xs"
                >
                  {chk.passed ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8FB573]" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F29C8E]" />
                  )}
                  <div>
                    <p className="font-medium text-[#FFFFFF]">{chk.label}</p>
                    <p className="text-[11px] text-[#9E9EB8]">{chk.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Original Extracted Moolam Verses */}
      <div className="space-y-4 max-h-[620px] overflow-y-auto pr-2">
        {source.shlokas.map((shloka) => {
          const isOpen = activeRef === shloka.ref;
          const answer = answers[shloka.ref];
          const isBookmarked = bookmarkedRefs.has(shloka.ref);

          return (
            <article
              key={shloka.ref}
              className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-mono-tabular text-purple-300">
                  <span className="font-semibold">Shloka {shloka.ref}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#8888A4]">मूलम् (Moolam)</span>
                  {shloka.meter && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#9E9EB8]">{shloka.meter}</span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleBookmarkClick(shloka)}
                    aria-pressed={isBookmarked}
                    className={`inline-flex items-center gap-1.5 text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isBookmarked
                        ? 'text-purple-300 font-semibold'
                        : 'text-[#9E9EB8] hover:text-purple-300'
                    }`}
                  >
                    {isBookmarked ? (
                      <BookmarkCheck className="h-3.5 w-3.5" />
                    ) : (
                      <Bookmark className="h-3.5 w-3.5" />
                    )}
                    <span>{isBookmarked ? 'Bookmarked' : 'Bookmark Shloka'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveRef(isOpen ? null : shloka.ref)}
                    className="inline-flex items-center gap-1.5 text-xs text-[#9E9EB8] hover:text-purple-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Ask About Shloka</span>
                  </button>
                </div>
              </div>

              <p className="font-devanagari text-base md:text-lg leading-relaxed text-[#FFFFFF] whitespace-pre-line">
                {shloka.sanskritText}
              </p>

              {shloka.englishTranslation && (
                <p className="text-xs leading-relaxed text-[#8888A4]">
                  Reference Translation (not used as Sanskrit Moolam): {shloka.englishTranslation}
                </p>
              )}

              {isOpen && (
                <div className="mt-3 pt-3 border-t border-[#1F1F2E] space-y-2.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      placeholder={`Ask a grammar, meaning, or context question about ${shloka.ref}...`}
                      className="flex-1 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleAsk(shloka.ref)}
                      disabled={loadingRef === shloka.ref || !question.trim()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{loadingRef === shloka.ref ? 'Analyzing...' : 'Ask'}</span>
                    </button>
                  </div>

                  {qaError && <p className="text-xs text-[#F29C8E]">{qaError}</p>}

                  {answer && (
                    <div className="rounded-md bg-[#0C0C12] p-3 text-xs leading-relaxed text-[#D8D8EC] whitespace-pre-wrap">
                      {answer}
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
};
