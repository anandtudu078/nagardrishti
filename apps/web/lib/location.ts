import { api } from "@/lib/api";

export type Coordinate = [number, number];

export type ReverseGeocodeResult = {
  locality: string;
  district: string;
  state: string;
  pin_code: string;
  jurisdiction_label: string;
};

export type NominatimResult = {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  address?: Record<string, string>;
};

const nominatim = "https://nominatim.openstreetmap.org";
export const GEOCODE_DEBOUNCE_MS = 400;

const reverseCache = new Map<string, ReverseGeocodeResult>();
const searchCache = new Map<string, NominatimResult[]>();

function ensureNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("The request was aborted.", "AbortError");
}

export function coordinateLocationFallback([latitude, longitude]: Coordinate): ReverseGeocodeResult {
  const label = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  return { locality: label, district: "", state: "", pin_code: "", jurisdiction_label: label };
}

function normalizedReverseResult(payload: unknown, point: Coordinate): ReverseGeocodeResult {
  const result = payload && typeof payload === "object" ? payload as Partial<ReverseGeocodeResult> : {};
  const locality = typeof result.locality === "string" ? result.locality.trim() : "";
  const district = typeof result.district === "string" ? result.district.trim() : "";
  const state = typeof result.state === "string" ? result.state.trim() : "";
  const pinCode = typeof result.pin_code === "string" ? result.pin_code.trim() : "";
  const providedLabel = typeof result.jurisdiction_label === "string" ? result.jurisdiction_label.trim() : "";
  const parts = [locality, district, state].filter((part, index, values) =>
    part && values.findIndex((value) => value.toLocaleLowerCase() === part.toLocaleLowerCase()) === index,
  );
  const fallback = coordinateLocationFallback(point);
  return {
    locality: locality || district || state || fallback.locality,
    district,
    state,
    pin_code: pinCode,
    jurisdiction_label: providedLabel || parts.join(", ") || fallback.jurisdiction_label,
  };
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

export async function reverseGeocode([latitude, longitude]: Coordinate, signal?: AbortSignal): Promise<ReverseGeocodeResult> {
  ensureNotAborted(signal);
  const point: Coordinate = [latitude, longitude];
  const cacheKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  if (reverseCache.has(cacheKey)) return reverseCache.get(cacheKey)!;
  const params = new URLSearchParams({
    lat: String(latitude),
    lng: String(longitude),
  });
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const payload = await api<unknown>(`/api/location/reverse?${params}`, { signal });
      ensureNotAborted(signal);
      const result = normalizedReverseResult(payload, point);
      const coordinateFallback = coordinateLocationFallback(point).locality;
      const hasAddress = result.locality !== coordinateFallback || result.jurisdiction_label !== coordinateFallback || result.district || result.state || result.pin_code;
      if (!hasAddress) throw new Error("Reverse geocoding returned no address details.");
      reverseCache.set(cacheKey, result);
      return result;
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
      console.error(`Reverse geocoding attempt ${attempt}/2 failed for ${latitude}, ${longitude}:`, error);
      if (attempt === 2) return coordinateLocationFallback(point);
    }
  }
  return coordinateLocationFallback(point);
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