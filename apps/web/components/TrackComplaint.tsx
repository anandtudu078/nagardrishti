"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { api, categoryLabel, statusLabel, type TrackedTicket } from "@/lib/api";
import ComplaintDispatch from "@/components/ComplaintDispatch";
import Toast from "@/components/Toast";

type TrackComplaintProps = {
  open: boolean;
  initialCode: string;
  requestVersion: number;
  onClose: () => void;
  onShowOnMap: (ticket: TrackedTicket) => void;
};

export default function TrackComplaint({ open, initialCode, requestVersion, onClose, onShowOnMap }: TrackComplaintProps) {
  const [trackingCode, setTrackingCode] = useState("");
  const [ticket, setTicket] = useState<TrackedTicket | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const requestId = useRef(0);

  const lookup = useCallback(async (code: string) => {
    const normalizedCode = code.trim();
    if (!normalizedCode) {
      setTicket(null);
      setMessage("Enter your tracking code to find a complaint.");
      return;
    }
    const currentRequest = ++requestId.current;
    setLoading(true);
    setTicket(null);
    setMessage("");
    try {
      const result = await api<TrackedTicket>(`/api/tickets/track/${encodeURIComponent(normalizedCode)}`);
      if (currentRequest === requestId.current) setTicket(result);
    } catch (error) {
      if (currentRequest === requestId.current) setMessage(error instanceof Error ? error.message : "Could not load this complaint.");
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !initialCode) return;
    setTrackingCode(initialCode);
    void lookup(initialCode);
  }, [open, initialCode, requestVersion, lookup]);

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 5000);
    return () => window.clearTimeout(timeout);
  }, [message]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, onClose]);

  const activeTimelineStep = ticket?.status === "resolved"
    ? 3
    : ticket?.status === "escalated"
      ? 2
      : ticket?.status === "in_progress"
        ? 1
        : 0;
  const timelineLabels = ["Reported", "Under review", "Escalated", "Resolved & verified"];

  if (!open) return null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="fixed inset-0 z-[1300] flex justify-end bg-ink/35 backdrop-blur-[2px]" onMouseDown={onClose}>
      <motion.div initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 280, damping: 32 }} className="h-[100dvh] w-full sm:max-w-md">
      <section id="track-panel" role="dialog" aria-modal="true" aria-labelledby="track-title" onMouseDown={(event) => event.stopPropagation()} className="track-drawer glass-surface h-[100dvh] w-full overflow-y-auto rounded-l-3xl p-3 pb-[max(.75rem,env(safe-area-inset-bottom))] pt-[max(.75rem,env(safe-area-inset-top))] shadow-2xl sm:max-w-md sm:p-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Citizen services</p>
            <h2 id="track-title" className="mt-1 text-2xl font-bold">Track complaint</h2>
            <p className="mt-1 text-sm text-slate-600">Use the tracking code from your report confirmation.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close tracking panel" className="tap-target grid place-items-center rounded-xl border border-slate-200 text-xl text-slate-600">×</button>
        </div>

        <form onSubmit={(event) => { event.preventDefault(); void lookup(trackingCode); }} className="mt-6 space-y-3">
          <label htmlFor="complaint-tracking-code" className="block text-sm font-semibold">Tracking code</label>
          <input id="complaint-tracking-code" value={trackingCode} onChange={(event) => setTrackingCode(event.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="ND-XXXXXXXX" className="min-h-12 w-full rounded-xl border border-slate-300 px-3 font-mono uppercase tabular-nums outline-none" />
          <motion.button type="submit" disabled={loading} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full rounded-xl bg-leaf px-4 text-sm font-bold text-white shadow-sm">{loading ? "Looking up…" : "Check status"}</motion.button>
        </form>

        {loading && <div aria-label="Loading complaint status" className="skeleton-shimmer mt-5 space-y-3 rounded-2xl p-4"><div className="h-4 w-2/3 rounded bg-white/80" /><div className="h-3 w-full rounded bg-white/80" /><div className="h-32 rounded-xl bg-white/80" /></div>}

        {ticket && !loading && <article className="mt-6 space-y-4">
          <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4">
            <div className="flex items-start justify-between gap-3">
              <div><p className="font-mono text-xs font-bold uppercase tracking-wide tabular-nums text-leaf">{ticket.tracking_code}</p><h3 className="mt-1 text-lg font-bold tracking-tight">{categoryLabel(ticket.category)}</h3></div>
              <span className={`rounded-full border px-3 py-1.5 text-xs font-bold ${ticket.status === "resolved" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : ticket.status === "escalated" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>{statusLabel(ticket.status)}</span>
            </div>
            <p className="mt-2 text-sm text-slate-700">{ticket.summary}</p>
            <p className="mt-2 text-xs text-slate-600">{[
              ticket.ward ? `Ward / Locality: ${ticket.ward}` : "",
              ticket.district ? `District: ${ticket.district}` : "",
              ticket.state ? `State: ${ticket.state}` : "",
              ticket.pin_code ? `PIN: ${ticket.pin_code}` : "",
            ].filter(Boolean).join(" · ")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-full border border-indigo-100 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700">{ticket.department}</span>
              {ticket.jurisdiction_label && <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">{ticket.jurisdiction_label}</span>}
            </div>
            <p className="mt-3 text-[11px] text-slate-500">Last updated {new Date(ticket.updated_at).toLocaleString()}</p>
          </div>

          <section aria-label="Complaint status timeline" className="rounded-2xl border border-slate-200 bg-white p-4">
            <h3 className="mb-3 text-sm font-bold">Status timeline</h3>
            <ol className="space-y-3">
              {timelineLabels.map((label, index) => <li key={label} className="flex items-start gap-3">
                <span aria-hidden="true" className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${index <= activeTimelineStep ? "bg-leaf text-white" : "border border-slate-300 text-slate-400"}`}>{index <= activeTimelineStep ? "✓" : index + 1}</span>
                <div><p className={`text-sm font-semibold ${index <= activeTimelineStep ? "text-ink" : "text-slate-500"}`}>{label}</p>{index === 0 && <p className="mt-0.5 text-xs text-slate-500">{new Date(ticket.created_at).toLocaleString()}</p>}{index === activeTimelineStep && index > 0 && <p className="mt-0.5 text-xs text-slate-500">Current status: {statusLabel(ticket.status)}</p>}</div>
              </li>)}
            </ol>
          </section>

          <div>
            <h3 className="mb-2 text-sm font-bold">Reported evidence</h3>
            {ticket.photo_url ? <img src={ticket.photo_url} alt="Photo submitted with the complaint" className="max-h-56 w-full rounded-xl bg-slate-100 object-contain" /> : <p className="rounded-xl bg-sand p-3 text-sm text-slate-600">No evidence photo is available.</p>}
          </div>

          {ticket.status === "resolved" && <div>
            <h3 className="mb-2 text-sm font-bold">Resolution proof</h3>
            {ticket.resolution_photo_url ? <img src={ticket.resolution_photo_url} alt="Photo proof of the resolved complaint" className="max-h-56 w-full rounded-xl bg-slate-100 object-contain" /> : <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Resolution proof photo is not available.</p>}
          </div>}

          <ComplaintDispatch ticket={ticket} />
          <motion.button type="button" onClick={() => onShowOnMap(ticket)} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 text-sm font-bold text-leaf hover:bg-indigo-100">Jump to map pin</motion.button>
          <motion.button type="button" onClick={() => void lookup(trackingCode)} disabled={loading} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700">Refresh status</motion.button>
        </article>}
      </section>
      <Toast message={message} />
      </motion.div>
    </motion.div>
  );
}