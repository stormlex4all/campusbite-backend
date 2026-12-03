'use strict';

const AuditLog = require('../modules/admin/auditLog.model');

/**
 * AuditObserver (Observer pattern)
 * --------------------------------
 * Every `admin.*` and `listing.*` event is written to the audit log with who did it, what it was about and when.
 * Services only publish events; this observer decides how they are recorded.
 */
class AuditObserver {
	subscribeTo(subject) {
		const offs = ['admin.*', 'listing.*'].map((pattern) => subject.subscribe(pattern, this));
		return () => offs.forEach((off) => off());
	}

	async update(event) {
		const { actor, target, entity, details } = event.payload;
		await AuditLog.create({
			action: event.name,
			actor: { id: actor.id, name: actor.name, email: actor.email, role: actor.role },
			target: target ? { id: target.id, name: target.name, email: target.email, role: target.role } : undefined,
			entity: entity ? { type: entity.type, id: entity.id, label: entity.label } : undefined,
			details,
		});
	}
}

module.exports = AuditObserver;
