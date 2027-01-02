"use client";

import L from "leaflet";
import { motion } from "framer-motion";
import { Circle, MapContainer, Marker, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import type { Category, Ticket } from "@/lib/api";
import { useEffect, useRef, useState } from "react";
import type { Coordinate } from "@/lib/location";
import "leaflet/dist/leaflet.css";

const indiaCenter: Coordinate = [22.5937, 78.9629];
const indiaBounds: [[number, number], [number, number]] = [[5.0, 65.0], [38.5, 99.0]];
const esriAttribution = "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics";

type MapProps = {
  tickets?: Ticket[];
  location?: Coordinate | null;
  userLocation?: Coordinate | null;
  userAccuracy?: number | null;
  onPick?: (location: Coordinate) => void;
  onMapMove?: (location: Coordinate) => void;
  onTicketSelect?: (ticket: Ticket) => void;
  onTicketUpvote?: (trackingCode: string) => void;
  upvotedTicketCodes?: ReadonlySet<string>;
  upvotingTicketCode?: string | null;
  resizeKey?: string | number | boolean;
  zoom?: number;
  headerOffset?: boolean;
};

function colorFor(status: Ticket["status"]): string {
  if (status === "resolved") return "#10B981";
  if (status === "escalated") return "#EF4444";
  if (status === "in_progress") return "#4F46E5";
  return "#F59E0B";
}

function ticketIcon(status: Ticket["status"]): L.DivIcon {
  const color = colorFor(status);
  return L.divIcon({
    className: "ticket-marker",
    html: `<span class="ticket-dot" style="--ticket-color:${color};background-color:${color}"></span>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

function userLocationIcon(): L.DivIcon {
  return L.divIcon({
    className: "user-location-marker",
    html: '<span class="user-location-radar" aria-hidden="true"><span class="user-location-radar-ring"></span><span class="user-location-radar-ring user-location-radar-ring-delayed"></span><span class="user-location-dot"></span></span>',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

function selectedIcon(): L.DivIcon {
  return L.divIcon({
    className: "ticket-marker",
    html: '<div class="map-pin" style="background:#4F46E5"><div class="map-pin-inner"></div></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 22],
  });
}

function MapClick({ onPick }: { onPick?: MapProps["onPick"] }) {
  useMapEvents({ click: (event) => onPick?.([event.latlng.lat, event.latlng.lng]) });
  return null;
}

function MapMove({ onMapMove }: { onMapMove?: MapProps["onMapMove"] }) {
  useMapEvents({ moveend: (event) => {
    const center = event.target.getCenter();
    onMapMove?.([center.lat, center.lng]);
  } });
  return null;
}

function Recenter({ location, zoom }: { location: Coordinate; zoom: number }) {
  const map = useMap();
  const previousView = useRef<{ location: Coordinate; zoom: number } | null>(null);
  useEffect(() => {
    const previous = previousView.current;
    const locationChanged = !previous || previous.location[0] !== location[0] || previous.location[1] !== location[1];
    if (!locationChanged && previous?.zoom === zoom) return;
    previousView.current = { location, zoom };
    if (previous) map.flyTo(location, zoom, { animate: true, duration: 1.2, easeLinearity: 0.25 });
    else map.setView(location, zoom);
  }, [location, map, zoom]);
  return null;
}

function MapResize({ resizeKey }: { resizeKey?: MapProps["resizeKey"] }) {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    let frame = 0;
    const invalidate = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    };
    const observer = new ResizeObserver(invalidate);
    observer.observe(container);
    window.addEventListener("orientationchange", invalidate);
    window.addEventListener("resize", invalidate);
    invalidate();
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("orientationchange", invalidate);
      window.removeEventListener("resize", invalidate);
    };
  }, [map, resizeKey]);
  return null;
}

export default function MapView({ tickets = [], location, userLocation, userAccuracy, onPick, onMapMove, onTicketSelect, onTicketUpvote, upvotedTicketCodes, upvotingTicketCode, resizeKey, zoom = 15, headerOffset = false }: MapProps) {
  const [mapLayer, setMapLayer] = useState<"map" | "satellite">("map");
  const center = location ?? (tickets.length ? [tickets[0].latitude, tickets[0].longitude] as Coordinate : indiaCenter);
  const mapZoom = location || tickets.length ? zoom : 5;
  return (
    <MapContainer center={center} zoom={mapZoom} minZoom={4} maxBounds={indiaBounds} maxBoundsViscosity={0.75} scrollWheelZoom={false} className={`h-full min-h-[280px] w-full rounded-2xl ${headerOffset ? "map-header-offset" : ""}`}>
      <Recenter location={center} zoom={mapZoom} />
      <MapResize resizeKey={resizeKey} />
      <MapClick onPick={onPick} />
      <MapMove onMapMove={onMapMove} />
      <TileLayer
        className="basemap-crossfade street-basemap"
        attribution={esriAttribution}
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
        opacity={mapLayer === "map" ? 1 : 0}
        noWrap
      />
      <TileLayer
        className="basemap-crossfade"
        attribution={esriAttribution}
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        opacity={mapLayer === "satellite" ? 1 : 0}
        noWrap
      />
      <TileLayer
        className="basemap-crossfade"
        attribution='&copy; <a href="https://carto.com/attributions">CARTO</a>'
        url="https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png"
        opacity={mapLayer === "satellite" ? 0.82 : 0}
        noWrap
      />
      <div className={`glass-surface absolute right-3 z-[1000] flex rounded-full p-1 ${headerOffset ? "top-20 sm:top-24" : "top-3"}`}>
        <motion.button
          type="button"
          aria-pressed={mapLayer === "map"}
          onClick={() => setMapLayer("map")}
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.98 }}
          className={`relative tap-target rounded-full px-3 text-xs font-bold transition-colors ${mapLayer === "map" ? "text-white" : "text-slate-600 hover:text-indigo-700"}`}
        >{mapLayer === "map" && <motion.span layoutId="map-layer-indicator" transition={{ type: "spring", stiffness: 420, damping: 34 }} className="absolute inset-0 rounded-full bg-leaf shadow-sm" />}<span className="relative z-10">Map</span></motion.button>
        <motion.button
          type="button"
          aria-pressed={mapLayer === "satellite"}
          onClick={() => setMapLayer("satellite")}
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.98 }}
          className={`relative tap-target rounded-full px-3 text-xs font-bold transition-colors ${mapLayer === "satellite" ? "text-white" : "text-slate-600 hover:text-indigo-700"}`}
        >{mapLayer === "satellite" && <motion.span layoutId="map-layer-indicator" transition={{ type: "spring", stiffness: 420, damping: 34 }} className="absolute inset-0 rounded-full bg-leaf shadow-sm" />}<span className="relative z-10">Satellite</span></motion.button>
      </div>
      {userLocation && userAccuracy != null && userAccuracy > 0 && <Circle center={userLocation} radius={userAccuracy} pathOptions={{ color: "#4F46E5", weight: 1.5, fillColor: "#4F46E5", fillOpacity: 0.1 }} />}
      {userLocation && <Marker position={userLocation} icon={userLocationIcon()} keyboard={false} zIndexOffset={1000}>
        <Tooltip direction="top" offset={[0, -14]} permanent>You are here</Tooltip>
      </Marker>}
      {tickets.map((ticket) => {
        const alreadyUpvoted = upvotedTicketCodes?.has(ticket.tracking_code) ?? false;
        const upvotes = ticket.upvotes ?? ticket.upvote_count ?? 0;
        return <Marker
          key={ticket.id}
          position={[ticket.latitude, ticket.longitude]}
          icon={ticketIcon(ticket.status)}
          eventHandlers={{ click: () => onTicketSelect?.(ticket) }}
        >
          <Popup className="ticket-glass-popup">
            <strong>{ticket.tracking_code}</strong>
            <div>{ticket.summary}</div>
            <small>{ticket.category} · {ticket.status.replace("_", " ")}</small>
            <div className="mt-1 flex flex-wrap gap-1">
              <span className="rounded-full bg-indigo-50 px-2 py-1 text-[10px] font-semibold text-indigo-800">{ticket.department}</span>
              {ticket.jurisdiction_label && <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-700">{ticket.jurisdiction_label}</span>}
            </div>
            {onTicketUpvote && <button
              type="button"
              onClick={() => onTicketUpvote(ticket.tracking_code)}
              disabled={alreadyUpvoted || upvotingTicketCode === ticket.tracking_code}
              aria-pressed={alreadyUpvoted}
              className="tap-target mt-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-800 disabled:cursor-not-allowed disabled:opacity-60"
            >+1 · I see this too ({upvotes})</button>}
          </Popup>
        </Marker>;
      })}
      {location && onPick && (
        <Marker
          position={location}
          icon={selectedIcon()}
          draggable
          eventHandlers={{ dragend: (event) => {
            const point = event.target.getLatLng();
            onPick([point.lat, point.lng]);
          } }}
        />
      )}
    </MapContainer>
  );
}

export type { Category };