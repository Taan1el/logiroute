import { sendServiceError } from '../services/request-error.js';
import { Request, Response } from 'express';
import { DeliveryService } from '../services/delivery.service.js';
import { DeliveryStatus } from '../../../shared/types.js';
import { ifMatchHolds, sendResource } from '../http/etag.js';
import { sendProblem } from '../http/problem.js';

export class DeliveryController {
  constructor(private deliveryService: DeliveryService) {}

  list = (req: Request, res: Response): void => {
    try {
      const status = req.query.status as DeliveryStatus | undefined;
      const deliveries = this.deliveryService.listDeliveries(status);
      res.json({ success: true, data: deliveries });
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };

  getById = (req: Request, res: Response): void => {
    try {
      const delivery = this.deliveryService.getDeliveryById(req.params.id);
      if (!delivery) {
        sendProblem(res, 404, 'Delivery not found');
        return;
      }
      sendResource(res, 200, delivery);
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };

  create = (req: Request, res: Response): void => {
    try {
      const delivery = this.deliveryService.createDelivery(req.body);
      sendResource(res, 201, delivery);
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };

  updateStatus = (req: Request, res: Response): void => {
    try {
      const { status } = req.body ?? {};
      if (!status) {
        sendProblem(res, 400, 'status is required');
        return;
      }
      if (!ifMatchHolds(req, res, this.deliveryService.getDeliveryById(req.params.id))) return;
      const updated = this.deliveryService.updateDeliveryStatus(req.params.id, status);
      sendResource(res, 200, updated);
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };

  assignVehicle = (req: Request, res: Response): void => {
    try {
      const { vehicle_id } = req.body ?? {};
      if (!vehicle_id) {
        sendProblem(res, 400, 'vehicle_id is required');
        return;
      }
      if (!ifMatchHolds(req, res, this.deliveryService.getDeliveryById(req.params.id))) return;
      const updated = this.deliveryService.assignVehicle(req.params.id, vehicle_id);
      sendResource(res, 200, updated);
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };
}
