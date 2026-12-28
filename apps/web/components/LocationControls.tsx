"use client";

import { useState } from "react";
import { localityLabel, searchLocalities, type Coordinate, type NominatimResult } from "@/lib/location";

type LocationControlsProps = {
  locality: string;
  locationError: string;
  locating: boolean;
  onLocate: () => void;
  onSelect: (location: Coordinate) => void;
};

export default function LocationControls({ locality, locationError, locating, onLocate, onSelect }: LocationControlsProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  async function search(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;
    setSearching(true);
    setSearchError("");
    setResults([]);
    try {
      const places = await searchLocalities(value);
      setResults(places);
      if (!places.length) setSearchError("No matching places found. Try a nearby town or neighborhood.");
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : "Location search is temporarily unavailable.");
    } finally {
      setSearching(false);
    }
  }

  function choose(place: NominatimResult) {
    const latitude = Number(place.lat);
    const longitude = Number(place.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    onSelect([latitude, longitude]);
    setQuery(localityLabel(place.address, place.display_name));
    setResults([]);
    setSearchError("");
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs font-semibold text-slate-700" aria-live="polite">{locality || "Choose a location"}</p>
        <button type="button" onClick={onLocate} disabled={locating} className="tap-target shrink-0 rounded-xl border border-leaf px-3 text-xs font-bold text-leaf hover:bg-mint">
          {locating ? "Locating…" : "◎ Locate Me"}
        </button>
      </div>
      <form onSubmit={(event) => void search(event)} className="flex gap-2">
        <label className="sr-only" htmlFor="location-search">Search a city or neighborhood</label>
        <input id="location-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search a city or neighborhood" className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-leaf" />
        <button type="submit" disabled={searching || !query.trim()} className="tap-target rounded-xl bg-ink px-3 text-xs font-bold text-white">{searching ? "Searching…" : "Search"}</button>
      </form>
      {locationError && <p role="status" className="text-xs font-medium text-rose-800">{locationError} Use Locate Me to retry, search for a place, or tap the map to set the pin.</p>}
      {searchError && <p role="status" className="text-xs font-medium text-rose-800">{searchError}</p>}
      {!!results.length && <ul aria-label="Location search results" className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1">
        {results.map((place) => <li key={place.place_id}>
          <button type="button" onClick={() => choose(place)} className="tap-target w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-mint">{localityLabel(place.address, place.display_name)}</button>
        </li>)}
      </ul>}
    </div>
  );
}