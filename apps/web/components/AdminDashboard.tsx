"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { api, ApiError, categoryLabel, DEPARTMENTS, statusLabel, type Department, type Ticket, type TicketStatus } from "@/lib/api";
import LocationControls from "@/components/LocationControls";
import Toast from "@/components/Toast";
import type { Coordinate } from "@/lib/location";

const MapView = dynamic(() => import("@/components/MapView"), { ssr: false, loading: () => <div className="skeleton-shimmer h-full min-h-[400px]" /> });

type AdminDashboardProps = {
  location: Coordinate | null;
  userLocation: Coordinate | null;
  userAccuracy: number | null;
  locality: string;
  locationError: string;
  locating: boolean;
  onLocate: () => void;
  onSelect: (location: Coordinate) => void;
  onLocationChange: (location: Coordinate) => void;
};

type QuickFilter = "all" | "road" | "waste" | "water" | "streetlight" | "escalated";
const quickFilters: Array<{ key: QuickFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "road", label: "Road / Traffic" },
  { key: "waste", label: "Waste" },
  { key: "water", label: "Water" },
  { key: "streetlight", label: "Streetlight" },
  { key: "escalated", label: "Escalated" },
];
const upvotedTrackingCodesKey = "nagardrishti-upvoted-tracking-codes";

