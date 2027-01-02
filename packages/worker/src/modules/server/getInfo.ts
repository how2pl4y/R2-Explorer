import { OpenAPIRoute } from "chanfana";
import { canAccessBucket } from "../../foundation/permissions";
import { settings } from "../../foundation/settings";
import type { AppContext } from "../../types";

export class GetInfo extends OpenAPIRoute {
	schema = {
		operationId: "get-server-info",
		tags: ["Server"],
		summary: "Get server info",
	};

	async handle(c: AppContext) {
		const { basicAuth, buckets: bucketsConfig, ...config } = c.get("config");

		if (
			config.emailRouting &&
			!canAccessBucket(c, config.emailRouting.targetBucket)
		)
			config.emailRouting = false;
		const buckets = [];

		for (const [key, value] of Object.entries(c.env)) {
			if (canAccessBucket(c, key) && value.constructor.name === "R2Bucket") {
				buckets.push({
					name: key,
					publicUrl: bucketsConfig?.[key]?.publicUrl || null,
				});
			}
		}

		return {
			version: settings.version,
			config: config,
			auth: c.get("authentication_type")
				? {
						type: c.get("authentication_type"),
						username: c.get("authentication_username"),
						role: c.get("authentication_role"),
						// Effective application permissions derived from the verified group.
						permissions: c.get("authentication_permissions"),
					}
				: undefined,
			buckets: buckets,
		};
	}
}
