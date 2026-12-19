// constant variable for bytes per kilobyte
const BYTES_PER_KILOBYTE = 1024;
// list of units
const UNITS = ["B/s", "KB/s", "MB/s", "GB/s"];

export const SpeedFormatter = {
	/**
	 * Formats the given number of bytes into a human-readable value and unit.
	 *
	 * @param {number} bytes - The number of bytes to format.
	 * @return {{ value: number; unit: string }} - An object containing the formatted value and unit.
	 */
	formatUnit(bytes: number): { value: number; unit: string } {
		let speed = Math.floor(bytes);
		let unitIndex = 0;

		if (speed >= BYTES_PER_KILOBYTE) {
			unitIndex = speed >= BYTES_PER_KILOBYTE ** 3 ? 3 : speed >= BYTES_PER_KILOBYTE ** 2 ? 2 : 1;
			speed /= BYTES_PER_KILOBYTE ** unitIndex;
		}

		return {
			value: Number(speed.toFixed(2)),
			unit: UNITS[unitIndex],
		};
	},
};
