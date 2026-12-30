"use client";

import { AnimatePresence, motion } from "framer-motion";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";

type ToastProps = {
  message: string;
};

export default function Toast({ message }: ToastProps) {
  const [mounted, setMounted] = useState(false);
  const isError = /could not|failed|unavailable|error|denied|timed out|invalid|choose|select|over 5 mb/i.test(message);

  useEffect(() => setMounted(true), []);

  if (!mounted) return null;

  return createPortal((
    <AnimatePresence>
      {message && <motion.div
        role={isError ? "alert" : "status"}
        aria-live={isError ? "assertive" : "polite"}
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }}
        className={`fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 right-4 z-[1400] mx-auto max-w-lg rounded-2xl border px-4 py-3 text-sm font-semibold shadow-glass backdrop-blur-xl ${isError ? "border-rose-200 bg-white/95 text-rose-800" : "border-slate-200/80 bg-white/90 text-slate-900"}`}
      >
        {message}
      </motion.div>}
    </AnimatePresence>
  ), document.body);
}