"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, Copy, Images, MapPin, Mic, Navigation, RotateCcw, Share2, Sparkles } from "lucide-react";
import exifr from "exifr";
import { api, categoryLabel, departmentForCategory, DEPARTMENTS, type Category, type Department, type Ticket } from "@/lib/api";
import ComplaintDispatch from "@/components/ComplaintDispatch";
import LocationControls from "@/components/LocationControls";
import Toast from "@/components/Toast";
import type { Coordinate, ReverseGeocodeResult } from "@/lib/location";

const MapView = dynamic(() => import("@/components/MapView"), { ssr: false, loading: () => <div className="h-[300px] animate-pulse rounded-2xl bg-slate-100" /> });
const categories: Category[] = ["pothole", "garbage", "streetlight", "water", "drainage", "traffic", "other"];
const quickJumpCities: Array<{ name: string; coordinate: Coordinate }> = [
  { name: "Delhi", coordinate: [28.6139, 77.209] },
  { name: "Mumbai", coordinate: [19.076, 72.8777] },
  { name: "Bengaluru", coordinate: [12.9716, 77.5946] },
  { name: "Ranchi", coordinate: [23.3441, 85.3096] },
  { name: "Kolkata", coordinate: [22.5726, 88.3639] },
];
const upvotedTrackingCodesKey = "nagardrishti-upvoted-tracking-codes";

type CitizenIntakeProps = {
  location: Coordinate | null;
  locationInitialized: boolean;
  userLocation: Coordinate | null;
  userAccuracy: number | null;
  address: ReverseGeocodeResult | null;
  locality: string;
  locationError: string;
  locating: boolean;
  onLocate: () => void;
  onSelect: (location: Coordinate) => void;
  onLocationChange: (location: Coordinate) => void;
  onTrackStatus: (trackingCode: string) => void;
};

type SpeechResult = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: SpeechResult) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
};
type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

async function photoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the selected photo."));
    reader.readAsDataURL(file);
  });
}

async function compressPhoto(file: File): Promise<File> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    const source = URL.createObjectURL(file);
    element.onload = () => { URL.revokeObjectURL(source); resolve(element); };
    element.onerror = () => { URL.revokeObjectURL(source); reject(new Error("Please choose a valid image.")); };
    element.src = source;
  });
  const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not optimize the selected photo.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const encode = (quality: number) => new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not optimize the selected photo.")), "image/jpeg", quality);
  });
  const targetBytes = 2 * 1024 * 1024;
  const maxBytes = 5 * 1024 * 1024;
  let blob: Blob | null = null;
  for (const quality of [0.8, 0.65, 0.5]) {
    blob = await encode(quality);
    if (blob.size <= targetBytes || (quality === 0.5 && blob.size <= maxBytes)) break;
  }
  if (blob && blob.size > maxBytes) {
    for (const quality of [0.4, 0.3, 0.2]) {
      blob = await encode(quality);
      if (blob.size <= maxBytes) break;
    }
  }
  if (!blob || blob.size > maxBytes) throw new Error("This photo is still over 5 MB after optimization. Try a smaller image.");

  const filename = `${file.name.replace(/\.[^.]+$/, "") || "civic-report"}.jpg`;
  return new File([blob], filename, { type: "image/jpeg", lastModified: file.lastModified });
}

