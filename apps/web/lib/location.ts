import { ApiError, api } from "@/lib/api";

export type Coordinate = [number, number];

export type ReverseGeocodeResult = {
  locality: string;
  district: string;
  state: string;
  pin_code: string;
  jurisdiction_label: string;
};

export type ReverseGeocodeOutcome = {
  address: ReverseGeocodeResult;
  failureHint: string | null;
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

export function coordinateLocationFallback(): ReverseGeocodeResult {
  return { locality: "", district: "", state: "", pin_code: "", jurisdiction_label: "" };
}

function normalizedReverseResult(payload: unknown): ReverseGeocodeResult {
  const result = payload && typeof payload === "object" ? payload as Partial<ReverseGeocodeResult> : {};
  const locality = typeof result.locality === "string" ? result.locality.trim() : "";
  const district = typeof result.district === "string" ? result.district.trim() : "";
  const state = typeof result.state === "string" ? result.state.trim() : "";
  const pinCode = typeof result.pin_code === "string" ? result.pin_code.trim() : "";
  const providedLabel = typeof result.jurisdiction_label === "string" ? result.jurisdiction_label.trim() : "";
  const parts = [locality, district, state].filter((part, index, values) =>
    part && values.findIndex((value) => value.toLocaleLowerCase() === part.toLocaleLowerCase()) === index,
  );
  return {
    locality,
    district,
    state,
    pin_code: pinCode,
    jurisdiction_label: providedLabel || parts.join(", "),
  };
}

function directReverseResult(payload: unknown): ReverseGeocodeResult {
  const record = payload && typeof payload === "object" ? payload as { address?: Record<string, string> } : {};
  const parts = record.address || {};
  const locality = parts.suburb || parts.neighbourhood || parts.city_district || parts.quarter || parts.hamlet || parts.village || parts.town || parts.city || parts.municipality || "";
  const district = parts.county || parts.state_district || (parts.city && parts.city !== locality ? parts.city : "");
  return normalizedReverseResult({
    locality,
    district,
    state: parts.state || "",
    pin_code: parts.postcode || "",
  });
}

function geocodeFailureLabel(error: unknown, service: string): string {
  if (error instanceof ApiError) return `${service} HTTP ${error.status}`;
  return `${service} unavailable`;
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

export async function reverseGeocode([latitude, longitude]: Coordinate, signal?: AbortSignal): Promise<ReverseGeocodeOutcome> {
  ensureNotAborted(signal);
  const cacheKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  if (reverseCache.has(cacheKey)) return { address: reverseCache.get(cacheKey)!, failureHint: null };
  const params = new URLSearchParams({
    lat: String(latitude),
    lng: String(longitude),
  });
  let backendFailure = "Backend lookup unavailable";
  try {
    const payload = await api<unknown>(`/api/location/reverse?${params}`, { signal });
    ensureNotAborted(signal);
    const result = normalizedReverseResult(payload);
    if (!result.locality) {
      backendFailure = "Backend HTTP 200 (locality missing)";
      throw new Error("Backend reverse geocoding returned no locality name.");
    }
    reverseCache.set(cacheKey, result);
    return { address: result, failureHint: null };
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    if (!backendFailure.startsWith("Backend HTTP 200")) backendFailure = geocodeFailureLabel(error, "Backend");
    console.error(`Backend reverse geocoding failed for ${latitude}, ${longitude}:`, error);
  }

  try {
    const directParams = new URLSearchParams({ format: "jsonv2", lat: String(latitude), lon: String(longitude), addressdetails: "1" });
    const response = await fetch(`${nominatim}/reverse?${directParams}`, {
      headers: { "Accept-Language": "en" },
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw new ApiError("Nominatim reverse lookup failed.", response.status);
    const result = directReverseResult(await response.json());
    ensureNotAborted(signal);
    if (!result.locality && !result.district && !result.state && !result.jurisdiction_label) {
      throw new Error("Nominatim returned no named address details.");
    }
    reverseCache.set(cacheKey, result);
    return { address: result, failureHint: null };
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    const browserFailure = geocodeFailureLabel(error, "Nominatim");
    console.error(`Direct Nominatim reverse geocoding failed for ${latitude}, ${longitude}:`, error);
    return { address: coordinateLocationFallback(), failureHint: `${backendFailure}; ${browserFailure}` };
  }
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