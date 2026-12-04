"use strict";

/** Shared enumerations used by models, validators and presenters. */
const ROLES = Object.freeze({
	CUSTOMER: "customer",
	VENDOR: "vendor",
	ADMIN: "admin",
});
const USER_STATUSES = Object.freeze({
	ACTIVE: "active",
	PENDING: "pending",
	SUSPENDED: "suspended",
});
const MENU_ITEM_STATUSES = Object.freeze({
	ACTIVE: "active",
	ARCHIVED: "archived",
});

const NODE_ENV = Object.freeze({
	DEVELOPMENT: "development",
	TEST: "test",
	PRODUCTION: "production",
});
const USE_TRANSACTIONS = Object.freeze({
	AUTO: "auto",
	TRUE: "true",
	FALSE: "false",
});
const IMAGE_STORAGE = Object.freeze({
	MONGO: "mongo",
	LOCAL: "local",
});
const LOG_LEVEL = Object.freeze({
	DEBUG: "debug",
	INFO: "info",
	WARN: "warn",
	ERROR: "error",
	SILENT: "silent",
});

/** A listing is made from a saved (recurring) menu item, or is a one-off item that is entered as it comes. */
const LISTING_SOURCES = Object.freeze({
	MENU_ITEM: "menu_item",
	ONE_OFF: "one_off",
});
/** Dietary tags a store can state about an item. A tag is the store's own statement, never a certification. */
const DIETARY_TAGS = Object.freeze({
	VEGETARIAN: "vegetarian",
	VEGAN: "vegan",
	HALAL: "halal",
	KOSHER: "kosher",
	GLUTEN_FREE: "gluten_free",
	DAIRY_FREE: "dairy_free",
	NUT_FREE: "nut_free",
});
const DIETARY_TAG_LABELS = Object.freeze({
	vegetarian: "Vegetarian",
	vegan: "Vegan",
	halal: "Halal",
	kosher: "Kosher",
	gluten_free: "Gluten-free",
	dairy_free: "Dairy-free",
	nut_free: "Nut-free",
});
const LISTING_STATUSES = Object.freeze({
	ACTIVE: "active",
	CLOSED: "closed",
	ARCHIVED: "archived",
});

/** A reservation is active until it is collected, cancelled or missed. Customers can cancel (Feature 7) and vendors mark a reservation collected at the counter (Feature 8). */
const RESERVATION_STATUSES = Object.freeze({
	ACTIVE: "active",
	CANCELLED: "cancelled",
	COLLECTED: "collected",
	MISSED: "missed",
});
/** How many portions one customer can reserve at once unless the vendor sets another limit on the listing. */
const DEFAULT_MAX_PER_RESERVATION = 10;

const WEEKDAYS = Object.freeze([
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
	"sunday",
]);

module.exports = {
	ROLES,
	USER_STATUSES,
	MENU_ITEM_STATUSES,
	LISTING_SOURCES,
	LISTING_STATUSES,
	DIETARY_TAGS,
	DIETARY_TAG_LABELS,
	RESERVATION_STATUSES,
	DEFAULT_MAX_PER_RESERVATION,
	WEEKDAYS,
	NODE_ENV,
	USE_TRANSACTIONS,
	IMAGE_STORAGE,
	LOG_LEVEL,
};
