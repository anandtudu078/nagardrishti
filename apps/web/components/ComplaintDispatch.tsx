"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { categoryLabel, type TrackedTicket } from "@/lib/api";
import Toast from "@/components/Toast";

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

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 4200);
    return () => window.clearTimeout(timeout);
  }, [message]);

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
      <motion.button type="button" onClick={() => void copy(trackingLink(ticket), "Tracking link copied.")} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 text-sm font-bold text-leaf hover:bg-indigo-100">Copy Tracking Link</motion.button>
      <motion.button type="button" onClick={() => void copy(formalLetter(ticket), "Formal complaint letter copied.")} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full rounded-xl border border-slate-200 px-4 text-sm font-bold text-ink hover:bg-slate-50">Copy Formal Letter</motion.button>
      <motion.button type="button" onClick={openEmailDraft} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full rounded-xl bg-ink px-4 text-sm font-bold text-white hover:bg-indigo-700">Open Email Draft</motion.button>
      <Toast message={message} />
    </div>
  );
}