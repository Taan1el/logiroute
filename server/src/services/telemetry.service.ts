import { RequestError } from './request-error.js';
import type { DatabaseSync } from 'node:sqlite';
import { VehicleRepository } from '../repositories/vehicle.repository.js';
import { GeofenceRepository } from '../repositories/geofence.repository.js';
import { AlertRepository } from '../repositories/alert.repository.js';
import { DeliveryRepository } from '../repositories/delivery.repository.js';
import { GeoService } from './geo.service.js';
import { evaluateTelemetry, progressDeliveries, validateTelemetryInput } from '../../../shared/rules.js';
import { AlertEvent, IngestTelemetryDto, Vehicle, TelemetryHistoryPage } from '../../../shared/types.js';

export class TelemetryService {
  constructor(
    private vehicleRepo: VehicleRepository,
    private geofenceRepo: GeofenceRepository,
    private alertRepo: AlertRepository,
    private deliveryRepo: DeliveryRepository,
    private geoService: GeoService,
    private db: DatabaseSync
  ) {}

  listHistory(vehicleId: string, requestedLimit: unknown, before: unknown): TelemetryHistoryPage {
    if (requestedLimit !== undefined && (
      typeof requestedLimit !== 'string' || !/^[1-9]\d{0,2}$/.test(requestedLimit) || Number(requestedLimit) > 200
    )) {
      throw new RequestError('limit must be an integer between 1 and 200');
    }
    if (before !== undefined && (typeof before !== 'string' || before.length === 0 || before.length > 128)) {
      throw new RequestError('before must be a ping ID');
    }
    if (!this.vehicleRepo.getVehicleById(vehicleId)) {
      throw new RequestError(`Vehicle not found: ${vehicleId}`, 404);
    }
    const cursor = typeof before === 'string' ? this.alertRepo.getPingCursor(vehicleId, before) : undefined;
    if (before !== undefined && !cursor) {
      throw new RequestError('Invalid ping cursor for this vehicle');
    }
    return this.alertRepo.listTelemetryPings(vehicleId, requestedLimit === undefined ? 50 : Number(requestedLimit), cursor);
  }

  ingest(dto: IngestTelemetryDto): { vehicle: Vehicle; triggeredAlerts: AlertEvent[] } {
    const invalid = validateTelemetryInput(dto);
    if (invalid) {
      throw new RequestError(invalid);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const previous = this.vehicleRepo.getVehicleById(dto.vehicle_id);
      if (!previous) {
        throw new RequestError(`Vehicle not found: ${dto.vehicle_id}`, 404);
      }

      const outcome = evaluateTelemetry(previous, dto, this.geofenceRepo.listGeofences());

      this.alertRepo.recordTelemetryPing({
        vehicle_id: dto.vehicle_id,
        lat: dto.lat,
        lng: dto.lng,
        speed_kmh: outcome.speed_kmh,
        battery_percent: outcome.battery_percent,
        heading_deg: outcome.heading_deg,
      });
      this.vehicleRepo.updatePosition(
        dto.vehicle_id,
        dto.lat,
        dto.lng,
        outcome.speed_kmh,
        outcome.heading_deg,
        outcome.battery_percent
      );

      const triggeredAlerts = outcome.alerts.map((alert) =>
        this.alertRepo.createAlert({ vehicle_id: dto.vehicle_id, ...alert })
      );

      const updates = progressDeliveries(
        this.deliveryRepo.listDeliveries(),
        dto.vehicle_id,
        { lat: dto.lat, lng: dto.lng },
        outcome.speed_kmh,
        (a, b) => this.geoService.haversineDistanceKm(a, b)
      );
      for (const update of updates) {
        if (update.arrived) {
          this.deliveryRepo.updateStatus(update.id, 'arrived_at_hub', 0);
        } else {
          this.deliveryRepo.updateEta(update.id, update.eta_minutes);
        }
      }

      const result = { vehicle: this.vehicleRepo.getVehicleById(dto.vehicle_id)!, triggeredAlerts };
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
