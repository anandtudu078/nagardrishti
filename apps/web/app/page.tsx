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
      return;
    }
    setLocality("Resolving locality…");
    setAddress(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void reverseGeocode(location, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) {
            setAddress(result);
            setLocality(result.jurisdiction_label || "Locality unavailable");
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
          console.error(`Reverse geocoding failed for ${location[0]}, ${location[1]}:`, error);
          const fallback = coordinateLocationFallback(location);
          setAddress(fallback);
          setLocality(fallback.jurisdiction_label);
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
    <main className="min-h-[100dvh] w-full min-w-0 overflow-x-clip bg-sand">
      <header className="border-b border-emerald-950/10 bg-white">
        <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col items-stretch gap-2 px-4 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6 sm:py-4 lg:px-8">
          <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-start sm:gap-3">
            <a href="#home" className="flex min-w-0 items-center gap-2" onClick={() => setView("citizen")}>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-leaf text-xl font-bold text-white sm:h-11 sm:w-11">न</span>
              <span className="min-w-0"><strong className="block truncate text-base leading-5 sm:text-lg">NagarDrishti</strong><span className="hidden text-xs text-slate-500 sm:block">See it. Report it. Solve it.</span></span>
            </a>
            <span className="max-w-[48vw] truncate rounded-full bg-mint px-2.5 py-1 text-[10px] font-semibold text-leaf sm:hidden" aria-live="polite">{locality || (location ? "Resolving locality…" : "Finding your location…")}</span>
          </div>
          <span className="hidden min-w-0 max-w-[24vw] truncate rounded-full bg-mint px-3 py-1.5 text-xs font-semibold text-leaf sm:block" aria-live="polite">{locality || (location ? "Resolving locality…" : "Finding your location…")}</span>
          <div role="group" aria-label="Navigation" className="flex min-w-0 items-center gap-1 self-stretch rounded-xl bg-sand p-1 sm:shrink-0 sm:self-auto sm:gap-2">
            <button type="button" aria-pressed={view === "citizen"} onClick={() => setView("citizen")} className={`tap-target min-w-0 flex-1 rounded-lg px-2 text-xs font-semibold sm:flex-none sm:px-4 sm:py-2 sm:text-sm ${view === "citizen" ? "bg-white text-leaf shadow-sm" : "text-slate-600"}`}>Report</button>
            <button type="button" aria-controls="track-panel" aria-expanded={trackPanelOpen} onClick={() => setTrackPanelOpen((open) => !open)} className="tap-target min-w-0 flex-1 rounded-lg px-2 text-xs font-bold text-leaf sm:flex-none sm:px-4 sm:text-sm">Track</button>
            <button type="button" aria-pressed={view === "admin"} onClick={() => setView("admin")} className={`tap-target min-w-0 flex-1 rounded-lg px-2 text-xs font-semibold sm:flex-none sm:px-4 sm:py-2 sm:text-sm ${view === "admin" ? "bg-white text-leaf shadow-sm" : "text-slate-600"}`}>Admin</button>
          </div>
        </div>
      </header>
      <TrackComplaint key={trackRequest?.version ?? 0} open={trackPanelOpen} initialCode={trackRequest?.code ?? ""} requestVersion={trackRequest?.version ?? 0} onClose={() => setTrackPanelOpen(false)} onShowOnMap={jumpToTrackedTicket} />
      <div className="mx-auto w-full max-w-7xl min-w-0 overflow-x-clip px-4 pb-8 pt-4 sm:px-6 sm:pb-12 sm:pt-6 lg:px-8">
        <div className={`mb-6 flex flex-wrap items-end justify-between gap-3 ${view === "citizen" ? "max-sm:hidden" : ""}`}>
          <div className="min-w-0"><p className="break-words text-xs font-bold uppercase tracking-[.18em] text-leaf">{locality || (location ? "Resolving locality…" : "Location not set")}</p><h1 className="mt-1 break-words text-2xl font-bold sm:text-3xl">{view === "citizen" ? "Make your neighborhood count." : "Local action, at a glance."}</h1></div>
          <span className="rounded-full border border-emerald-900/10 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">Community reports across India</span>
        </div>
        {view === "citizen"
          ? <CitizenIntake location={location} userLocation={userLocation} userAccuracy={userAccuracy} address={address} {...locationControls} onLocationChange={selectLocation} onTrackStatus={openTracking} />
          : <AdminDashboard location={location} userLocation={userLocation} userAccuracy={userAccuracy} {...locationControls} onLocationChange={selectLocation} />}
      </div>
      <footer className={`border-t border-emerald-950/10 bg-white py-5 text-center text-xs text-slate-500 ${view === "citizen" ? "max-sm:hidden" : ""}`}>Built for communities who care about the place they call home.</footer>
    </main>
  );
}