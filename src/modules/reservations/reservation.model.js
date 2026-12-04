'use strict';

const mongoose = require('mongoose');
const { RESERVATION_STATUSES } = require('../../constants');
const { baseOptions } = require('../../utils/schemaOptions');

/**
 * A customer's claim on some portions of a listing. It stores its OWN copy of what was agreed (food name,
 * price, pickup window and where to collect), so later edits to the listing never change a reservation.
 * Payment happens at pickup, so there is no payment data here.
 */
const reservationSchema = new mongoose.Schema(
	{
		customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
		listing: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', required: true, index: true },
		vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', required: true },
		title: { type: String, required: true },
		quantity: { type: Number, required: true, min: 1 },
		unitPriceCents: { type: Number, required: true, min: 1 },
		totalCents: { type: Number, required: true, min: 1 },
		pickupStart: { type: Date, required: true },
		pickupEnd: { type: Date, required: true },
		pickup: {
			storeName: { type: String, required: true },
			building: { type: String, required: true },
			counterLocation: { type: String, default: '' },
			instructions: { type: String, default: '' },
		},
		pickupCode: { type: String, required: true, unique: true },
		cancelledAt: { type: Date, default: null },
		missedAt: { type: Date, default: null }, // when the system noticed nobody collected it by the end of the pickup window
		collectedAt: { type: Date, default: null }, // when the vendor handed the food over
		collectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // the vendor account that did it
		status: { type: String, enum: Object.values(RESERVATION_STATUSES), default: RESERVATION_STATUSES.ACTIVE, index: true },
	},
	baseOptions,
);

reservationSchema.index({ customer: 1, createdAt: -1 });
reservationSchema.index({ vendor: 1, status: 1, pickupStart: 1 });

module.exports = mongoose.models.Reservation || mongoose.model('Reservation', reservationSchema);
