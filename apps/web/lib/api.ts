export type Category = "pothole" | "garbage" | "streetlight" | "water" | "drainage" | "traffic" | "other";
export const DEPARTMENTS = [
  "Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)",
  "PWD / Road Construction Department",
  "Electricity Board / DISCOM (Streetlights & Power)",
  "Water Supply / PHED / Jal Board",
  "Drainage & Sewerage Board",
  "Traffic Police / Transport Department",
  "District Collectorate / DC Office (General Grievance)",
] as const;
export type Department = (typeof DEPARTMENTS)[number];
export type TicketStatus = "pending" | "in_progress" | "escalated" | "resolved";

export function departmentForCategory(category: Category): Department {
  const departments: Record<Category, Department> = {
    pothole: "PWD / Road Construction Department",
    garbage: "Municipal Corporation / Nagar Nigam / Nagar Parishad (Sanitation & Local Roads)",
    streetlight: "Electricity Board / DISCOM (Streetlights & Power)",
    water: "Water Supply / PHED / Jal Board",
    drainage: "Drainage & Sewerage Board",
    traffic: "Traffic Police / Transport Department",
    other: "District Collectorate / DC Office (General Grievance)",
  };
  return departments[category];
}

export type Ticket = {
  id: string;
  tracking_code: string;
  category: Category;
  summary: string;
  ward: string;
  district?: string | null;
  state?: string | null;
  pin_code?: string | null;
  department: Department;
  jurisdiction_label: string | null;
  status: TicketStatus;
  latitude: number;
  longitude: number;
  photo_url: string;
  resolution_photo_url: string | null;
  upvote_count: number;
  upvotes?: number;
  created_at: string;
  escalated_at: string | null;
  resolved_at: string | null;
  email_dispatched?: boolean;
  distance_m?: number;
};

export type TrackedTicket = Pick<Ticket, "tracking_code" | "category" | "summary" | "ward" | "district" | "state" | "pin_code" | "department" | "jurisdiction_label" | "status" | "photo_url" | "resolution_photo_url" | "latitude" | "longitude" | "upvotes" | "created_at"> & {
  updated_at: string;
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");
const DEFAULT_API_TIMEOUT_MS = 120_000;

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const timeoutController = new AbortController();
  const callerSignal = init?.signal;
  const abortForCaller = () => timeoutController.abort(callerSignal?.reason);
  if (callerSignal?.aborted) abortForCaller();
  else callerSignal?.addEventListener("abort", abortForCaller, { once: true });
  const timeout = setTimeout(() => timeoutController.abort(), DEFAULT_API_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
      cache: "no-store",
      signal: timeoutController.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = payload?.detail;
      const message = typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((item) => typeof item?.msg === "string" ? item.msg : "").filter(Boolean).join("; ")
          : "";
      throw new ApiError(message || "The civic service could not complete this request.", response.status);
    }
    return payload as T;
  } catch (error) {
    if (timeoutController.signal.aborted && !callerSignal?.aborted) {
      throw new ApiError("The civic service took too long to respond. Please retry.", 408);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    callerSignal?.removeEventListener("abort", abortForCaller);
  }
}

export function statusLabel(status: TicketStatus): string {
  return status.replace("_", " ");
}

export function categoryLabel(category: Category): string {
  if (category === "other") return "Other";
  if (category === "traffic") return "Traffic / Transport";
  return category.charAt(0).toUpperCase() + category.slice(1);
}