function StatusBadge({ status }: { status: TicketStatus }) {
  const styles: Record<TicketStatus, string> = {
    pending: "border-amber-700 bg-amber-50 text-amber-950",
    in_progress: "border-amber-300 bg-amber-50 text-amber-900",
    escalated: "border-rose-300 bg-rose-50 text-rose-900",
    resolved: "border-emerald-300 bg-emerald-50 text-emerald-900",
  };
  const labels: Record<TicketStatus, string> = {
    pending: "◷ Pending",
    in_progress: "↻ In Progress",
    escalated: "↑ Escalated",
    resolved: "✓ Resolved & Verified",
  };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-bold ${styles[status]}`}>{labels[status]}</span>;
}

function daysOpen(createdAt: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 86_400_000));
}

async function imageDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read proof photo."));
    reader.readAsDataURL(file);
  });
}

export default function AdminDashboard({ location, userLocation, userAccuracy, locality, locationError, locating, onLocate, onSelect }: AdminDashboardProps) {
  const [adminPasscode, setAdminPasscode] = useState("");
  const [passcodeDraft, setPasscodeDraft] = useState("");
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [mapCenter, setMapCenter] = useState<Coordinate | null>(location);
  const [ward, setWard] = useState("all");
  const [department, setDepartment] = useState<Department | "all">("all");
  const [jurisdiction, setJurisdiction] = useState("");
  const [district, setDistrict] = useState("");
  const [state, setState] = useState("");
  const [statusFilter, setStatusFilter] = useState<TicketStatus | "all">("all");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ticketsError, setTicketsError] = useState(false);
  const [notice, setNotice] = useState("");
  const [upvotedCodes, setUpvotedCodes] = useState<Set<string>>(new Set());
  const [upvotingCode, setUpvotingCode] = useState<string | null>(null);
  const [escalationPacket, setEscalationPacket] = useState<{ generated_at: string; count: number; tickets: Ticket[] } | null>(null);
  const [resolutionOpen, setResolutionOpen] = useState(false);
  const [proofPhoto, setProofPhoto] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);
  const proofInput = useRef<HTMLInputElement>(null);
  const loadController = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(upvotedTrackingCodesKey) || "[]") as unknown;
      if (Array.isArray(saved)) setUpvotedCodes(new Set(saved.filter((code): code is string => typeof code === "string")));
    } catch {
      setUpvotedCodes(new Set());
    }
  }, []);

  useEffect(() => {
    let active = true;
    const savedPasscode = window.sessionStorage.getItem("nagardrishti-admin-passcode");
    if (!savedPasscode) {
      setAuthReady(true);
      return () => { active = false; };
    }
    void api<{ verified: boolean }>("/api/admin/verify", {
      method: "POST",
      body: JSON.stringify({ passcode: savedPasscode }),
    }).then(() => {
      if (active) setAdminPasscode(savedPasscode);
    }).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 401) window.sessionStorage.removeItem("nagardrishti-admin-passcode");
      if (active) setAuthMessage(error instanceof ApiError && error.status === 401
        ? "The saved admin session is no longer valid. Enter your passcode again."
        : "Could not reach the admin service. Check the connection and try again.");
    }).finally(() => {
      if (active) setAuthReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => { setMapCenter(location); }, [location]);

  async function unlockAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthMessage("");
    try {
      await api<{ verified: boolean }>("/api/admin/verify", {
        method: "POST",
        body: JSON.stringify({ passcode: passcodeDraft }),
      });
      window.sessionStorage.setItem("nagardrishti-admin-passcode", passcodeDraft);
      setAdminPasscode(passcodeDraft);
      setPasscodeDraft("");
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : "Could not verify the admin passcode.");
    } finally {
      setAuthBusy(false);
    }
  }

  function lockAdmin() {
    window.sessionStorage.removeItem("nagardrishti-admin-passcode");
    setAdminPasscode("");
    setPasscodeDraft("");
    setAuthMessage("Admin session locked.");
  }

  const resetUnauthorizedSession = useCallback((error: unknown): boolean => {
    if (!(error instanceof ApiError) || error.status !== 401) return false;
    window.sessionStorage.removeItem("nagardrishti-admin-passcode");
    setAdminPasscode("");
    setPasscodeDraft("");
    setAuthMessage("Admin session expired. Enter your passcode to continue.");
    return true;
  }, []);

  const refresh = useCallback(async () => {
    const center = mapCenter ?? location;
    loadController.current?.abort();
    if (!authReady || !adminPasscode) {
      setTickets([]);
      setLoading(false);
      return;
    }
    if (!center) {
      setTickets([]);
      setSelectedId(null);
      setTicketsError(false);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    setTicketsError(false);
    try {
      const search = new URLSearchParams();
      search.set("lat", String(center[0]));
      search.set("lng", String(center[1]));
      search.set("radius_m", "10000");
      if (ward !== "all") search.set("ward", ward);
      if (department !== "all") search.set("department", department);
      if (jurisdiction.trim()) search.set("jurisdiction", jurisdiction.trim());
      if (district.trim()) search.set("district", district.trim());
      if (state.trim()) search.set("state", state.trim());
      if (statusFilter !== "all") search.set("status", statusFilter);
      const rows = await api<Ticket[]>(`/api/tickets?${search}`, {
        signal: controller.signal,
        headers: { "X-Admin-Passcode": adminPasscode },
      });
      if (controller.signal.aborted) return;
      setTickets(rows);
      setSelectedId((current) => current && rows.some((ticket) => ticket.id === current) ? current : rows[0]?.id ?? null);
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
      if (resetUnauthorizedSession(error)) return;
      setTicketsError(true);
      setNotice(error instanceof Error ? error.message : "Could not load the dashboard.");
    }
    finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [ward, department, jurisdiction, district, state, statusFilter, location, mapCenter, authReady, adminPasscode, resetUnauthorizedSession]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void refresh(), 350);
    return () => {
      window.clearTimeout(timeout);
      loadController.current?.abort();
    };
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (!authMessage) return;
    const timeout = window.setTimeout(() => setAuthMessage(""), 5000);
    return () => window.clearTimeout(timeout);
  }, [authMessage]);

  const wards = useMemo(() => Array.from(new Set(tickets.map((ticket) => ticket.ward))).sort(), [tickets]);
  const visibleTickets = useMemo(() => tickets.filter((ticket) => {
    if (quickFilter === "all") return true;
    if (quickFilter === "road") return ticket.category === "pothole" || ticket.category === "traffic";
    if (quickFilter === "waste") return ticket.category === "garbage";
    if (quickFilter === "water") return ticket.category === "water";
    if (quickFilter === "streetlight") return ticket.category === "streetlight";
    return ticket.status === "escalated" || (ticket.status === "pending" && daysOpen(ticket.created_at) > 7);
  }), [tickets, quickFilter]);
  const counts = useMemo(() => ({
    total: visibleTickets.length,
    open: visibleTickets.filter((ticket) => ticket.status !== "resolved").length,
    escalated: visibleTickets.filter((ticket) => ticket.status === "escalated" || (ticket.status === "pending" && daysOpen(ticket.created_at) > 7)).length,
    resolved: visibleTickets.filter((ticket) => ticket.status === "resolved").length,
  }), [visibleTickets]);
  const selected = tickets.find((ticket) => ticket.id === selectedId) ?? null;
  const overdue = tickets.filter((ticket) => ticket.status !== "resolved" && daysOpen(ticket.created_at) > 7);

  async function runEscalations() {
    try {
      const packet = await api<{ generated_at: string; count: number; tickets: Ticket[] }>("/api/escalations/run", {
        method: "POST", headers: { "X-Admin-Passcode": adminPasscode },
      });
      setEscalationPacket(packet); setNotice(`Escalation packet generated with ${packet.count} overdue report${packet.count === 1 ? "" : "s"}.`);
      await refresh();
    } catch (error) {
      if (!resetUnauthorizedSession(error)) setNotice(error instanceof Error ? error.message : "Could not generate escalation packet.");
    }
  }

  async function upvoteTicket(trackingCode: string) {
    if (upvotedCodes.has(trackingCode) || upvotingCode === trackingCode) return;
    setUpvotingCode(trackingCode);
    try {
      const result = await api<{ tracking_code: string; upvotes: number }>(`/api/tickets/${encodeURIComponent(trackingCode)}/upvote`, { method: "POST" });
      setTickets((current) => current.map((ticket) => ticket.tracking_code === result.tracking_code
        ? { ...ticket, upvotes: result.upvotes, upvote_count: result.upvotes }
        : ticket));
      setUpvotedCodes((current) => {
        const next = new Set(current).add(result.tracking_code);
        try { window.localStorage.setItem(upvotedTrackingCodesKey, JSON.stringify(Array.from(next))); } catch { /* Local double-vote prevention is best effort. */ }
        return next;
      });
      setNotice("Thanks — your support was added to the existing report.");
    } catch (error) {
      if (!resetUnauthorizedSession(error)) setNotice(error instanceof Error ? error.message : "Could not upvote this report.");
    } finally {
      setUpvotingCode(null);
    }
  }

  async function changeStatus(status: TicketStatus) {
    if (!selected) return;
    if (status === "resolved") { setResolutionOpen(true); setProofPhoto(null); setResolutionNote(""); return; }
    await persistStatus(status);
  }

  async function persistStatus(status: TicketStatus, resolutionPhoto?: string, note?: string) {
    if (!selected) return;
    setSavingStatus(true);
    try {
      await api<Ticket>(`/api/tickets/${selected.id}/status`, {
        method: "PATCH",
        headers: { "X-Admin-Passcode": adminPasscode },
        body: JSON.stringify({ status, ...(resolutionPhoto ? { resolution_photo_url: resolutionPhoto } : {}), ...(note?.trim() ? { resolution_note: note.trim() } : {}) }),
      });
      setResolutionOpen(false); setProofPhoto(null); setResolutionNote(""); setNotice(`${selected.tracking_code} updated to ${statusLabel(status)}.`); await refresh();
    } catch (error) {
      if (!resetUnauthorizedSession(error)) setNotice(error instanceof Error ? error.message : "Could not update ticket status.");
    }
    finally { setSavingStatus(false); }
  }

  async function saveResolution() {
    if (!proofPhoto) return setNotice("Select a proof photo before resolving this ticket.");
    await persistStatus("resolved", proofPhoto, resolutionNote);
  }

  async function chooseProof(file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())) return setNotice("Choose a JPEG, PNG, or WebP proof image.");
    if (file.size > 5 * 1024 * 1024) return setNotice("Choose a proof photo under 5 MB.");
    try { setProofPhoto(await imageDataUrl(file)); setNotice(""); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Could not load proof photo."); }
  }

  if (!authReady) {
    return <section aria-label="Verifying admin session" className="skeleton-shimmer mx-auto w-full max-w-lg rounded-3xl p-6 text-sm font-semibold text-slate-600 shadow-soft">Verifying admin session…</section>;
  }

  if (!adminPasscode) {
    return <section className="glass-surface safe-bottom mx-auto w-full max-w-lg rounded-3xl p-5 sm:p-7">
      <div className="mb-5"><p className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Admin access</p><h2 className="mt-1 text-2xl font-bold">Unlock the dashboard</h2><p className="mt-2 text-sm text-slate-600">Enter the administrator passcode configured by your service operator.</p></div>
      <form onSubmit={unlockAdmin} className="space-y-3">
        <label className="block text-sm font-semibold">Admin passcode
          <input type="password" autoComplete="current-password" value={passcodeDraft} onChange={(event) => setPasscodeDraft(event.target.value)} required className="tap-target mt-1.5 w-full rounded-xl border border-slate-200 px-3 outline-none focus:border-leaf" />
        </label>
        <button type="submit" disabled={authBusy} className="tap-target w-full rounded-xl bg-leaf px-4 text-sm font-bold text-white disabled:opacity-60">{authBusy ? "Verifying…" : "Unlock Admin"}</button>
      </form>
      <Toast message={authMessage} />
    </section>;
  }

  return (
    <div className="space-y-5">
      <div className="glass-surface flex items-center justify-between gap-3 rounded-2xl p-3 sm:px-4">
        <div><p className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Secure admin session</p><p className="text-xs text-slate-600">Passcode stored for this tab session</p></div>
        <button type="button" onClick={lockAdmin} className="tap-target shrink-0 rounded-xl border border-slate-200 px-3 text-sm font-bold text-ink">🔒 Lock / Logout</button>
      </div>
      <section aria-label="Active map location" className="glass-surface rounded-2xl p-3 sm:p-4">
        <div className="mb-2"><h2 className="text-sm font-bold">Nearby area</h2><p className="text-xs text-slate-600">{locality || (location ? "Resolving locality…" : "Set a location to load reports nearby.")}</p></div>
        <LocationControls accuracy={userAccuracy} locality={locality || (location ? "Resolving locality…" : "Location not set")} locationError={locationError} locating={locating} onLocate={onLocate} onSelect={(point) => { setMapCenter(point); onSelect(point); }} />
      </section>

      <section aria-label="Ticket summary" className="grid grid-cols-2 gap-2 bg-sand/90 sm:gap-3 lg:sticky lg:top-0 lg:z-30 lg:grid-cols-4 lg:py-2 lg:backdrop-blur-xl">
        {[
          { label: "Reports in view", value: counts.total, color: "text-ink", icon: "◉" },
          { label: "Open reports", value: counts.open, color: "text-amber-700", icon: "◷" },
          { label: "Escalation watch", value: counts.escalated, color: "text-rose-700", icon: "↑" },
          { label: "Resolved", value: counts.resolved, color: "text-emerald-600", icon: "✓" },
        ].map((item) => <article key={item.label} className="glass-surface rounded-2xl p-3 sm:p-5"><div className="flex items-center justify-between gap-1 text-xs text-slate-600 sm:text-sm"><span>{item.label}</span><span aria-hidden="true">{item.icon}</span></div><p className={`mt-1 text-2xl font-bold tabular-nums sm:mt-2 sm:text-3xl ${item.color}`}>{item.value}</p></article>)}
      </section>

      <section className="grid min-w-0 gap-5 xl:grid-cols-[minmax(320px,.75fr)_minmax(0,1.45fr)]">
        <div className="glass-surface overflow-hidden rounded-3xl xl:col-start-2 xl:row-start-1">
          <div className="border-b border-slate-100 p-3 sm:p-5">
            <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Nearby issue map</h2><p className="text-xs text-slate-600">{locality || "Choose a location"} · color shows ticket status.</p></div>
              <select aria-label="Filter by ward" value={ward} onChange={(event) => setWard(event.target.value)} className="tap-target max-w-36 rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold sm:max-w-none"><option value="all">All wards</option>{wards.map((item) => <option key={item}>{item}</option>)}</select>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-slate-700">Department
                <select aria-label="Filter by department" value={department} onChange={(event) => setDepartment(event.target.value as Department | "all")} className="tap-target mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold">
                  <option value="all">All departments</option>
                  {DEPARTMENTS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-slate-700">Area / jurisdiction
                <input aria-label="Filter by area or jurisdiction" value={jurisdiction} onChange={(event) => setJurisdiction(event.target.value)} placeholder="Search city, region, or country" className="tap-target mt-1 w-full rounded-xl border border-slate-200 px-3 text-xs font-normal outline-none focus:border-leaf" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">District
                <input aria-label="Filter by district" value={district} onChange={(event) => setDistrict(event.target.value)} placeholder="Any district" className="tap-target mt-1 w-full rounded-xl border border-slate-200 px-3 text-xs font-normal outline-none focus:border-leaf" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">State
                <input aria-label="Filter by state" value={state} onChange={(event) => setState(event.target.value)} placeholder="Any state" className="tap-target mt-1 w-full rounded-xl border border-slate-200 px-3 text-xs font-normal outline-none focus:border-leaf" />
              </label>
              <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">Status
                <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as TicketStatus | "all")} className="tap-target mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold">
                  <option value="all">All statuses</option><option value="pending">Pending</option><option value="in_progress">In Progress</option><option value="escalated">Escalated</option><option value="resolved">Resolved &amp; Verified</option>
                </select>
              </label>
            </div>
            <div role="group" aria-label="Filter tickets" className="mt-3 -mx-1 overflow-x-auto overscroll-x-contain px-1 pb-1">
              <div className="flex w-max min-w-full gap-2">
                {quickFilters.map((filter) => <motion.button key={filter.key} type="button" aria-pressed={quickFilter === filter.key} onClick={() => setQuickFilter(filter.key)} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className={`tap-target shrink-0 rounded-full border px-4 text-sm font-bold ${quickFilter === filter.key ? "border-indigo-600 bg-leaf text-white shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:bg-indigo-50"}`}>{filter.label}</motion.button>)}
              </div>
            </div>
          </div>
          <div className="relative h-[48dvh] min-h-[320px] sm:h-[460px] xl:h-[min(68dvh,720px)]">
            <MapView tickets={visibleTickets} location={location} userLocation={userLocation} userAccuracy={userAccuracy} onMapMove={setMapCenter} resizeKey={detailOpen} onTicketSelect={(ticket) => { setSelectedId(ticket.id); setDetailOpen(true); }} onTicketUpvote={(trackingCode) => { void upvoteTicket(trackingCode); }} upvotedTicketCodes={upvotedCodes} upvotingTicketCode={upvotingCode} />
            {loading && <div aria-label="Refreshing reports" className="skeleton-shimmer pointer-events-none absolute inset-0 z-10 opacity-60" />}
            {!loading && !ticketsError && !tickets.length && <p className="pointer-events-none absolute left-1/2 top-1/2 z-10 w-[min(90%,420px)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 text-center text-sm font-semibold text-slate-700 shadow-lg">{location ? "No issues reported in this area yet. Be the first to report." : "Choose a location to see nearby issues."}</p>}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-slate-100 px-3 py-3 text-xs text-slate-700 sm:px-4"><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-amber-500" />Pending</span><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-amber-700" />In Progress</span><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-rose-500" />Escalated</span><span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-emerald-500" />Resolved &amp; Verified</span><span className="ml-auto tabular-nums">{visibleTickets.length} visible</span></div>
        </div>

        <aside className="space-y-5 xl:col-start-1 xl:row-start-1">
          <div className="glass-surface rounded-3xl p-5">
            <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-rose-800">7-day action</p><h2 className="mt-1 text-lg font-bold">Escalation watch</h2></div><span className="rounded-full border border-rose-700 bg-rose-50 px-3 py-1 text-xs font-bold text-rose-900">{overdue.length} overdue</span></div>
            <p className="mt-2 text-sm text-slate-600">Pending reports older than seven days are ready for a follow-up packet.</p>
              <motion.button onClick={() => void runEscalations()} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target mt-4 w-full rounded-xl bg-ink px-4 text-sm font-bold text-white hover:bg-indigo-700">Generate escalation packet</motion.button>
            {escalationPacket && <div className="mt-3 rounded-xl bg-sand p-3 text-xs"><p className="font-bold">Packet created · {escalationPacket.count} reports</p><p className="mt-1 text-slate-500">{new Date(escalationPacket.generated_at).toLocaleString()}</p>{escalationPacket.tickets.slice(0, 3).map((ticket) => <p key={ticket.id} className="mt-1">{ticket.tracking_code} · {ticket.summary}</p>)}</div>}
            <div className="mt-4 max-h-48 space-y-2 overflow-auto">
              {overdue.length ? overdue.map((ticket) => <button key={ticket.id} onClick={() => { setSelectedId(ticket.id); setDetailOpen(true); }} className="w-full rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-left hover:bg-rose-50"><span className="flex justify-between gap-2 text-xs font-bold"><span>{ticket.tracking_code}</span><span className="text-rose-900">{daysOpen(ticket.created_at)} days</span></span><span className="mt-1 block text-sm">{ticket.summary}</span></button>) : <p className="rounded-xl bg-mint p-3 text-sm font-semibold text-emerald-950">No open report is beyond seven days.</p>}
            </div>
          </div>

          <div className="glass-surface rounded-3xl p-5">
            <div className="flex items-center justify-between gap-2"><div><h2 className="text-lg font-bold">Ticket inspection</h2><p className="text-xs text-slate-600">Select a report to review details.</p></div><button onClick={() => void refresh()} className="tap-target rounded-lg border border-slate-300 px-3 text-xs font-semibold">Refresh</button></div>
            <div className="mt-4 grid max-h-[28rem] grid-cols-1 gap-2 overflow-auto sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              {visibleTickets.map((ticket) => <article key={ticket.id} className={`min-w-0 rounded-xl border p-3 ${selectedId === ticket.id ? "border-leaf bg-mint/60" : "border-slate-200 bg-white"}`}>
                <div className="flex min-w-0 items-start gap-3">
                  {ticket.photo_url ? <img src={ticket.photo_url} alt="" className="h-16 w-16 shrink-0 rounded-lg bg-sand object-cover" /> : <div aria-hidden="true" className="grid h-16 w-16 shrink-0 place-items-center rounded-lg bg-sand text-xs text-slate-500">No photo</div>}
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => { setSelectedId(ticket.id); setDetailOpen(true); }} className="block w-full text-left">
                      <span className="block truncate text-xs font-bold text-leaf">{ticket.tracking_code}</span>
                      <span className="mt-1 block line-clamp-2 text-sm">{ticket.summary}</span>
                    </button>
                    <p className="mt-1 truncate text-[11px] text-slate-700">{categoryLabel(ticket.category)} · {ticket.ward} · ▲ {ticket.upvote_count}</p>
                    <div className="mt-1 flex flex-wrap gap-1"><span className="rounded-full bg-mint px-2 py-1 text-[10px] font-semibold text-leaf">{ticket.department}</span>{ticket.jurisdiction_label && <span className="rounded-full bg-sand px-2 py-1 text-[10px] font-semibold text-slate-700">{ticket.jurisdiction_label}</span>}</div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge status={ticket.status} />
                  <button type="button" onClick={() => { setSelectedId(ticket.id); setDetailOpen(true); }} className="tap-target rounded-lg border border-leaf px-3 text-xs font-bold text-leaf">Update status</button>
                </div>
              </article>)}
              {!visibleTickets.length && !loading && <p className="rounded-xl bg-sand p-3 text-sm text-slate-700">{ticketsError ? "Could not load nearby reports. Check the connection and refresh." : tickets.length ? "No tickets match this filter." : location ? "No issues reported in this area yet. Be the first to report." : "Choose a location to see nearby issues."}</p>}
              {loading && <div aria-label="Loading tickets" className="space-y-2 p-2"><div className="skeleton-shimmer h-16 rounded-xl" /><div className="skeleton-shimmer h-16 rounded-xl" /></div>}
            </div>
          </div>
        </aside>
      </section>

      <Toast message={notice} />

      {detailOpen && selected && <motion.div role="dialog" aria-modal="true" aria-labelledby="ticket-detail-title" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-[800] flex items-end justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:items-center sm:p-6">
        <motion.div initial={{ y: 18, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 360, damping: 30 }} className="glass-surface safe-bottom max-h-[88dvh] w-full overflow-y-auto rounded-2xl p-3 sm:max-h-[85dvh] sm:max-w-xl sm:rounded-3xl sm:p-6">
          <div className="flex items-start justify-between gap-3"><div><p className="font-mono text-xs font-bold text-leaf">{selected.tracking_code}</p><h2 id="ticket-detail-title" className="mt-1 text-lg font-bold">{selected.summary}</h2></div><button type="button" onClick={() => setDetailOpen(false)} aria-label="Close ticket details" className="tap-target -mr-2 -mt-2 grid place-items-center rounded-xl text-2xl text-slate-600">×</button></div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-700">{categoryLabel(selected.category)} · {selected.ward} · {daysOpen(selected.created_at)} days old · {selected.upvote_count} upvotes</p><StatusBadge status={selected.status} /></div>
          <div className="mt-2 flex flex-wrap gap-2"><span className="rounded-full bg-mint px-3 py-1.5 text-xs font-bold text-leaf">{selected.department}</span>{selected.jurisdiction_label && <span className="rounded-full bg-sand px-3 py-1.5 text-xs font-semibold text-slate-700">{selected.jurisdiction_label}</span>}</div>
          <img src={selected.photo_url} alt="Reported civic issue" className="mt-4 max-h-64 w-full rounded-xl bg-sand object-contain" />
          {selected.resolution_photo_url && <div className="mt-3"><p className="mb-1 text-xs font-bold text-emerald-950">Resolution proof</p><img src={selected.resolution_photo_url} alt="Proof that the issue was resolved" className="max-h-64 w-full rounded-xl object-contain" /></div>}
          <label className="mt-4 block text-sm font-semibold">Update status
            <select value={selected.status} onChange={(event) => void changeStatus(event.target.value as TicketStatus)} disabled={savingStatus} className="tap-target mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"><option value="pending">Pending</option><option value="in_progress">In Progress</option><option value="escalated">Escalated</option><option value="resolved">Resolved (proof photo required)</option></select>
          </label>
        </motion.div>
      </motion.div>}

      {resolutionOpen && selected && <motion.div role="dialog" aria-modal="true" aria-labelledby="proof-title" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-[1000] grid place-items-end bg-slate-950/60 p-3 backdrop-blur-sm sm:place-items-center sm:p-6">
        <motion.div initial={{ y: 18, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 360, damping: 30 }} className="glass-surface safe-bottom max-h-[90dvh] w-full overflow-y-auto rounded-2xl p-3 sm:max-w-lg sm:rounded-3xl sm:p-6">
          <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Close the loop</p><h2 id="proof-title" className="mt-1 text-xl font-bold">Add resolution proof</h2><p className="mt-1 text-sm text-slate-600">A photo of the completed repair is required to mark this report resolved.</p></div><button type="button" onClick={() => setResolutionOpen(false)} aria-label="Close" className="tap-target -mr-2 -mt-2 rounded-lg text-2xl">×</button></div>
          <p className="mt-4 rounded-xl bg-sand p-3 text-sm"><strong>{selected.tracking_code}</strong> · {selected.summary}</p>
          <input ref={proofInput} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event) => void chooseProof(event.target.files?.[0])} className="mt-4 block w-full rounded-xl border border-dashed border-slate-300 p-3 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-mint file:px-3 file:py-2 file:font-semibold file:text-leaf" />
          {proofPhoto && <img src={proofPhoto} alt="Selected resolution proof" className="mt-3 max-h-56 w-full rounded-xl object-cover" />}
          <label className="mt-3 block text-sm font-semibold">Resolution note (optional)<textarea value={resolutionNote} onChange={(event) => setResolutionNote(event.target.value)} maxLength={500} rows={3} placeholder="Briefly describe the completed repair." className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal" /></label>
          <div className="mt-5 grid grid-cols-2 gap-2"><button type="button" onClick={() => setResolutionOpen(false)} className="tap-target rounded-xl border border-slate-300 text-sm font-semibold">Cancel</button><button type="button" onClick={() => void saveResolution()} disabled={!proofPhoto || savingStatus} className="tap-target rounded-xl bg-leaf px-3 text-sm font-bold text-white">{savingStatus ? "Saving…" : "Resolve with proof"}</button></div>
        </motion.div>
      </motion.div>}
    </div>
  );
}