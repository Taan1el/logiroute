import { sendServiceError } from '../services/request-error.js';
import { Request, Response } from 'express';
import { DeliveryService } from '../services/delivery.service.js';
import { DeliveryStatus } from '../../../shared/types.js';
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
      res.json({ success: true, data: delivery });
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };

  create = (req: Request, res: Response): void => {
    try {
      const delivery = this.deliveryService.createDelivery(req.body);
      res.status(201).json({ success: true, data: delivery });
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
      const updated = this.deliveryService.updateDeliveryStatus(req.params.id, status);
      res.json({ success: true, data: updated });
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
      const updated = this.deliveryService.assignVehicle(req.params.id, vehicle_id);
      res.json({ success: true, data: updated });
    } catch (err: unknown) {
      sendServiceError(res, err);
    }
  };
}
