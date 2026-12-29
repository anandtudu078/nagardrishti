"use client";

import { useState } from "react";
import type { TrackedTicket } from "@/lib/api";

type ComplaintDispatchProps = {
  ticket: Pick<TrackedTicket, "tracking_code" | "department" | "jurisdiction_label" | "summary" | "latitude" | "longitude" | "photo_url">;
};

function trackingLink(ticket: ComplaintDispatchProps["ticket"]): string {
  return `${window.location.origin}/?track=${encodeURIComponent(ticket.tracking_code)}`;
}

function formalLetter(ticket: ComplaintDispatchProps["ticket"]): string {
  const mapLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${ticket.latitude},${ticket.longitude}`)}`;
  const shareLink = trackingLink(ticket);
  return [
    `Subject: Formal civic grievance — ${ticket.tracking_code}`,
    "",
    `To the ${ticket.department},`,
    "",
    "I am writing to formally request review and action on the civic issue reported below.",
    "",
    `Tracking code: ${ticket.tracking_code}`,
    `Department: ${ticket.department}`,
    `Jurisdiction: ${ticket.jurisdiction_label || "Not specified"}`,
    `Issue summary: ${ticket.summary}`,
    `Exact coordinates (latitude, longitude): ${ticket.latitude}, ${ticket.longitude}`,
    `Google Maps location: ${mapLink}`,
    `Evidence photo: ${ticket.photo_url || "Not provided"}`,
    `Track this complaint: ${shareLink}`,
    "",
    "Please acknowledge this grievance and share the action taken. Thank you.",
  ].join("\n");
}

export default function ComplaintDispatch({ ticket }: ComplaintDispatchProps) {
  const [message, setMessage] = useState("");

  async function copy(value: string, success: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(success);
    } catch {
      setMessage("Clipboard access is unavailable in this browser.");
    }
  }

  function openEmailDraft() {
    const body = formalLetter(ticket);
    const subject = `Formal civic grievance — ${ticket.tracking_code}`;
    window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void copy(trackingLink(ticket), "Tracking link copied.")} className="tap-target w-full rounded-xl border border-leaf px-4 text-sm font-bold text-leaf hover:bg-mint">Copy Tracking Link</button>
      <button type="button" onClick={() => void copy(formalLetter(ticket), "Formal complaint letter copied.")} className="tap-target w-full rounded-xl border border-slate-200 px-4 text-sm font-bold text-ink hover:bg-sand">Copy Formal Letter</button>
      <button type="button" onClick={openEmailDraft} className="tap-target w-full rounded-xl bg-ink px-4 text-sm font-bold text-white hover:bg-leaf">Open Email Draft</button>
      {message && <p role="status" className="text-xs font-semibold text-slate-600">{message}</p>}
    </div>
  );
}