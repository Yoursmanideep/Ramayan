import React from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import type { VerificationReport } from '../../types/ramayana';

interface VerificationReportPanelProps {
  report: VerificationReport;
}

export const VerificationReportPanel: React.FC<VerificationReportPanelProps> = ({
  report,
}) => {
  const passedCount = report.checks.filter((c) => c.passed).length;

  return (
    <section
      id="verification-report"
      aria-labelledby="verification-heading"
      className={`scroll-mt-24 rounded-xl border p-6 ${
        report.allPassed
          ? 'border-[#8FB573]/40 bg-[#171B14]'
          : 'border-[#C95A49]/50 bg-[#1E1412]'
      }`}
    >
      <div className="flex flex-col gap-2 pb-4 border-b border-white/10 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          {report.allPassed ? (
            <ShieldCheck className="h-5 w-5 text-[#8FB573]" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-[#F29C8E]" />
          )}
          <h3
            id="verification-heading"
            className="font-display-te text-lg font-semibold text-[#F5F5FA]"
          >
            {report.allPassed
              ? `Script Verification Passed (${passedCount}/${report.checks.length} Checks Verified)`
              : `Script Verification Found Issues (${passedCount}/${report.checks.length} Checks Passed)`}
          </h3>
        </div>
        <span className="text-xs text-[#9E9EB8] font-mono-tabular">
          {new Date(report.checkedAt).toLocaleTimeString('en-US')}
        </span>
      </div>

      <ul className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {report.checks.map((check) => (
          <li
            key={check.id}
            className="flex items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3.5"
          >
            {check.passed ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#8FB573]" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F29C8E]" />
            )}
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#FFFFFF]">{check.label}</p>
              <p className="text-xs text-[#B4B4D0] leading-relaxed">{check.detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
