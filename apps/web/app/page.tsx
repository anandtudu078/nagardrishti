"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AdminDashboard from "@/components/AdminDashboard";
import CitizenIntake from "@/components/CitizenIntake";
import TrackComplaint from "@/components/TrackComplaint";
import type { TrackedTicket } from "@/lib/api";
import { coordinateLocationFallback, GEOCODE_DEBOUNCE_MS, reverseGeocode, type Coordinate, type ReverseGeocodeResult } from "@/lib/location";

type View = "citizen" | "admin";

export default function Home() {
  const [view, setView] = useState<View>("citizen");
  const [location, setLocation] = useState<Coordinate | null>(null);
  const [userLocation, setUserLocation] = useState<Coordinate | null>(null);
  const [userAccuracy, setUserAccuracy] = useState<number | null>(null);
  const [locality, setLocality] = useState("");
  const [address, setAddress] = useState<ReverseGeocodeResult | null>(null);
  const [geocodeHint, setGeocodeHint] = useState("");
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
        if (explicit || !manualLocation.current) {
          setLocation(point);
          setAddress(null);
        }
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
    setAddress(null);
    setGeocodeHint("");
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
    const trackingCode = new URLSearchParams(window.location.search).get("track")?.trim();
    if (trackingCode) openTracking(trackingCode);
  }, [openTracking]);

  useEffect(() => {
    if (!location) {
      setLocality("");
      setAddress(null);
      setGeocodeHint("");
      return;
    }
    setLocality("Resolving locality…");
    setAddress(null);
    setGeocodeHint("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void reverseGeocode(location, controller.signal)
        .then(({ address: result, failureHint }) => {
          if (!controller.signal.aborted) {
            setAddress(result);
            setLocality(result.jurisdiction_label || "Locality unavailable");
            setGeocodeHint(failureHint || "");
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
          console.error(`Reverse geocoding failed for ${location[0]}, ${location[1]}:`, error);
          const fallback = coordinateLocationFallback();
          setAddress(fallback);
          setLocality("Locality unavailable");
          setGeocodeHint("Backend and direct Nominatim lookup unavailable");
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
  const buildTag = process.env.NEXT_PUBLIC_BUILD_TAG || "local";
  const visibleLocality = locality || (location ? "Resolving locality…" : "Location not set");

  return (
    <main className="min-h-[100dvh] w-full min-w-0 overflow-x-clip bg-[#f7f6f0]">
      <header className="border-b border-emerald-950/10 bg-[#fbfaf6]">
        <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4 lg:px-8">
          <a href="#home" className="flex min-w-0 items-center gap-3" onClick={() => setView("citizen")}>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-leaf text-xl font-bold text-white">न</span>
            <span className="min-w-0"><strong className="block truncate text-lg leading-5 tracking-tight">NagarDrishti</strong><span className="mt-1 block text-[10px] font-bold uppercase tracking-[.15em] text-slate-500">India · Civic action, made clear</span></span>
          </a>
          <div role="group" aria-label="Navigation" className="flex min-w-0 items-center gap-1 self-stretch rounded-xl border border-emerald-950/10 bg-white p-1 sm:shrink-0 sm:self-auto sm:gap-2">
            <button type="button" aria-pressed={view === "citizen"} onClick={() => setView("citizen")} className={`tap-target min-w-0 flex-1 rounded-lg px-3 text-xs font-semibold sm:flex-none sm:px-4 sm:text-sm ${view === "citizen" ? "bg-leaf text-white shadow-sm" : "text-slate-600"}`}>Report</button>
            <button type="button" aria-controls="track-panel" aria-expanded={trackPanelOpen} onClick={() => setTrackPanelOpen((open) => !open)} className="tap-target min-w-0 flex-1 rounded-lg px-3 text-xs font-bold text-leaf sm:flex-none sm:px-4 sm:text-sm">Track</button>
            <button type="button" aria-pressed={view === "admin"} onClick={() => setView("admin")} className={`tap-target min-w-0 flex-1 rounded-lg px-3 text-xs font-semibold sm:flex-none sm:px-4 sm:text-sm ${view === "admin" ? "bg-leaf text-white shadow-sm" : "text-slate-600"}`}>Admin</button>
          </div>
        </div>
      </header>
      <TrackComplaint key={trackRequest?.version ?? 0} open={trackPanelOpen} initialCode={trackRequest?.code ?? ""} requestVersion={trackRequest?.version ?? 0} onClose={() => setTrackPanelOpen(false)} onShowOnMap={jumpToTrackedTicket} />
      <div id="home" className="mx-auto w-full max-w-7xl min-w-0 overflow-x-clip px-4 pb-8 pt-6 sm:px-6 sm:pb-12 sm:pt-8 lg:px-8">
        <section className="mb-5 border-b border-emerald-950/10 pb-5 sm:mb-6 sm:pb-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 max-w-3xl">
              <p className="text-[11px] font-bold uppercase tracking-[.2em] text-leaf">{view === "citizen" ? "India-first civic reporting" : "Community operations · India"}</p>
              <h1 className="mt-2 text-[2rem] font-bold leading-[1.08] tracking-[-.04em] text-ink sm:text-4xl lg:text-5xl">{view === "citizen" ? "Better streets begin with one clear report." : "Local action, at a glance."}</h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600 sm:text-base">{view === "citizen" ? "Share a photo, pin the exact place, and route the issue to the right civic department." : "Review incoming reports, focus by department or area, and verify completed work."}</p>
            </div>
            <p className="shrink-0 rounded-full border border-emerald-900/10 bg-white px-3 py-2 text-xs font-semibold text-slate-600">See it · Report it · Solve it</p>
          </div>
          <div className="mt-5 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-emerald-950/10 bg-white px-3 py-2.5 text-xs sm:px-4">
            <span className="inline-flex items-center gap-2 font-bold uppercase tracking-[.1em] text-leaf"><span className={`h-2 w-2 rounded-full ${location ? "bg-emerald-600" : "bg-amber-500"}`} />{location ? "Location active" : "Choose a location"}</span>
            <span className="min-w-0 flex-1 truncate font-medium text-slate-600" aria-live="polite">{visibleLocality}</span>
            {geocodeHint && <span title={`Geocoding diagnostic: ${geocodeHint}`} aria-label={`Geocoding diagnostic: ${geocodeHint}`} className="cursor-help rounded-full bg-amber-50 px-2.5 py-1 font-semibold text-amber-900">ⓘ Geocode retry</span>}
            <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[#edf4ee] px-2.5 py-1 font-mono text-[10px] font-semibold text-leaf" title="Build or commit identifier">BUILD <strong>{buildTag}</strong></span>
          </div>
        </section>
        {view === "citizen"
          ? <CitizenIntake location={location} userLocation={userLocation} userAccuracy={userAccuracy} address={address} {...locationControls} onLocationChange={selectLocation} onTrackStatus={openTracking} />
          : <AdminDashboard location={location} userLocation={userLocation} userAccuracy={userAccuracy} {...locationControls} onLocationChange={selectLocation} />}
      </div>
      <footer className={`border-t border-emerald-950/10 bg-white py-5 text-center text-xs text-slate-500 ${view === "citizen" ? "max-sm:hidden" : ""}`}>Built for communities who care about the place they call home.</footer>
    </main>
  );
}