"use client";

import { useState } from "react";
import AdminDashboard from "@/components/AdminDashboard";
import CitizenIntake from "@/components/CitizenIntake";

type View = "citizen" | "admin";

export default function Home() {
  const [view, setView] = useState<View>("citizen");
  return (
    <main className="min-h-screen bg-sand max-sm:min-h-[100dvh]">
      <header className="border-b border-emerald-950/10 bg-white">
        <div className={`mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8 ${view === "citizen" ? "max-sm:fixed max-sm:left-3 max-sm:right-3 max-sm:top-[env(safe-area-inset-top)] max-sm:z-[1000] max-sm:rounded-2xl max-sm:border max-sm:border-white/80 max-sm:bg-white/95 max-sm:px-3 max-sm:py-2 max-sm:shadow-soft max-sm:backdrop-blur" : ""}`}>
          <a href="#home" className="flex items-center gap-3" onClick={() => setView("citizen")}>
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-leaf text-xl font-bold text-white max-sm:h-9 max-sm:w-9">न</span>
            <span><strong className="block text-lg leading-5 max-sm:text-sm">NagarDrishti</strong><span className="text-xs text-slate-500 max-sm:hidden">See it. Report it. Solve it.</span></span>
          </a>
          <div className="flex items-center gap-2 rounded-xl bg-sand p-1" role="tablist" aria-label="Choose workspace">
            <button role="tab" aria-selected={view === "citizen"} onClick={() => setView("citizen")} className={`tap-target rounded-lg px-3 text-xs font-semibold sm:px-4 sm:py-2 sm:text-sm ${view === "citizen" ? "bg-white text-leaf shadow-sm" : "text-slate-600"}`}>Report</button>
            <button role="tab" aria-selected={view === "admin"} onClick={() => setView("admin")} className={`tap-target rounded-lg px-3 text-xs font-semibold sm:px-4 sm:py-2 sm:text-sm ${view === "admin" ? "bg-white text-leaf shadow-sm" : "text-slate-600"}`}>Admin</button>
          </div>
        </div>
      </header>
      <div className={`mx-auto max-w-7xl px-4 pb-12 pt-6 sm:px-6 lg:px-8 ${view === "citizen" ? "max-sm:fixed max-sm:inset-0 max-sm:z-0 max-sm:max-w-none max-sm:p-0" : ""}`}>
        <div className={`mb-6 flex flex-wrap items-end justify-between gap-3 ${view === "citizen" ? "max-sm:hidden" : ""}`}>
          <div><p className="text-xs font-bold uppercase tracking-[.18em] text-leaf">Patna · Ward 14 demo</p><h1 className="mt-1 text-2xl font-bold sm:text-3xl">{view === "citizen" ? "Make your neighborhood count." : "Local action, at a glance."}</h1></div>
          <span className="rounded-full border border-emerald-900/10 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">A civic reporting demo</span>
        </div>
        {view === "citizen" ? <CitizenIntake /> : <AdminDashboard />}
      </div>
      <footer className={`border-t border-emerald-950/10 bg-white py-5 text-center text-xs text-slate-500 ${view === "citizen" ? "max-sm:hidden" : ""}`}>Built for communities who care about the place they call home.</footer>
    </main>
  );
}