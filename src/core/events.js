'use strict';

/** Names of every domain event published on the EventBus. */
module.exports = Object.freeze({
	ADMIN_VENDOR_PROVISIONED: 'admin.vendor.provisioned',
	ADMIN_USER_APPROVED: 'admin.user.approved',
	ADMIN_USER_SUSPENDED: 'admin.user.suspended',
	ADMIN_USER_REACTIVATED: 'admin.user.reactivated',
	LISTING_CREATED: 'listing.created',
	LISTING_UPDATED: 'listing.updated',
	LISTING_CLOSED: 'listing.closed',
	LISTING_REOPENED: 'listing.reopened',
	LISTING_ARCHIVED: 'listing.archived',
	LISTING_RESTORED: 'listing.restored',
	RESERVATION_CREATED: 'reservation.created',
	RESERVATION_CANCELLED: 'reservation.cancelled',
	RESERVATION_COLLECTED: 'reservation.collected',
});
