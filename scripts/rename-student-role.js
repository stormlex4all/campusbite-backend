'use strict';

/**
 * One-time helper: the "student" role is now "customer" (students, teachers, staff, anyone with an accepted email).
 * Run it once against each database that already has accounts, before or as you deploy this version:
 *   node scripts/rename-student-role.js
 * Safe to run twice (there is nothing left to change the second time). Uses MONGODB_URI from your .env.
 * Audit log rows are history and are left exactly as they were written.
 */
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const Config = require('../src/config');

async function main() {
	await mongoose.connect(Config.get().db.uri);
	// The raw collection is used on purpose: the User model only accepts the new role name.
	const result = await mongoose.connection.collection('users').updateMany({ role: 'student' }, { $set: { role: 'customer' } });
	console.log(`Changed ${result.modifiedCount} account(s) from "student" to "customer".`);
	await mongoose.disconnect();
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
