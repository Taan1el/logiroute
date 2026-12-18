import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import { VehicleRepository } from '../repositories/vehicle.repository.js';
import { GeofenceRepository } from '../repositories/geofence.repository.js';
import { DeliveryRepository } from '../repositories/delivery.repository.js';
import { AlertRepository } from '../repositories/alert.repository.js';
import { GeoService } from '../services/geo.service.js';
import { TelemetryService } from '../services/telemetry.service.js';
import { DeliveryService } from '../services/delivery.service.js';
import { FleetService } from '../services/fleet.service.js';
import { VehicleController } from '../controllers/vehicle.controller.js';
import { GeofenceController } from '../controllers/geofence.controller.js';
import { DeliveryController } from '../controllers/delivery.controller.js';
import { TelemetryController } from '../controllers/telemetry.controller.js';
import { allowBody, allowQuery, checkIdParam } from '../http/validation.js';

export function createApiRouter(db: DatabaseSync): Router {
  const router = Router();

  // Repositories
  const vehicleRepo = new VehicleRepository(db);
  const geofenceRepo = new GeofenceRepository(db);
  const deliveryRepo = new DeliveryRepository(db);
  const alertRepo = new AlertRepository(db);

  // Services
  const geoService = new GeoService();
  const telemetryService = new TelemetryService(vehicleRepo, geofenceRepo, alertRepo, deliveryRepo, geoService, db);
  const deliveryService = new DeliveryService(deliveryRepo, vehicleRepo, geoService, db);
  const fleetService = new FleetService(vehicleRepo, geofenceRepo, alertRepo, deliveryRepo);

  // Controllers
  const vehicleController = new VehicleController(fleetService);
  const geofenceController = new GeofenceController(fleetService);
  const deliveryController = new DeliveryController(deliveryService);
  const telemetryController = new TelemetryController(telemetryService, fleetService);

  // Every :id is an id this server made, so odd ones are refused before any lookup.
  router.param('id', checkIdParam);

  // Health
  router.get('/health', (_req, res) => {
    res.json({ status: 'healthy', timestamp: new Date().toISOString() });
  });

  // Vehicles
  router.get('/vehicles', allowQuery(), vehicleController.list);
  router.get('/vehicles/:id', allowQuery(), vehicleController.getById);
  router.get('/vehicles/:id/pings', allowQuery('limit', 'before'), telemetryController.listHistory);
  router.patch('/vehicles/:id/status', allowQuery(), allowBody({ status: { maxLength: 32 } }), vehicleController.updateStatus);

  // Geofences
  router.get('/geofences', allowQuery(), geofenceController.list);
  router.post(
    '/geofences',
    allowQuery(),
    allowBody({
      name: { maxLength: 80 },
      center_lat: {},
      center_lng: {},
      radius_meters: {},
      alert_on_enter: { kind: 'boolean' },
      alert_on_exit: { kind: 'boolean' },
      color: { kind: 'color' },
    }),
    geofenceController.create,
  );

  // Deliveries
  router.get('/deliveries', allowQuery('status'), deliveryController.list);
  router.get('/deliveries/:id', allowQuery(), deliveryController.getById);
  router.post(
    '/deliveries',
    allowQuery(),
    allowBody({
      destination_address: { maxLength: 200 },
      pickup_lat: {},
      pickup_lng: {},
      dropoff_lat: {},
      dropoff_lng: {},
      vehicle_id: { maxLength: 64 },
    }),
    deliveryController.create,
  );
  router.patch('/deliveries/:id/status', allowQuery(), allowBody({ status: { maxLength: 32 } }), deliveryController.updateStatus);
  router.post('/deliveries/:id/assign', allowQuery(), allowBody({ vehicle_id: { maxLength: 64 } }), deliveryController.assignVehicle);

  // Telemetry & Fleet Insights
  router.post(
    '/telemetry/ingest',
    allowQuery(),
    allowBody({
      vehicle_id: { maxLength: 64 },
      lat: {},
      lng: {},
      speed_kmh: {},
      battery_percent: {},
      heading_deg: {},
    }),
    telemetryController.ingest,
  );
  router.get('/alerts', allowQuery('limit'), telemetryController.listAlerts);
  router.get('/metrics', allowQuery(), telemetryController.getMetrics);

  return router;
}
