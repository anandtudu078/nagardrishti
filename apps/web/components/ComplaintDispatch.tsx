"use client";

import { useState } from "react";
import { categoryLabel, type TrackedTicket } from "@/lib/api";

type ComplaintDispatchProps = {
  ticket: Pick<TrackedTicket, "tracking_code" | "category" | "ward" | "district" | "state" | "pin_code" | "department" | "jurisdiction_label" | "summary" | "latitude" | "longitude" | "photo_url">;
};

function trackingLink(ticket: ComplaintDispatchProps["ticket"]): string {
  return `${window.location.origin}/?track=${encodeURIComponent(ticket.tracking_code)}`;
}

function formalLetter(ticket: ComplaintDispatchProps["ticket"]): string {
  const mapLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${ticket.latitude},${ticket.longitude}`)}`;
  const shareLink = trackingLink(ticket);
  const area = ticket.jurisdiction_label || "Locality / District / State not specified";
  const address = [ticket.ward, ticket.district, ticket.state].filter(Boolean).join(", ") || "Address not specified";
  return [
    `Subject: Formal civic grievance — ${ticket.tracking_code}`,
    "",
    "To,",
    "The Concerned Officer,",
    ticket.department,
    address,
    `PIN Code: ${ticket.pin_code || "Not provided"}`,
    "",
    "Respected Sir/Madam,",
    "",
    "I am submitting this formal grievance and request your review and necessary action on the issue reported below.",
    "",
    `Tracking ID: ${ticket.tracking_code}`,
    `Issue Category: ${categoryLabel(ticket.category)}`,
    `Department: ${ticket.department}`,
    `Locality / District / State: ${area}`,
    `Ward / Locality: ${ticket.ward || "Not provided"}`,
    `District: ${ticket.district || "Not provided"}`,
    `State: ${ticket.state || "Not provided"}`,
    `PIN Code: ${ticket.pin_code || "Not provided"}`,
    `Issue Summary: ${ticket.summary}`,
    `Location (latitude, longitude): ${ticket.latitude}, ${ticket.longitude}`,
    `Google Maps link: ${mapLink}`,
    `Evidence Photo URL: ${ticket.photo_url || "Not provided"}`,
    `Shareable Tracking Link: ${shareLink}`,
    "",
    "Kindly acknowledge this grievance and share the action taken.",
    "",
    "Yours faithfully,",
    "A concerned resident",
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