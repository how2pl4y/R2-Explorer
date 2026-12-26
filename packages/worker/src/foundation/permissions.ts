import type { OpenAPIRoute } from "chanfana";
import { HTTPException } from "hono/http-exception";
import type { AppContext } from "../types";

export type Permission =
	| "files.read"
	| "files.write"
	| "files.delete"
	| "files.metadata"
	| "files.share"
	| "shares.manage";

export function withPermissions(
	Endpoint: typeof OpenAPIRoute,
	...permissions: Permission[]
): typeof OpenAPIRoute {
	return class extends Endpoint {
		async execute(...args: Parameters<OpenAPIRoute["execute"]>) {
			const c = args[0] as AppContext;
			if (c.get("config").auth1017k) {
				const granted = c.get("authentication_permissions") ?? [];
				if (
					!permissions.every((permission) => granted.includes(permission)) ||
					(permissions.includes("shares.manage") &&
						c.get("authentication_role") !== "admin")
				) {
					return c.json({ ok: false, error: { code: "forbidden" } }, 403);
				}
			}
			return super.execute(...args);
		}
	};
}

export function isShareMetadata(key: string) {
	return (
		key === ".r2-explorer/sharable-links" ||
		key.startsWith(".r2-explorer/sharable-links/")
	);
}

export function protectShareMetadata(c: AppContext, ...keys: string[]) {
	if (c.get("config").auth1017k && keys.some(isShareMetadata)) {
		throw new HTTPException(403, { message: "Share metadata is protected" });
	}
}
