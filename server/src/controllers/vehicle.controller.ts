import { sendServiceError } from '../services/request-error.js';
import { Request, Response } from 'express';
import { FleetService } from '../services/fleet.service.js';
import { ifMatchHolds, sendResource } from '../http/etag.js';
import { sendProblem } from '../http/problem.js';

export class VehicleController {
  constructor(private fleetService: FleetService) {}

  list = (_req: Request, res: Response): void => {
    try {
      const vehicles = this.fleetService.listVehicles();
      res.json({ success: true, data: vehicles });
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };

  getById = (req: Request, res: Response): void => {
    try {
      const vehicle = this.fleetService.getVehicleById(req.params.id);
      if (!vehicle) {
        sendProblem(res, 404, 'Vehicle not found');
        return;
      }
      sendResource(res, 200, vehicle);
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };

  updateStatus = (req: Request, res: Response): void => {
    try {
      const { status } = req.body ?? {};
      if (!status || !['idle', 'en_route', 'maintenance'].includes(status)) {
        sendProblem(res, 400, 'Invalid status. Must be idle, en_route, or maintenance');
        return;
      }
      if (!ifMatchHolds(req, res, this.fleetService.getVehicleById(req.params.id))) return;
      const updated = this.fleetService.updateVehicleStatus(req.params.id, status);
      sendResource(res, 200, updated);
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };
}
