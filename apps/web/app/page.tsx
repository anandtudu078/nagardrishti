"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { MapPin, ShieldCheck } from "lucide-react";
import AdminDashboard from "@/components/AdminDashboard";
import CitizenIntake from "@/components/CitizenIntake";
import TrackComplaint from "@/components/TrackComplaint";
import { API_BASE, type TrackedTicket } from "@/lib/api";
import { coordinateLocationFallback, GEOCODE_DEBOUNCE_MS, reverseGeocode, type Coordinate, type ReverseGeocodeResult } from "@/lib/location";

type View = "citizen" | "admin";
type SavedDeviceLocation = {
  lat: number;
  lng: number;
  locality: string;
  district: string;
  state: string;
};

const deviceLocationKey = "nagardrishti-device-location";

function saveDeviceLocation(point: Coordinate, address?: Pick<ReverseGeocodeResult, "locality" | "district" | "state">): void {
  try {
    window.localStorage.setItem(deviceLocationKey, JSON.stringify({
      lat: point[0],
      lng: point[1],
      locality: address?.locality ?? "",
      district: address?.district ?? "",
      state: address?.state ?? "",
    } satisfies SavedDeviceLocation));
  } catch {
    // Location persistence is optional when browser storage is unavailable.
  }
}

function readSavedDeviceLocation(): SavedDeviceLocation | null {
  try {
    const raw = window.localStorage.getItem(deviceLocationKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedDeviceLocation>;
    if (!Number.isFinite(parsed.lat) || !Number.isFinite(parsed.lng) || parsed.lat! < -90 || parsed.lat! > 90 || parsed.lng! < -180 || parsed.lng! > 180) return null;
    return {
      lat: parsed.lat!,
      lng: parsed.lng!,
      locality: typeof parsed.locality === "string" ? parsed.locality : "",
      district: typeof parsed.district === "string" ? parsed.district : "",
      state: typeof parsed.state === "string" ? parsed.state : "",
    };
  } catch {
    return null;
  }
}

export default function Home() {
  const [view, setView] = useState<View>("citizen");
  const [locationInitialized, setLocationInitialized] = useState(false);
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
  const healthPinged = useRef(false);

  const locateMe = useCallback((explicit = true, quiet = false) => {
    if (explicit) manualLocation.current = false;
    const requestId = ++locationRequest.current;
    if (!navigator.geolocation) {
      setLocationError("This browser does not support location services. Search for a place or tap the map to set a pin.");
      return;
    }
    if (!quiet) setLocating(true);
    setLocationError("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (requestId !== locationRequest.current) return;
        const point: Coordinate = [position.coords.latitude, position.coords.longitude];
        setUserLocation(point);
        setUserAccuracy(position.coords.accuracy);
        if (explicit || !manualLocation.current) {
          saveDeviceLocation(point);
          setLocation(point);
          setAddress(null);
        }
        if (explicit || !manualLocation.current) setLocality("Resolving locality…");
        setLocationError("");
        setLocating(false);
      },
      (error) => {
        if (requestId !== locationRequest.current) return;
        if (quiet) {
          setLocating(false);
          return;
        }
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
    saveDeviceLocation(point);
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

  useEffect(() => {
    if (healthPinged.current) return;
    healthPinged.current = true;
    void fetch(`${API_BASE}/health`, { cache: "no-store" }).catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    const saved = readSavedDeviceLocation();
    if (saved) {
      const savedAddress: ReverseGeocodeResult = {
        locality: saved.locality,
        district: saved.district,
        state: saved.state,
        pin_code: "",
        jurisdiction_label: [saved.locality, saved.district, saved.state].filter((part, index, parts) =>
          part && parts.findIndex((value) => value.toLocaleLowerCase() === part.toLocaleLowerCase()) === index,
        ).join(", "),
      };
      setLocation([saved.lat, saved.lng]);
      setAddress(savedAddress);
      setLocality(savedAddress.jurisdiction_label || "Resolving locality…");
    }
    setLocationInitialized(true);

    if (navigator.permissions?.query) {
      void navigator.permissions.query({ name: "geolocation" }).then((permission) => {
        if (active && permission.state === "granted" && !manualLocation.current) locateMe(false, Boolean(saved));
      }).catch(() => {
        // Some browsers expose geolocation but not the Permissions API; wait for an explicit user action there.
      });
    }
    return () => { active = false; };
  }, [locateMe]);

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
    setGeocodeHint("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void reverseGeocode(location, controller.signal)
        .then(({ address: result, failureHint }) => {
          if (!controller.signal.aborted) {
            setAddress(result);
            setLocality(result.jurisdiction_label || "Locality unavailable");
            setGeocodeHint(failureHint || "");
            if (result.locality || result.district || result.state) saveDeviceLocation(location, result);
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
    <main className="relative min-h-[100dvh] w-full min-w-0 overflow-x-clip bg-sand">
      <header className="glass-surface fixed inset-x-2 top-2 z-[1150] mx-auto max-w-7xl rounded-2xl p-1.5 sm:inset-x-4 sm:top-4 sm:p-2">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          <a href="#home" aria-label="NagarDrishti home" className="flex min-w-0 shrink-0 items-center gap-1.5 pl-1 sm:gap-2" onClick={() => setView("citizen")}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-leaf text-base font-bold text-white shadow-sm sm:h-10 sm:w-10 sm:text-lg">न</span>
            <strong className="max-w-[84px] truncate text-[11px] tracking-tight text-ink min-[400px]:max-w-none sm:text-sm">NagarDrishti</strong>
          </a>
          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-50/90 px-2 py-2 text-[10px] font-semibold text-indigo-700 sm:gap-2 sm:px-3 sm:text-xs" title={geocodeHint ? `Geocoding diagnostic: ${geocodeHint}` : `Build ${buildTag}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${locating ? "animate-pulse bg-amber-500" : location ? "bg-emerald-600" : "bg-slate-400"}`} />
            <MapPin size={14} className="hidden shrink-0 min-[400px]:block" />
            <span className="min-w-0 truncate" aria-live="polite">{locality === "Resolving locality…" ? <span className="skeleton-shimmer inline-flex h-3 w-24 rounded-full align-middle"><span className="sr-only">Resolving locality…</span></span> : visibleLocality}</span>
            <span className="hidden shrink-0 font-mono text-[9px] text-slate-500 lg:inline">BUILD {buildTag}</span>
          </div>
          <div role="group" aria-label="Navigation" className="flex shrink-0 items-center gap-0.5 rounded-xl bg-slate-100/80 p-0.5 sm:gap-1">
            <motion.button type="button" aria-pressed={view === "citizen" && !trackPanelOpen} onClick={() => { setView("citizen"); setTrackPanelOpen(false); }} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className={`relative tap-target rounded-lg px-2 text-[10px] font-bold transition-colors sm:px-3 sm:text-xs ${view === "citizen" && !trackPanelOpen ? "text-white" : "text-slate-600 hover:text-indigo-700"}`}>
              {view === "citizen" && !trackPanelOpen && <motion.span layoutId="navigation-indicator" transition={{ type: "spring", stiffness: 420, damping: 34 }} className="absolute inset-0 rounded-lg bg-leaf shadow-sm" />}
              <span className="relative z-10">Report</span>
            </motion.button>
            <motion.button type="button" aria-controls="track-panel" aria-expanded={trackPanelOpen} onClick={() => setTrackPanelOpen((open) => !open)} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className={`relative tap-target rounded-lg px-2 text-[10px] font-bold transition-colors sm:px-3 sm:text-xs ${trackPanelOpen ? "text-white" : "text-slate-600 hover:text-indigo-700"}`}>
              {trackPanelOpen && <motion.span layoutId="navigation-indicator" transition={{ type: "spring", stiffness: 420, damping: 34 }} className="absolute inset-0 rounded-lg bg-leaf shadow-sm" />}
              <span className="relative z-10">Track</span>
            </motion.button>
            <motion.button type="button" aria-pressed={view === "admin"} onClick={() => { setView((current) => current === "admin" ? "citizen" : "admin"); setTrackPanelOpen(false); }} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className={`relative tap-target rounded-lg px-2 text-[10px] font-bold transition-colors sm:px-3 sm:text-xs ${view === "admin" ? "text-white" : "text-slate-600 hover:text-indigo-700"}`}>
              {view === "admin" && <motion.span layoutId="navigation-indicator" transition={{ type: "spring", stiffness: 420, damping: 34 }} className="absolute inset-0 rounded-lg bg-leaf shadow-sm" />}
              <span className="relative z-10 inline-flex items-center gap-1"><ShieldCheck size={13} />Admin</span>
            </motion.button>
          </div>
        </div>
      </header>

      <div id="home">
        <CitizenIntake location={location} locationInitialized={locationInitialized} userLocation={userLocation} userAccuracy={userAccuracy} address={address} {...locationControls} onLocationChange={selectLocation} onTrackStatus={openTracking} />
      </div>

      <AnimatePresence>
        {trackPanelOpen && <TrackComplaint key={trackRequest?.version ?? 0} open initialCode={trackRequest?.code ?? ""} requestVersion={trackRequest?.version ?? 0} onClose={() => setTrackPanelOpen(false)} onShowOnMap={jumpToTrackedTicket} />}
      </AnimatePresence>

      <AnimatePresence>
        {view === "admin" && <motion.div className="fixed inset-0 z-[1250] bg-slate-950/35 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={() => setView("citizen")}>
          <motion.section role="dialog" aria-modal="true" aria-label="Admin dashboard" initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", stiffness: 280, damping: 32 }} onMouseDown={(event) => event.stopPropagation()} className="absolute inset-y-0 right-0 w-full max-w-5xl overflow-y-auto bg-sand px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(5.5rem,env(safe-area-inset-top))] sm:px-6">
            <button type="button" onClick={() => setView("citizen")} className="tap-target sticky top-2 z-20 mb-3 rounded-xl border border-slate-200 bg-white/90 px-4 text-sm font-bold text-ink shadow backdrop-blur">Close Admin</button>
            <AdminDashboard location={location} userLocation={userLocation} userAccuracy={userAccuracy} {...locationControls} onLocationChange={selectLocation} />
          </motion.section>
        </motion.div>}
      </AnimatePresence>
    </main>
  );
}