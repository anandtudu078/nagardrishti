"use client";

import L from "leaflet";
import { motion } from "framer-motion";
import { Circle, CircleMarker, MapContainer, Marker, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import type { Category, Ticket } from "@/lib/api";
import { useEffect, useState } from "react";
import type { Coordinate } from "@/lib/location";
import "leaflet/dist/leaflet.css";

const neutralCenter: Coordinate = [20, 0];

type MapProps = {
  tickets?: Ticket[];
  location?: Coordinate | null;
  userLocation?: Coordinate | null;
  userAccuracy?: number | null;
  onPick?: (location: Coordinate) => void;
  onMapMove?: (location: Coordinate) => void;
  onTicketSelect?: (ticket: Ticket) => void;
  resizeKey?: string | number | boolean;
  zoom?: number;
  headerOffset?: boolean;
};

function colorFor(status: Ticket["status"]): string {
  if (status === "resolved") return "#10B981";
  if (status === "escalated") return "#EF4444";
  if (status === "in_progress") return "#D97706";
  return "#F59E0B";
}

function ticketIcon(status: Ticket["status"]): L.DivIcon {
  return L.divIcon({
    className: "ticket-marker",
    html: `<div class="map-pin" style="background:${colorFor(status)}"><div class="map-pin-inner"></div></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 22],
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
  useEffect(() => { map.setView(location, zoom); }, [location, map, zoom]);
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

export default function MapView({ tickets = [], location, userLocation, userAccuracy, onPick, onMapMove, onTicketSelect, resizeKey, zoom = 15, headerOffset = false }: MapProps) {
  const [mapLayer, setMapLayer] = useState<"map" | "satellite">("map");
  const center = location ?? (tickets.length ? [tickets[0].latitude, tickets[0].longitude] as Coordinate : neutralCenter);
  const mapZoom = location || tickets.length ? zoom : 2;
  return (
    <MapContainer center={center} zoom={mapZoom} scrollWheelZoom={false} className={`h-full min-h-[280px] w-full rounded-2xl ${headerOffset ? "map-header-offset" : ""}`}>
      <Recenter location={center} zoom={mapZoom} />
      <MapResize resizeKey={resizeKey} />
      <MapClick onPick={onPick} />
      <MapMove onMapMove={onMapMove} />
      {mapLayer === "map" ? <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      /> : <>
        <TileLayer
          attribution="Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics"
          url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png"
          opacity={0.8}
        />
      </>}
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
      {userLocation && userAccuracy != null && userAccuracy > 0 && <Circle center={userLocation} radius={userAccuracy} pathOptions={{ color: "#10B981", weight: 1, fillColor: "#10B981", fillOpacity: 0.12 }} />}
      {userLocation && <CircleMarker center={userLocation} radius={8} pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#10B981", fillOpacity: 0.82 }}>
        <Tooltip direction="top" offset={[0, -7]} permanent>You are here</Tooltip>
      </CircleMarker>}
      {tickets.map((ticket) => (
        <Marker
          key={ticket.id}
          position={[ticket.latitude, ticket.longitude]}
          icon={ticketIcon(ticket.status)}
          eventHandlers={{ click: () => onTicketSelect?.(ticket) }}
        >
          <Popup>
            <strong>{ticket.tracking_code}</strong>
            <div>{ticket.summary}</div>
            <small>{ticket.category} · {ticket.status.replace("_", " ")}</small>
            <div className="mt-1 flex flex-wrap gap-1">
              <span className="rounded-full bg-indigo-50 px-2 py-1 text-[10px] font-semibold text-indigo-800">{ticket.department}</span>
              {ticket.jurisdiction_label && <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-700">{ticket.jurisdiction_label}</span>}
            </div>
          </Popup>
        </Marker>
      ))}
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