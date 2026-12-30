"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { api, categoryLabel, departmentForCategory, DEPARTMENTS, type Category, type Department, type Ticket } from "@/lib/api";
import ComplaintDispatch from "@/components/ComplaintDispatch";
import LocationControls from "@/components/LocationControls";
import type { Coordinate, ReverseGeocodeResult } from "@/lib/location";

const MapView = dynamic(() => import("@/components/MapView"), { ssr: false, loading: () => <div className="h-[300px] animate-pulse rounded-2xl bg-slate-100" /> });
const categories: Category[] = ["pothole", "garbage", "streetlight", "water", "drainage", "traffic", "other"];

type CitizenIntakeProps = {
  location: Coordinate | null;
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

function voterKey(): string {
  let key = localStorage.getItem("nagardrishti-voter-key");
  if (!key) {
    key = crypto.randomUUID();
    localStorage.setItem("nagardrishti-voter-key", key);
  }
  return key;
}

export default function CitizenIntake({ location, userLocation, userAccuracy, address, locality, locationError, locating, onLocate, onSelect, onLocationChange, onTrackStatus }: CitizenIntakeProps) {
  const [category, setCategory] = useState<Category>("pothole");
  const [department, setDepartment] = useState<Department>(departmentForCategory("pothole"));
  const [departmentManuallySelected, setDepartmentManuallySelected] = useState(false);
  const [severity, setSeverity] = useState<"low" | "medium" | "high" | "critical">("medium");
  const [summary, setSummary] = useState("");
  const [ward, setWard] = useState("");
  const [district, setDistrict] = useState("");
  const [state, setState] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoOptimization, setPhotoOptimization] = useState("");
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
  const [voiceActive, setVoiceActive] = useState(false);
  const [step, setStep] = useState(1);
  const [mapCenter, setMapCenter] = useState<Coordinate | null>(location);
  const [localityEdited, setLocalityEdited] = useState(false);
  const activeLocation = useRef(location);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);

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

  async function pickPhoto(file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())) return setMessage("Choose a JPEG, PNG, or WebP image.");
    try {
      const compressedFile = await compressPhoto(file);
      const dataUrl = await photoDataUrl(compressedFile);
      setPhotoFile(compressedFile);
      setPhoto(dataUrl);
      setPhotoOptimization(`Photo optimized: ${(file.size / (1024 * 1024)).toFixed(2)} MB → ${Math.max(1, Math.round(compressedFile.size / 1024))} KB`);
      setStep(2);
      setChecked(false);
      void classifyPhoto(dataUrl);
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load photo.");
    }
  }

  async function classifyPhoto(photoOverride = photo) {
    if (!photoOverride) return;
    setBusy(true);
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
    } finally { setBusy(false); }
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

  async function findMatches() {
    const point = activeLocation.current;
    if (!point) return setMessage("Choose a location with GPS, search, or a map pin before checking nearby reports.");
    setBusy(true); setMessage("");
    try {
      const nearbySearch = new URLSearchParams({ lat: String(point[0]), lng: String(point[1]), department, radius_m: "100" });
      const [duplicateCheck, nearbyCheck] = await Promise.allSettled([
        api<{ matches: Ticket[] }>("/api/tickets/check-duplicates", {
          method: "POST", body: JSON.stringify({ latitude: point[0], longitude: point[1], category, radius_m: 50 }),
        }),
        api<Ticket[]>(`/api/tickets/nearby?${nearbySearch}`),
      ]);
      if (duplicateCheck.status === "rejected") throw duplicateCheck.reason;
      if (activeLocation.current?.[0] !== point[0] || activeLocation.current?.[1] !== point[1]) return;
      setMatches(duplicateCheck.value.matches);
      setNearbyDepartmentMatches(nearbyCheck.status === "fulfilled" ? nearbyCheck.value : []);
      setChecked(true); setCheckedLocation(point); setAllowDuplicate(false);
      if (nearbyCheck.status === "rejected") setMessage("The 50m duplicate check passed, but the wider nearby warning could not load.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not check nearby reports.");
    } finally { setBusy(false); }
  }

  async function upvote(ticketId: string) {
    setBusy(true);
    try {
      const updated = await api<Ticket>(`/api/tickets/${ticketId}/upvote`, {
        method: "POST", body: JSON.stringify({ voter_key: voterKey() }),
      });
      setMatches((current) => current.map((ticket) => ticket.id === updated.id ? updated : ticket));
      setMessage("Thanks — your support was added to the existing report.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not upvote this report."); }
    finally { setBusy(false); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const finalLocation = activeLocation.current;
    if (!photo || !photoFile) return setMessage("Add an issue photo before submitting your report.");
    if (!finalLocation) return setMessage("Choose a location with GPS, search, or a map pin before submitting.");
    if (!ward.trim()) return setMessage("Enter a neighborhood or locality for this report.");
    if (!checked) return setMessage("Check for nearby reports before submitting.");
    if (!checkedLocation || checkedLocation[0] !== finalLocation[0] || checkedLocation[1] !== finalLocation[1]) return setMessage("The pin changed after the nearby check. Check again before submitting.");
    if (matches.length && !allowDuplicate) return setMessage("Upvote the existing report or choose to continue with a new ticket.");
    setBusy(true); setMessage("");
    try {
      const jurisdictionLabel = locality && locality !== "Resolving locality…" && locality !== "Locality unavailable" ? locality.trim() : null;
      const ticket = await api<Ticket>("/api/tickets", {
        method: "POST",
        body: JSON.stringify({ category, summary: summary.trim() || `${categoryLabel(category)} issue reported`, ward: ward.trim(), district: district.trim() || null, state: state.trim() || null, pin_code: pinCode.trim() || null, department, jurisdiction_label: jurisdictionLabel, latitude: finalLocation[0], longitude: finalLocation[1], photo_url: photo }),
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
      await navigator.clipboard.writeText(`${content.text} ${content.url}`);
      setMessage("Report details copied so you can share them.");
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
    setSummary("");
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

  return (
    <section className="citizen-workspace relative isolate mx-auto flex w-full min-w-0 flex-col gap-4 overflow-x-clip sm:gap-5">
      {!trackingCode && <ol aria-label="Report steps" className="grid w-full grid-cols-3 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {[
          { number: 1, title: "Photo", caption: "Add evidence" },
          { number: 2, title: "GPS / Pin", caption: "Tag location" },
          { number: 3, title: "Submit", caption: "Check & send" },
        ].map((item) => <li key={item.number} aria-current={step === item.number ? "step" : undefined} className={`min-w-0 border-r border-slate-200 px-2 py-3 last:border-r-0 sm:px-4 sm:py-4 ${step === item.number ? "bg-leaf text-white" : step > item.number ? "bg-mint text-leaf" : "bg-white text-slate-500"}`}>
          <div className="flex items-center justify-center gap-1.5 sm:gap-2"><span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-bold ${step === item.number ? "bg-white text-leaf" : step > item.number ? "bg-leaf text-white" : "bg-sand text-slate-500"}`}>{step > item.number ? "✓" : item.number}</span><span className="truncate text-xs font-bold sm:text-sm">{item.title}</span></div>
          <span className={`mt-1 hidden text-center text-[10px] sm:block ${step === item.number ? "text-white/80" : "text-slate-500"}`}>{item.caption}</span>
        </li>)}
      </ol>}

      <div className="relative h-[36dvh] min-h-[270px] max-h-[460px] w-full overflow-hidden rounded-3xl border border-slate-200 bg-slate-100 shadow-sm sm:h-[340px] lg:h-[400px]">
        <MapView
          tickets={nearbyTickets}
          location={location}
          userLocation={userLocation}
          userAccuracy={userAccuracy}
          onPick={(point) => { commitLocation(point, onLocationChange); setMessage("Map pin updated. Locality is being refreshed."); }}
          onMapMove={setMapCenter}
        />
        {location && !nearbyLoading && !nearbyError && nearbyTickets.length === 0 && <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 w-[min(90%,420px)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 text-center text-sm font-semibold text-slate-700 shadow-lg">No issues reported in this area yet. Be the first to report.</div>}
        <div className="pointer-events-none absolute bottom-3 left-3 z-20 max-w-[calc(100%-1.5rem)]">
          <span className="pointer-events-auto inline-flex min-h-9 max-w-full items-center gap-2 rounded-full border border-white/80 bg-white/95 px-3 py-1.5 text-xs font-bold text-ink shadow-soft backdrop-blur">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-600" /> <span className="truncate">{locality || (location ? "Resolving locality…" : "Choose a location")} · Community map</span>
          </span>
        </div>
      </div>

      <div className="mx-auto w-full min-w-0 max-w-4xl rounded-3xl border border-slate-200 bg-white shadow-soft">
        <form onSubmit={submit} className="mx-auto flex w-full min-w-0 flex-col gap-4 p-4 sm:gap-5 sm:p-7 lg:p-8">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[.18em] text-leaf">Citizen report · {locality || "Choose a locality"}</p>
              <h2 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">What needs attention?</h2>
            </div>
            {!trackingCode && <span className="rounded-full bg-sand px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">Step {step} of 3</span>}
          </div>

          {trackingCode ? <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm sm:p-5">
            <p className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Report received</p>
            <h3 className="mt-2 text-lg font-bold">Your tracking ID</h3>
            <p className="mt-3 rounded-xl bg-mint px-4 py-3 font-mono text-lg font-bold text-leaf">{trackingCode}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-full border border-leaf/20 bg-mint px-3 py-1.5 text-xs font-bold text-leaf">Routed to: {submittedTicket?.department ?? department}</span>
              {(submittedTicket?.jurisdiction_label || (locality && locality !== "Resolving locality…" && locality !== "Locality unavailable" ? locality : "")) && <span className="rounded-full border border-slate-200 bg-sand px-3 py-1.5 text-xs font-semibold text-slate-700">{submittedTicket?.jurisdiction_label || locality}</span>}
            </div>
            <p className="mt-3 text-sm text-slate-600">Save this number to follow your report and share the card with neighbors.</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void copyTrackingCode()} className="tap-target rounded-xl bg-leaf px-3 text-sm font-bold text-white">Copy code</button>
              <button type="button" onClick={() => onTrackStatus(trackingCode)} className="tap-target rounded-xl border border-leaf px-3 text-sm font-bold text-leaf">Track status</button>
              <button type="button" onClick={() => void exportCard()} className="tap-target rounded-xl border border-slate-200 px-3 text-sm font-bold text-ink">Share / copy card</button>
              <button type="button" onClick={() => void shareReport()} className="tap-target rounded-xl border border-slate-200 px-3 text-sm font-bold text-ink">Share link</button>
              <button type="button" onClick={shareOnWhatsApp} className="tap-target col-span-2 rounded-xl border border-emerald-700 px-3 text-sm font-bold text-emerald-900">Share on WhatsApp</button>
            </div>
            {submittedTicket && <>
              {submittedTicket.email_dispatched && <p role="status" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">✓ Email dispatch queued for the department office</p>}
              <div className="mt-3"><ComplaintDispatch ticket={submittedTicket} /></div>
            </>}
            <button type="button" onClick={startNewReport} className="tap-target mt-3 w-full rounded-xl border border-slate-200 text-sm font-semibold">Submit another report</button>
          </div> : <>
            {step === 1 && <div className="space-y-3">
              <div><h3 className="text-sm font-bold">Take a photo or choose one</h3><p className="mt-1 text-xs text-slate-600">A clear photo helps teams understand the issue. Required to submit.</p></div>
              <input ref={cameraInput} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event) => { void pickPhoto(event.target.files?.[0]); event.currentTarget.value = ""; }} className="hidden" />
              <input ref={galleryInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { void pickPhoto(event.target.files?.[0]); event.currentTarget.value = ""; }} className="hidden" />
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                <button type="button" onClick={() => cameraInput.current?.click()} className="tap-target w-full rounded-xl bg-leaf px-3 text-sm font-bold text-white">📷 Take photo</button>
                <button type="button" onClick={() => galleryInput.current?.click()} className="tap-target w-full rounded-xl border border-leaf px-3 text-sm font-bold text-leaf">▧ Choose photo</button>
              </div>
              {photo ? <><img src={photo} alt="Selected civic issue" className="max-h-44 w-full rounded-xl object-cover" />{photoOptimization && <p className="text-xs text-slate-500">{photoOptimization}</p>}</> : <div className="grid min-h-28 place-items-center rounded-xl border border-dashed border-slate-300 bg-sand text-sm text-slate-500">Your issue photo preview appears here</div>}
              <button type="button" disabled={!photo} onClick={() => setStep(2)} className="tap-target w-full rounded-xl bg-ink px-4 text-sm font-bold text-white">Continue to location <span aria-hidden="true">→</span></button>
            </div>}

            {(step === 2 || (userAccuracy != null && userAccuracy > 5000)) && <LocationControls accuracy={userAccuracy} locality={locality || (location ? "Resolving locality…" : "Location not set")} locationError={locationError} locating={locating} onLocate={onLocate} onSelect={(point) => commitLocation(point, onSelect)} />}

            {step === 2 && <div className="space-y-3">
              {photo && <div className="flex items-center gap-3 rounded-xl bg-sand p-2"><img src={photo} alt="Optimized civic issue" className="h-16 w-16 rounded-lg object-cover" /><p className="text-xs text-slate-600">{photoOptimization}</p></div>}
              <label className="block text-sm font-semibold">Ward / Locality
                <input value={ward} onChange={(event) => { setLocalityEdited(true); setWard(event.target.value); }} required maxLength={80} placeholder="Enter ward, area, or landmark" className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal outline-none focus:border-leaf" />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-semibold">District
                  <input value={district} onChange={(event) => setDistrict(event.target.value)} maxLength={100} placeholder="District not found — enter if known" className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal outline-none focus:border-leaf" />
                </label>
                <label className="block text-sm font-semibold">State
                  <input value={state} onChange={(event) => setState(event.target.value)} maxLength={100} placeholder="State not found — enter if known" className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal outline-none focus:border-leaf" />
                </label>
              </div>
              <label className="block text-sm font-semibold">PIN code
                <input value={pinCode} onChange={(event) => setPinCode(event.target.value)} maxLength={20} inputMode="numeric" placeholder="PIN code not found — enter if known" className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal outline-none focus:border-leaf" />
              </label>
              <label className="block text-sm font-semibold">Issue category
                <select value={category} onChange={(event) => { const nextCategory = event.target.value as Category; setCategory(nextCategory); if (!departmentManuallySelected) setDepartment(departmentForCategory(nextCategory)); setChecked(false); setCheckedLocation(null); setMatches([]); setNearbyDepartmentMatches([]); setAllowDuplicate(false); }} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 font-normal outline-none focus:border-leaf">
                  {categories.map((item) => <option key={item} value={item}>{categoryLabel(item)}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold">Send to Department
                <select value={department} onChange={(event) => { setDepartment(event.target.value as Department); setDepartmentManuallySelected(true); setChecked(false); setCheckedLocation(null); setNearbyDepartmentMatches([]); }} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 font-normal outline-none focus:border-leaf">
                  {DEPARTMENTS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold">Describe the issue
                <textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={3} maxLength={500} placeholder="What happened, and where should the team look?" className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 font-normal outline-none focus:border-leaf" />
              </label>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                <button type="button" onClick={recordVoice} aria-pressed={voiceActive} className={`tap-target w-full rounded-xl border px-3 text-sm font-bold ${voiceActive ? "border-rose-700 bg-rose-50 text-rose-800" : "border-slate-200 text-ink hover:bg-sand"}`}>
                  {voiceActive ? <><span className="mr-1 inline-block h-2 w-2 animate-pulse rounded-full bg-rose-700" /> Listening…</> : "🎙 Add voice note"}
                </button>
                <button type="button" onClick={() => void classifyPhoto()} disabled={!photo || busy} className="tap-target w-full rounded-xl border border-slate-200 px-3 text-sm font-bold text-ink hover:bg-sand">{busy ? "Tagging…" : "✨ Tag from photo"}</button>
              </div>
              <p className="text-[11px] text-slate-500">Voice text is editable above. If voice is unavailable, type your note.</p>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-sand p-3">
                <div><p className="text-sm font-bold">Pin the issue location</p><p className="mt-1 text-xs text-slate-600">Tap the map to place a pin, then drag it to the exact spot. GPS and search are also available above.</p></div>
              </div>
              {location && <p className="inline-flex max-w-full items-center gap-2 self-start rounded-full border border-slate-200 bg-sand px-3 py-1.5 text-[11px] text-slate-600"><span className="font-semibold">Coordinates</span><span className="font-mono">{location[0].toFixed(5)}, {location[1].toFixed(5)}</span></p>}
              <button type="button" onClick={() => setStep(3)} className="tap-target w-full rounded-xl bg-ink px-4 text-sm font-bold text-white">Continue to nearby check <span aria-hidden="true">→</span></button>
            </div>}

            {step === 3 && <div className="space-y-3">
              <div className="flex gap-3 rounded-xl bg-sand p-3 text-sm">
                {photo && <img src={photo} alt="Optimized issue photo for review" className="h-20 w-20 shrink-0 rounded-lg object-cover" />}
                <div className="min-w-0"><p><span className="font-bold">{categoryLabel(category)}</span> <span className="text-xs font-semibold text-slate-600">· {severity} severity</span>{summary.trim() && <span className="text-slate-600"> · {summary.trim()}</span>}</p><p className="mt-1 text-xs text-slate-600">{[ward || "Locality not set", district, state, pinCode ? `PIN ${pinCode}` : ""].filter(Boolean).join(" · ")}{location && ` · ${location[0].toFixed(5)}, ${location[1].toFixed(5)}`}</p><div className="mt-2 flex flex-wrap gap-2"><span className="rounded-full border border-leaf/20 bg-white px-3 py-1 text-xs font-bold text-leaf">{department}</span>{locality && locality !== "Resolving locality…" && locality !== "Locality unavailable" && <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700">{locality}</span>}</div></div>
              </div>
              <label className="block text-sm font-semibold">Send to Department
                <select value={department} onChange={(event) => { setDepartment(event.target.value as Department); setDepartmentManuallySelected(true); setChecked(false); setCheckedLocation(null); setNearbyDepartmentMatches([]); }} className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 font-normal outline-none focus:border-leaf">
                  {DEPARTMENTS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <button type="button" onClick={findMatches} disabled={busy} className="tap-target w-full rounded-xl border border-leaf px-4 text-sm font-bold text-leaf hover:bg-mint">{busy ? "Checking nearby…" : "Check reports within 50m"}</button>
              {busy && !checked && <div aria-label="Checking reports" className="animate-pulse space-y-2 rounded-2xl bg-sand p-4"><div className="h-3 w-2/3 rounded bg-slate-200" /><div className="h-3 w-full rounded bg-slate-200" /><div className="h-9 w-1/2 rounded bg-slate-200" /></div>}
              {matches.length > 0 && (() => {
                const match = matches[0];
                return <div className="rounded-2xl border border-amber-400 bg-amber-50 p-3.5">
                  <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-bold text-ink">Similar report within 50m</p><p className="mt-1 text-xs font-semibold text-slate-700">{match.tracking_code} · {Math.round(match.distance_m ?? 0)}m away</p></div><span className="whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-xs font-bold text-ink">▲ {match.upvote_count} upvotes</span></div>
                  <p className="mt-2 text-sm text-slate-700">{match.summary}</p>
                  <button type="button" onClick={() => void upvote(match.id)} disabled={busy} className="tap-target mt-3 w-full rounded-xl bg-leaf px-3 text-sm font-bold text-white">{busy ? "Adding support…" : "Upvote Existing"}</button>
                  <button type="button" onClick={() => setAllowDuplicate(true)} className="tap-target mt-1 w-full text-sm font-semibold text-slate-700 underline underline-offset-2">This is different — continue with a new ticket</button>
                </div>;
              })()}
              {checked && matches.length === 0 && <p className="rounded-xl bg-mint p-3 text-sm font-semibold text-leaf">No matching reports within 50m. You can submit a new ticket.</p>}
              {checked && matches.length === 0 && nearbyDepartmentMatches.length > 0 && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">An open {department} report is nearby ({Math.round(nearbyDepartmentMatches[0].distance_m ?? 0)}m away). Review the map before submitting another report.</p>}
              {allowDuplicate && matches.length > 0 && <p className="text-xs font-semibold text-slate-700">You chose to continue with a separate report.</p>}
              <button type="submit" disabled={busy} className="tap-target w-full rounded-xl bg-leaf px-4 text-sm font-bold text-white shadow-sm hover:bg-[#20563e]">{busy ? "Sending report…" : "Submit civic report"}</button>
            </div>}

            {step > 1 && <button type="button" onClick={() => setStep((current) => current - 1)} className="tap-target w-full rounded-xl border border-slate-200 text-sm font-semibold text-slate-700">← Back</button>}
          </>}
        </form>
      </div>

      {message && <div role="status" aria-live="polite" className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 right-4 z-[1200] mx-auto max-w-lg rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-ink shadow-xl sm:bottom-5">{message}</div>}
    </section>
  );
}