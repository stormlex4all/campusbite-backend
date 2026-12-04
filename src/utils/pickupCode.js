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

module.exports = { generatePickupCode, ALPHABET };
