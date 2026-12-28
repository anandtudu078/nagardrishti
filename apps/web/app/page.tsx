"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AdminDashboard from "@/components/AdminDashboard";
import CitizenIntake from "@/components/CitizenIntake";
import TrackComplaint from "@/components/TrackComplaint";
import type { TrackedTicket } from "@/lib/api";
import { GEOCODE_DEBOUNCE_MS, reverseGeocode, type Coordinate } from "@/lib/location";

type View = "citizen" | "admin";

export default function Home() {
  const [view, setView] = useState<View>("citizen");
  const [location, setLocation] = useState<Coordinate | null>(null);
  const [userLocation, setUserLocation] = useState<Coordinate | null>(null);
  const [userAccuracy, setUserAccuracy] = useState<number | null>(null);
  const [locality, setLocality] = useState("");
  const [locationError, setLocationError] = useState("");
  const [locating, setLocating] = useState(false);
  const [trackPanelOpen, setTrackPanelOpen] = useState(false);
  const [trackRequest, setTrackRequest] = useState<{ code: string; version: number } | null>(null);
  const manualLocation = useRef(false);
  const locationRequest = useRef(0);
  const trackRequestVersion = useRef(0);

  const locateMe = useCallback((explicit = true) => {
    if (explicit) manualLocation.current = false;
    const requestId = ++locationRequest.current;
    if (!navigator.geolocation) {
      setLocationError("This browser does not support location services. Search for a place or tap the map to set a pin.");
      return;
    }
    setLocating(true);
    setLocationError("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (requestId !== locationRequest.current) return;
        const point: Coordinate = [position.coords.latitude, position.coords.longitude];
        setUserLocation(point);
        setUserAccuracy(position.coords.accuracy);
        if (explicit || !manualLocation.current) setLocation(point);
        if (explicit || !manualLocation.current) setLocality("Resolving locality…");
        setLocationError("");
        setLocating(false);
      },
      (error) => {
        if (requestId !== locationRequest.current) return;
        const message = error.code === error.PERMISSION_DENIED
          ? "Location permission was denied. Allow it in your browser settings and retry, or use manual search or a map pin."
          : error.code === error.TIMEOUT
            ? "The location request timed out. Retry, search for a place, or tap the map to set a pin."
            : "Your location is unavailable right now. Retry, search for a place, or tap the map to set a pin.";
        if (!manualLocation.current) setLocationError(message);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }, []);

  const selectLocation = useCallback((point: Coordinate) => {
    locationRequest.current += 1;
    manualLocation.current = true;
    setLocation(point);
    setLocality("Resolving locality…");
    setLocationError("");
    setLocating(false);
  }, []);

  const openTracking = useCallback((code?: string) => {
    if (code) setTrackRequest({ code, version: ++trackRequestVersion.current });
    setTrackPanelOpen(true);
  }, []);

  const jumpToTrackedTicket = useCallback((ticket: TrackedTicket) => {
    setView("citizen");
    selectLocation([ticket.latitude, ticket.longitude]);
    setTrackPanelOpen(false);
  }, [selectLocation]);

  useEffect(() => { locateMe(false); }, [locateMe]);

  useEffect(() => {
    if (!location) {
      setLocality("");
      return;
    }
    setLocality("Resolving locality…");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void reverseGeocode(location, controller.signal)
        .then((label) => {
          if (!controller.signal.aborted) setLocality(label);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
          setLocality("Locality unavailable");
        });
    }, GEOCODE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [location]);

  const locationControls = {
    locality: locality || (location ? "Resolving locality…" : "Location not set"),
    locationError,
    locating,
    onLocate: () => locateMe(true),
    onSelect: selectLocation,
  };

  return (
    <main className="min-h-screen bg-sand max-sm:min-h-[100dvh]">
      <header className="border-b border-emerald-950/10 bg-white">
        <div className={`mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8 ${view === "citizen" ? "max-sm:fixed max-sm:left-3 max-sm:right-3 max-sm:top-[env(safe-area-inset-top)] max-sm:z-[1000] max-sm:rounded-2xl max-sm:border max-sm:border-white/80 max-sm:bg-white/95 max-sm:px-3 max-sm:py-2 max-sm:shadow-soft max-sm:backdrop-blur" : ""}`}>
          <a href="#home" className="flex items-center gap-3" onClick={() => setView("citizen")}>
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-leaf text-xl font-bold text-white max-sm:h-9 max-sm:w-9">न</span>
            <span><strong className="block text-lg leading-5 max-sm:text-sm">NagarDrishti</strong><span className="hidden text-xs text-slate-500 sm:block">See it. Report it. Solve it.</span><span className="block max-w-[34vw] truncate text-[10px] font-medium text-leaf sm:hidden" aria-live="polite">{locality || (location ? "Resolving locality…" : "Finding your location…")}</span></span>
          </a>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl bg-sand p-1" role="tablist" aria-label="Choose workspace">
              <button role="tab" aria-selected={view === "citizen"} onClick={() => setView("citizen")} className={`tap-target rounded-lg px-3 text-xs font-semibold sm:px-4 sm:py-2 sm:text-sm ${view === "citizen" ? "bg-white text-leaf shadow-sm" : "text-slate-600"}`}>Report</button>
              <button role="tab" aria-selected={view === "admin"} onClick={() => setView("admin")} className={`tap-target rounded-lg px-3 text-xs font-semibold sm:px-4 sm:py-2 sm:text-sm ${view === "admin" ? "bg-white text-leaf shadow-sm" : "text-slate-600"}`}>Admin</button>
            </div>
            <button type="button" aria-controls="track-panel" aria-expanded={trackPanelOpen} onClick={() => setTrackPanelOpen((open) => !open)} className="tap-target rounded-xl border border-leaf px-3 text-xs font-bold text-leaf sm:px-4 sm:text-sm">Track</button>
          </div>
        </div>
      </header>
      <TrackComplaint key={trackRequest?.version ?? 0} open={trackPanelOpen} initialCode={trackRequest?.code ?? ""} requestVersion={trackRequest?.version ?? 0} onClose={() => setTrackPanelOpen(false)} onShowOnMap={jumpToTrackedTicket} />
      <div className={`mx-auto max-w-7xl px-4 pb-12 pt-6 sm:px-6 lg:px-8 ${view === "citizen" ? "max-sm:fixed max-sm:inset-0 max-sm:z-0 max-sm:max-w-none max-sm:p-0" : ""}`}>
        <div className={`mb-6 flex flex-wrap items-end justify-between gap-3 ${view === "citizen" ? "max-sm:hidden" : ""}`}>
          <div><p className="text-xs font-bold uppercase tracking-[.18em] text-leaf">{locality || (location ? "Resolving locality…" : "Location not set")}</p><h1 className="mt-1 text-2xl font-bold sm:text-3xl">{view === "citizen" ? "Make your neighborhood count." : "Local action, at a glance."}</h1></div>
          <span className="rounded-full border border-emerald-900/10 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">Live community reports</span>
        </div>
        {view === "citizen"
          ? <CitizenIntake location={location} userLocation={userLocation} userAccuracy={userAccuracy} {...locationControls} onLocationChange={selectLocation} onTrackStatus={openTracking} />
          : <AdminDashboard location={location} userLocation={userLocation} userAccuracy={userAccuracy} {...locationControls} onLocationChange={selectLocation} />}
      </div>
      <footer className={`border-t border-emerald-950/10 bg-white py-5 text-center text-xs text-slate-500 ${view === "citizen" ? "max-sm:hidden" : ""}`}>Built for communities who care about the place they call home.</footer>
    </main>
  );
}