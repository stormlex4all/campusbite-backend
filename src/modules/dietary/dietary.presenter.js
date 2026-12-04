'use strict';

/** Dietary details as the API shows them. Empty tags / empty notes mean the store has not said (unknown). */
function presentDietary(dietary) {
	return {
		tags: [...(dietary?.tags || [])],
		allergenNotes: dietary?.allergenNotes || '',
	};
}

module.exports = { presentDietary };
