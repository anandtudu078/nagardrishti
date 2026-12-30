"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { GEOCODE_DEBOUNCE_MS, localityLabel, searchLocalities, type Coordinate, type NominatimResult } from "@/lib/location";

type LocationControlsProps = {
  locality: string;
  accuracy: number | null;
  locationError: string;
  locating: boolean;
  onLocate: () => void;
  onSelect: (location: Coordinate) => void;
  showLocateButton?: boolean;
};

export default function LocationControls({ locality, accuracy, locationError, locating, onLocate, onSelect, showLocateButton = true }: LocationControlsProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchRevision, setSearchRevision] = useState(0);

  useEffect(() => {
    const value = query.trim();
    if (value.length < 3) {
      setResults([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    setSearchError("");
    const timeout = window.setTimeout(() => {
      void searchLocalities(value, controller.signal)
        .then((places) => {
          if (controller.signal.aborted) return;
          setResults(places);
          if (!places.length) setSearchError("No matching places found. Try a nearby town or neighborhood.");
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
          setSearchError(error instanceof Error ? error.message : "Location search is temporarily unavailable.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, GEOCODE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [query, searchRevision]);

  function choose(place: NominatimResult) {
    const latitude = Number(place.lat);
    const longitude = Number(place.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    onSelect([latitude, longitude]);
    setResults([]);
    setSearchError("");
  }

  return (
    <div className="space-y-2">
      {(showLocateButton || locality || (accuracy != null && accuracy > 5000)) && <div className="flex flex-col items-stretch justify-between gap-2 md:flex-row md:items-center">
        <div className="min-w-0">
          {locality === "Resolving locality…" ? <div className="skeleton-shimmer h-4 w-44 rounded-full" role="status" aria-label="Resolving locality" /> : locality && <p className="truncate text-xs font-semibold text-slate-700" aria-live="polite">{locality}</p>}
          {accuracy != null && accuracy > 5000 && <p role="status" className="mt-1 text-[11px] font-medium text-amber-800">Approximate location — search or drag pin to refine</p>}
        </div>
        {showLocateButton && <motion.button type="button" onClick={onLocate} disabled={locating} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full shrink-0 rounded-xl border border-indigo-200 bg-indigo-50/50 px-3 text-xs font-bold text-leaf hover:bg-indigo-100 md:w-auto">
          {locating ? "Locating…" : "◎ Locate Me"}
        </motion.button>}
      </div>}
      <form onSubmit={(event) => { event.preventDefault(); setSearchRevision((revision) => revision + 1); }} className="flex flex-col gap-2 md:flex-row">
        <label className="sr-only" htmlFor="location-search">Search an Indian city, town, or locality</label>
        <input id="location-search" value={query} onChange={(event) => { setQuery(event.target.value); setResults([]); }} placeholder="Search an Indian city, town, or locality" className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 text-sm outline-none" />
        <motion.button type="submit" disabled={!query.trim()} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target w-full rounded-xl bg-ink px-3 text-xs font-bold text-white hover:bg-indigo-700 md:w-auto">{searching ? "Searching…" : "Search"}</motion.button>
      </form>
      {locationError && <div role="status" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950"><p className="font-bold">Location needs attention</p><p className="mt-1">{locationError}</p><p className="mt-1">Retry with Locate Me, search for a place above, or tap the map to drop a pin manually.</p></div>}
      {!locationError && locality === "Location not set" && !locating && <p role="status" className="rounded-xl bg-sand p-3 text-xs font-medium text-slate-700">Allow location access with Locate Me, or search above / tap the map to choose a location manually.</p>}
      {searching && <div aria-label="Searching locations" className="skeleton-shimmer h-9 rounded-xl" />}
      {searchError && <p role="status" className="text-xs font-medium text-rose-800">{searchError}</p>}
      {!!results.length && <ul aria-label="Location search results" className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1">
        {results.map((place) => <li key={place.place_id}>
          <button type="button" onClick={() => choose(place)} className="tap-target w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-indigo-50">{localityLabel(place.address, place.display_name)}</button>
        </li>)}
      </ul>}
    </div>
  );
}