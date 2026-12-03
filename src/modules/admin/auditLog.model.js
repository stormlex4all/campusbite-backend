'use strict';

const mongoose = require('mongoose');
const { baseOptions } = require('../../utils/schemaOptions');

/**
 * One row per audited action: who, what, to whom or what, when.
 *  - `target` is the user an administrator acted on (admin.* actions).
 *  - `entity` is any other record the action was about, e.g. a listing (listing.* actions).
 */
const auditLogSchema = new mongoose.Schema(
	{
		action: { type: String, required: true, index: true },
		actor: {
			id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
			name: String,
			email: String,
			role: String,
		},
		target: {
			id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
			name: String,
			email: String,
			role: String,
		},
		entity: {
			type: { type: String },
			id: { type: mongoose.Schema.Types.ObjectId },
			label: String, // the name at the time, so an old row still reads well after a rename
		},
		details: { type: mongoose.Schema.Types.Mixed },
	},
	{ ...baseOptions, timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ 'target.id': 1, createdAt: -1 });
auditLogSchema.index({ 'entity.type': 1, 'entity.id': 1, createdAt: -1 });

module.exports = mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);
