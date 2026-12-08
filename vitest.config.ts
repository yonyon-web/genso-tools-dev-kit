import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		environment: 'node',
		include: ['lib/**/*.spec.ts', 'shared/**/*.spec.ts'],
		exclude: ['**/node_modules/**']
	}
});
