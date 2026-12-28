export type Category = "pothole" | "garbage" | "streetlight" | "water" | "drainage" | "other";
export type TicketStatus = "pending" | "in_progress" | "escalated" | "resolved";

export type Ticket = {
  id: string;
  tracking_code: string;
  category: Category;
  summary: string;
  ward: string;
  status: TicketStatus;
  latitude: number;
  longitude: number;
  photo_url: string;
  resolution_photo_url: string | null;
  upvote_count: number;
  created_at: string;
  escalated_at: string | null;
  resolved_at: string | null;
  distance_m?: number;
};

export type TrackedTicket = Pick<Ticket, "tracking_code" | "category" | "summary" | "ward" | "status" | "photo_url" | "resolution_photo_url" | "latitude" | "longitude" | "created_at"> & {
  updated_at: string;
};

const apiBase = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload?.detail;
    throw new Error(typeof detail === "string" ? detail : "The civic service could not complete this request.");
  }
  return payload as T;
}

export function statusLabel(status: TicketStatus): string {
  return status.replace("_", " ");
}

export function categoryLabel(category: Category): string {
  return category === "other" ? "Other" : category.charAt(0).toUpperCase() + category.slice(1);
}