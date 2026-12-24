"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";

export interface LatLng {
  lat: number;
  lng: number;
}

// A brand-coloured pin drawn in CSS — no image assets to break in bundles.
const PIN = L.divIcon({
  className: "",
  html: `<span style="display:block;width:28px;height:28px;border-radius:50% 50% 50% 0;background:#d03d11;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,.35)"></span>`,
  iconSize: [28, 28],
  iconAnchor: [14, 28],
});

const INDIA: LatLng = { lat: 20.5937, lng: 78.9629 };

function ClickToPlace({ onPick }: { onPick: (p: LatLng) => void }) {
  useMapEvents({
    click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }),
  });
  return null;
}

function FlyTo({ point }: { point: LatLng | null }) {
  const map = useMap();
  useEffect(() => {
    if (point) map.flyTo([point.lat, point.lng], Math.max(map.getZoom(), 16), { duration: 0.6 });
  }, [point, map]);
  return null;
}

/** OpenStreetMap with a draggable pin; click anywhere to move it. */
export default function LocationMap({ value, onChange }: { value: LatLng | null; onChange: (p: LatLng) => void }) {
  const center = value ?? INDIA;
  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={value ? 16 : 4}
      scrollWheelZoom={false}
      className="h-72 w-full rounded-xl border"
      aria-label="Map: click to place your restaurant's pin"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ClickToPlace onPick={onChange} />
      <FlyTo point={value} />
      {value && (
        <Marker
          position={[value.lat, value.lng]}
          icon={PIN}
          draggable
          eventHandlers={{
            dragend: (e) => {
              const p = (e.target as L.Marker).getLatLng();
              onChange({ lat: p.lat, lng: p.lng });
            },
          }}
        />
      )}
    </MapContainer>
  );
}
