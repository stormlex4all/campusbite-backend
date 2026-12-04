'use strict';

const { randomInt } = require('crypto');

// No 0/O, 1/I/L: a code read out loud or typed at a counter is hard to mix up.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A random pickup code like "K7M2-9QXP" (8 characters, 31 possible each). */
function generatePickupCode() {
	let code = '';
	for (let i = 0; i < 8; i += 1) code += ALPHABET[randomInt(ALPHABET.length)];
	return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/**
 * A code as a person or a scanner hands it over ("k7m2 9qxp", "K7M2-9QXP", " k7m29qxp ") -> "K7M2-9QXP".
 * Returns null when it cannot be a pickup code (wrong length or characters that are never used).
 */
function normalizePickupCode(input) {
	const clean = String(input ?? '').toUpperCase().replace(/[\s-]/g, '');
	if (clean.length !== 8 || [...clean].some((c) => !ALPHABET.includes(c))) return null;
	return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

module.exports = { generatePickupCode, normalizePickupCode, ALPHABET };
