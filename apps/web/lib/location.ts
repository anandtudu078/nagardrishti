export type Coordinate = [number, number];

export type NominatimResult = {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  address?: Record<string, string>;
};

const nominatim = "https://nominatim.openstreetmap.org";
export const GEOCODE_DEBOUNCE_MS = 400;

const reverseCache = new Map<string, string>();
const searchCache = new Map<string, NominatimResult[]>();

function ensureNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("The request was aborted.", "AbortError");
}

export function localityLabel(address?: Record<string, string>, fallback = ""): string {
  if (!address) return fallback;
  const neighbourhood = address.neighbourhood || address.suburb || address.city_district || address.quarter || address.hamlet || address.village;
  const city = address.city || address.town || address.municipality || address.county;
  const state = address.state;
  const country = address.country;
  const parts = [neighbourhood || city, city && city !== neighbourhood ? city : "", state, country];
  const label = parts.filter((part, index) => part && parts.findIndex((value) => value?.toLocaleLowerCase() === part.toLocaleLowerCase()) === index);
  return label.join(", ") || fallback;
}

export async function reverseGeocode([latitude, longitude]: Coordinate, signal?: AbortSignal): Promise<string> {
  ensureNotAborted(signal);
  const cacheKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  if (reverseCache.has(cacheKey)) return reverseCache.get(cacheKey)!;
  const params = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    lat: String(latitude),
    lon: String(longitude),
  });
  const response = await fetch(`${nominatim}/reverse?${params}`, {
    headers: { "Accept-Language": "en" },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("Could not resolve this locality.");
  const result = await response.json() as NominatimResult;
  ensureNotAborted(signal);
  const label = localityLabel(result.address, result.display_name);
  reverseCache.set(cacheKey, label);
  return label;
}

export async function searchLocalities(query: string, signal?: AbortSignal): Promise<NominatimResult[]> {
  ensureNotAborted(signal);
  const cacheKey = query.trim().toLocaleLowerCase();
  if (searchCache.has(cacheKey)) return searchCache.get(cacheKey)!;
  const params = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    limit: "5",
    q: query,
  });
  const response = await fetch(`${nominatim}/search?${params}`, {
    headers: { "Accept-Language": "en" },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("Location search is temporarily unavailable.");
  const results = await response.json() as NominatimResult[];
  ensureNotAborted(signal);
  searchCache.set(cacheKey, results);
  return results;
}