"use client";

import L from "leaflet";
import { Circle, CircleMarker, MapContainer, Marker, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import type { Category, Ticket } from "@/lib/api";
import { useEffect } from "react";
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
};

function colorFor(status: Ticket["status"]): string {
  if (status === "resolved") return "#2e8b57";
  if (status === "escalated") return "#d94b3d";
  if (status === "in_progress") return "#3478c8";
  return "#e9a23b";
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
    html: '<div class="map-pin" style="background:#28664c"><div class="map-pin-inner"></div></div>',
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

export default function MapView({ tickets = [], location, userLocation, userAccuracy, onPick, onMapMove, onTicketSelect, resizeKey, zoom = 15 }: MapProps) {
  const center = location ?? (tickets.length ? [tickets[0].latitude, tickets[0].longitude] as Coordinate : neutralCenter);
  const mapZoom = location || tickets.length ? zoom : 2;
  return (
    <MapContainer center={center} zoom={mapZoom} scrollWheelZoom className="h-full min-h-[280px] w-full rounded-2xl">
      <Recenter location={center} zoom={mapZoom} />
      <MapResize resizeKey={resizeKey} />
      <MapClick onPick={onPick} />
      <MapMove onMapMove={onMapMove} />
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {userLocation && userAccuracy != null && userAccuracy > 0 && <Circle center={userLocation} radius={userAccuracy} pathOptions={{ color: "#2563eb", weight: 1, fillColor: "#3b82f6", fillOpacity: 0.12 }} />}
      {userLocation && <CircleMarker center={userLocation} radius={8} pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#2563eb", fillOpacity: 0.72 }}>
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