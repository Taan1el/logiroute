import {
  Vehicle,
  Geofence,
  Delivery,
  AlertEvent,
  FleetMetrics,
  VehicleStatus,
  DeliveryStatus,
  CreateDeliveryDto,
  IngestTelemetryDto,
  TelemetryHistoryPage,
} from '../../../shared/types';

const API_BASE = '/api';

interface Envelope<T> {
  data?: T;
  /** Older error field, still sent. */
  error?: string;
  /** RFC 9457 problem fields, sent as application/problem+json. */
  detail?: string;
  title?: string;
}

/** Reads a body as JSON whatever its content type is, application/problem+json included. A body that is not JSON gives an empty object. */
async function readEnvelope<T>(res: Response): Promise<Envelope<T>> {
  try {
    const body: unknown = await res.json();
    return body && typeof body === 'object' ? (body as Envelope<T>) : {};
  } catch {
    return {};
  }
}

/** The sentence to show for a failed call: the server's own explanation when it sent one. */
function failureMessage(envelope: Envelope<unknown>, fallback: string): string {
  return envelope.error || envelope.detail || envelope.title || fallback;
}

/** A list read. A failed read throws, so the console keeps what it already shows and says the refresh failed. */
async function readList<T>(res: Response, fallback: string): Promise<T[]> {
  const json = await readEnvelope<T[]>(res);
  if (!res.ok) throw new Error(failureMessage(json, fallback));
  return json.data || [];
}

/** A write, or a read of one record. */
async function readOne<T>(res: Response, fallback: string): Promise<T> {
  const json = await readEnvelope<T>(res);
  if (!res.ok || json.data === undefined) throw new Error(failureMessage(json, fallback));
  return json.data;
}

/** The calls the console makes. The HTTP client and the in-browser demo store both implement it. */
export interface Backend {
  getVehicles(): Promise<Vehicle[]>;
  updateVehicleStatus(id: string, status: VehicleStatus): Promise<Vehicle>;
  getGeofences(): Promise<Geofence[]>;
  getDeliveries(status?: DeliveryStatus): Promise<Delivery[]>;
  createDelivery(data: CreateDeliveryDto): Promise<Delivery>;
  updateDeliveryStatus(id: string, status: DeliveryStatus): Promise<Delivery>;
  assignVehicle(deliveryId: string, vehicleId: string): Promise<Delivery>;
  ingestTelemetry(data: IngestTelemetryDto): Promise<{ vehicle: Vehicle; triggeredAlerts: AlertEvent[] }>;
  getAlerts(limit?: number): Promise<AlertEvent[]>;
  getMetrics(): Promise<FleetMetrics>;
  /** Only the HTTP client has stored reports; the in-browser demo leaves this out. */
  getVehiclePings?(id: string, before?: string): Promise<TelemetryHistoryPage>;
}

export const httpApi = {
  async getVehiclePings(id: string, before?: string): Promise<TelemetryHistoryPage> {
    const query = new URLSearchParams({ limit: '20' });
    if (before) query.set('before', before);
    const res = await fetch(`${API_BASE}/vehicles/${encodeURIComponent(id)}/pings?${query}`);
    if (!res.ok) throw new Error('Could not load position history. Try again.');
    const json = await readEnvelope<TelemetryHistoryPage>(res);
    if (!json.data) throw new Error('Could not load position history. Try again.');
    return json.data;
  },

  async getHealth(): Promise<{ status: string; timestamp: string }> {
    const res = await fetch(`${API_BASE}/health`);
    return res.json();
  },

  async getVehicles(): Promise<Vehicle[]> {
    return readList<Vehicle>(await fetch(`${API_BASE}/vehicles`), 'Could not load vehicles');
  },

  async updateVehicleStatus(id: string, status: VehicleStatus): Promise<Vehicle> {
    const res = await fetch(`${API_BASE}/vehicles/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    return readOne<Vehicle>(res, 'Failed to update vehicle');
  },

  async getGeofences(): Promise<Geofence[]> {
    return readList<Geofence>(await fetch(`${API_BASE}/geofences`), 'Could not load zones');
  },

  async createGeofence(data: Partial<Geofence>): Promise<Geofence> {
    const res = await fetch(`${API_BASE}/geofences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return readOne<Geofence>(res, 'Failed to create geofence');
  },

  async getDeliveries(status?: DeliveryStatus): Promise<Delivery[]> {
    const url = status ? `${API_BASE}/deliveries?status=${status}` : `${API_BASE}/deliveries`;
    return readList<Delivery>(await fetch(url), 'Could not load deliveries');
  },

  async createDelivery(data: CreateDeliveryDto): Promise<Delivery> {
    const res = await fetch(`${API_BASE}/deliveries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return readOne<Delivery>(res, 'Failed to create delivery');
  },

  async updateDeliveryStatus(id: string, status: DeliveryStatus): Promise<Delivery> {
    const res = await fetch(`${API_BASE}/deliveries/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    return readOne<Delivery>(res, 'Failed to update delivery');
  },

  async assignVehicle(deliveryId: string, vehicleId: string): Promise<Delivery> {
    const res = await fetch(`${API_BASE}/deliveries/${deliveryId}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vehicle_id: vehicleId }),
    });
    return readOne<Delivery>(res, 'Failed to assign vehicle');
  },

  async ingestTelemetry(
    data: IngestTelemetryDto
  ): Promise<{ vehicle: Vehicle; triggeredAlerts: AlertEvent[] }> {
    const res = await fetch(`${API_BASE}/telemetry/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return readOne<{ vehicle: Vehicle; triggeredAlerts: AlertEvent[] }>(res, 'Failed to ingest telemetry');
  },

  async getAlerts(limit = 50): Promise<AlertEvent[]> {
    return readList<AlertEvent>(await fetch(`${API_BASE}/alerts?limit=${limit}`), 'Could not load alerts');
  },

  async getMetrics(): Promise<FleetMetrics> {
    const res = await fetch(`${API_BASE}/metrics`);
    const json = await readEnvelope<FleetMetrics>(res);
    if (!res.ok) throw new Error(failureMessage(json, 'Could not load metrics'));
    return (
      json.data || {
        total_vehicles: 0,
        active_en_route: 0,
        active_deliveries: 0,
        completed_24h: 0,
        alerts_24h: 0,
        avg_battery_percent: 0,
      }
    );
  },
};
