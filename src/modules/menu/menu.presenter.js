'use strict';

const Config = require('../../config');
const { fromCents } = require('../../utils/money');
const { presentDietary } = require('../dietary/dietary.presenter');

/** API shape of an image: where to load it and how to describe it. */
function presentImage(image, fallbackAlt) {
	// Listing photos are copies without their own _id, so fall back to the (unique) storage key.
	return { id: image._id ? String(image._id) : image.key, url: `${Config.get().uploads.publicPath}/${image.key}`, alt: image.alt || fallbackAlt };
}

function presentMenuItem(item) {
	return {
		id: String(item._id),
		name: item.name,
		description: item.description,
		defaultPrice: fromCents(item.defaultPriceCents),
		status: item.status,
		images: item.images.map((img) => presentImage(img, item.name)),
		dietary: presentDietary(item.dietary),
		createdAt: item.createdAt,
		updatedAt: item.updatedAt,
	};
}

module.exports = { presentImage, presentMenuItem };