export default function CitizenIntake({ location, locationInitialized, userLocation, userAccuracy, address, locality, locationError, locating, onLocate, onSelect, onLocationChange, onTrackStatus }: CitizenIntakeProps) {
  const [category, setCategory] = useState<Category>("pothole");
  const [department, setDepartment] = useState<Department>(departmentForCategory("pothole"));
  const [departmentManuallySelected, setDepartmentManuallySelected] = useState(false);
  const [severity, setSeverity] = useState<"low" | "medium" | "high" | "critical">("medium");
  const [summary, setSummary] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [ward, setWard] = useState("");
  const [district, setDistrict] = useState("");
  const [state, setState] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoOptimization, setPhotoOptimization] = useState("");
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [tagging, setTagging] = useState(false);
  const [adjustPin, setAdjustPin] = useState(false);
  const [editAddress, setEditAddress] = useState(false);
  const [matches, setMatches] = useState<Ticket[]>([]);
  const [nearbyDepartmentMatches, setNearbyDepartmentMatches] = useState<Ticket[]>([]);
  const [nearbyTickets, setNearbyTickets] = useState<Ticket[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyError, setNearbyError] = useState(false);
  const [checked, setChecked] = useState(false);
  const [checkedLocation, setCheckedLocation] = useState<Coordinate | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [trackingCode, setTrackingCode] = useState<string | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<Ticket | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [upvotedCodes, setUpvotedCodes] = useState<Set<string>>(new Set());
  const [upvotingCode, setUpvotingCode] = useState<string | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);
  const [step, setStep] = useState(1);
  const [mapCenter, setMapCenter] = useState<Coordinate | null>(location);
  const [localityEdited, setLocalityEdited] = useState(false);
  const [showLocationSearch, setShowLocationSearch] = useState(false);
  const activeLocation = useRef(location);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(upvotedTrackingCodesKey) || "[]") as unknown;
      if (Array.isArray(saved)) setUpvotedCodes(new Set(saved.filter((code): code is string => typeof code === "string")));
    } catch {
      setUpvotedCodes(new Set());
    }
  }, []);

  useEffect(() => {
    activeLocation.current = location;
    setMapCenter(location);
    setLocalityEdited(false);
    setWard("");
    setDistrict("");
    setState("");
    setPinCode("");
    setChecked(false);
    setCheckedLocation(null);
    setMatches([]);
    setNearbyDepartmentMatches([]);
    setAllowDuplicate(false);
  }, [location]);

  useEffect(() => {
    const center = mapCenter ?? location;
    if (!location || !center) {
      setNearbyTickets([]);
      setNearbyLoading(false);
      setNearbyError(false);
      return;
    }
    const controller = new AbortController();
    setNearbyLoading(true);
    setNearbyError(false);
    const timeout = window.setTimeout(() => {
      const search = new URLSearchParams({ lat: String(center[0]), lng: String(center[1]), radius_m: "5000" });
      void api<Ticket[]>(`/api/tickets?${search}`, { signal: controller.signal })
        .then((tickets) => {
          if (!controller.signal.aborted) setNearbyTickets(tickets);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
          setNearbyError(true);
          setMessage(error instanceof Error ? error.message : "Could not load nearby reports.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setNearbyLoading(false);
        });
    }, 350);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [location, mapCenter]);

  useEffect(() => {
    if (!location || localityEdited) return;
    setWard((address?.locality || "").slice(0, 80));
  }, [address, location, localityEdited]);

  useEffect(() => {
    setDistrict(address?.district || "");
    setState(address?.state || "");
    setPinCode(address?.pin_code || "");
  }, [address]);

  function commitLocation(point: Coordinate, update: (location: Coordinate) => void) {
    activeLocation.current = point;
    update(point);
    setMapCenter(point);
    setLocalityEdited(false);
    setWard("");
    setChecked(false);
    setCheckedLocation(null);
    setMatches([]);
    setNearbyDepartmentMatches([]);
    setAllowDuplicate(false);
  }

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 4200);
    return () => window.clearTimeout(timeout);
  }, [message]);

  useEffect(() => {
    if (!locationError) return;
    setShowLocationSearch(true);
    setMessage(locationError);
  }, [locationError]);

  async function pickPhoto(file?: File, source: "camera" | "gallery" = "gallery") {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())) return setMessage("Choose a JPEG, PNG, or WebP image.");
    setMessage("");
    setPhotoProcessing(true);
    setPhoto(null);
    setPhotoFile(null);
    setPhotoOptimization("");
    try {
      if (source === "gallery") {
        let exifLocation: { latitude?: number; longitude?: number } | null = null;
        try { exifLocation = await exifr.gps(file) as { latitude?: number; longitude?: number } | null; } catch { exifLocation = null; }
        if (Number.isFinite(exifLocation?.latitude) && Number.isFinite(exifLocation?.longitude)) {
          commitLocation([exifLocation!.latitude!, exifLocation!.longitude!], onSelect);
        } else {
          onLocate();
        }
      }
      const compressedFile = await compressPhoto(file);
      const dataUrl = await photoDataUrl(compressedFile);
      setPhotoFile(compressedFile);
      setPhoto(dataUrl);
      const optimizationNote = `Photo optimized: ${(file.size / (1024 * 1024)).toFixed(2)} MB → ${Math.max(1, Math.round(compressedFile.size / 1024))} KB`;
      setPhotoOptimization(optimizationNote);
      setMessage(optimizationNote);
      setChecked(false);
      setStep(2);
      await classifyPhoto(dataUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load photo.");
    } finally {
      setPhotoProcessing(false);
    }
  }

  async function classifyPhoto(photoOverride = photo) {
    if (!photoOverride) return;
    setTagging(true);
    try {
      const result = await api<{ category: Category; department: Department; summary: string; severity: "low" | "medium" | "high" | "critical" }>("/api/ai/classify", {
        method: "POST", body: JSON.stringify({ photo_url: photoOverride, description: summary }),
      });
      setCategory(result.category);
      setSeverity(result.severity);
      if (!departmentManuallySelected) setDepartment(result.department || departmentForCategory(result.category));
      if (!summary.trim()) setSummary(result.summary);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Photo tagging is unavailable.");
    } finally { setTagging(false); }
  }

  function recordVoice() {
    const speechWindow = window as WindowWithSpeech;
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setMessage("Voice notes are not supported by this browser. You can type your report instead.");
      return;
    }
    const recognition = new Recognition();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0].transcript).join(" ");
      setSummary((current) => current ? `${current} ${transcript}` : transcript);
      setVoiceActive(false);
    };
    recognition.onerror = () => { setVoiceActive(false); setMessage("Microphone permission was denied or voice input failed."); };
    recognition.onend = () => setVoiceActive(false);
    try {
      setVoiceActive(true);
      recognition.start();
      setMessage("Listening… speak clearly near your microphone.");
    } catch {
      setVoiceActive(false);
      setMessage("Microphone permission was denied or voice input failed. You can type your note instead.");
    }
  }

  async function findMatches(): Promise<Ticket[]> {
    const point = activeLocation.current;
    if (!point) throw new Error("Choose a location with GPS, search, or a map pin before checking nearby reports.");
    setBusy(true); setMessage("");
    try {
      const nearbySearch = new URLSearchParams({ lat: String(point[0]), lng: String(point[1]), department, radius_m: "5000" });
      const [duplicateCheck, nearbyCheck] = await Promise.allSettled([
        api<{ matches: Ticket[] }>("/api/tickets/check-duplicates", {
          method: "POST", body: JSON.stringify({ latitude: point[0], longitude: point[1], category, radius_m: 50 }),
        }),
        api<Ticket[]>(`/api/tickets/nearby?${nearbySearch}`),
      ]);
      if (duplicateCheck.status === "rejected") throw duplicateCheck.reason;
      if (activeLocation.current?.[0] !== point[0] || activeLocation.current?.[1] !== point[1]) throw new Error("The pin moved during the nearby check. Please submit again to check the latest location.");
      setMatches(duplicateCheck.value.matches);
      setNearbyDepartmentMatches(nearbyCheck.status === "fulfilled" ? nearbyCheck.value : []);
      setChecked(true); setCheckedLocation(point); setAllowDuplicate(false);
      if (nearbyCheck.status === "rejected") {
        const detail = nearbyCheck.reason instanceof Error ? nearbyCheck.reason.message : "Unknown API error";
        setMessage(`The 50m duplicate check passed, but the wider nearby warning could not load: ${detail}`);
      }
      return duplicateCheck.value.matches;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not check nearby reports.");
      throw error;
    } finally { setBusy(false); }
  }

  async function upvote(trackingCode: string) {
    if (upvotedCodes.has(trackingCode) || upvotingCode === trackingCode) return;
    setUpvotingCode(trackingCode);
    try {
      const updated = await api<{ tracking_code: string; upvotes: number }>(`/api/tickets/${encodeURIComponent(trackingCode)}/upvote`, { method: "POST" });
      const applyCount = (ticket: Ticket) => ticket.tracking_code === updated.tracking_code
        ? { ...ticket, upvotes: updated.upvotes, upvote_count: updated.upvotes }
        : ticket;
      setMatches((current) => current.map(applyCount));
      setNearbyDepartmentMatches((current) => current.map(applyCount));
      setNearbyTickets((current) => current.map(applyCount));
      setUpvotedCodes((current) => {
        const next = new Set(current).add(updated.tracking_code);
        try { window.localStorage.setItem(upvotedTrackingCodesKey, JSON.stringify(Array.from(next))); } catch { /* Local double-vote prevention is best effort. */ }
        return next;
      });
      setMessage("Thanks — your support was added to the existing report.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not upvote this report."); }
    finally { setUpvotingCode(null); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const finalLocation = activeLocation.current;
    if (!photo || !photoFile) return setMessage("Add an issue photo before submitting your report.");
    if (!finalLocation) return setMessage("Choose a location with GPS, search, or a map pin before submitting.");
    if (!ward.trim()) return setMessage("Enter a neighborhood or locality for this report.");
    if (!checked || !checkedLocation || checkedLocation[0] !== finalLocation[0] || checkedLocation[1] !== finalLocation[1]) {
      try {
        const foundMatches = await findMatches();
        if (foundMatches.length) {
          setMessage("A similar report is already nearby. Support it or confirm this is a different issue.");
          return;
        }
      } catch { return; }
    }
    if (matches.length && !allowDuplicate) return setMessage("Upvote the existing report or confirm this is a different issue.");
    setBusy(true); setMessage("");
    try {
      const jurisdictionLabel = locality && locality !== "Resolving locality…" && locality !== "Locality unavailable" ? locality.trim() : null;
      const ticket = await api<Ticket>("/api/tickets", {
        method: "POST",
        body: JSON.stringify({ category, summary: summary.trim() || `${categoryLabel(category)} issue reported`, ward: ward.trim(), district: district.trim() || null, state: state.trim() || null, pin_code: pinCode.trim() || null, department, jurisdiction_label: jurisdictionLabel, reporter_email: reporterEmail.trim() || null, latitude: finalLocation[0], longitude: finalLocation[1], photo_url: photo }),
      });
      setTrackingCode(ticket.tracking_code);
      setSubmittedTicket(ticket);
      setNearbyTickets((current) => [ticket, ...current.filter((item) => item.id !== ticket.id)]);
      setSummary(""); setPhoto(null); setPhotoFile(null); setPhotoOptimization(""); setMatches([]); setNearbyDepartmentMatches([]); setChecked(false); setCheckedLocation(null); setAllowDuplicate(false); setStep(3);
      setMessage("Your report is in. Keep this tracking ID to follow its progress.");
      if (cameraInput.current) cameraInput.current.value = "";
      if (galleryInput.current) galleryInput.current.value = "";
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not submit your report."); }
    finally { setBusy(false); }
  }

  async function exportCard() {
    if (!trackingCode) return;
    const canvas = document.createElement("canvas");
    canvas.width = 1200; canvas.height = 630;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#e9f4ed"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#28664c"; context.fillRect(0, 0, 18, canvas.height);
    context.fillStyle = "#12231e"; context.font = "700 58px Arial"; context.fillText("NagarDrishti", 80, 135);
    context.fillStyle = "#53665c"; context.font = "32px Arial"; context.fillText("A neighborhood issue has been reported", 80, 220);
    context.fillStyle = "#28664c"; context.font = "700 48px Arial"; context.fillText(trackingCode, 80, 330);
    context.fillStyle = "#53665c"; context.font = "28px Arial"; context.fillText("See it. Report it. Solve it together.", 80, 410);
    context.fillStyle = "#f1ac45"; context.beginPath(); context.arc(1040, 470, 72, 0, Math.PI * 2); context.fill();
    context.fillStyle = "#12231e"; context.font = "700 70px Arial"; context.fillText("✓", 1017, 495);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${trackingCode}-share.png`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        setMessage("Share card downloaded and copied to your clipboard.");
      } else {
        setMessage("Share card downloaded. Your browser can also share the tracking link.");
      }
    } catch {
      setMessage("Share card downloaded. Clipboard access is unavailable in this browser.");
    }
  }

  async function shareReport() {
    if (!trackingCode) return;
    const trackingLink = `${window.location.origin}/?track=${encodeURIComponent(trackingCode)}`;
    const content = { title: "NagarDrishti civic report", text: `I reported a local issue. Tracking ID: ${trackingCode}`, url: trackingLink };
    if (navigator.share) {
      try { await navigator.share(content); } catch { /* User cancelled the native share sheet. */ }
    } else {
      try {
        await navigator.clipboard.writeText(`${content.text} ${content.url}`);
        setMessage("Report details copied so you can share them.");
      } catch {
        setMessage("Sharing and clipboard access are unavailable in this browser.");
      }
    }
  }

  function shareOnWhatsApp() {
    if (!trackingCode) return;
    const trackingLink = `${window.location.origin}/?track=${encodeURIComponent(trackingCode)}`;
    const message = `I reported a civic issue on NagarDrishti. Tracking ID: ${trackingCode}. Track it here: ${trackingLink}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  }

  function startNewReport() {
    setTrackingCode(null);
    setSubmittedTicket(null);
    setStep(1);
    setPhoto(null);
    setPhotoFile(null);
    setPhotoOptimization("");
    setPhotoProcessing(false);
    setTagging(false);
    setAdjustPin(false);
    setEditAddress(false);
    setSummary("");
    setReporterEmail("");
    setCategory("pothole");
    setDepartment(departmentForCategory("pothole"));
    setDepartmentManuallySelected(false);
    setSeverity("medium");
    setWard(address?.locality || "");
    setDistrict(address?.district || "");
    setState(address?.state || "");
    setPinCode(address?.pin_code || "");
    setLocalityEdited(false);
    setMatches([]);
    setNearbyDepartmentMatches([]);
    setChecked(false);
    setCheckedLocation(null);
    setAllowDuplicate(false);
    setVoiceActive(false);
    setMessage("");
    if (cameraInput.current) cameraInput.current.value = "";
    if (galleryInput.current) galleryInput.current.value = "";
  }

  async function copyTrackingCode() {
    if (!trackingCode) return;
    try {
      await navigator.clipboard.writeText(trackingCode);
      setMessage("Tracking code copied.");
    } catch {
      setMessage("Clipboard access is unavailable. Select and copy the tracking code above.");
    }
  }

  async function copyTrackingLink() {
    if (!trackingCode) return;
    const link = `${window.location.origin}/?track=${encodeURIComponent(trackingCode)}`;
    try {
      await navigator.clipboard.writeText(link);
      setMessage("Tracking link copied.");
    } catch {
      setMessage("Clipboard access is unavailable in this browser.");
    }
  }

  const locationReady = location ? locality !== "Resolving locality…" : !locating && Boolean(locationError);
  const reviewReady = Boolean(photo && photoFile && !photoProcessing && !tagging && locationReady);
  const addressLabel = [ward, district, state].filter(Boolean).join(" · ") || (locality && locality !== "Resolving locality…" && locality !== "Locality unavailable" ? locality : "Locality name not found");
  const flowKey = trackingCode ? "received" : step === 1 ? "snap" : "review";

  return (
    <section className="fixed inset-0 z-0 min-h-[100dvh] w-full overflow-x-clip bg-sand">
      <div className="absolute inset-0">
        <MapView
          tickets={nearbyTickets}
          location={location}
          userLocation={userLocation}
          userAccuracy={userAccuracy}
          headerOffset
          onTicketUpvote={(trackingCode) => { void upvote(trackingCode); }}
          upvotedTicketCodes={upvotedCodes}
          upvotingTicketCode={upvotingCode}
          onPick={adjustPin ? (point) => { commitLocation(point, onLocationChange); setMessage("Pin updated. Refreshing the address."); } : undefined}
          onMapMove={setMapCenter}
        />
      </div>
      <div aria-hidden="true" className="map-atmosphere pointer-events-none absolute inset-0 z-[5] overflow-hidden">
        <span className="ambient-orb ambient-orb-indigo" />
        <span className="ambient-orb ambient-orb-emerald" />
      </div>
      {location && !nearbyLoading && !nearbyError && nearbyTickets.length === 0 && <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 w-[min(90%,420px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-white/70 bg-white/85 px-4 py-3 text-center text-sm font-semibold text-slate-700 shadow-xl backdrop-blur-md">No issues reported in this area yet. Be the first to report.</div>}

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={flowKey}
          initial={{ opacity: 0, y: 28, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.98 }}
          transition={{ type: "spring", stiffness: 280, damping: 28 }}
          className="safe-bottom absolute inset-x-0 bottom-0 z-[1000] mx-auto w-[min(640px,calc(100vw-1rem))] px-1 pb-2 sm:bottom-3 sm:px-0"
        >
          <div className="glass-surface max-h-[calc(100dvh-92px)] overflow-y-auto rounded-[28px]">
            <form onSubmit={submit} className="flex flex-col gap-4 p-4 sm:gap-5 sm:p-6">
              {trackingCode ? <div className="space-y-4 text-center">
                <motion.div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-100 text-leaf" initial={{ scale: 0.7 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 18 }}>
                  <svg viewBox="0 0 52 52" className="h-9 w-9" aria-hidden="true"><motion.path d="M10 27l10 10L42 15" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.55, ease: "easeOut" }} /></svg>
                </motion.div>
                <div><p className="text-[11px] font-bold uppercase tracking-[.18em] text-leaf">Report received</p><h2 className="mt-1 text-2xl font-bold tracking-tight text-ink">Your report is on its way.</h2><p className="mt-1 text-sm text-slate-600">Keep this tracking ID to follow progress.</p></div>
                <p className="rounded-2xl bg-mint px-4 py-3 font-mono text-xl font-bold tracking-wide tabular-nums text-leaf">{trackingCode}</p>
                <div className="flex flex-wrap justify-center gap-2 text-left">
                  <span className="rounded-full border border-leaf/20 bg-mint px-3 py-1.5 text-xs font-bold text-leaf">Routed to: {submittedTicket?.department ?? department}</span>
                  {(submittedTicket?.jurisdiction_label || (locality && locality !== "Resolving locality…" && locality !== "Locality unavailable" ? locality : "")) && <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">{submittedTicket?.jurisdiction_label || locality}</span>}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <motion.button type="button" onClick={() => void copyTrackingLink()} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex items-center justify-center gap-2 rounded-xl bg-leaf px-3 text-sm font-bold text-white shadow-sm"><Copy size={16} />Copy Tracking Link</motion.button>
                  <motion.button type="button" onClick={() => onTrackStatus(trackingCode)} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 text-sm font-bold text-leaf"><Navigation size={16} />Track Status</motion.button>
                  <motion.button type="button" onClick={() => void copyTrackingCode()} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-ink"><Copy size={16} />Copy code</motion.button>
                  <motion.button type="button" onClick={() => void exportCard()} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-ink"><Share2 size={16} />Share card</motion.button>
                  <motion.button type="button" onClick={shareOnWhatsApp} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 text-sm font-bold text-emerald-800">WhatsApp Share</motion.button>
                  <motion.button type="button" onClick={() => void shareReport()} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-ink"><Share2 size={16} />Share link</motion.button>
                </div>
                {submittedTicket && <>
                  {submittedTicket.email_dispatched && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">Department office email dispatch queued</p>}
                  <ComplaintDispatch ticket={submittedTicket} />
                </>}
                <motion.button type="button" onClick={startNewReport} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 text-sm font-semibold text-ink"><RotateCcw size={16} />Submit Another</motion.button>
              </div> : step === 1 ? <>
                <div className="text-center">
                  <p className="text-[10px] font-bold uppercase tracking-[.2em] text-leaf">A clearer city starts here</p>
                  <h1 className="mt-2 text-3xl font-bold leading-tight tracking-[-.04em] text-ink sm:text-4xl">Spot an issue.<br />Snap &amp; send.</h1>
                  <p className="mx-auto mt-2 max-w-sm text-sm leading-5 text-slate-600">Take a photo and we’ll tag the issue and pinpoint where it happened.</p>
                </div>
                {!location && locationInitialized && <div className="space-y-3 rounded-2xl border border-white/80 bg-white/75 p-3 shadow-sm backdrop-blur-xl">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600"><MapPin size={19} /></span>
                    <div className="min-w-0 flex-1"><p className="text-sm font-bold text-ink">See issues around you</p><p className="mt-0.5 text-[11px] leading-4 text-slate-600">Choose a nearby location to explore local reports.</p></div>
                    <motion.button type="button" onClick={onLocate} disabled={locating} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target shrink-0 rounded-xl bg-leaf px-3 text-xs font-bold text-white shadow-sm">{locating ? "Locating…" : "Enable Location"}</motion.button>
                  </div>
                  <button type="button" aria-expanded={showLocationSearch} onClick={() => setShowLocationSearch((open) => !open)} className="min-h-8 text-left text-xs font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-4">Or search city</button>
                  {showLocationSearch && <LocationControls locality="" accuracy={null} locationError={locationError} locating={locating} onLocate={onLocate} onSelect={(point) => commitLocation(point, onSelect)} showLocateButton={false} />}
                  <div className="border-t border-slate-200/80 pt-2">
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[.14em] text-slate-500">Explore a city</p>
                    <div aria-label="Choose an Indian city" className="flex gap-2 overflow-x-auto pb-1">
                      {quickJumpCities.map(({ name, coordinate }) => <button key={name} type="button" onClick={() => commitLocation(coordinate, onSelect)} className="tap-target shrink-0 rounded-full border border-slate-200 bg-white/85 px-3 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700">{name}</button>)}
                    </div>
                  </div>
                </div>}
                <input ref={cameraInput} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event) => { void pickPhoto(event.target.files?.[0], "camera"); event.currentTarget.value = ""; }} className="hidden" />
                <input ref={galleryInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { void pickPhoto(event.target.files?.[0], "gallery"); event.currentTarget.value = ""; }} className="hidden" />
                <motion.button type="button" onClick={() => { onLocate(); cameraInput.current?.click(); }} whileHover={{ scale: 1.025 }} whileTap={{ scale: 0.97 }} transition={{ type: "spring", stiffness: 420, damping: 24 }} className="tap-target inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl bg-leaf px-5 text-base font-bold text-white shadow-lg shadow-leaf/20"><Camera size={21} />Take Photo</motion.button>
                <motion.button type="button" onClick={() => galleryInput.current?.click()} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-indigo-200 bg-white/80 px-4 text-sm font-bold text-leaf"><Images size={18} />Upload from Gallery</motion.button>
                {photoProcessing && <div className="skeleton-shimmer rounded-2xl p-3 text-center text-sm font-semibold text-indigo-700">Optimizing photo and preparing issue details…</div>}
              </> : <>
                <div className="flex items-center justify-between gap-3">
                  <div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-leaf">Smart review</p><h2 className="mt-1 text-xl font-bold tracking-tight text-ink">Check the details.</h2></div>
                  <button type="button" onClick={startNewReport} aria-label="Choose another photo" className="tap-target grid place-items-center rounded-xl border border-slate-200 bg-white/80 text-slate-600"><RotateCcw size={17} /></button>
                </div>
                {photo && <div className="relative flex items-center gap-3 overflow-hidden rounded-2xl bg-sand/80 p-2.5">
                  <img src={photo} alt="Optimized civic issue" className="h-20 w-24 shrink-0 rounded-xl object-cover" />
                  {(tagging || photoProcessing || (location && locality === "Resolving locality…") || locating) && <span className="pointer-events-none absolute left-2.5 top-2.5 h-20 w-24 overflow-hidden rounded-xl border-2 border-indigo-300/80"><span className="absolute inset-x-0 top-0 h-1/2 animate-[scan_1.5s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-indigo-200/60 to-transparent" /></span>}
                  <div className="min-w-0"><p className="inline-flex items-center gap-1.5 text-xs font-bold text-ink"><Sparkles size={14} className="text-leaf" />{tagging ? "Tagging issue…" : `${categoryLabel(category)} · ${severity} severity`}</p><p className="mt-1 text-[11px] text-slate-600">{photoOptimization}</p></div>
                </div>}
                {!reviewReady ? <>
                  {!location && <div className="rounded-2xl border border-slate-200 bg-white/75 p-3"><p className="mb-2 text-xs font-semibold text-slate-700">Choose the issue location to finish your report.</p><LocationControls accuracy={userAccuracy} locality={locality || "Location not set"} locationError={locationError} locating={locating} onLocate={onLocate} onSelect={(point) => commitLocation(point, onSelect)} /></div>}
                  {(tagging || photoProcessing || locating || (location && locality === "Resolving locality…")) && <div role="status" className="skeleton-shimmer space-y-3 rounded-2xl p-4" aria-label={tagging ? "Recognizing the issue" : locating || !location ? "Finding your location" : "Resolving the address"}><span className="sr-only">{tagging ? "Recognizing the issue…" : locating || !location ? "Finding your location…" : "Resolving the address…"}</span><div className="h-3 w-2/5 rounded-full bg-white/80" /><div className="h-3 w-4/5 rounded-full bg-white/80" /></div>}
                </> : <>
                  <div className="flex items-start justify-between gap-2 rounded-2xl border border-emerald-900/10 bg-white/70 p-3">
                    <div className="flex min-w-0 items-start gap-2"><MapPin size={17} className="mt-0.5 shrink-0 text-leaf" /><div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Issue location</p><p className="mt-0.5 break-words text-sm font-semibold text-ink">{addressLabel}</p>{location && <p className="mt-1 font-mono text-[10px] text-slate-500">{location[0].toFixed(5)}, {location[1].toFixed(5)}</p>}</div></div>
                    <button type="button" aria-pressed={adjustPin} onClick={() => setAdjustPin((active) => !active)} className={`tap-target shrink-0 rounded-xl border px-3 text-xs font-bold ${adjustPin ? "border-leaf bg-leaf text-white" : "border-slate-200 bg-white text-leaf"}`}>{adjustPin ? "Done" : "Adjust pin"}</button>
                  </div>
                  {(!location || adjustPin) && <div className="rounded-2xl border border-slate-200 bg-white/80 p-3"><p className="mb-2 text-xs font-semibold text-slate-700">{location ? "Tap or drag the map pin to refine this spot." : "Choose a location to complete your report."}</p><LocationControls accuracy={userAccuracy} locality={locality || (location ? "Resolving locality…" : "Location not set")} locationError={locationError} locating={locating} onLocate={onLocate} onSelect={(point) => commitLocation(point, onSelect)} /></div>}
                  <button type="button" onClick={() => setEditAddress((editing) => !editing)} className="self-start text-xs font-bold text-leaf underline underline-offset-4">{editAddress ? "Hide address fields" : "Edit area details"}</button>
                  {editAddress && <div className="grid gap-2 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-slate-700 sm:col-span-2">Ward / Locality<input value={ward} onChange={(event) => { setLocalityEdited(true); setWard(event.target.value); }} required maxLength={80} placeholder="Enter ward, area, or landmark" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal outline-none focus:border-leaf" /></label>
                    <label className="text-xs font-semibold text-slate-700">District<input value={district} onChange={(event) => setDistrict(event.target.value)} maxLength={100} placeholder="District" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal outline-none focus:border-leaf" /></label>
                    <label className="text-xs font-semibold text-slate-700">State<input value={state} onChange={(event) => setState(event.target.value)} maxLength={100} placeholder="State" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal outline-none focus:border-leaf" /></label>
                    <label className="text-xs font-semibold text-slate-700 sm:col-span-2">PIN code<input value={pinCode} onChange={(event) => setPinCode(event.target.value)} maxLength={20} inputMode="numeric" placeholder="PIN code" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal outline-none focus:border-leaf" /></label>
                  </div>}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-bold text-slate-700">Issue category<select value={category} onChange={(event) => { const nextCategory = event.target.value as Category; setCategory(nextCategory); if (!departmentManuallySelected) setDepartment(departmentForCategory(nextCategory)); setChecked(false); setCheckedLocation(null); setMatches([]); setNearbyDepartmentMatches([]); setAllowDuplicate(false); }} className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium outline-none focus:border-leaf">{categories.map((item) => <option key={item} value={item}>{categoryLabel(item)}</option>)}</select></label>
                    <label className="block text-xs font-bold text-slate-700">Send to department<select value={department} onChange={(event) => { setDepartment(event.target.value as Department); setDepartmentManuallySelected(true); setChecked(false); setCheckedLocation(null); setNearbyDepartmentMatches([]); }} className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium outline-none focus:border-leaf">{DEPARTMENTS.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
                  </div>
                  <label className="block text-xs font-bold text-slate-700">Add a note<textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={2} maxLength={500} placeholder="Anything else the team should know?" className="mt-1 w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal outline-none focus:border-leaf" /></label>
                  <div className="flex items-center justify-between gap-3"><p className="text-[11px] text-slate-500">Your note stays editable; voice input is optional.</p><button type="button" onClick={recordVoice} aria-pressed={voiceActive} className={`tap-target inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 text-xs font-bold ${voiceActive ? "border-rose-700 bg-rose-50 text-rose-800" : "border-slate-200 bg-white text-ink"}`}><Mic size={15} />{voiceActive ? "Listening…" : "Voice note"}</button></div>
                  <label className="block text-xs font-bold text-slate-700">Email for status updates (optional)<input type="email" autoComplete="email" value={reporterEmail} onChange={(event) => setReporterEmail(event.target.value)} maxLength={254} placeholder="you@example.com" className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal outline-none focus:border-leaf" /></label>
                  {matches.length > 0 && !allowDuplicate && <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3"><div className="flex items-start justify-between gap-2"><div><p className="text-sm font-bold text-ink">Similar report within 50m</p><p className="mt-1 text-xs font-semibold tabular-nums text-slate-700">{matches[0].tracking_code} · {Math.round(matches[0].distance_m ?? 0)}m away</p></div><span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-ink">▲ {matches[0].upvotes ?? matches[0].upvote_count}</span></div><p className="mt-2 text-sm text-slate-700">{matches[0].summary}</p><motion.button type="button" onClick={() => void upvote(matches[0].tracking_code)} disabled={upvotedCodes.has(matches[0].tracking_code) || upvotingCode === matches[0].tracking_code} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target mt-2 w-full rounded-xl bg-leaf px-3 text-sm font-bold text-white shadow-sm">+1 · I see this too ({matches[0].upvotes ?? matches[0].upvote_count})</motion.button><button type="button" onClick={() => setAllowDuplicate(true)} className="tap-target mt-1 w-full text-xs font-semibold text-slate-700 underline underline-offset-2">This is a different issue — continue</button></div>}
                  {checked && matches.length === 0 && <p className="rounded-xl bg-mint p-3 text-xs font-semibold text-leaf">No similar reports within 50m. Ready to send.</p>}
                  {checked && matches.length === 0 && nearbyDepartmentMatches.length > 0 && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">A nearby {department} report is {Math.round(nearbyDepartmentMatches[0].distance_m ?? 0)}m away.</p>}
                  <motion.button type="submit" disabled={busy} whileHover={{ y: -1 }} whileTap={{ scale: 0.98 }} className="tap-target inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-leaf px-4 text-base font-bold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-700">{busy ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />{checked ? "Sending report…" : "Checking nearby reports…"}</> : <><Sparkles size={18} />Submit Report</>}</motion.button>
                </>}
              </>}
            </form>
          </div>
        </motion.div>
      </AnimatePresence>

      <Toast message={message} />
    </section>
  );
}