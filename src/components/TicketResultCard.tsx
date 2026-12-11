import { useState } from 'react';
import { Check, Copy, Eye, Pencil, ShieldAlert } from 'lucide-react';
import type { TicketRecord } from '../types.ts';

interface TicketResultCardProps {
  ticket: TicketRecord;
  duplicate?: boolean;
  onEdit: (ticket: TicketRecord) => void;
  onView: (ticket: TicketRecord) => void;
}

function priorityColorClass(priority: string): string {
  switch (priority) {
    case 'P1':
      return 'text-red-700 font-semibold';
    case 'P2':
      return 'text-amber-700 font-semibold';
    case 'P3':
      return 'text-blue-700 font-medium';
    default:
      return 'text-slate-600 font-medium';
  }
}

export function TicketResultCard({
  ticket,
  duplicate = false,
  onEdit,
  onView,
}: TicketResultCardProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyReply = async () => {
    try {
      await navigator.clipboard.writeText(ticket.reply);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  return (
    <article className="bg-white border border-slate-200 rounded-xl p-5 transition-colors hover:border-slate-300">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono font-medium text-slate-700">{ticket.ticket_id}</span>
            <span aria-hidden="true">·</span>
            <span>{ticket.category}</span>
            <span aria-hidden="true">·</span>
            <span className={priorityColorClass(ticket.priority)}>{ticket.priority}</span>
            <span aria-hidden="true">·</span>
            <span>{ticket.sentiment}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-700 font-medium">{ticket.team}</span>
            {duplicate && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-blue-700 font-medium">Existing Record</span>
              </>
            )}
            {ticket.manually_corrected && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-medium">Human Verified</span>
              </>
            )}
          </div>
          <h3 className="mt-1.5 text-base font-semibold text-slate-900 break-words">
            {ticket.subject}
          </h3>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyReply}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy Reply'}</span>
          </button>
          <button
            type="button"
            onClick={() => onEdit(ticket)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Edit Classification</span>
          </button>
          <button
            type="button"
            onClick={() => onView(ticket)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50/70 border border-blue-200 rounded-lg hover:bg-blue-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>View Full Ticket</span>
          </button>
        </div>
      </div>

      {ticket.requires_review && (
        <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50/80 border border-amber-200 px-3 py-2 text-xs text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Manual Review Required: </span>
            <span>{ticket.review_reason || 'Flagged for human verification.'}</span>
          </div>
        </div>
      )}

      <div className="mt-4 pt-3.5 border-t border-slate-100">
        <div className="text-xs font-medium text-slate-500 mb-1.5">
          Suggested Draft Reply (Awaiting Human Approval)
        </div>
        <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
          {ticket.reply}
        </p>
      </div>
    </article>
  );
}
